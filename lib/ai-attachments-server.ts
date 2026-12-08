import "server-only";
import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import { extractBearerToken } from "./access-gate";
import type { AIAttachment } from "./ai";
import {
  downloadOrExportDriveFile,
  GoogleDriveApiError,
  isValidDriveFileId,
} from "./google-api";
import { getValidGoogleAccessToken } from "./google-auth";
import { getAuthenticatedUser } from "./supabase-admin";
import type { AIIncomingAttachment } from "./types";

const AI_ATTACHMENTS_BUCKET = "ai-attachments";
const MAX_SERVER_ATTACHMENT_BYTES = 25 * 1024 * 1024;
const MAX_INLINE_BASE64_CHARS = 4_200_000;
const MAX_TEXT_CHARS = 120_000;

export class AttachmentResolveError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "AttachmentResolveError";
    this.status = status;
  }
}

async function resolveStorageClient(
  req: Request,
): Promise<{ user: User; client: SupabaseClient }> {
  const adminRes = await getAuthenticatedUser(req);
  if (adminRes.user && adminRes.admin) {
    return { user: adminRes.user, client: adminRes.admin };
  }

  const token = extractBearerToken(req.headers.get("authorization"));
  if (!token) {
    throw new AttachmentResolveError(
      "Inicia sesión en Supabase para procesar archivos pesados en Storage.",
      401,
    );
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!url || !anonKey) {
    throw new AttachmentResolveError(
      "Supabase no está configurado en el servidor para descargar adjuntos.",
      500,
    );
  }

  const client = createClient(url, anonKey, {
    global: {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) {
    throw new AttachmentResolveError("Sesión de Supabase inválida o expirada.", 401);
  }

  return { user: data.user, client };
}

function isSafeUserStoragePath(path: string, userId: string): boolean {
  if (!path || typeof path !== "string") return false;
  if (path.includes("..") || path.includes("\\") || path.startsWith("/")) return false;
  return path.startsWith(`${userId}/`);
}

function formatTextAttachmentBlock(name: string, text: string): string {
  const safeName = (name || "archivo.txt").replace(/"/g, "'");
  const trimmed =
    text.length > MAX_TEXT_CHARS
      ? `${text.slice(0, MAX_TEXT_CHARS)}\n\n[... contenido truncado por longitud ...]`
      : text;
  return `<archivo_adjunto nombre="${safeName}">\n${trimmed}\n</archivo_adjunto>`;
}

export async function resolveIncomingAttachments(
  req: Request,
  incoming?: AIIncomingAttachment[],
): Promise<{
  binaryAttachments: AIAttachment[];
  textContextBlocks: string[];
}> {
  if (!Array.isArray(incoming) || incoming.length === 0) {
    return { binaryAttachments: [], textContextBlocks: [] };
  }

  const binaryAttachments: AIAttachment[] = [];
  const textContextBlocks: string[] = [];

  let cachedAuth: { user: User; client: SupabaseClient } | null = null;
  let cachedGoogleSession: { accessToken: string; email: string | null } | null = null;

  for (const item of incoming.slice(0, 10)) {
    if (!item || typeof item !== "object") continue;
    const name = typeof item.name === "string" && item.name.trim() ? item.name.trim() : "archivo";
    const mimeType = typeof item.mimeType === "string" ? item.mimeType.trim() : "";

    // 0. Archivo referenciado directamente desde Google Drive (p. ej. > 2,5-3,6 MB)
    if (typeof item.driveFileId === "string" && item.driveFileId.trim()) {
      const driveFileId = item.driveFileId.trim();
      if (!isValidDriveFileId(driveFileId)) {
        throw new AttachmentResolveError(`Identificador de Drive inválido para "${name}".`, 400);
      }

      if (!cachedGoogleSession) {
        cachedGoogleSession = await getValidGoogleAccessToken();
      }
      if (!cachedGoogleSession) {
        throw new AttachmentResolveError(
          `Tu sesión de Google ha expirado. Vuelve a conectar Google Drive para enviar "${name}".`,
          401,
        );
      }

      try {
        const downloaded = await downloadOrExportDriveFile(
          cachedGoogleSession.accessToken,
          driveFileId,
          {
            maxBytes: MAX_SERVER_ATTACHMENT_BYTES,
            preferPlainTextForGoogleDoc: true,
          },
        );

        if (downloaded.kind === "text") {
          let text: string;
          const lower = downloaded.name.toLowerCase();
          if (
            lower.endsWith(".docx") ||
            downloaded.mimeType ===
              "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          ) {
            const mammothMod = await import("mammoth");
            const mammoth = (mammothMod.default ?? mammothMod) as typeof mammothMod;
            const extracted = await mammoth.extractRawText({ buffer: downloaded.buffer });
            text = extracted.value;
          } else {
            text = downloaded.buffer.toString("utf8");
          }
          textContextBlocks.push(formatTextAttachmentBlock(downloaded.name || name, text));
        } else {
          binaryAttachments.push({
            kind: downloaded.kind === "image" ? "image" : "pdf",
            name: downloaded.name || name,
            mimeType:
              downloaded.kind === "image"
                ? downloaded.mimeType || mimeType || "image/png"
                : "application/pdf",
            base64: downloaded.buffer.toString("base64"),
          });
        }
      } catch (err) {
        if (err instanceof GoogleDriveApiError) {
          throw new AttachmentResolveError(err.message, err.status);
        }
        throw new AttachmentResolveError(
          err instanceof Error
            ? err.message
            : `No se pudo descargar "${name}" desde Google Drive.`,
          400,
        );
      }
      continue;
    }

    // 1. Archivo alojado en Supabase Storage (archivos > 2,5 MB)
    if (typeof item.storagePath === "string" && item.storagePath.trim()) {
      const storagePath = item.storagePath.trim();
      if (!cachedAuth) {
        cachedAuth = await resolveStorageClient(req);
      }

      if (!isSafeUserStoragePath(storagePath, cachedAuth.user.id)) {
        throw new AttachmentResolveError(
          `Ruta de adjunto no autorizada para "${name}".`,
          403,
        );
      }

      const { data, error } = await cachedAuth.client.storage
        .from(AI_ATTACHMENTS_BUCKET)
        .download(storagePath);
      if (error || !data) {
        throw new AttachmentResolveError(
          `No se pudo descargar "${name}" desde Storage: ${error?.message ?? "error desconocido"}.`,
          400,
        );
      }

      if (data.size > MAX_SERVER_ATTACHMENT_BYTES) {
        throw new AttachmentResolveError(
          `"${name}" supera el límite máximo de 25 MB.`,
          413,
        );
      }

      if (item.kind === "text") {
        const text = await data.text();
        textContextBlocks.push(formatTextAttachmentBlock(name, text));
      } else {
        const buf = Buffer.from(await data.arrayBuffer());
        const base64 = buf.toString("base64");
        binaryAttachments.push({
          kind: item.kind === "image" ? "image" : "pdf",
          name,
          mimeType:
            item.kind === "image"
              ? mimeType || "image/png"
              : "application/pdf",
          base64,
        });
      }
      continue;
    }

    // 2. Archivo de texto enviado inline
    if (item.kind === "text" && typeof item.textContent === "string") {
      textContextBlocks.push(formatTextAttachmentBlock(name, item.textContent));
      continue;
    }

    // 3. Imagen o PDF enviado inline en base64
    if ((item.kind === "image" || item.kind === "pdf") && typeof item.base64 === "string" && item.base64.trim()) {
      if (item.base64.length > MAX_INLINE_BASE64_CHARS) {
        throw new AttachmentResolveError(
          `"${name}" supera el límite inline para Vercel. Súbelo mediante Supabase Storage.`,
          413,
        );
      }
      binaryAttachments.push({
        kind: item.kind,
        name,
        mimeType:
          item.kind === "image"
            ? mimeType || "image/png"
            : "application/pdf",
        base64: item.base64.trim(),
      });
    }
  }

  return { binaryAttachments, textContextBlocks };
}

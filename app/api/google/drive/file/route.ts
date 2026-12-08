import { NextResponse } from "next/server";
import {
  downloadOrExportDriveFile,
  getGoogleDriveFileMeta,
  GoogleDriveApiError,
  isValidDriveFileId,
} from "@/lib/google-api";
import { getValidGoogleAccessToken } from "@/lib/google-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_CHAT_DRIVE_BYTES = 25 * 1024 * 1024;
const DEFAULT_MAX_INLINE_BYTES = 3_600_000;

export async function GET(req: Request) {
  const session = await getValidGoogleAccessToken();
  if (!session) {
    return NextResponse.json(
      { error: "No hay sesión de Google conectada.", needsAuth: true },
      { status: 401 },
    );
  }

  const url = new URL(req.url);
  const fileId = (url.searchParams.get("fileId") || "").trim();
  if (!isValidDriveFileId(fileId)) {
    return NextResponse.json({ error: "Identificador de archivo inválido." }, { status: 400 });
  }

  const requestedMaxInline = Number(url.searchParams.get("maxInlineBytes"));
  const maxInlineBytes = Number.isFinite(requestedMaxInline)
    ? Math.min(3_800_000, Math.max(100_000, Math.round(requestedMaxInline)))
    : DEFAULT_MAX_INLINE_BYTES;

  try {
    const meta = await getGoogleDriveFileMeta(session.accessToken, fileId);
    if (meta.isFolder || !meta.supported || !meta.attachmentKind) {
      return NextResponse.json(
        { error: `"${meta.name}" no es un tipo de archivo compatible para el chat.` },
        { status: 400 },
      );
    }

    if (meta.size !== null && meta.size > MAX_CHAT_DRIVE_BYTES) {
      return NextResponse.json(
        { error: `"${meta.name}" supera el límite máximo de 25 MB.` },
        { status: 413 },
      );
    }

    // Si es un binario estándar que supera maxInlineBytes (p. ej. límite de 4,5 MB en Vercel
    // o tope inline de 2,5 MB sin Supabase), devolvemos referencia directa de Drive.
    if (!meta.isGoogleDoc && meta.size !== null && meta.size > maxInlineBytes) {
      return NextResponse.json({
        mode: "drive_ref",
        fileId: meta.targetId || meta.id,
        name: meta.name,
        mimeType: meta.mimeType,
        size: meta.size,
        kind: meta.attachmentKind,
        webViewLink: meta.webViewLink,
        hasThumbnail: meta.hasThumbnail,
      });
    }

    const downloaded = await downloadOrExportDriveFile(session.accessToken, fileId, {
      maxBytes: MAX_CHAT_DRIVE_BYTES,
    });

    if (downloaded.size > maxInlineBytes) {
      return NextResponse.json({
        mode: "drive_ref",
        fileId: downloaded.resolvedId,
        name: downloaded.name,
        mimeType: downloaded.mimeType,
        size: downloaded.size,
        kind: downloaded.kind,
        webViewLink: downloaded.webViewLink,
        hasThumbnail: meta.hasThumbnail,
      });
    }

    const headers = new Headers({
      "Content-Type": downloaded.mimeType,
      "Content-Length": String(downloaded.size),
      "Cache-Control": "no-store",
      "X-Drive-File-Id": downloaded.resolvedId,
      "X-Drive-File-Name": encodeURIComponent(downloaded.name),
      "X-Drive-File-Kind": downloaded.kind,
    });
    if (downloaded.webViewLink) {
      headers.set("X-Drive-Web-View-Link", encodeURIComponent(downloaded.webViewLink));
    }

    return new NextResponse(new Uint8Array(downloaded.buffer), {
      status: 200,
      headers,
    });
  } catch (err) {
    if (err instanceof GoogleDriveApiError) {
      return NextResponse.json(
        {
          error: err.message,
          code: err.code,
          needsAuth: err.code === "auth_required",
          needsDriveScope: err.code === "insufficient_scope",
          apiDisabled: err.code === "api_disabled",
        },
        { status: err.status },
      );
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "No se pudo importar el archivo de Google Drive." },
      { status: 500 },
    );
  }
}

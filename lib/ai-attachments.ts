import {
  MAX_CHAT_ATTACHMENT_BYTES,
  STORAGE_OFFLOAD_THRESHOLD_BYTES,
  type Repository,
} from "./storage";
import type {
  AIIncomingAttachment,
  ChatAttachmentKind,
  ChatAttachmentMeta,
  GoogleDriveItem,
} from "./types";
import { blobToBase64, formatBytes, uid } from "./utils";
import { parseWordOrTextFile } from "./word-documents";

export const CHAT_FILE_ACCEPT =
  "image/png,image/jpeg,image/webp,image/gif,image/heic,image/heif,.pdf,.docx,.doc,.rtf,.txt,.md,.markdown,.csv,.json,.tsv,.html,.htm";

const MAX_IMAGE_DIM = 2048;
const IMAGE_COMPRESS_THRESHOLD = Math.floor(1.2 * 1024 * 1024);
const IMAGE_SECOND_PASS_THRESHOLD = 2 * 1024 * 1024;
const THUMB_MAX_DIM = 240;
const MAX_INLINE_CUMULATIVE_BYTES = Math.floor(2.8 * 1024 * 1024);
const MAX_TEXT_CHARS = 120_000;

const SUPABASE_ALLOWED_ATTACHMENT_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "application/pdf",
  "text/plain",
  "text/markdown",
  "text/csv",
]);

export interface DraftAttachment {
  id: string;
  file?: File;
  kind: ChatAttachmentKind;
  name: string;
  mimeType: string;
  size: number;
  previewDataUrl?: string;
  source?: "local" | "google_drive";
  driveFileId?: string;
  externalUrl?: string;
}

const EXTRA_TEXT_EXTS: Record<string, string> = {
  ".tsv": "text/tab-separated-values",
  ".json": "application/json",
  ".html": "text/html",
  ".htm": "text/html",
  ".xml": "text/xml",
  ".yaml": "text/yaml",
  ".yml": "text/yaml",
  ".log": "text/plain",
  ".sql": "text/plain",
  ".py": "text/plain",
  ".js": "text/plain",
  ".ts": "text/plain",
  ".tsx": "text/plain",
  ".jsx": "text/plain",
  ".css": "text/plain",
  ".tex": "text/plain",
};

export function detectAttachmentType(
  file: Pick<File, "name" | "type">,
): { kind: ChatAttachmentKind; mimeType: string } | null {
  const name = file.name.toLowerCase();
  const type = (file.type || "").toLowerCase();

  if (
    type === "image/png" ||
    type === "image/jpeg" ||
    type === "image/webp" ||
    type === "image/gif" ||
    type === "image/heic" ||
    type === "image/heif" ||
    type === "image/bmp" ||
    type === "image/avif"
  ) {
    return { kind: "image", mimeType: type };
  }
  if (name.endsWith(".png")) return { kind: "image", mimeType: "image/png" };
  if (name.endsWith(".jpg") || name.endsWith(".jpeg")) {
    return { kind: "image", mimeType: "image/jpeg" };
  }
  if (name.endsWith(".webp")) return { kind: "image", mimeType: "image/webp" };
  if (name.endsWith(".gif")) return { kind: "image", mimeType: "image/gif" };
  if (name.endsWith(".heic")) return { kind: "image", mimeType: "image/heic" };
  if (name.endsWith(".heif")) return { kind: "image", mimeType: "image/heif" };
  if (name.endsWith(".bmp")) return { kind: "image", mimeType: "image/bmp" };
  if (name.endsWith(".avif")) return { kind: "image", mimeType: "image/avif" };

  if (type === "application/pdf" || name.endsWith(".pdf")) {
    return { kind: "pdf", mimeType: "application/pdf" };
  }

  if (type === "text/csv" || name.endsWith(".csv")) {
    return { kind: "text", mimeType: "text/csv" };
  }
  if (type === "text/markdown" || name.endsWith(".md") || name.endsWith(".markdown")) {
    return { kind: "text", mimeType: "text/markdown" };
  }
  if (type === "text/plain" || name.endsWith(".txt")) {
    return { kind: "text", mimeType: "text/plain" };
  }
  if (
    type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    name.endsWith(".docx")
  ) {
    return {
      kind: "text",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    };
  }
  if (type === "application/msword" || name.endsWith(".doc")) {
    return { kind: "text", mimeType: "application/msword" };
  }
  if (type === "application/rtf" || type === "text/rtf" || name.endsWith(".rtf")) {
    return { kind: "text", mimeType: "application/rtf" };
  }

  for (const [ext, mime] of Object.entries(EXTRA_TEXT_EXTS)) {
    if (name.endsWith(ext)) {
      return { kind: "text", mimeType: mime };
    }
  }
  if (type.startsWith("text/") || type === "application/json" || type === "application/xml") {
    return { kind: "text", mimeType: type };
  }

  return null;
}

function loadImageElement(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("No se pudo leer la imagen."));
    };
    img.src = url;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mime, quality);
  });
}

export async function compressImageIfNeeded(file: File): Promise<File> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return file;
  }

  let img: HTMLImageElement;
  try {
    img = await loadImageElement(file);
  } catch {
    return file;
  }

  const width = img.naturalWidth || img.width;
  const height = img.naturalHeight || img.height;
  const rawMime = (file.type || "").toLowerCase();
  const isGeminiNativeImage =
    rawMime === "image/png" ||
    rawMime === "image/jpeg" ||
    rawMime === "image/webp" ||
    rawMime === "image/gif" ||
    rawMime === "image/heic" ||
    rawMime === "image/heif";
  const needsResize = width > MAX_IMAGE_DIM || height > MAX_IMAGE_DIM;
  const needsSizeReduction = file.size > IMAGE_COMPRESS_THRESHOLD;

  if (!needsResize && !needsSizeReduction && isGeminiNativeImage) {
    return file;
  }

  const scale = needsResize ? Math.min(MAX_IMAGE_DIM / width, MAX_IMAGE_DIM / height) : 1;
  const targetW = Math.max(1, Math.round(width * scale));
  const targetH = Math.max(1, Math.round(height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return file;

  ctx.drawImage(img, 0, 0, targetW, targetH);

  let blob = await canvasToBlob(canvas, "image/webp", 0.85);
  let outMime = "image/webp";
  let outExt = "webp";

  if (!blob || blob.type !== "image/webp") {
    blob = await canvasToBlob(canvas, "image/jpeg", 0.85);
    outMime = "image/jpeg";
    outExt = "jpg";
  }

  if (blob && blob.size > IMAGE_SECOND_PASS_THRESHOLD) {
    const secondPass = await canvasToBlob(canvas, outMime, 0.72);
    if (secondPass && secondPass.size < blob.size) {
      blob = secondPass;
    }
  }

  if (!blob || (!needsResize && isGeminiNativeImage && blob.size >= file.size)) {
    return file;
  }

  const baseName = file.name.replace(/\.[^.]+$/, "") || "imagen";
  return new File([blob], `${baseName}.${outExt}`, { type: outMime });
}

export async function createImageThumbnailDataUrl(blob: Blob): Promise<string | undefined> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return undefined;
  }
  try {
    const img = await loadImageElement(blob);
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (!width || !height) return undefined;

    const scale = Math.min(1, THUMB_MAX_DIM / Math.max(width, height));
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return undefined;

    ctx.drawImage(img, 0, 0, targetW, targetH);
    return canvas.toDataURL("image/jpeg", 0.75);
  } catch {
    return undefined;
  }
}

export async function processDraftFile(rawFile: File): Promise<DraftAttachment> {
  const detected = detectAttachmentType(rawFile);
  if (!detected) {
    throw new Error(
      `Tipo de archivo no compatible ("${rawFile.name}"). Usa imágenes (PNG, JPG, WebP) o documentos (PDF, Word .docx, RTF, TXT, MD, CSV).`,
    );
  }
  if (rawFile.size > MAX_CHAT_ATTACHMENT_BYTES) {
    throw new Error(
      `"${rawFile.name}" (${formatBytes(rawFile.size)}) supera el límite máximo de 25 MB.`,
    );
  }

  if (detected.kind === "image") {
    const compressed = await compressImageIfNeeded(rawFile);
    const previewDataUrl = await createImageThumbnailDataUrl(compressed);
    return {
      id: uid(),
      file: compressed,
      kind: "image",
      name: compressed.name,
      mimeType: compressed.type || detected.mimeType,
      size: compressed.size,
      previewDataUrl,
    };
  }

  return {
    id: uid(),
    file: rawFile,
    kind: detected.kind,
    name: rawFile.name,
    mimeType: detected.mimeType,
    size: rawFile.size,
    source: "local",
  };
}

async function fetchDriveThumbnailPreview(fileId: string): Promise<string | undefined> {
  try {
    const res = await fetch(
      `/api/google/drive/thumbnail?fileId=${encodeURIComponent(fileId)}&sz=480`,
      { cache: "no-store" },
    );
    if (!res.ok) return undefined;
    const blob = await res.blob();
    if (!blob.type.startsWith("image/")) return undefined;
    const resized = await createImageThumbnailDataUrl(blob);
    if (resized) return resized;
    if (blob.size <= 160_000) {
      const b64 = await blobToBase64(blob);
      return `data:${blob.type};base64,${b64}`;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export async function importDriveItemToDraft(item: GoogleDriveItem): Promise<DraftAttachment> {
  const targetId = item.targetId || item.id;
  if (!item.supported || !item.attachmentKind) {
    throw new Error(`"${item.name}" no es compatible para adjuntar al chat.`);
  }
  if (item.size !== null && item.size > MAX_CHAT_ATTACHMENT_BYTES) {
    throw new Error(`"${item.name}" (${formatBytes(item.size)}) supera el límite máximo de 25 MB.`);
  }

  // PDFs > 2,4 MB van por referencia directa para no chocar con Vercel (4,5 MB) ni con modo local (2,5 MB).
  const maxInlineBytes = item.attachmentKind === "pdf" ? 2_400_000 : 3_600_000;
  const res = await fetch(
    `/api/google/drive/file?fileId=${encodeURIComponent(targetId)}&maxInlineBytes=${maxInlineBytes}`,
    { cache: "no-store" },
  );

  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  if (!res.ok) {
    let msg = `No se pudo importar "${item.name}" desde Google Drive.`;
    if (contentType.includes("application/json")) {
      const errJson = (await res.json().catch(() => null)) as { error?: string } | null;
      if (errJson?.error) msg = errJson.error;
    }
    throw new Error(msg);
  }

  if (contentType.includes("application/json")) {
    const refData = (await res.json()) as {
      mode?: string;
      fileId?: string;
      name?: string;
      mimeType?: string;
      size?: number;
      kind?: ChatAttachmentKind;
      webViewLink?: string;
      hasThumbnail?: boolean;
    };
    if (refData.mode !== "drive_ref" || !refData.fileId || !refData.kind) {
      throw new Error(`Respuesta inesperada al importar "${item.name}" desde Google Drive.`);
    }
    const previewDataUrl =
      refData.kind === "image" && (refData.hasThumbnail || item.hasThumbnail)
        ? await fetchDriveThumbnailPreview(refData.fileId)
        : undefined;

    return {
      id: uid(),
      kind: refData.kind,
      name: refData.name || item.name,
      mimeType: refData.mimeType || item.mimeType,
      size: typeof refData.size === "number" ? refData.size : item.size ?? 0,
      previewDataUrl,
      source: "google_drive",
      driveFileId: refData.fileId,
      externalUrl: refData.webViewLink || item.webViewLink,
    };
  }

  const blob = await res.blob();
  const rawNameHeader = res.headers.get("x-drive-file-name");
  const resolvedName = rawNameHeader ? decodeURIComponent(rawNameHeader) : item.name;
  const resolvedId = res.headers.get("x-drive-file-id") || targetId;
  const rawLinkHeader = res.headers.get("x-drive-web-view-link");
  const externalUrl = rawLinkHeader ? decodeURIComponent(rawLinkHeader) : item.webViewLink;
  const resolvedMime = (res.headers.get("content-type") || blob.type || item.mimeType).split(";")[0].trim();

  const file = new File([blob], resolvedName, { type: resolvedMime });
  const draft = await processDraftFile(file);

  if (draft.kind === "image" && !draft.previewDataUrl && item.hasThumbnail) {
    draft.previewDataUrl = await fetchDriveThumbnailPreview(resolvedId);
  }

  return {
    ...draft,
    source: "google_drive",
    externalUrl,
  };
}

export async function prepareAttachmentsForSend(
  drafts: DraftAttachment[],
  opts: {
    repo: Repository;
    conversationId?: string | null;
    persist?: boolean;
  },
): Promise<{
  incoming: AIIncomingAttachment[];
  persisted: ChatAttachmentMeta[];
}> {
  const shouldPersist = opts.persist !== false;
  const incoming: AIIncomingAttachment[] = [];
  const persisted: ChatAttachmentMeta[] = [];
  let inlineBytesUsed = 0;

  for (const draft of drafts) {
    if (!draft.file && draft.driveFileId) {
      incoming.push({
        kind: draft.kind,
        name: draft.name,
        mimeType: draft.mimeType,
        size: draft.size,
        driveFileId: draft.driveFileId,
      });
      persisted.push({
        id: draft.id,
        kind: draft.kind,
        name: draft.name,
        mimeType: draft.mimeType,
        size: draft.size,
        previewDataUrl: draft.previewDataUrl,
        externalUrl: draft.externalUrl,
        source: draft.source ?? "google_drive",
      });
      continue;
    }

    if (!draft.file) continue;

    const needsStorageOffload =
      draft.size > STORAGE_OFFLOAD_THRESHOLD_BYTES ||
      inlineBytesUsed + draft.size > MAX_INLINE_CUMULATIVE_BYTES;
    const isBucketAllowedMime = SUPABASE_ALLOWED_ATTACHMENT_MIMES.has(draft.mimeType.toLowerCase());

    if (draft.kind === "text") {
      const lowerName = draft.name.toLowerCase();
      let rawText: string;
      if (
        lowerName.endsWith(".docx") ||
        lowerName.endsWith(".doc") ||
        lowerName.endsWith(".rtf") ||
        lowerName.endsWith(".html") ||
        lowerName.endsWith(".htm")
      ) {
        const parsedDoc = await parseWordOrTextFile(draft.file);
        rawText = parsedDoc.markdown;
      } else {
        rawText = await draft.file.text();
      }
      const textPreview = rawText.slice(0, 240).trim();
      const safeInlineText =
        rawText.length > MAX_TEXT_CHARS
          ? `${rawText.slice(0, MAX_TEXT_CHARS)}\n\n[... archivo truncado por longitud ...]`
          : rawText;

      const isWordBinaryDoc =
        lowerName.endsWith(".docx") || lowerName.endsWith(".doc") || lowerName.endsWith(".rtf");

      let storagePath: string | undefined;
      if (needsStorageOffload && opts.repo.kind === "supabase" && !isWordBinaryDoc && isBucketAllowedMime) {
        const uploaded = await opts.repo.uploadChatAttachment(
          draft.file,
          draft.name,
          opts.conversationId,
        );
        storagePath = uploaded.storagePath;
        incoming.push({
          kind: "text",
          name: draft.name,
          mimeType: draft.mimeType,
          size: draft.size,
          storagePath,
        });
      } else {
        if (shouldPersist && isBucketAllowedMime) {
          try {
            const uploaded = await opts.repo.uploadChatAttachment(
              draft.file,
              draft.name,
              opts.conversationId,
            );
            storagePath = uploaded.storagePath;
          } catch {
            // best-effort para conservar el enlace en historial
          }
        }
        inlineBytesUsed += new Blob([safeInlineText]).size;
        incoming.push({
          kind: "text",
          name: draft.name,
          mimeType: draft.mimeType,
          size: draft.size,
          textContent: safeInlineText,
        });
      }

      persisted.push({
        id: draft.id,
        kind: "text",
        name: draft.name,
        mimeType: draft.mimeType,
        size: draft.size,
        storagePath,
        textPreview,
        externalUrl: draft.externalUrl,
        source: draft.source,
      });
      continue;
    }

    // Imágenes o PDFs
    if (needsStorageOffload) {
      if (opts.repo.kind !== "supabase" || !isBucketAllowedMime) {
        throw new Error(
          `"${draft.name}" (${formatBytes(draft.size)}) supera el límite inline de 2,5 MB en modo local para Vercel. Activa Supabase Storage para enviar archivos de hasta 25 MB.`,
        );
      }
      const uploaded = await opts.repo.uploadChatAttachment(
        draft.file,
        draft.name,
        opts.conversationId,
      );
      incoming.push({
        kind: draft.kind,
        name: draft.name,
        mimeType: draft.mimeType,
        size: draft.size,
        storagePath: uploaded.storagePath,
      });
      persisted.push({
        id: draft.id,
        kind: draft.kind,
        name: draft.name,
        mimeType: draft.mimeType,
        size: draft.size,
        storagePath: uploaded.storagePath,
        previewDataUrl: draft.previewDataUrl,
        externalUrl: draft.externalUrl,
        source: draft.source,
      });
      continue;
    }

    const base64 = await blobToBase64(draft.file);
    inlineBytesUsed += draft.size;

    let storagePath: string | undefined;
    if (shouldPersist && (opts.repo.kind !== "supabase" || isBucketAllowedMime)) {
      try {
        const uploaded = await opts.repo.uploadChatAttachment(
          draft.file,
          draft.name,
          opts.conversationId,
        );
        storagePath = uploaded.storagePath;
      } catch {
        // best-effort sin bloquear el envío
      }
    }

    incoming.push({
      kind: draft.kind,
      name: draft.name,
      mimeType: draft.mimeType,
      size: draft.size,
      base64,
    });
    persisted.push({
      id: draft.id,
      kind: draft.kind,
      name: draft.name,
      mimeType: draft.mimeType,
      size: draft.size,
      storagePath,
      previewDataUrl: draft.previewDataUrl,
      externalUrl: draft.externalUrl,
      source: draft.source,
    });
  }

  return { incoming, persisted };
}

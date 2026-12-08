/**
 * Utilidades para importar carpetas completas (desde `<input webkitdirectory>` o drag & drop)
 * manteniendo la jerarquía de subcarpetas y convirtiendo `.docx`/`.rtf`/`.md`/`.txt` a apuntes y `.pdf` a PDFs.
 */

export interface ImportedFileEntry {
  /** Ruta relativa normalizada con '/' (ej. "Tema 1/Subtema/apunte.md"). */
  relativePath: string;
  file: File;
}

export type ClassifiedImport =
  | { kind: "note"; folderSegments: string[]; title: string; file: File }
  | { kind: "pdf"; folderSegments: string[]; file: File }
  | { kind: "skipped"; relativePath: string };

const IGNORED_NAMES = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);

function isHiddenOrIgnored(segments: string[]): boolean {
  return segments.some((seg) => !seg || seg.startsWith(".") || IGNORED_NAMES.has(seg));
}

/** Extrae archivos con ruta relativa desde un `<input webkitdirectory>`. */
export function extractEntriesFromFileList(fileList: FileList | File[]): ImportedFileEntry[] {
  const files = Array.from(fileList);
  const out: ImportedFileEntry[] = [];
  for (const file of files) {
    const rawRel =
      (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    const normalized = rawRel.replace(/\\/g, "/").replace(/^\/+/, "");
    if (!normalized) continue;
    out.push({ relativePath: normalized, file });
  }
  return out;
}

interface WebkitEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath?: string;
  file?: (success: (f: File) => void, error?: (err: unknown) => void) => void;
  createReader?: () => {
    readEntries: (
      success: (entries: WebkitEntryLike[]) => void,
      error?: (err: unknown) => void,
    ) => void;
  };
}

async function readAllDirectoryEntries(entry: WebkitEntryLike): Promise<WebkitEntryLike[]> {
  if (!entry.createReader) return [];
  const reader = entry.createReader();
  const all: WebkitEntryLike[] = [];
  while (true) {
    const batch = await new Promise<WebkitEntryLike[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (!batch.length) break;
    all.push(...batch);
  }
  return all;
}

async function walkEntry(
  entry: WebkitEntryLike,
  prefix: string,
  acc: ImportedFileEntry[],
): Promise<void> {
  const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
  if (entry.isFile && entry.file) {
    const file = await new Promise<File>((resolve, reject) => {
      entry.file!(resolve, reject);
    });
    acc.push({ relativePath: rel, file });
    return;
  }
  if (entry.isDirectory) {
    const children = await readAllDirectoryEntries(entry);
    for (const child of children) {
      await walkEntry(child, rel, acc);
    }
  }
}

/**
 * Extrae entradas recursivas de un `DataTransfer` cuando el usuario arrastra carpetas (o archivos).
 * Devuelve `hasDirectory = true` si al menos un elemento arrastrado es una carpeta.
 */
export async function extractEntriesFromDataTransfer(
  dt: DataTransfer,
): Promise<{ hasDirectory: boolean; entries: ImportedFileEntry[] }> {
  const items = Array.from(dt.items ?? []);
  const webkitEntries = items
    .map((item) =>
      typeof (item as DataTransferItem & { webkitGetAsEntry?: () => unknown }).webkitGetAsEntry ===
      "function"
        ? ((item as DataTransferItem & { webkitGetAsEntry: () => unknown }).webkitGetAsEntry() as WebkitEntryLike | null)
        : null,
    )
    .filter((e): e is WebkitEntryLike => Boolean(e));

  const hasDirectory = webkitEntries.some((e) => e.isDirectory);
  if (webkitEntries.length > 0 && hasDirectory) {
    const acc: ImportedFileEntry[] = [];
    for (const entry of webkitEntries) {
      await walkEntry(entry, "", acc);
    }
    return { hasDirectory: true, entries: acc };
  }

  return {
    hasDirectory: false,
    entries: extractEntriesFromFileList(dt.files ?? []),
  };
}

/** Clasifica un archivo importado en Apunte/Word (.docx/.rtf/.md/.txt), PDF (.pdf) u omitido. */
export function classifyImportedEntry(entry: ImportedFileEntry): ClassifiedImport {
  const segments = entry.relativePath.split("/").filter(Boolean);
  if (segments.length === 0 || isHiddenOrIgnored(segments)) {
    return { kind: "skipped", relativePath: entry.relativePath };
  }

  const fileName = segments[segments.length - 1];
  const folderSegments = segments.slice(0, -1);
  const lower = fileName.toLowerCase();

  if (lower.endsWith(".pdf") || entry.file.type === "application/pdf") {
    return { kind: "pdf", folderSegments, file: entry.file };
  }

  if (
    lower.endsWith(".docx") ||
    lower.endsWith(".doc") ||
    lower.endsWith(".rtf") ||
    lower.endsWith(".md") ||
    lower.endsWith(".markdown") ||
    lower.endsWith(".txt") ||
    lower.endsWith(".html") ||
    lower.endsWith(".htm") ||
    entry.file.type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    entry.file.type === "application/msword" ||
    entry.file.type === "application/rtf" ||
    entry.file.type === "text/rtf" ||
    entry.file.type === "text/markdown" ||
    entry.file.type === "text/plain"
  ) {
    const title = fileName.replace(/\.(docx|doc|rtf|md|markdown|txt|html|htm)$/i, "").trim() || fileName;
    return { kind: "note", folderSegments, title, file: entry.file };
  }

  return { kind: "skipped", relativePath: entry.relativePath };
}

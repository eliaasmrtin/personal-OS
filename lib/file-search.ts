import type { Flashcard, Note, PdfDocument, StudyFolder, Subject } from "./types";

export const OPEN_FILE_SEARCH_EVENT = "pos:open-file-search";
export const OPEN_STUDY_FILE_EVENT = "pos:open-study-file";

export interface OpenStudyFileDetail {
  subjectId: string;
  noteId?: string | null;
  pdfId?: string | null;
  folderId?: string | null;
}

export function dispatchOpenFileSearch(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OPEN_FILE_SEARCH_EVENT));
  }
}

export function dispatchOpenStudyFile(detail: OpenStudyFileDetail): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<OpenStudyFileDetail>(OPEN_STUDY_FILE_EVENT, { detail }));
  }
}

export type StudyFileKind = "note" | "pdf" | "folder" | "flashcard";
export type StudyFileFilter = "all" | StudyFileKind;

export interface StudyFileSearchResult {
  key: string;
  kind: StudyFileKind;
  id: string;
  subjectId: string;
  subjectName: string;
  subjectColor: string;
  subjectIcon: string;
  folderId: string | null;
  noteId?: string | null;
  folderPath: string[];
  title: string;
  snippet: string | null;
  updatedAt: string;
  size?: number;
  itemCount?: number;
  score: number;
}

export interface SearchStudyFilesOptions {
  subjects: Subject[];
  folders: StudyFolder[];
  notes: Note[];
  pdfs: PdfDocument[];
  flashcards?: Flashcard[];
  query: string;
  typeFilter?: StudyFileFilter;
  subjectFilter?: string | "all";
  limit?: number;
}

export interface SearchStudyFilesOutput {
  results: StudyFileSearchResult[];
  counts: Record<StudyFileFilter, number>;
}

/** Normaliza texto para búsqueda insensible a mayúsculas y tildes. */
export function normalizeSearchText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokenizeSearchQuery(query: string): string[] {
  const norm = normalizeSearchText(query);
  if (!norm) return [];
  return norm.split(" ").filter(Boolean);
}

/** Construye un mapa folderId -> ruta de nombres desde la raíz de la asignatura. */
export function buildFolderPathMap(folders: StudyFolder[]): Map<string, string[]> {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const cache = new Map<string, string[]>();

  for (const folder of folders) {
    const chain: string[] = [];
    const seen = new Set<string>();
    let curr: StudyFolder | undefined = folder;
    while (curr && !seen.has(curr.id)) {
      seen.add(curr.id);
      chain.unshift(curr.name);
      curr = curr.parentId ? byId.get(curr.parentId) : undefined;
    }
    cache.set(folder.id, chain);
  }

  return cache;
}

/** Devuelve los IDs de la carpeta y todos sus ancestros para expandir el árbol. */
export function getFolderAncestorIds(
  folderId: string | null | undefined,
  folders: StudyFolder[],
): string[] {
  if (!folderId) return [];
  const byId = new Map(folders.map((f) => [f.id, f]));
  const ids: string[] = [];
  const seen = new Set<string>();
  let curr = byId.get(folderId);
  while (curr && !seen.has(curr.id)) {
    seen.add(curr.id);
    ids.unshift(curr.id);
    curr = curr.parentId ? byId.get(curr.parentId) : undefined;
  }
  return ids;
}

/**
 * Busca el primer token coincidente en el texto original y devuelve un fragmento
 * legible manteniendo los caracteres originales (incluidas tildes y mayúsculas).
 */
export function extractNoteSnippet(content: string, tokens: string[], maxLen = 120): string | null {
  const cleaned = content
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/```/g, " "))
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;

  if (tokens.length === 0) {
    return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen).trimEnd()}…` : cleaned;
  }

  // Mapear posición aproximada en texto normalizado a índice original
  const normChars: { norm: string; origIdx: number }[] = [];
  for (let i = 0; i < cleaned.length; i += 1) {
    const base = cleaned[i]
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
    for (const ch of base) {
      normChars.push({ norm: ch, origIdx: i });
    }
  }
  const normText = normChars.map((c) => c.norm).join("");

  let matchOrigIdx = -1;
  for (const token of tokens) {
    const idx = normText.indexOf(token);
    if (idx !== -1 && idx < normChars.length) {
      matchOrigIdx = normChars[idx].origIdx;
      break;
    }
  }

  if (matchOrigIdx === -1) return null;

  const half = Math.floor(maxLen / 2);
  let start = Math.max(0, matchOrigIdx - half);
  let end = Math.min(cleaned.length, start + maxLen);
  if (end - start < maxLen && start > 0) {
    start = Math.max(0, end - maxLen);
  }

  // Ajustar a límites de palabra cuando sea razonable
  if (start > 0) {
    const spaceAfter = cleaned.indexOf(" ", start);
    if (spaceAfter !== -1 && spaceAfter < matchOrigIdx && spaceAfter - start < 16) {
      start = spaceAfter + 1;
    }
  }
  if (end < cleaned.length) {
    const spaceBefore = cleaned.lastIndexOf(" ", end);
    if (spaceBefore > matchOrigIdx && end - spaceBefore < 16) {
      end = spaceBefore;
    }
  }

  const slice = cleaned.slice(start, end).trim();
  return `${start > 0 ? "…" : ""}${slice}${end < cleaned.length ? "…" : ""}`;
}

export interface HighlightSegment {
  text: string;
  match: boolean;
}

/** Divide un texto en segmentos resaltando coincidencias sin distinguir tildes o mayúsculas. */
export function splitHighlightSegments(text: string, tokens: string[]): HighlightSegment[] {
  if (!text || tokens.length === 0) return [{ text, match: false }];

  const uniqueTokens = Array.from(new Set(tokens.filter((t) => t.length > 0))).sort(
    (a, b) => b.length - a.length,
  );
  if (uniqueTokens.length === 0) return [{ text, match: false }];

  // Mapear texto normalizado carácter a carácter al índice original
  const normChars: { norm: string; origIdx: number }[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const base = text[i]
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
    for (const ch of base) {
      normChars.push({ norm: ch, origIdx: i });
    }
  }
  const normText = normChars.map((c) => c.norm).join("");

  const ranges: [number, number][] = [];
  for (const token of uniqueTokens) {
    let pos = 0;
    while (pos < normText.length) {
      const idx = normText.indexOf(token, pos);
      if (idx === -1) break;
      const endNormIdx = idx + token.length - 1;
      if (idx < normChars.length && endNormIdx < normChars.length) {
        const origStart = normChars[idx].origIdx;
        const origEnd = normChars[endNormIdx].origIdx + 1;
        ranges.push([origStart, origEnd]);
      }
      pos = idx + token.length;
    }
  }

  if (ranges.length === 0) return [{ text, match: false }];

  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: [number, number][] = [];
  for (const [s, e] of ranges) {
    const last = merged[merged.length - 1];
    if (!last || s > last[1]) {
      merged.push([s, e]);
    } else if (e > last[1]) {
      last[1] = e;
    }
  }

  const segments: HighlightSegment[] = [];
  let cursor = 0;
  for (const [s, e] of merged) {
    if (s > cursor) segments.push({ text: text.slice(cursor, s), match: false });
    segments.push({ text: text.slice(s, e), match: true });
    cursor = e;
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), match: false });

  return segments;
}

function scoreFieldMatch(
  normalizedField: string,
  tokens: string[],
  fullNormQuery: string,
  weights: { exact: number; prefix: number; phrase: number; token: number },
): number {
  if (!normalizedField || tokens.length === 0) return 0;
  if (normalizedField === fullNormQuery) return weights.exact;
  if (normalizedField.startsWith(fullNormQuery)) return weights.prefix;
  if (normalizedField.includes(fullNormQuery)) return weights.phrase;

  let hits = 0;
  for (const t of tokens) {
    if (normalizedField.includes(t)) hits += 1;
  }
  if (hits === 0) return 0;
  return hits === tokens.length ? weights.token : Math.floor((weights.token * hits) / tokens.length);
}

export function searchStudyFiles({
  subjects,
  folders,
  notes,
  pdfs,
  flashcards = [],
  query,
  typeFilter = "all",
  subjectFilter = "all",
  limit = 60,
}: SearchStudyFilesOptions): SearchStudyFilesOutput {
  const subjectMap = new Map(subjects.map((s) => [s.id, s]));
  const folderPathMap = buildFolderPathMap(folders);
  const fullNormQuery = normalizeSearchText(query);
  const tokens = tokenizeSearchQuery(query);

  // Contar elementos directos por carpeta
  const folderDirectCounts = new Map<string, number>();
  for (const f of folders) {
    if (f.parentId) {
      folderDirectCounts.set(f.parentId, (folderDirectCounts.get(f.parentId) ?? 0) + 1);
    }
  }
  for (const n of notes) {
    if (n.folderId) {
      folderDirectCounts.set(n.folderId, (folderDirectCounts.get(n.folderId) ?? 0) + 1);
    }
  }
  for (const p of pdfs) {
    if (p.folderId) {
      folderDirectCounts.set(p.folderId, (folderDirectCounts.get(p.folderId) ?? 0) + 1);
    }
  }

  const allMatches: StudyFileSearchResult[] = [];

  const matchesAllTokens = (combinedNorm: string) =>
    tokens.length === 0 || tokens.every((t) => combinedNorm.includes(t));

  // Indexar apuntes
  for (const note of notes) {
    if (subjectFilter !== "all" && note.subjectId !== subjectFilter) continue;
    const subject = subjectMap.get(note.subjectId);
    if (!subject) continue;

    const folderPath = note.folderId ? (folderPathMap.get(note.folderId) ?? []) : [];
    const title = note.title || "Sin título";
    const normTitle = normalizeSearchText(title);
    const normPath = normalizeSearchText(`${subject.name} ${folderPath.join(" ")}`);
    const normContent = normalizeSearchText(note.content);

    if (tokens.length > 0 && !matchesAllTokens(`${normTitle} ${normPath} ${normContent}`)) {
      continue;
    }

    const titleScore = scoreFieldMatch(normTitle, tokens, fullNormQuery, {
      exact: 120,
      prefix: 95,
      phrase: 75,
      token: 55,
    });
    const pathScore = scoreFieldMatch(normPath, tokens, fullNormQuery, {
      exact: 40,
      prefix: 35,
      phrase: 30,
      token: 22,
    });
    const contentScore = scoreFieldMatch(normContent, tokens, fullNormQuery, {
      exact: 25,
      prefix: 25,
      phrase: 25,
      token: 16,
    });

    const snippet =
      tokens.length > 0
        ? extractNoteSnippet(note.content, tokens)
        : extractNoteSnippet(note.content, [], 90);

    allMatches.push({
      key: `note:${note.id}`,
      kind: "note",
      id: note.id,
      subjectId: subject.id,
      subjectName: subject.name,
      subjectColor: subject.color,
      subjectIcon: subject.icon,
      folderId: note.folderId ?? null,
      folderPath,
      title,
      snippet,
      updatedAt: note.updatedAt,
      score: titleScore + pathScore + contentScore,
    });
  }

  // Indexar PDFs
  for (const pdf of pdfs) {
    if (subjectFilter !== "all" && pdf.subjectId !== subjectFilter) continue;
    const subject = subjectMap.get(pdf.subjectId);
    if (!subject) continue;

    const folderPath = pdf.folderId ? (folderPathMap.get(pdf.folderId) ?? []) : [];
    const normName = normalizeSearchText(pdf.name);
    const normPath = normalizeSearchText(`${subject.name} ${folderPath.join(" ")}`);

    if (tokens.length > 0 && !matchesAllTokens(`${normName} ${normPath}`)) {
      continue;
    }

    const nameScore = scoreFieldMatch(normName, tokens, fullNormQuery, {
      exact: 120,
      prefix: 95,
      phrase: 75,
      token: 55,
    });
    const pathScore = scoreFieldMatch(normPath, tokens, fullNormQuery, {
      exact: 40,
      prefix: 35,
      phrase: 30,
      token: 22,
    });

    allMatches.push({
      key: `pdf:${pdf.id}`,
      kind: "pdf",
      id: pdf.id,
      subjectId: subject.id,
      subjectName: subject.name,
      subjectColor: subject.color,
      subjectIcon: subject.icon,
      folderId: pdf.folderId ?? null,
      folderPath,
      title: pdf.name,
      snippet: null,
      updatedAt: pdf.createdAt,
      size: pdf.size,
      score: nameScore + pathScore,
    });
  }

  // Indexar carpetas (cuando hay búsqueda, o si el filtro es "folder")
  for (const folder of folders) {
    if (subjectFilter !== "all" && folder.subjectId !== subjectFilter) continue;
    const subject = subjectMap.get(folder.subjectId);
    if (!subject) continue;

    const fullPath = folderPathMap.get(folder.id) ?? [folder.name];
    const parentPath = fullPath.slice(0, -1);
    const normName = normalizeSearchText(folder.name);
    const normPath = normalizeSearchText(`${subject.name} ${parentPath.join(" ")}`);

    if (tokens.length > 0 && !matchesAllTokens(`${normName} ${normPath}`)) {
      continue;
    }

    const nameScore = scoreFieldMatch(normName, tokens, fullNormQuery, {
      exact: 110,
      prefix: 88,
      phrase: 68,
      token: 48,
    });
    const pathScore = scoreFieldMatch(normPath, tokens, fullNormQuery, {
      exact: 35,
      prefix: 30,
      phrase: 25,
      token: 18,
    });

    allMatches.push({
      key: `folder:${folder.id}`,
      kind: "folder",
      id: folder.id,
      subjectId: subject.id,
      subjectName: subject.name,
      subjectColor: subject.color,
      subjectIcon: subject.icon,
      folderId: folder.id,
      folderPath: parentPath,
      title: folder.name,
      snippet: null,
      updatedAt: folder.updatedAt,
      itemCount: folderDirectCounts.get(folder.id) ?? 0,
      score: nameScore + pathScore,
    });
  }

  // Indexar flashcards activas
  for (const card of flashcards) {
    if (card.archived) continue;
    if (subjectFilter !== "all" && card.subjectId !== subjectFilter) continue;
    const subject = subjectMap.get(card.subjectId);
    if (!subject) continue;

    const frontText = card.front.replace(/\s+/g, " ").trim();
    const backText = card.back.replace(/\s+/g, " ").trim();
    const normFront = normalizeSearchText(frontText);
    const normBack = normalizeSearchText(backText);
    const normMeta = normalizeSearchText(
      `${subject.name} ${card.parentContext} ${card.tags.join(" ")}`,
    );

    if (tokens.length > 0 && !matchesAllTokens(`${normFront} ${normBack} ${normMeta}`)) {
      continue;
    }

    const frontScore = scoreFieldMatch(normFront, tokens, fullNormQuery, {
      exact: 115,
      prefix: 90,
      phrase: 70,
      token: 52,
    });
    const backScore = scoreFieldMatch(normBack, tokens, fullNormQuery, {
      exact: 55,
      prefix: 48,
      phrase: 40,
      token: 30,
    });
    const metaScore = scoreFieldMatch(normMeta, tokens, fullNormQuery, {
      exact: 35,
      prefix: 30,
      phrase: 25,
      token: 18,
    });

    const snippetText = backText
      ? backText.length > 110
        ? `${backText.slice(0, 110).trimEnd()}…`
        : backText
      : null;

    allMatches.push({
      key: `flashcard:${card.id}`,
      kind: "flashcard",
      id: card.id,
      subjectId: subject.id,
      subjectName: subject.name,
      subjectColor: subject.color,
      subjectIcon: subject.icon,
      folderId: null,
      noteId: card.noteId,
      folderPath: card.parentContext ? [card.parentContext] : [],
      title: frontText || "Flashcard",
      snippet: snippetText,
      updatedAt: card.updatedAt,
      score: frontScore + backScore + metaScore,
    });
  }

  // Ordenar por relevancia cuando hay query, o por fecha reciente cuando está vacío
  allMatches.sort((a, b) => {
    if (tokens.length > 0 && b.score !== a.score) {
      return b.score - a.score;
    }
    // En vista reciente ("todos" sin búsqueda), priorizar apuntes y PDFs sobre carpetas y flashcards
    if (tokens.length === 0 && typeFilter === "all") {
      const rank = (k: StudyFileKind) =>
        k === "note" || k === "pdf" ? 0 : k === "folder" ? 1 : 2;
      const ra = rank(a.kind);
      const rb = rank(b.kind);
      if (ra !== rb) return ra - rb;
    }
    return b.updatedAt.localeCompare(a.updatedAt);
  });

  const counts: Record<StudyFileFilter, number> = {
    all: allMatches.length,
    note: 0,
    flashcard: 0,
    pdf: 0,
    folder: 0,
  };
  for (const item of allMatches) {
    counts[item.kind] += 1;
  }

  const filtered =
    typeFilter === "all" ? allMatches : allMatches.filter((item) => item.kind === typeFilter);

  return {
    results: filtered.slice(0, limit),
    counts,
  };
}

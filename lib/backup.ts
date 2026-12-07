/**
 * Exportación y respaldo integral de datos de Personal OS (JSON completo y compendio Markdown).
 * Funciona de forma uniforme sobre LocalRepository (IndexedDB) y SupabaseRepository.
 */
import { buildFolderPathMap } from "./file-search";
import { loadCardPriorities, loadNotePriorities } from "./flashcard-priority";
import { getRepository, isSupabaseConfigured, type Repository } from "./storage";
import { LocalRepository } from "./storage-local";
import { getExamShield, getStudyEnergyMode } from "./study-rhythm";
import { getSupabase } from "./supabase-client";
import { downloadText, getLocalDateKey } from "./utils";

export const LAST_BACKUP_AT_KEY = "pos:last-backup-at";
export const LAST_BACKUP_EVENT = "pos:last-backup-change";

export interface FullBackupCounts {
  subjects: number;
  notes: number;
  flashcards: number;
  exams: number;
  memories: number;
  transactions: number;
}

export function getLastBackupAt(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(LAST_BACKUP_AT_KEY);
  } catch {
    return null;
  }
}

function recordBackupTimestamp(iso: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LAST_BACKUP_AT_KEY, iso);
    window.dispatchEvent(new Event(LAST_BACKUP_EVENT));
  } catch {
    // ignore storage errors
  }
}

export async function resolveActiveRepository(): Promise<Repository> {
  if (isSupabaseConfigured()) {
    const sb = getSupabase();
    const { data } = (await sb?.auth.getSession()) ?? { data: { session: null } };
    return data.session ? getRepository() : new LocalRepository();
  }
  return getRepository();
}

export async function exportFullBackup(
  repo: Repository,
): Promise<{ filename: string; counts: FullBackupCounts }> {
  const [
    subjects,
    folders,
    notes,
    flashcards,
    exams,
    studyStats,
    memories,
    accounts,
    positions,
    transactions,
    briefingPreferences,
  ] = await Promise.all([
    repo.listSubjects(),
    repo.listAllFolders().catch(() => []),
    repo.listAllNotes(),
    repo.listFlashcards().catch(() => []),
    repo.listExams().catch(() => []),
    repo.getStudyStats().catch(() => null),
    repo.listMemories().catch(() => []),
    repo.listAccounts().catch(() => []),
    repo.listPositions().catch(() => []),
    repo.listTransactions().catch(() => []),
    repo.getBriefingPreferences().catch(() => null),
  ]);

  const exportedAt = new Date().toISOString();
  const payload = {
    schemaVersion: 1,
    exportedAt,
    repositoryKind: repo.kind,
    preferences: {
      notePriorities: loadNotePriorities(),
      cardPriorities: loadCardPriorities(),
      energyMode: getStudyEnergyMode(),
      examShield: getExamShield(),
      briefingPreferences,
    },
    study: {
      subjects,
      folders,
      notes,
      flashcards,
      exams,
      studyStats,
    },
    ai: {
      memories,
    },
    finance: {
      accounts,
      positions,
      transactions,
    },
  };

  const filename = `personal-os-backup-${getLocalDateKey()}.json`;
  downloadText(JSON.stringify(payload, null, 2), filename, "application/json;charset=utf-8");
  recordBackupTimestamp(exportedAt);

  return {
    filename,
    counts: {
      subjects: subjects.length,
      notes: notes.length,
      flashcards: flashcards.length,
      exams: exams.length,
      memories: memories.length,
      transactions: transactions.length,
    },
  };
}

export async function exportStudyMarkdownBundle(
  repo: Repository,
): Promise<{ filename: string; noteCount: number }> {
  const [subjects, folders, notes] = await Promise.all([
    repo.listSubjects(),
    repo.listAllFolders().catch(() => []),
    repo.listAllNotes(),
  ]);

  const folderPathMap = buildFolderPathMap(folders);
  const notesBySubject = new Map<string, typeof notes>();
  for (const n of notes) {
    const arr = notesBySubject.get(n.subjectId) ?? [];
    arr.push(n);
    notesBySubject.set(n.subjectId, arr);
  }

  const lines: string[] = [
    `# Personal OS · Compendio de Apuntes`,
    ``,
    `Exportado el ${getLocalDateKey()} · ${subjects.length} asignaturas · ${notes.length} apuntes.`,
    ``,
  ];

  for (const subject of subjects) {
    const subjNotes = [...(notesBySubject.get(subject.id) ?? [])].sort((a, b) =>
      a.title.localeCompare(b.title, "es"),
    );
    if (subjNotes.length === 0) continue;

    lines.push(`---`, ``, `# ${subject.name}`, ``);
    for (const note of subjNotes) {
      const folderChain = note.folderId ? folderPathMap.get(note.folderId) : undefined;
      if (folderChain && folderChain.length > 0) {
        lines.push(`> Carpeta: ${folderChain.join(" / ")}`, ``);
      }
      lines.push(`## ${note.title || "Sin título"}`, ``);
      lines.push(note.content.trim() || "_Sin contenido._", ``);
    }
  }

  const filename = `personal-os-apuntes-${getLocalDateKey()}.md`;
  downloadText(lines.join("\n"), filename, "text/markdown;charset=utf-8");

  return { filename, noteCount: notes.length };
}

/**
 * Exportación, restauración integral y migración Local -> Supabase de Personal OS.
 * Funciona de forma uniforme sobre LocalRepository (IndexedDB) y SupabaseRepository.
 */
import { buildFolderPathMap } from "./file-search";
import {
  loadCardPriorities,
  loadNotePriorities,
  saveCardPriorities,
  saveNotePriorities,
} from "./flashcard-priority";
import { loadDcaPlan, sanitizeDcaPlanValue, saveDcaPlan, type DcaPlan } from "./portfolio-dca";
import { loadGradesState, sanitizeGradesState, saveGradesState } from "./grades";
import { getRepository, isSupabaseConfigured, type Repository } from "./storage";
import { LocalRepository } from "./storage-local";
import {
  getExamShield,
  getStudyEnergyMode,
  setExamShield,
  setStudyEnergyMode,
  type StudyEnergyMode,
} from "./study-rhythm";
import { getSupabase } from "./supabase-client";
import type {
  AcademicGradesState,
  Account,
  AIConversation,
  AIMemory,
  AIMessageRecord,
  BriefingPreferences,
  Exam,
  Flashcard,
  FlashcardPriority,
  Note,
  PdfAnnotationsDoc,
  PdfDocument,
  PortfolioPosition,
  StudyFolder,
  StudyStats,
  Subject,
  Transaction,
} from "./types";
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
  conversations?: number;
  pdfAnnotations?: number;
}

export interface BackupConversationEntry {
  conversation: AIConversation;
  messages: AIMessageRecord[];
}

export interface FullBackupPayload {
  schemaVersion: number;
  exportedAt: string;
  repositoryKind?: string;
  preferences?: {
    notePriorities?: Record<string, FlashcardPriority>;
    cardPriorities?: Record<string, FlashcardPriority>;
    energyMode?: StudyEnergyMode;
    examShield?: boolean;
    briefingPreferences?: BriefingPreferences | null;
    dcaPlan?: DcaPlan;
    academicGrades?: AcademicGradesState;
  };
  study: {
    subjects: Subject[];
    folders?: StudyFolder[];
    notes: Note[];
    pdfsMeta?: PdfDocument[];
    pdfAnnotations?: PdfAnnotationsDoc[];
    flashcards?: Flashcard[];
    exams?: Exam[];
    studyStats?: StudyStats | null;
  };
  ai?: {
    memories?: AIMemory[];
    conversations?: BackupConversationEntry[];
  };
  finance?: {
    accounts?: Account[];
    positions?: PortfolioPosition[];
    transactions?: Transaction[];
  };
}

export interface RestoreBackupResult {
  created: {
    subjects: number;
    folders: number;
    notes: number;
    flashcards: number;
    exams: number;
    accounts: number;
    positions: number;
    transactions: number;
    memories: number;
    conversations: number;
    pdfAnnotations: number;
    pdfs: number;
    flashcardImages: number;
  };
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

export function parseAndValidateBackup(raw: unknown): FullBackupPayload {
  let obj: unknown = raw;
  if (typeof raw === "string") {
    try {
      obj = JSON.parse(raw);
    } catch {
      throw new Error("El archivo no contiene un JSON válido.");
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    throw new Error("Formato de respaldo inválido.");
  }
  const rec = obj as Partial<FullBackupPayload>;
  if (typeof rec.schemaVersion !== "number" || rec.schemaVersion < 1 || rec.schemaVersion > 10) {
    throw new Error("Versión de respaldo no reconocida.");
  }
  if (
    !rec.study ||
    typeof rec.study !== "object" ||
    !Array.isArray(rec.study.subjects) ||
    !Array.isArray(rec.study.notes)
  ) {
    throw new Error("El respaldo no contiene una sección de estudio válida.");
  }
  return {
    schemaVersion: rec.schemaVersion,
    exportedAt: typeof rec.exportedAt === "string" ? rec.exportedAt : new Date().toISOString(),
    repositoryKind: typeof rec.repositoryKind === "string" ? rec.repositoryKind : undefined,
    preferences: rec.preferences && typeof rec.preferences === "object" ? rec.preferences : {},
    study: {
      subjects: rec.study.subjects,
      folders: Array.isArray(rec.study.folders) ? rec.study.folders : [],
      notes: rec.study.notes,
      pdfsMeta: Array.isArray(rec.study.pdfsMeta) ? rec.study.pdfsMeta : [],
      pdfAnnotations: Array.isArray(rec.study.pdfAnnotations) ? rec.study.pdfAnnotations : [],
      flashcards: Array.isArray(rec.study.flashcards) ? rec.study.flashcards : [],
      exams: Array.isArray(rec.study.exams) ? rec.study.exams : [],
      studyStats: rec.study.studyStats ?? null,
    },
    ai: {
      memories: Array.isArray(rec.ai?.memories) ? rec.ai!.memories : [],
      conversations: Array.isArray(rec.ai?.conversations) ? rec.ai!.conversations : [],
    },
    finance: {
      accounts: Array.isArray(rec.finance?.accounts) ? rec.finance!.accounts : [],
      positions: Array.isArray(rec.finance?.positions) ? rec.finance!.positions : [],
      transactions: Array.isArray(rec.finance?.transactions) ? rec.finance!.transactions : [],
    },
  };
}

export async function exportFullBackup(
  repo: Repository,
): Promise<{ filename: string; counts: FullBackupCounts }> {
  const [
    subjects,
    folders,
    notes,
    pdfsMeta,
    pdfAnnotations,
    flashcards,
    exams,
    studyStats,
    memories,
    conversations,
    accounts,
    positions,
    transactions,
    briefingPreferences,
  ] = await Promise.all([
    repo.listSubjects(),
    repo.listAllFolders().catch(() => [] as StudyFolder[]),
    repo.listAllNotes(),
    repo.listAllPdfs().catch(() => [] as PdfDocument[]),
    repo.listAllPdfAnnotations().catch(() => [] as PdfAnnotationsDoc[]),
    repo.listFlashcards().catch(() => [] as Flashcard[]),
    repo.listExams().catch(() => [] as Exam[]),
    repo.getStudyStats().catch(() => null),
    repo.listMemories().catch(() => [] as AIMemory[]),
    repo.listConversations(undefined, 200).catch(() => [] as AIConversation[]),
    repo.listAccounts().catch(() => [] as Account[]),
    repo.listPositions().catch(() => [] as PortfolioPosition[]),
    repo.listTransactions().catch(() => [] as Transaction[]),
    repo.getBriefingPreferences().catch(() => null),
  ]);

  const conversationEntries: BackupConversationEntry[] = await Promise.all(
    conversations.map(async (conversation) => ({
      conversation,
      messages: await repo.listMessages(conversation.id).catch(() => [] as AIMessageRecord[]),
    })),
  );

  const exportedAt = new Date().toISOString();
  const payload: FullBackupPayload = {
    schemaVersion: 2,
    exportedAt,
    repositoryKind: repo.kind,
    preferences: {
      notePriorities: loadNotePriorities(),
      cardPriorities: loadCardPriorities(),
      energyMode: getStudyEnergyMode(),
      examShield: getExamShield(),
      briefingPreferences,
      dcaPlan: loadDcaPlan(),
      academicGrades: loadGradesState(),
    },
    study: {
      subjects,
      folders,
      notes,
      pdfsMeta,
      pdfAnnotations,
      flashcards,
      exams,
      studyStats,
    },
    ai: {
      memories,
      conversations: conversationEntries,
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
      conversations: conversationEntries.length,
      pdfAnnotations: pdfAnnotations.length,
    },
  };
}

function sortFoldersTopologically(folders: StudyFolder[]): StudyFolder[] {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const visited = new Set<string>();
  const out: StudyFolder[] = [];

  function visit(folder: StudyFolder, stack = new Set<string>()) {
    if (visited.has(folder.id) || stack.has(folder.id)) return;
    stack.add(folder.id);
    if (folder.parentId && byId.has(folder.parentId)) {
      visit(byId.get(folder.parentId)!, stack);
    }
    stack.delete(folder.id);
    visited.add(folder.id);
    out.push(folder);
  }

  for (const f of folders) visit(f);
  return out;
}

export async function importFullBackup(
  repo: Repository,
  rawOrParsed: string | FullBackupPayload,
  options?: {
    sourceLocalRepo?: LocalRepository;
    pdfIdOverrides?: Map<string, string>;
  },
): Promise<RestoreBackupResult> {
  const backup =
    typeof rawOrParsed === "string"
      ? parseAndValidateBackup(rawOrParsed)
      : parseAndValidateBackup(rawOrParsed);

  const created = {
    subjects: 0,
    folders: 0,
    notes: 0,
    flashcards: 0,
    exams: 0,
    accounts: 0,
    positions: 0,
    transactions: 0,
    memories: 0,
    conversations: 0,
    pdfAnnotations: 0,
    pdfs: 0,
    flashcardImages: 0,
  };

  // 1. Asignaturas
  const existingSubjects = await repo.listSubjects();
  const subjectByKey = new Map(
    existingSubjects.map((s) => [s.name.trim().toLowerCase(), s]),
  );
  const subjectIdMap = new Map<string, string>();

  for (const subj of backup.study.subjects) {
    if (!subj?.name) continue;
    const key = subj.name.trim().toLowerCase();
    const existing = subjectByKey.get(key);
    if (existing) {
      subjectIdMap.set(subj.id, existing.id);
    } else {
      const next = await repo.createSubject({
        name: subj.name,
        color: subj.color || "#0A84FF",
        icon: subj.icon || "book-open",
        position: subj.position,
      });
      subjectByKey.set(key, next);
      subjectIdMap.set(subj.id, next.id);
      created.subjects += 1;
    }
  }

  // 2. Carpetas (orden topológico)
  const existingFolders = await repo.listAllFolders().catch(() => [] as StudyFolder[]);
  const folderByKey = new Map(
    existingFolders.map((f) => [
      `${f.subjectId}::${f.parentId ?? ""}::${f.name.trim().toLowerCase()}`,
      f,
    ]),
  );
  const folderIdMap = new Map<string, string>();

  for (const folder of sortFoldersTopologically(backup.study.folders ?? [])) {
    const targetSubjectId = subjectIdMap.get(folder.subjectId);
    if (!targetSubjectId || !folder.name) continue;
    const targetParentId = folder.parentId ? folderIdMap.get(folder.parentId) ?? null : null;
    const key = `${targetSubjectId}::${targetParentId ?? ""}::${folder.name.trim().toLowerCase()}`;
    const existing = folderByKey.get(key);
    if (existing) {
      folderIdMap.set(folder.id, existing.id);
    } else {
      const next = await repo.createFolder(targetSubjectId, {
        name: folder.name,
        parentId: targetParentId,
        position: folder.position,
      });
      folderByKey.set(key, next);
      folderIdMap.set(folder.id, next.id);
      created.folders += 1;
    }
  }

  // 3. Apuntes
  const existingNotes = await repo.listAllNotes();
  const noteSignatureSet = new Set(
    existingNotes.map((n) => `${n.subjectId}::${n.title.trim().toLowerCase()}::${n.content}`),
  );
  const noteBySubjectAndTitle = new Map(
    existingNotes.map((n) => [`${n.subjectId}::${n.title.trim().toLowerCase()}`, n]),
  );
  const noteIdMap = new Map<string, string>();

  for (const note of backup.study.notes) {
    const targetSubjectId = subjectIdMap.get(note.subjectId);
    if (!targetSubjectId) continue;
    const title = note.title || "Sin título";
    const content = note.content ?? "";
    const sig = `${targetSubjectId}::${title.trim().toLowerCase()}::${content}`;
    const titleKey = `${targetSubjectId}::${title.trim().toLowerCase()}`;
    if (noteSignatureSet.has(sig)) {
      const match = noteBySubjectAndTitle.get(titleKey);
      if (match) noteIdMap.set(note.id, match.id);
      continue;
    }
    const targetFolderId = note.folderId ? folderIdMap.get(note.folderId) ?? null : null;
    const next = await repo.createNote(targetSubjectId, {
      title,
      content,
      folderId: targetFolderId,
    });
    noteSignatureSet.add(sig);
    noteBySubjectAndTitle.set(titleKey, next);
    noteIdMap.set(note.id, next.id);
    created.notes += 1;
  }

  // 4. PDFs binarios si migramos desde LocalRepository -> Supabase
  const pdfIdMap = new Map<string, string>(options?.pdfIdOverrides ?? []);
  if (options?.sourceLocalRepo && repo.kind === "supabase") {
    const existingCloudPdfs = await repo.listAllPdfs().catch(() => [] as PdfDocument[]);
    const cloudPdfByKey = new Map(
      existingCloudPdfs.map((p) => [`${p.subjectId}::${p.name.trim().toLowerCase()}::${p.size}`, p]),
    );
    const localPdfs = await options.sourceLocalRepo.listAllPdfs().catch(() => [] as PdfDocument[]);

    for (const pdf of localPdfs) {
      const targetSubjectId = subjectIdMap.get(pdf.subjectId);
      if (!targetSubjectId) continue;
      const key = `${targetSubjectId}::${pdf.name.trim().toLowerCase()}::${pdf.size}`;
      const existing = cloudPdfByKey.get(key);
      if (existing) {
        pdfIdMap.set(pdf.id, existing.id);
        continue;
      }
      try {
        const blob = await options.sourceLocalRepo.getPdfBlob(pdf);
        const file = new File([blob], pdf.name, { type: "application/pdf" });
        const targetFolderId = pdf.folderId ? folderIdMap.get(pdf.folderId) ?? null : null;
        const uploaded = await repo.uploadPdf(targetSubjectId, file, targetFolderId);
        pdfIdMap.set(pdf.id, uploaded.id);
        cloudPdfByKey.set(key, uploaded);
        created.pdfs += 1;
      } catch {
        // skip individual PDF failures without aborting entire migration
      }
    }
  }

  // 5. Anotaciones de PDF
  const targetPdfs = await repo.listAllPdfs().catch(() => [] as PdfDocument[]);
  const targetPdfById = new Map(targetPdfs.map((p) => [p.id, p]));
  const metaByOldPdfId = new Map((backup.study.pdfsMeta ?? []).map((p) => [p.id, p]));

  for (const annDoc of backup.study.pdfAnnotations ?? []) {
    if (!annDoc || !annDoc.pages || Object.keys(annDoc.pages).length === 0) continue;
    let resolvedPdfId =
      pdfIdMap.get(annDoc.pdfId) ?? (targetPdfById.has(annDoc.pdfId) ? annDoc.pdfId : null);
    if (!resolvedPdfId) {
      const meta = metaByOldPdfId.get(annDoc.pdfId);
      if (meta) {
        const targetSubjectId = subjectIdMap.get(meta.subjectId);
        const match = targetPdfs.find(
          (p) =>
            (!targetSubjectId || p.subjectId === targetSubjectId) &&
            p.name.trim().toLowerCase() === meta.name.trim().toLowerCase(),
        );
        if (match) resolvedPdfId = match.id;
      }
    }
    if (!resolvedPdfId) continue;
    await repo.savePdfAnnotations(resolvedPdfId, {
      pdfId: resolvedPdfId,
      pages: annDoc.pages,
      updatedAt: annDoc.updatedAt || new Date().toISOString(),
    });
    created.pdfAnnotations += 1;
  }

  // 6. Flashcards (con migración de imágenes de oclusión si procede)
  const existingCards = await repo.listFlashcards().catch(() => [] as Flashcard[]);
  const cardSigMap = new Map(
    existingCards.map((c) => [`${c.subjectId}::${c.noteId ?? ""}::${c.front}::${c.back}`, c]),
  );
  const cardIdMap = new Map<string, string>();
  const uploadedImageRefMap = new Map<string, string>();

  for (const card of backup.study.flashcards ?? []) {
    const targetSubjectId = subjectIdMap.get(card.subjectId);
    if (!targetSubjectId) continue;
    const targetNoteId = card.noteId ? noteIdMap.get(card.noteId) ?? null : null;
    const sig = `${targetSubjectId}::${targetNoteId ?? ""}::${card.front}::${card.back}`;
    const existing = cardSigMap.get(sig);
    if (existing) {
      cardIdMap.set(card.id, existing.id);
      continue;
    }

    let nextOcclusion = card.imageOcclusion ?? null;
    if (
      nextOcclusion &&
      options?.sourceLocalRepo &&
      repo.kind === "supabase" &&
      nextOcclusion.imageRef.startsWith("local-img:")
    ) {
      const cachedRef = uploadedImageRefMap.get(nextOcclusion.imageRef);
      if (cachedRef) {
        nextOcclusion = { ...nextOcclusion, imageRef: cachedRef };
      } else {
        try {
          const imgBlob = await options.sourceLocalRepo.getFlashcardImageBlob(
            nextOcclusion.imageRef,
          );
          const remoteRef = await repo.uploadFlashcardImage(targetSubjectId, imgBlob);
          uploadedImageRefMap.set(nextOcclusion.imageRef, remoteRef);
          nextOcclusion = { ...nextOcclusion, imageRef: remoteRef };
          created.flashcardImages += 1;
        } catch {
          // keep local ref fallback
        }
      }
    }

    const createdCard = await repo.createFlashcard({
      subjectId: targetSubjectId,
      noteId: targetNoteId,
      sourceHash: card.sourceHash,
      cardType: card.cardType,
      front: card.front,
      back: card.back,
      parentContext: card.parentContext,
      tags: card.tags,
      priority: card.priority,
      imageOcclusion: nextOcclusion,
    });

    if (card.reps > 0 || card.state !== "new" || card.archived) {
      await repo.updateFlashcard(createdCard.id, {
        dueAt: card.dueAt,
        stability: card.stability,
        difficulty: card.difficulty,
        reps: card.reps,
        lapses: card.lapses,
        state: card.state,
        lastReview: card.lastReview,
        archived: card.archived,
      });
    }

    cardSigMap.set(sig, createdCard);
    cardIdMap.set(card.id, createdCard.id);
    created.flashcards += 1;
  }

  // 7. Exámenes
  const existingExams = await repo.listExams().catch(() => [] as Exam[]);
  const examSigSet = new Set(
    existingExams.map((e) => `${e.title.trim().toLowerCase()}::${e.examDate}`),
  );
  for (const exam of backup.study.exams ?? []) {
    const sig = `${exam.title.trim().toLowerCase()}::${exam.examDate}`;
    if (examSigSet.has(sig)) continue;
    await repo.createExam({
      title: exam.title,
      modality: exam.modality,
      examDate: exam.examDate,
      examTime: exam.examTime,
      subjectIds: exam.subjectIds.map((id) => subjectIdMap.get(id) ?? id),
      noteIds: exam.noteIds.map((id) => noteIdMap.get(id) ?? id),
      tags: exam.tags,
      calendarEventId: exam.calendarEventId,
      notes: exam.notes,
    });
    examSigSet.add(sig);
    created.exams += 1;
  }

  // 8. Economía (cuentas, posiciones, movimientos)
  const existingAccounts = await repo.listAccounts().catch(() => [] as Account[]);
  const accountByName = new Map(existingAccounts.map((a) => [a.name.trim().toLowerCase(), a]));
  const accountIdMap = new Map<string, string>();
  for (const acc of backup.finance?.accounts ?? []) {
    const key = acc.name.trim().toLowerCase();
    const existing = accountByName.get(key);
    if (existing) {
      accountIdMap.set(acc.id, existing.id);
    } else {
      const next = await repo.createAccount({
        name: acc.name,
        type: acc.type,
        balance: acc.balance,
        position: acc.position,
      });
      accountByName.set(key, next);
      accountIdMap.set(acc.id, next.id);
      created.accounts += 1;
    }
  }

  const existingPositions = await repo.listPositions().catch(() => [] as PortfolioPosition[]);
  const positionByTicker = new Map(
    existingPositions.map((p) => [p.ticker.trim().toUpperCase(), p]),
  );
  const positionIdMap = new Map<string, string>();
  for (const pos of backup.finance?.positions ?? []) {
    const key = pos.ticker.trim().toUpperCase();
    const existing = positionByTicker.get(key);
    if (existing) {
      positionIdMap.set(pos.id, existing.id);
    } else {
      const next = await repo.createPosition({
        ticker: pos.ticker,
        name: pos.name,
        category: pos.category,
        shares: pos.shares,
        avgBuyPriceEur: pos.avgBuyPriceEur,
      });
      positionByTicker.set(key, next);
      positionIdMap.set(pos.id, next.id);
      created.positions += 1;
    }
  }

  const existingTxs = await repo.listTransactions().catch(() => [] as Transaction[]);
  const txSigSet = new Set(
    existingTxs.map((t) => `${t.date}::${t.type}::${t.amount}::${t.category}::${t.note}`),
  );
  for (const tx of backup.finance?.transactions ?? []) {
    const sig = `${tx.date}::${tx.type}::${tx.amount}::${tx.category}::${tx.note}`;
    if (txSigSet.has(sig)) continue;
    await repo.createTransaction({
      accountId: tx.accountId ? accountIdMap.get(tx.accountId) ?? null : null,
      type: tx.type,
      amount: tx.amount,
      category: tx.category,
      date: tx.date,
      note: tx.note,
    });
    txSigSet.add(sig);
    created.transactions += 1;
  }

  // 9. Memorias y conversaciones IA
  const existingMemories = await repo.listMemories().catch(() => [] as AIMemory[]);
  const memSigSet = new Set(
    existingMemories.map((m) => `${m.category}::${m.content.trim().toLowerCase()}`),
  );
  for (const mem of backup.ai?.memories ?? []) {
    const sig = `${mem.category}::${mem.content.trim().toLowerCase()}`;
    if (memSigSet.has(sig)) continue;
    await repo.createMemory({
      category: mem.category,
      content: mem.content,
      active: mem.active,
    });
    memSigSet.add(sig);
    created.memories += 1;
  }

  const existingConvs = await repo.listConversations(undefined, 200).catch(() => [] as AIConversation[]);
  const convSigSet = new Set(
    existingConvs.map((c) => `${c.module}::${c.title.trim().toLowerCase()}::${c.createdAt}`),
  );
  for (const entry of backup.ai?.conversations ?? []) {
    const conv = entry?.conversation;
    if (!conv) continue;
    const sig = `${conv.module}::${conv.title.trim().toLowerCase()}::${conv.createdAt}`;
    if (convSigSet.has(sig)) continue;
    const remappedContextId =
      conv.contextId && noteIdMap.has(conv.contextId)
        ? noteIdMap.get(conv.contextId) ?? null
        : conv.contextId ?? null;
    const nextConv = await repo.createConversation({
      module: conv.module,
      contextId: remappedContextId,
      title: conv.title,
      modelId: conv.modelId ?? null,
    });
    for (const msg of entry.messages ?? []) {
      await repo.addMessage({
        conversationId: nextConv.id,
        role: msg.role,
        content: msg.content,
        attachments: msg.attachments ?? [],
        modelUsed: msg.modelUsed ?? null,
      });
    }
    convSigSet.add(sig);
    created.conversations += 1;
  }

  // 10. Preferencias
  const prefs = backup.preferences;
  if (prefs?.briefingPreferences) {
    await repo
      .saveBriefingPreferences({
        enabledCategories: prefs.briefingPreferences.enabledCategories,
        disabledFeedIds: prefs.briefingPreferences.disabledFeedIds,
        customFeeds: prefs.briefingPreferences.customFeeds,
      })
      .catch(() => undefined);
  }
  if (prefs?.notePriorities) {
    const current = loadNotePriorities();
    const merged = { ...current };
    for (const [oldId, prio] of Object.entries(prefs.notePriorities)) {
      merged[noteIdMap.get(oldId) ?? oldId] = prio;
    }
    saveNotePriorities(merged);
  }
  if (prefs?.cardPriorities) {
    const current = loadCardPriorities();
    const merged = { ...current };
    for (const [oldId, prio] of Object.entries(prefs.cardPriorities)) {
      merged[cardIdMap.get(oldId) ?? oldId] = prio;
    }
    saveCardPriorities(merged);
  }
  if (prefs?.energyMode) setStudyEnergyMode(prefs.energyMode);
  if (typeof prefs?.examShield === "boolean") setExamShield(prefs.examShield);
  if (prefs?.dcaPlan) {
    const sanitized = sanitizeDcaPlanValue(prefs.dcaPlan);
    const remappedAlloc: Record<string, number> = {};
    for (const [oldPosId, pct] of Object.entries(sanitized.allocations)) {
      remappedAlloc[positionIdMap.get(oldPosId) ?? oldPosId] = pct;
    }
    saveDcaPlan({
      ...sanitized,
      accountId: sanitized.accountId
        ? accountIdMap.get(sanitized.accountId) ?? sanitized.accountId
        : "",
      allocations: remappedAlloc,
    });
  }
  if (prefs?.academicGrades) {
    const sanitizedGrades = sanitizeGradesState(prefs.academicGrades);
    saveGradesState({
      ...sanitizedGrades,
      subjects: sanitizedGrades.subjects.map((s) => ({
        ...s,
        linkedSubjectId: s.linkedSubjectId
          ? subjectIdMap.get(s.linkedSubjectId) ?? s.linkedSubjectId
          : null,
      })),
    });
  }

  return { created };
}

export async function migrateLocalToSupabase(
  supabaseRepo: Repository,
): Promise<RestoreBackupResult> {
  if (supabaseRepo.kind !== "supabase") {
    throw new Error("Inicia sesión en Supabase antes de migrar tus datos locales.");
  }

  const localRepo = new LocalRepository();
  const [
    subjects,
    folders,
    notes,
    pdfsMeta,
    pdfAnnotations,
    flashcards,
    exams,
    studyStats,
    memories,
    conversations,
    accounts,
    positions,
    transactions,
    briefingPreferences,
  ] = await Promise.all([
    localRepo.listSubjects(),
    localRepo.listAllFolders().catch(() => [] as StudyFolder[]),
    localRepo.listAllNotes(),
    localRepo.listAllPdfs().catch(() => [] as PdfDocument[]),
    localRepo.listAllPdfAnnotations().catch(() => [] as PdfAnnotationsDoc[]),
    localRepo.listFlashcards().catch(() => [] as Flashcard[]),
    localRepo.listExams().catch(() => [] as Exam[]),
    localRepo.getStudyStats().catch(() => null),
    localRepo.listMemories().catch(() => [] as AIMemory[]),
    localRepo.listConversations(undefined, 200).catch(() => [] as AIConversation[]),
    localRepo.listAccounts().catch(() => [] as Account[]),
    localRepo.listPositions().catch(() => [] as PortfolioPosition[]),
    localRepo.listTransactions().catch(() => [] as Transaction[]),
    localRepo.getBriefingPreferences().catch(() => null),
  ]);

  const conversationEntries: BackupConversationEntry[] = await Promise.all(
    conversations.map(async (conversation) => ({
      conversation,
      messages: await localRepo.listMessages(conversation.id).catch(() => [] as AIMessageRecord[]),
    })),
  );

  const payload: FullBackupPayload = {
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    repositoryKind: "local",
    preferences: {
      notePriorities: loadNotePriorities(),
      cardPriorities: loadCardPriorities(),
      energyMode: getStudyEnergyMode(),
      examShield: getExamShield(),
      briefingPreferences,
      dcaPlan: loadDcaPlan(),
      academicGrades: loadGradesState(),
    },
    study: {
      subjects,
      folders,
      notes,
      pdfsMeta,
      pdfAnnotations,
      flashcards,
      exams,
      studyStats,
    },
    ai: {
      memories,
      conversations: conversationEntries,
    },
    finance: {
      accounts,
      positions,
      transactions,
    },
  };

  return importFullBackup(supabaseRepo, payload, { sourceLocalRepo: localRepo });
}

export async function exportStudyMarkdownBundle(
  repo: Repository,
): Promise<{ filename: string; noteCount: number }> {
  const [subjects, folders, notes] = await Promise.all([
    repo.listSubjects(),
    repo.listAllFolders().catch(() => [] as StudyFolder[]),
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

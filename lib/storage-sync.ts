/**
 * Decorador offline-first sobre SupabaseRepository:
 *   - Si una mutación compatible ocurre sin conexión (o falla por error de red),
 *     la encola en IndexedDB (`offline-queue.ts`) y devuelve una respuesta optimista
 *     para que la app siga operativa sin perder datos.
 *   - Cuando vuelve la conexión, vacía la cola contra Supabase en orden.
 */
import { scheduleFSRS } from "./fsrs";
import {
  enqueueOfflineMutation,
  flushOfflineQueue,
  isNetworkOfflineError,
} from "./offline-queue";
import { savePdfAnnotations as saveLocalPdfAnnotations } from "./pdf-annotations";
import type { ParsedFlashcard } from "./remnote-parser";
import type { Repository } from "./storage";
import type { SupabaseRepository } from "./storage-supabase";
import type {
  Account,
  AccountInput,
  AIConversation,
  AIConversationInput,
  AIConversationModule,
  AIConversationPatch,
  AIMemory,
  AIMemoryInput,
  AIMemoryPatch,
  AIMessageInput,
  AIMessageRecord,
  BriefingPreferences,
  BriefingPreferencesInput,
  DailyBriefing,
  DailyBriefingInput,
  Exam,
  ExamInput,
  ExamPatch,
  Flashcard,
  FlashcardInput,
  FlashcardPatch,
  FlashcardRating,
  FlashcardReview,
  Note,
  NoteInput,
  PdfAnnotationsDoc,
  PdfDocument,
  PortfolioPosition,
  PortfolioPositionInput,
  StudyFolder,
  StudyFolderInput,
  StudyStats,
  Subject,
  SubjectInput,
  SyncNoteFlashcardsResult,
  Transaction,
  TransactionInput,
  UserSettingKey,
  UserSettingRecord,
} from "./types";
import { getLocalDateKey, nowIso, uid } from "./utils";

export class OfflineSyncRepository implements Repository {
  readonly kind = "supabase" as const;
  private readonly remote: SupabaseRepository;

  constructor(remote: SupabaseRepository) {
    this.remote = remote;
  }

  getRemote(): SupabaseRepository {
    return this.remote;
  }

  flushPending(): Promise<{ synced: number; remaining: number }> {
    return flushOfflineQueue(this.remote);
  }

  listSubjects(): Promise<Subject[]> {
    return this.remote.listSubjects();
  }
  createSubject(input: SubjectInput): Promise<Subject> {
    return this.remote.createSubject(input);
  }
  updateSubject(id: string, patch: Partial<SubjectInput>): Promise<Subject> {
    return this.remote.updateSubject(id, patch);
  }
  deleteSubject(id: string): Promise<void> {
    return this.remote.deleteSubject(id);
  }

  listFolders(subjectId: string): Promise<StudyFolder[]> {
    return this.remote.listFolders(subjectId);
  }
  listAllFolders(): Promise<StudyFolder[]> {
    return this.remote.listAllFolders();
  }
  createFolder(subjectId: string, input: StudyFolderInput): Promise<StudyFolder> {
    return this.remote.createFolder(subjectId, input);
  }
  updateFolder(id: string, patch: Partial<StudyFolderInput>): Promise<StudyFolder> {
    return this.remote.updateFolder(id, patch);
  }
  deleteFolder(id: string): Promise<void> {
    return this.remote.deleteFolder(id);
  }

  listNotes(subjectId: string): Promise<Note[]> {
    return this.remote.listNotes(subjectId);
  }
  listAllNotes(): Promise<Note[]> {
    return this.remote.listAllNotes();
  }
  getLatestNote(): Promise<Note | null> {
    return this.remote.getLatestNote();
  }
  createNote(subjectId: string, input?: Partial<NoteInput>): Promise<Note> {
    return this.remote.createNote(subjectId, input);
  }

  async updateNote(id: string, patch: Partial<NoteInput>): Promise<Note> {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      await enqueueOfflineMutation({ kind: "updateNote", payload: { id, patch } });
      return {
        id,
        subjectId: "",
        folderId: patch.folderId ?? null,
        title: patch.title ?? "Sin título",
        content: patch.content ?? "",
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
    }
    try {
      return await this.remote.updateNote(id, patch);
    } catch (err) {
      if (!isNetworkOfflineError(err)) throw err;
      await enqueueOfflineMutation({ kind: "updateNote", payload: { id, patch } });
      return {
        id,
        subjectId: "",
        folderId: patch.folderId ?? null,
        title: patch.title ?? "Sin título",
        content: patch.content ?? "",
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
    }
  }

  deleteNote(id: string): Promise<void> {
    return this.remote.deleteNote(id);
  }

  listPdfs(subjectId: string): Promise<PdfDocument[]> {
    return this.remote.listPdfs(subjectId);
  }
  listAllPdfs(): Promise<PdfDocument[]> {
    return this.remote.listAllPdfs();
  }
  uploadPdf(subjectId: string, file: File, folderId?: string | null): Promise<PdfDocument> {
    return this.remote.uploadPdf(subjectId, file, folderId);
  }
  updatePdf(id: string, patch: { name?: string; folderId?: string | null }): Promise<PdfDocument> {
    return this.remote.updatePdf(id, patch);
  }
  getPdfBlob(pdf: PdfDocument): Promise<Blob> {
    return this.remote.getPdfBlob(pdf);
  }
  deletePdf(pdf: PdfDocument): Promise<void> {
    return this.remote.deletePdf(pdf);
  }

  listAccounts(): Promise<Account[]> {
    return this.remote.listAccounts();
  }
  createAccount(input: AccountInput): Promise<Account> {
    return this.remote.createAccount(input);
  }

  async updateAccount(id: string, patch: Partial<AccountInput>): Promise<Account> {
    const optimistic: Account = {
      id,
      name: patch.name ?? "Cuenta",
      type: patch.type ?? "checking",
      balance: patch.balance ?? 0,
      position: patch.position ?? 0,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      await enqueueOfflineMutation({ kind: "updateAccount", payload: { id, patch } });
      return optimistic;
    }
    try {
      return await this.remote.updateAccount(id, patch);
    } catch (err) {
      if (!isNetworkOfflineError(err)) throw err;
      await enqueueOfflineMutation({ kind: "updateAccount", payload: { id, patch } });
      return optimistic;
    }
  }

  deleteAccount(id: string): Promise<void> {
    return this.remote.deleteAccount(id);
  }

  listPositions(): Promise<PortfolioPosition[]> {
    return this.remote.listPositions();
  }
  createPosition(input: PortfolioPositionInput): Promise<PortfolioPosition> {
    return this.remote.createPosition(input);
  }
  updatePosition(
    id: string,
    patch: Partial<PortfolioPositionInput>,
  ): Promise<PortfolioPosition> {
    return this.remote.updatePosition(id, patch);
  }
  deletePosition(id: string): Promise<void> {
    return this.remote.deletePosition(id);
  }

  listTransactions(): Promise<Transaction[]> {
    return this.remote.listTransactions();
  }

  async createTransaction(input: TransactionInput): Promise<Transaction> {
    const optimistic: Transaction = {
      id: uid(),
      accountId: input.accountId ?? null,
      type: input.type,
      amount: Number(input.amount),
      category: input.category,
      date: input.date || getLocalDateKey(),
      note: input.note?.trim() ?? "",
      createdAt: nowIso(),
    };
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      await enqueueOfflineMutation({ kind: "createTransaction", payload: { input } });
      return optimistic;
    }
    try {
      return await this.remote.createTransaction(input);
    } catch (err) {
      if (!isNetworkOfflineError(err)) throw err;
      await enqueueOfflineMutation({ kind: "createTransaction", payload: { input } });
      return optimistic;
    }
  }

  async updateTransaction(id: string, patch: Partial<TransactionInput>): Promise<Transaction> {
    const optimistic: Transaction = {
      id,
      accountId: patch.accountId ?? null,
      type: patch.type ?? "expense",
      amount: Number(patch.amount ?? 0),
      category: patch.category ?? "Otros",
      date: patch.date || getLocalDateKey(),
      note: patch.note ?? "",
      createdAt: nowIso(),
    };
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      await enqueueOfflineMutation({ kind: "updateTransaction", payload: { id, patch } });
      return optimistic;
    }
    try {
      return await this.remote.updateTransaction(id, patch);
    } catch (err) {
      if (!isNetworkOfflineError(err)) throw err;
      await enqueueOfflineMutation({ kind: "updateTransaction", payload: { id, patch } });
      return optimistic;
    }
  }

  deleteTransaction(id: string): Promise<void> {
    return this.remote.deleteTransaction(id);
  }

  getDailyBriefing(date: string): Promise<DailyBriefing | null> {
    return this.remote.getDailyBriefing(date);
  }
  saveDailyBriefing(input: DailyBriefingInput): Promise<DailyBriefing> {
    return this.remote.saveDailyBriefing(input);
  }
  getBriefingPreferences(): Promise<BriefingPreferences> {
    return this.remote.getBriefingPreferences();
  }
  saveBriefingPreferences(input: BriefingPreferencesInput): Promise<BriefingPreferences> {
    return this.remote.saveBriefingPreferences(input);
  }

  listFlashcards(subjectId?: string): Promise<Flashcard[]> {
    return this.remote.listFlashcards(subjectId);
  }
  createFlashcard(input: FlashcardInput): Promise<Flashcard> {
    return this.remote.createFlashcard(input);
  }

  async updateFlashcard(id: string, patch: FlashcardPatch): Promise<Flashcard> {
    const optimistic: Flashcard = {
      id,
      subjectId: patch.subjectId ?? "",
      noteId: null,
      sourceHash: null,
      cardType: patch.cardType ?? "manual",
      front: patch.front ?? "",
      back: patch.back ?? "",
      parentContext: patch.parentContext ?? "",
      tags: patch.tags ?? [],
      priority: patch.priority,
      imageOcclusion: patch.imageOcclusion ?? null,
      archived: patch.archived ?? false,
      dueAt: patch.dueAt ?? nowIso(),
      stability: patch.stability ?? 0,
      difficulty: patch.difficulty ?? 0,
      reps: patch.reps ?? 0,
      lapses: patch.lapses ?? 0,
      state: patch.state ?? "new",
      lastReview: patch.lastReview ?? null,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      await enqueueOfflineMutation({ kind: "updateFlashcard", payload: { id, patch } });
      return optimistic;
    }
    try {
      return await this.remote.updateFlashcard(id, patch);
    } catch (err) {
      if (!isNetworkOfflineError(err)) throw err;
      await enqueueOfflineMutation({ kind: "updateFlashcard", payload: { id, patch } });
      return optimistic;
    }
  }

  deleteFlashcard(id: string): Promise<void> {
    return this.remote.deleteFlashcard(id);
  }
  syncNoteFlashcards(
    noteId: string,
    subjectId: string,
    parsed: ParsedFlashcard[],
  ): Promise<SyncNoteFlashcardsResult> {
    return this.remote.syncNoteFlashcards(noteId, subjectId, parsed);
  }

  async reviewFlashcard(
    id: string,
    rating: FlashcardRating,
    desiredRetention?: number,
  ): Promise<{ card: Flashcard; review: FlashcardReview; stats: StudyStats }> {
    const fallbackResult = () => {
      const now = new Date();
      const scheduled = scheduleFSRS(
        { dueAt: now.toISOString(), stability: 0, difficulty: 0, reps: 0, lapses: 0, state: "new", lastReview: null },
        rating,
        now,
        desiredRetention,
      );
      const card: Flashcard = {
        id,
        subjectId: "",
        noteId: null,
        sourceHash: null,
        cardType: "manual",
        front: "",
        back: "",
        parentContext: "",
        tags: [],
        archived: false,
        ...scheduled.card,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      };
      const review: FlashcardReview = {
        id: uid(),
        flashcardId: id,
        subjectId: "",
        rating,
        prevState: "new",
        nextState: scheduled.card.state,
        intervalDays: scheduled.intervalDays,
        reviewedAt: now.toISOString(),
      };
      const stats: StudyStats = {
        currentStreak: 1,
        longestStreak: 1,
        lastStudyDate: getLocalDateKey(now),
        totalReviews: 1,
        todayReviews: 1,
        todayDate: getLocalDateKey(now),
        updatedAt: now.toISOString(),
      };
      return { card, review, stats };
    };

    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      await enqueueOfflineMutation({
        kind: "reviewFlashcard",
        payload: { id, rating, desiredRetention },
      });
      return fallbackResult();
    }
    try {
      return await this.remote.reviewFlashcard(id, rating, desiredRetention);
    } catch (err) {
      if (!isNetworkOfflineError(err)) throw err;
      await enqueueOfflineMutation({
        kind: "reviewFlashcard",
        payload: { id, rating, desiredRetention },
      });
      return fallbackResult();
    }
  }

  getStudyStats(): Promise<StudyStats> {
    return this.remote.getStudyStats();
  }
  uploadFlashcardImage(subjectId: string, file: File | Blob): Promise<string> {
    return this.remote.uploadFlashcardImage(subjectId, file);
  }
  getFlashcardImageBlob(imageRef: string): Promise<Blob> {
    return this.remote.getFlashcardImageBlob(imageRef);
  }
  listExams(): Promise<Exam[]> {
    return this.remote.listExams();
  }
  createExam(input: ExamInput): Promise<Exam> {
    return this.remote.createExam(input);
  }
  updateExam(id: string, patch: ExamPatch): Promise<Exam> {
    return this.remote.updateExam(id, patch);
  }
  deleteExam(id: string): Promise<void> {
    return this.remote.deleteExam(id);
  }
  listMemories(): Promise<AIMemory[]> {
    return this.remote.listMemories();
  }
  createMemory(input: AIMemoryInput): Promise<AIMemory> {
    return this.remote.createMemory(input);
  }
  updateMemory(id: string, patch: AIMemoryPatch): Promise<AIMemory> {
    return this.remote.updateMemory(id, patch);
  }
  deleteMemory(id: string): Promise<void> {
    return this.remote.deleteMemory(id);
  }
  listConversations(module?: AIConversationModule, limit?: number): Promise<AIConversation[]> {
    return this.remote.listConversations(module, limit);
  }
  createConversation(input: AIConversationInput): Promise<AIConversation> {
    return this.remote.createConversation(input);
  }
  updateConversation(id: string, patch: AIConversationPatch): Promise<AIConversation> {
    return this.remote.updateConversation(id, patch);
  }
  deleteConversation(id: string): Promise<void> {
    return this.remote.deleteConversation(id);
  }
  listMessages(conversationId: string): Promise<AIMessageRecord[]> {
    return this.remote.listMessages(conversationId);
  }
  addMessage(input: AIMessageInput): Promise<AIMessageRecord> {
    return this.remote.addMessage(input);
  }
  uploadChatAttachment(
    file: File | Blob,
    fileName: string,
    conversationId?: string | null,
  ): Promise<{ storagePath: string; mimeType: string; size: number }> {
    return this.remote.uploadChatAttachment(file, fileName, conversationId);
  }
  getChatAttachmentUrl(storagePath: string): Promise<string> {
    return this.remote.getChatAttachmentUrl(storagePath);
  }

  getPdfAnnotations(pdfId: string): Promise<PdfAnnotationsDoc | null> {
    return this.remote.getPdfAnnotations(pdfId);
  }
  listAllPdfAnnotations(): Promise<PdfAnnotationsDoc[]> {
    return this.remote.listAllPdfAnnotations();
  }
  async savePdfAnnotations(pdfId: string, doc: PdfAnnotationsDoc): Promise<PdfAnnotationsDoc> {
    const normalized: PdfAnnotationsDoc = {
      pdfId,
      pages: doc.pages ?? {},
      updatedAt: doc.updatedAt || nowIso(),
    };
    await saveLocalPdfAnnotations(normalized);
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      await enqueueOfflineMutation({
        kind: "savePdfAnnotations",
        payload: { pdfId, doc: normalized },
      });
      return normalized;
    }
    try {
      return await this.remote.savePdfAnnotations(pdfId, normalized);
    } catch (err) {
      if (!isNetworkOfflineError(err)) throw err;
      await enqueueOfflineMutation({
        kind: "savePdfAnnotations",
        payload: { pdfId, doc: normalized },
      });
      return normalized;
    }
  }
  deletePdfAnnotations(pdfId: string): Promise<void> {
    return this.remote.deletePdfAnnotations(pdfId);
  }

  getUserSetting<T = unknown>(key: UserSettingKey): Promise<UserSettingRecord<T> | null> {
    return this.remote.getUserSetting<T>(key);
  }
  async setUserSetting<T = unknown>(
    key: UserSettingKey,
    value: T,
  ): Promise<UserSettingRecord<T>> {
    const optimistic: UserSettingRecord<T> = {
      key,
      value,
      updatedAt: nowIso(),
    };
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      await enqueueOfflineMutation({ kind: "setUserSetting", payload: { key, value } });
      return optimistic;
    }
    try {
      return await this.remote.setUserSetting<T>(key, value);
    } catch (err) {
      if (!isNetworkOfflineError(err)) throw err;
      await enqueueOfflineMutation({ kind: "setUserSetting", payload: { key, value } });
      return optimistic;
    }
  }
  listUserSettings(): Promise<UserSettingRecord[]> {
    return this.remote.listUserSettings();
  }
}

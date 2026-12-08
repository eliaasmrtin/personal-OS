/**
 * Capa de repositorio de Personal OS.
 *
 * La UI solo conoce la interfaz `Repository`. `getRepository()` elige automáticamente:
 *   - SupabaseRepository  → si existen NEXT_PUBLIC_SUPABASE_URL y NEXT_PUBLIC_SUPABASE_ANON_KEY
 *   - LocalRepository     → IndexedDB en el navegador (fallback, funciona sin configurar nada)
 */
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
import type { ParsedFlashcard } from "./remnote-parser";

export type RepositoryKind = "local" | "supabase";

export interface Repository {
  readonly kind: RepositoryKind;

  // Asignaturas
  listSubjects(): Promise<Subject[]>;
  createSubject(input: SubjectInput): Promise<Subject>;
  updateSubject(id: string, patch: Partial<SubjectInput>): Promise<Subject>;
  /** Elimina la asignatura junto con sus apuntes y PDFs. */
  deleteSubject(id: string): Promise<void>;

  // Carpetas dentro de asignaturas
  listFolders(subjectId: string): Promise<StudyFolder[]>;
  listAllFolders(): Promise<StudyFolder[]>;
  createFolder(subjectId: string, input: StudyFolderInput): Promise<StudyFolder>;
  updateFolder(id: string, patch: Partial<StudyFolderInput>): Promise<StudyFolder>;
  deleteFolder(id: string): Promise<void>;

  // Apuntes
  listNotes(subjectId: string): Promise<Note[]>;
  listAllNotes(): Promise<Note[]>;
  getLatestNote(): Promise<Note | null>;
  createNote(subjectId: string, input?: Partial<NoteInput>): Promise<Note>;
  updateNote(id: string, patch: Partial<NoteInput>): Promise<Note>;
  deleteNote(id: string): Promise<void>;

  // PDFs
  listPdfs(subjectId: string): Promise<PdfDocument[]>;
  listAllPdfs(): Promise<PdfDocument[]>;
  uploadPdf(subjectId: string, file: File, folderId?: string | null): Promise<PdfDocument>;
  updatePdf(id: string, patch: { name?: string; folderId?: string | null }): Promise<PdfDocument>;
  getPdfBlob(pdf: PdfDocument): Promise<Blob>;
  deletePdf(pdf: PdfDocument): Promise<void>;

  // Economía · Cuentas
  listAccounts(): Promise<Account[]>;
  createAccount(input: AccountInput): Promise<Account>;
  updateAccount(id: string, patch: Partial<AccountInput>): Promise<Account>;
  deleteAccount(id: string): Promise<void>;

  // Economía · Cartera de inversión
  listPositions(): Promise<PortfolioPosition[]>;
  createPosition(input: PortfolioPositionInput): Promise<PortfolioPosition>;
  updatePosition(id: string, patch: Partial<PortfolioPositionInput>): Promise<PortfolioPosition>;
  deletePosition(id: string): Promise<void>;

  // Economía · Movimientos
  listTransactions(): Promise<Transaction[]>;
  createTransaction(input: TransactionInput): Promise<Transaction>;
  updateTransaction(id: string, patch: Partial<TransactionInput>): Promise<Transaction>;
  deleteTransaction(id: string): Promise<void>;

  // Morning Briefing
  getDailyBriefing(date: string): Promise<DailyBriefing | null>;
  saveDailyBriefing(input: DailyBriefingInput): Promise<DailyBriefing>;
  getBriefingPreferences(): Promise<BriefingPreferences>;
  saveBriefingPreferences(input: BriefingPreferencesInput): Promise<BriefingPreferences>;

  // Fase 5A · Flashcards RemNote + FSRS
  listFlashcards(subjectId?: string): Promise<Flashcard[]>;
  createFlashcard(input: FlashcardInput): Promise<Flashcard>;
  updateFlashcard(id: string, patch: FlashcardPatch): Promise<Flashcard>;
  deleteFlashcard(id: string): Promise<void>;
  syncNoteFlashcards(
    noteId: string,
    subjectId: string,
    parsed: ParsedFlashcard[],
  ): Promise<SyncNoteFlashcardsResult>;
  reviewFlashcard(
    id: string,
    rating: FlashcardRating,
    desiredRetention?: number,
  ): Promise<{ card: Flashcard; review: FlashcardReview; stats: StudyStats }>;
  getStudyStats(): Promise<StudyStats>;

  // Fase 5B · Imágenes de Oclusión y Exámenes (Clases y PAU)
  uploadFlashcardImage(subjectId: string, file: File | Blob): Promise<string>;
  getFlashcardImageBlob(imageRef: string): Promise<Blob>;
  listExams(): Promise<Exam[]>;
  createExam(input: ExamInput): Promise<Exam>;
  updateExam(id: string, patch: ExamPatch): Promise<Exam>;
  deleteExam(id: string): Promise<void>;

  // Memoria persistente de IA
  listMemories(): Promise<AIMemory[]>;
  createMemory(input: AIMemoryInput): Promise<AIMemory>;
  updateMemory(id: string, patch: AIMemoryPatch): Promise<AIMemory>;
  deleteMemory(id: string): Promise<void>;

  // Fase 6B · Historial de chats persistente y adjuntos
  listConversations(module?: AIConversationModule, limit?: number): Promise<AIConversation[]>;
  createConversation(input: AIConversationInput): Promise<AIConversation>;
  updateConversation(id: string, patch: AIConversationPatch): Promise<AIConversation>;
  deleteConversation(id: string): Promise<void>;
  listMessages(conversationId: string): Promise<AIMessageRecord[]>;
  addMessage(input: AIMessageInput): Promise<AIMessageRecord>;
  uploadChatAttachment(
    file: File | Blob,
    fileName: string,
    conversationId?: string | null,
  ): Promise<{ storagePath: string; mimeType: string; size: number }>;
  getChatAttachmentUrl(storagePath: string): Promise<string>;

  // Fase 7 · Anotaciones PDF sincronizadas y preferencias entre dispositivos
  getPdfAnnotations(pdfId: string): Promise<PdfAnnotationsDoc | null>;
  listAllPdfAnnotations(): Promise<PdfAnnotationsDoc[]>;
  savePdfAnnotations(pdfId: string, doc: PdfAnnotationsDoc): Promise<PdfAnnotationsDoc>;
  deletePdfAnnotations(pdfId: string): Promise<void>;
  getUserSetting<T = unknown>(key: UserSettingKey): Promise<UserSettingRecord<T> | null>;
  setUserSetting<T = unknown>(key: UserSettingKey, value: T): Promise<UserSettingRecord<T>>;
  listUserSettings(): Promise<UserSettingRecord[]>;
}

export const MAX_PDF_BYTES = 50 * 1024 * 1024;
/** Límite seguro de PDF sin codificar (~4,0 MB en base64) bajo el tope de 4,5 MB en funciones Vercel. */
export const MAX_AI_PDF_BYTES = 3 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
export const MAX_CHAT_ATTACHMENT_BYTES = 25 * 1024 * 1024;
export const STORAGE_OFFLOAD_THRESHOLD_BYTES = Math.floor(2.5 * 1024 * 1024);

export function isSupabaseConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
}

let instance: Promise<Repository> | null = null;

/** Devuelve (y memoriza) el repositorio activo. Solo debe llamarse en el cliente. */
export function getRepository(): Promise<Repository> {
  if (!instance) {
    instance = isSupabaseConfigured()
      ? Promise.all([import("./storage-supabase"), import("./storage-sync")]).then(
          ([supa, sync]) => new sync.OfflineSyncRepository(new supa.SupabaseRepository()),
        )
      : import("./storage-local").then((m) => new m.LocalRepository());
  }
  return instance;
}

export function assertPdf(file: File): void {
  const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
  if (!isPdf) throw new Error(`"${file.name}" no es un PDF.`);
  if (file.size > MAX_PDF_BYTES) throw new Error(`"${file.name}" supera el límite de 50 MB.`);
}

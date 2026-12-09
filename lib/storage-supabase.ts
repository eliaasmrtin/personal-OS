/**
 * Repositorio Supabase: Postgres (tablas subjects / notes / pdf_documents) + Storage (bucket "pdfs").
 * Requiere sesión iniciada (RLS por auth.uid()). Ver supabase/schema.sql.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_BRIEFING_PREFERENCES } from "./briefing-catalog";
import { createInitialFSRS, scheduleFSRS } from "./fsrs";
import {
  deletePdfAnnotations as deleteLocalPdfAnnotations,
  listAllLocalPdfAnnotations,
  loadPdfAnnotations as loadLocalPdfAnnotations,
  mergePdfAnnotationsDocs,
  savePdfAnnotations as saveLocalPdfAnnotations,
} from "./pdf-annotations";
import type { ParsedFlashcard } from "./remnote-parser";
import { assertPdf, MAX_CHAT_ATTACHMENT_BYTES, type Repository } from "./storage";
import { getSupabase } from "./supabase-client";
import type {
  Account,
  AccountInput,
  AccountType,
  AIConversation,
  AIConversationInput,
  AIConversationModule,
  AIConversationPatch,
  AIMemory,
  AIMemoryCategory,
  AIMemoryInput,
  AIMemoryPatch,
  AIMessageInput,
  AIMessageRecord,
  AssetCategory,
  BriefingCategory,
  BriefingFeedSource,
  BriefingNewsItem,
  BriefingPreferences,
  BriefingPreferencesInput,
  ChatAttachmentMeta,
  ChatRole,
  DailyBriefing,
  DailyBriefingInput,
  Exam,
  ExamInput,
  ExamModality,
  ExamPatch,
  Flashcard,
  FlashcardInput,
  FlashcardPatch,
  FlashcardRating,
  FlashcardReview,
  FlashcardState,
  FlashcardType,
  ImageOcclusionData,
  Note,
  NoteInput,
  PdfAnnotation,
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
  TransactionCategory,
  TransactionInput,
  TransactionType,
  UserSettingKey,
  UserSettingRecord,
} from "./types";
import { getLocalDateKey, nowIso, uid } from "./utils";

const BUCKET = "pdfs";
const IMAGES_BUCKET = "flashcard-images";
const AI_ATTACHMENTS_BUCKET = "ai-attachments";
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;

interface SubjectRow {
  id: string;
  name: string;
  color: string;
  icon: string;
  position: number;
  created_at: string;
  updated_at: string;
}
interface StudyFolderRow {
  id: string;
  subject_id: string;
  parent_id: string | null;
  name: string;
  position: number;
  created_at: string;
  updated_at: string;
}
interface NoteRow {
  id: string;
  subject_id: string;
  folder_id: string | null;
  title: string;
  content: string;
  created_at: string;
  updated_at: string;
}
interface PdfRow {
  id: string;
  subject_id: string;
  folder_id: string | null;
  name: string;
  size: number;
  storage_path: string;
  created_at: string;
}
interface AccountRow {
  id: string;
  name: string;
  type: AccountType;
  balance: number | string;
  position: number;
  created_at: string;
  updated_at: string;
}
interface PositionRow {
  id: string;
  ticker: string;
  name: string;
  category: AssetCategory;
  shares: number | string;
  avg_buy_price: number | string;
  created_at: string;
  updated_at: string;
}
interface TransactionRow {
  id: string;
  account_id: string | null;
  type: TransactionType;
  amount: number | string;
  category: TransactionCategory;
  date: string;
  note: string;
  created_at: string;
}
interface DailyBriefingRow {
  id: string;
  briefing_date: string;
  executive_summary: string;
  items: BriefingNewsItem[];
  ai_generated: boolean;
  model: string | null;
  notice: string | null;
  sources_used: number;
  created_at: string;
  updated_at: string;
}
interface BriefingPreferencesRow {
  user_id: string;
  enabled_categories: BriefingCategory[];
  disabled_feed_ids: string[];
  custom_feeds: BriefingFeedSource[];
  updated_at: string;
}
interface FlashcardRow {
  id: string;
  subject_id: string;
  note_id: string | null;
  source_hash: string | null;
  card_type: FlashcardType;
  front: string;
  back: string;
  parent_context: string;
  tags: string[];
  image_occlusion: ImageOcclusionData | null;
  archived: boolean;
  due_at: string;
  stability: number | string;
  difficulty: number | string;
  reps: number;
  lapses: number;
  state: FlashcardState;
  last_review: string | null;
  created_at: string;
  updated_at: string;
}
interface ExamRow {
  id: string;
  title: string;
  modality: ExamModality;
  exam_date: string;
  exam_time: string | null;
  subject_ids: string[];
  note_ids: string[];
  tags: string[];
  calendar_event_id: string | null;
  notes: string;
  created_at: string;
  updated_at: string;
}
interface FlashcardReviewRow {
  id: string;
  flashcard_id: string | null;
  subject_id: string;
  rating: FlashcardRating;
  prev_state: FlashcardState;
  next_state: FlashcardState;
  interval_days: number | string;
  reviewed_at: string;
}
interface StudyStatsRow {
  user_id: string;
  current_streak: number;
  longest_streak: number;
  last_study_date: string | null;
  total_reviews: number;
  today_reviews: number;
  today_date: string | null;
  updated_at: string;
}
interface AIMemoryRow {
  id: string;
  category: AIMemoryCategory;
  content: string;
  active: boolean;
  created_at: string;
  updated_at: string;
}
interface AIConversationRow {
  id: string;
  module: AIConversationModule;
  context_id: string | null;
  title: string;
  model_id: string | null;
  created_at: string;
  updated_at: string;
}
interface AIMessageRow {
  id: string;
  conversation_id: string;
  role: ChatRole;
  content: string;
  attachments: ChatAttachmentMeta[] | null;
  model_used: string | null;
  created_at: string;
}

const toSubject = (r: SubjectRow): Subject => ({
  id: r.id,
  name: r.name,
  color: r.color,
  icon: r.icon,
  position: r.position,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});
const toFolder = (r: StudyFolderRow): StudyFolder => ({
  id: r.id,
  subjectId: r.subject_id,
  parentId: r.parent_id ?? null,
  name: r.name,
  position: Number(r.position) || 0,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});
const toNote = (r: NoteRow): Note => ({
  id: r.id,
  subjectId: r.subject_id,
  folderId: r.folder_id ?? null,
  title: r.title,
  content: r.content,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});
const toPdf = (r: PdfRow): PdfDocument => ({
  id: r.id,
  subjectId: r.subject_id,
  folderId: r.folder_id ?? null,
  name: r.name,
  size: Number(r.size),
  storagePath: r.storage_path,
  createdAt: r.created_at,
});
const toAccount = (r: AccountRow): Account => ({
  id: r.id,
  name: r.name,
  type: r.type,
  balance: Number(r.balance),
  position: r.position,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});
const toPosition = (r: PositionRow): PortfolioPosition => ({
  id: r.id,
  ticker: r.ticker,
  name: r.name,
  category: r.category,
  shares: Number(r.shares),
  avgBuyPriceEur: Number(r.avg_buy_price),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});
const toTransaction = (r: TransactionRow): Transaction => ({
  id: r.id,
  accountId: r.account_id,
  type: r.type,
  amount: Number(r.amount),
  category: r.category,
  date: r.date,
  note: r.note,
  createdAt: r.created_at,
});
const toDailyBriefing = (r: DailyBriefingRow): DailyBriefing => ({
  id: r.id,
  date: r.briefing_date,
  executiveSummary: r.executive_summary,
  items: Array.isArray(r.items) ? r.items : [],
  aiGenerated: Boolean(r.ai_generated),
  model: r.model ?? undefined,
  notice: r.notice ?? undefined,
  sourcesUsed: Number(r.sources_used) || 0,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});
const toBriefingPreferences = (r: BriefingPreferencesRow): BriefingPreferences => ({
  enabledCategories:
    Array.isArray(r.enabled_categories) && r.enabled_categories.length > 0
      ? r.enabled_categories
      : [...DEFAULT_BRIEFING_PREFERENCES.enabledCategories],
  disabledFeedIds: Array.isArray(r.disabled_feed_ids) ? r.disabled_feed_ids : [],
  customFeeds: Array.isArray(r.custom_feeds) ? r.custom_feeds : [],
  updatedAt: r.updated_at,
});
const toFlashcard = (r: FlashcardRow): Flashcard => ({
  id: r.id,
  subjectId: r.subject_id,
  noteId: r.note_id,
  sourceHash: r.source_hash,
  cardType: r.card_type,
  front: r.front,
  back: r.back,
  parentContext: r.parent_context ?? "",
  tags: Array.isArray(r.tags) ? r.tags : [],
  imageOcclusion: r.image_occlusion ?? null,
  archived: Boolean(r.archived),
  dueAt: r.due_at,
  stability: Number(r.stability) || 0,
  difficulty: Number(r.difficulty) || 0,
  reps: Number(r.reps) || 0,
  lapses: Number(r.lapses) || 0,
  state: r.state,
  lastReview: r.last_review,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});
const toExam = (r: ExamRow): Exam => ({
  id: r.id,
  title: r.title,
  modality: r.modality,
  examDate: r.exam_date,
  examTime: r.exam_time,
  subjectIds: Array.isArray(r.subject_ids) ? r.subject_ids : [],
  noteIds: Array.isArray(r.note_ids) ? r.note_ids : [],
  tags: Array.isArray(r.tags) ? r.tags : [],
  calendarEventId: r.calendar_event_id,
  notes: r.notes ?? "",
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});
const toFlashcardReview = (r: FlashcardReviewRow): FlashcardReview => ({
  id: r.id,
  flashcardId: r.flashcard_id,
  subjectId: r.subject_id,
  rating: r.rating,
  prevState: r.prev_state,
  nextState: r.next_state,
  intervalDays: Number(r.interval_days) || 0,
  reviewedAt: r.reviewed_at,
});
const toStudyStats = (r: StudyStatsRow): StudyStats => ({
  currentStreak: Number(r.current_streak) || 0,
  longestStreak: Number(r.longest_streak) || 0,
  lastStudyDate: r.last_study_date,
  totalReviews: Number(r.total_reviews) || 0,
  todayReviews: Number(r.today_reviews) || 0,
  todayDate: r.today_date,
  updatedAt: r.updated_at,
});
const toAIConversation = (r: AIConversationRow): AIConversation => ({
  id: r.id,
  module: r.module,
  contextId: r.context_id ?? null,
  title: r.title,
  modelId: r.model_id ?? null,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});
const toAIMessageRecord = (r: AIMessageRow): AIMessageRecord => ({
  id: r.id,
  conversationId: r.conversation_id,
  role: r.role,
  content: r.content,
  attachments: Array.isArray(r.attachments) ? r.attachments : [],
  modelUsed: r.model_used ?? null,
  createdAt: r.created_at,
});

function check<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

function isMissingTableError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === "PGRST205" || error.code === "42P01") return true;
  const msg = error.message || "";
  return /could not find the table|relation .* does not exist|schema cache/i.test(msg);
}

function isUserSettingConstraintError(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  if (error.code === "23514") return true;
  return /user_settings_key_check|violates check constraint/i.test(error.message || "");
}

interface PdfAnnotationsRow {
  pdf_id: string;
  pages: Record<string, PdfAnnotation[]> | null;
  updated_at: string;
}

interface UserSettingRow {
  key: UserSettingKey;
  value: unknown;
  updated_at: string;
}

export class SupabaseRepository implements Repository {
  readonly kind = "supabase" as const;
  private sb: SupabaseClient;

  constructor() {
    const sb = getSupabase();
    if (!sb) throw new Error("Supabase no está configurado");
    this.sb = sb;
  }

  private async userId(): Promise<string> {
    const { data } = await this.sb.auth.getSession();
    const id = data.session?.user.id;
    if (!id) throw new Error("Inicia sesión para acceder a tus datos.");
    return id;
  }

  // --- Asignaturas -----------------------------------------------------------

  async listSubjects(): Promise<Subject[]> {
    const rows = check<SubjectRow[]>(
      await this.sb.from("subjects").select("*").order("position").order("created_at"),
    );
    return rows.map(toSubject);
  }

  async createSubject(input: SubjectInput): Promise<Subject> {
    const existing = await this.listSubjects();
    const row = check<SubjectRow>(
      await this.sb
        .from("subjects")
        .insert({
          user_id: await this.userId(),
          name: input.name.trim() || "Nueva asignatura",
          color: input.color,
          icon: input.icon,
          position: input.position ?? (existing.at(-1)?.position ?? -1) + 1,
        })
        .select()
        .single(),
    );
    return toSubject(row);
  }

  async updateSubject(id: string, patch: Partial<SubjectInput>): Promise<Subject> {
    const row = check<SubjectRow>(
      await this.sb.from("subjects").update(patch).eq("id", id).select().single(),
    );
    return toSubject(row);
  }

  async deleteSubject(id: string): Promise<void> {
    // Los apuntes y metadatos de PDF caen en cascada; los binarios hay que borrarlos de Storage.
    const pdfs = await this.listPdfs(id);
    if (pdfs.length) await this.sb.storage.from(BUCKET).remove(pdfs.map((p) => p.storagePath));
    check(await this.sb.from("subjects").delete().eq("id", id));
  }

  // --- Carpetas dentro de asignaturas ----------------------------------------

  async listFolders(subjectId: string): Promise<StudyFolder[]> {
    const rows = check<StudyFolderRow[]>(
      await this.sb
        .from("study_folders")
        .select("*")
        .eq("subject_id", subjectId)
        .order("position")
        .order("name"),
    );
    return rows.map(toFolder);
  }

  async listAllFolders(): Promise<StudyFolder[]> {
    const rows = check<StudyFolderRow[]>(
      await this.sb.from("study_folders").select("*").order("position").order("name"),
    );
    return rows.map(toFolder);
  }

  async createFolder(subjectId: string, input: StudyFolderInput): Promise<StudyFolder> {
    const existing = await this.listFolders(subjectId);
    const row = check<StudyFolderRow>(
      await this.sb
        .from("study_folders")
        .insert({
          user_id: await this.userId(),
          subject_id: subjectId,
          parent_id: input.parentId ?? null,
          name: input.name.trim() || "Nueva carpeta",
          position: input.position ?? (existing.at(-1)?.position ?? -1) + 1,
        })
        .select()
        .single(),
    );
    return toFolder(row);
  }

  async updateFolder(id: string, patch: Partial<StudyFolderInput>): Promise<StudyFolder> {
    const payload: Record<string, unknown> = {};
    if (patch.name !== undefined) payload.name = patch.name.trim() || "Carpeta";
    if (patch.parentId !== undefined) payload.parent_id = patch.parentId;
    if (patch.position !== undefined) payload.position = patch.position;
    const row = check<StudyFolderRow>(
      await this.sb.from("study_folders").update(payload).eq("id", id).select().single(),
    );
    return toFolder(row);
  }

  async deleteFolder(id: string): Promise<void> {
    check(await this.sb.from("study_folders").delete().eq("id", id));
  }

  // --- Apuntes ---------------------------------------------------------------

  async listNotes(subjectId: string): Promise<Note[]> {
    const rows = check<NoteRow[]>(
      await this.sb
        .from("notes")
        .select("*")
        .eq("subject_id", subjectId)
        .order("updated_at", { ascending: false }),
    );
    return rows.map(toNote);
  }

  async listAllNotes(): Promise<Note[]> {
    const rows = check<NoteRow[]>(
      await this.sb.from("notes").select("*").order("updated_at", { ascending: false }),
    );
    return rows.map(toNote);
  }

  async getLatestNote(): Promise<Note | null> {
    const rows = check<NoteRow[]>(
      await this.sb
        .from("notes")
        .select("*")
        .order("updated_at", { ascending: false })
        .limit(1),
    );
    return rows[0] ? toNote(rows[0]) : null;
  }

  async createNote(subjectId: string, input?: Partial<NoteInput>): Promise<Note> {
    const row = check<NoteRow>(
      await this.sb
        .from("notes")
        .insert({
          user_id: await this.userId(),
          subject_id: subjectId,
          folder_id: input?.folderId ?? null,
          title: input?.title ?? "Sin título",
          content: input?.content ?? "",
        })
        .select()
        .single(),
    );
    return toNote(row);
  }

  async updateNote(id: string, patch: Partial<NoteInput>): Promise<Note> {
    const payload: Record<string, unknown> = {};
    if (patch.title !== undefined) payload.title = patch.title;
    if (patch.content !== undefined) payload.content = patch.content;
    if (patch.folderId !== undefined) payload.folder_id = patch.folderId;
    const row = check<NoteRow>(
      await this.sb.from("notes").update(payload).eq("id", id).select().single(),
    );
    return toNote(row);
  }

  async deleteNote(id: string): Promise<void> {
    check(await this.sb.from("notes").delete().eq("id", id));
  }

  // --- PDFs ------------------------------------------------------------------

  async listPdfs(subjectId: string): Promise<PdfDocument[]> {
    const rows = check<PdfRow[]>(
      await this.sb
        .from("pdf_documents")
        .select("*")
        .eq("subject_id", subjectId)
        .order("created_at", { ascending: false }),
    );
    return rows.map(toPdf);
  }

  async listAllPdfs(): Promise<PdfDocument[]> {
    const rows = check<PdfRow[]>(
      await this.sb
        .from("pdf_documents")
        .select("*")
        .order("created_at", { ascending: false }),
    );
    return rows.map(toPdf);
  }

  async uploadPdf(subjectId: string, file: File, folderId?: string | null): Promise<PdfDocument> {
    assertPdf(file);
    const userId = await this.userId();
    const id = uid();
    const path = `${userId}/${subjectId}/${id}.pdf`;
    const up = await this.sb.storage
      .from(BUCKET)
      .upload(path, file, { contentType: "application/pdf", upsert: false });
    if (up.error) throw new Error(up.error.message);
    const row = check<PdfRow>(
      await this.sb
        .from("pdf_documents")
        .insert({
          id,
          user_id: userId,
          subject_id: subjectId,
          folder_id: folderId ?? null,
          name: file.name,
          size: file.size,
          storage_path: path,
        })
        .select()
        .single(),
    );
    return toPdf(row);
  }

  async updatePdf(
    id: string,
    patch: { name?: string; folderId?: string | null },
  ): Promise<PdfDocument> {
    const payload: Record<string, unknown> = {};
    if (patch.name !== undefined) payload.name = patch.name;
    if (patch.folderId !== undefined) payload.folder_id = patch.folderId;
    const row = check<PdfRow>(
      await this.sb.from("pdf_documents").update(payload).eq("id", id).select().single(),
    );
    return toPdf(row);
  }

  async getPdfBlob(pdf: PdfDocument): Promise<Blob> {
    const { data, error } = await this.sb.storage.from(BUCKET).download(pdf.storagePath);
    if (error || !data) throw new Error(error?.message ?? "No se pudo descargar el PDF");
    return data.type === "application/pdf" ? data : new Blob([data], { type: "application/pdf" });
  }

  async deletePdf(pdf: PdfDocument): Promise<void> {
    await this.sb.storage.from(BUCKET).remove([pdf.storagePath]);
    check(await this.sb.from("pdf_documents").delete().eq("id", pdf.id));
  }

  // --- Economía · Cuentas ----------------------------------------------------

  async listAccounts(): Promise<Account[]> {
    const rows = check<AccountRow[]>(
      await this.sb.from("accounts").select("*").order("position").order("created_at"),
    );
    return rows.map(toAccount);
  }

  async createAccount(input: AccountInput): Promise<Account> {
    const existing = await this.listAccounts();
    const row = check<AccountRow>(
      await this.sb
        .from("accounts")
        .insert({
          user_id: await this.userId(),
          name: input.name.trim() || "Cuenta",
          type: input.type,
          balance: Number(input.balance) || 0,
          position: input.position ?? (existing.at(-1)?.position ?? -1) + 1,
        })
        .select()
        .single(),
    );
    return toAccount(row);
  }

  async updateAccount(id: string, patch: Partial<AccountInput>): Promise<Account> {
    const row = check<AccountRow>(
      await this.sb.from("accounts").update(patch).eq("id", id).select().single(),
    );
    return toAccount(row);
  }

  async deleteAccount(id: string): Promise<void> {
    check(await this.sb.from("accounts").delete().eq("id", id));
  }

  // --- Economía · Cartera de inversión ---------------------------------------

  async listPositions(): Promise<PortfolioPosition[]> {
    const rows = check<PositionRow[]>(
      await this.sb.from("portfolio_positions").select("*").order("created_at"),
    );
    return rows.map(toPosition);
  }

  async createPosition(input: PortfolioPositionInput): Promise<PortfolioPosition> {
    const row = check<PositionRow>(
      await this.sb
        .from("portfolio_positions")
        .insert({
          user_id: await this.userId(),
          ticker: input.ticker.trim().toUpperCase(),
          name: input.name.trim() || input.ticker.trim().toUpperCase(),
          category: input.category,
          shares: Number(input.shares) || 0,
          avg_buy_price: Number(input.avgBuyPriceEur) || 0,
        })
        .select()
        .single(),
    );
    return toPosition(row);
  }

  async updatePosition(
    id: string,
    patch: Partial<PortfolioPositionInput>,
  ): Promise<PortfolioPosition> {
    const payload: Record<string, unknown> = {};
    if (patch.ticker !== undefined) payload.ticker = patch.ticker.trim().toUpperCase();
    if (patch.name !== undefined) payload.name = patch.name.trim();
    if (patch.category !== undefined) payload.category = patch.category;
    if (patch.shares !== undefined) payload.shares = Number(patch.shares);
    if (patch.avgBuyPriceEur !== undefined) payload.avg_buy_price = Number(patch.avgBuyPriceEur);

    const row = check<PositionRow>(
      await this.sb.from("portfolio_positions").update(payload).eq("id", id).select().single(),
    );
    return toPosition(row);
  }

  async deletePosition(id: string): Promise<void> {
    check(await this.sb.from("portfolio_positions").delete().eq("id", id));
  }

  // --- Economía · Movimientos ------------------------------------------------

  async listTransactions(): Promise<Transaction[]> {
    const rows = check<TransactionRow[]>(
      await this.sb
        .from("transactions")
        .select("*")
        .order("date", { ascending: false })
        .order("created_at", { ascending: false }),
    );
    return rows.map(toTransaction);
  }

  async createTransaction(input: TransactionInput): Promise<Transaction> {
    const row = check<TransactionRow>(
      await this.sb
        .from("transactions")
        .insert({
          user_id: await this.userId(),
          account_id: input.accountId || null,
          type: input.type,
          amount: Math.max(0, Number(input.amount) || 0),
          category: input.category,
          date: input.date,
          note: input.note.trim(),
        })
        .select()
        .single(),
    );
    return toTransaction(row);
  }

  async updateTransaction(id: string, patch: Partial<TransactionInput>): Promise<Transaction> {
    const payload: Record<string, unknown> = {};
    if (patch.accountId !== undefined) payload.account_id = patch.accountId || null;
    if (patch.type !== undefined) payload.type = patch.type;
    if (patch.amount !== undefined) payload.amount = Math.max(0, Number(patch.amount));
    if (patch.category !== undefined) payload.category = patch.category;
    if (patch.date !== undefined) payload.date = patch.date;
    if (patch.note !== undefined) payload.note = patch.note.trim();

    const row = check<TransactionRow>(
      await this.sb.from("transactions").update(payload).eq("id", id).select().single(),
    );
    return toTransaction(row);
  }

  async deleteTransaction(id: string): Promise<void> {
    check(await this.sb.from("transactions").delete().eq("id", id));
  }

  // --- Morning Briefing ------------------------------------------------------

  async getDailyBriefing(date: string): Promise<DailyBriefing | null> {
    const row = check<DailyBriefingRow | null>(
      await this.sb
        .from("daily_briefings")
        .select("*")
        .eq("briefing_date", date)
        .maybeSingle(),
    );
    return row ? toDailyBriefing(row) : null;
  }

  async saveDailyBriefing(input: DailyBriefingInput): Promise<DailyBriefing> {
    const row = check<DailyBriefingRow>(
      await this.sb
        .from("daily_briefings")
        .upsert(
          {
            user_id: await this.userId(),
            briefing_date: input.date,
            executive_summary: input.executiveSummary,
            items: input.items,
            ai_generated: input.aiGenerated,
            model: input.model ?? null,
            notice: input.notice ?? null,
            sources_used: input.sourcesUsed,
          },
          { onConflict: "user_id,briefing_date" },
        )
        .select()
        .single(),
    );
    return toDailyBriefing(row);
  }

  async getBriefingPreferences(): Promise<BriefingPreferences> {
    const row = check<BriefingPreferencesRow | null>(
      await this.sb.from("briefing_preferences").select("*").maybeSingle(),
    );
    return row ? toBriefingPreferences(row) : { ...DEFAULT_BRIEFING_PREFERENCES };
  }

  async saveBriefingPreferences(
    input: BriefingPreferencesInput,
  ): Promise<BriefingPreferences> {
    const categories = input.enabledCategories.length
      ? input.enabledCategories
      : DEFAULT_BRIEFING_PREFERENCES.enabledCategories;

    const row = check<BriefingPreferencesRow>(
      await this.sb
        .from("briefing_preferences")
        .upsert(
          {
            user_id: await this.userId(),
            enabled_categories: categories,
            disabled_feed_ids: input.disabledFeedIds,
            custom_feeds: input.customFeeds,
          },
          { onConflict: "user_id" },
        )
        .select()
        .single(),
    );
    return toBriefingPreferences(row);
  }

  // --- Fase 5A · Flashcards RemNote + FSRS -----------------------------------

  async listFlashcards(subjectId?: string): Promise<Flashcard[]> {
    let query = this.sb
      .from("flashcards")
      .select("*")
      .eq("archived", false)
      .order("due_at", { ascending: true })
      .order("created_at", { ascending: true });
    if (subjectId) query = query.eq("subject_id", subjectId);
    const rows = check<FlashcardRow[]>(await query);
    return rows.map(toFlashcard);
  }

  async createFlashcard(input: FlashcardInput): Promise<Flashcard> {
    const fsrs = createInitialFSRS();
    const row = check<FlashcardRow>(
      await this.sb
        .from("flashcards")
        .insert({
          user_id: await this.userId(),
          subject_id: input.subjectId,
          note_id: input.noteId ?? null,
          source_hash: input.sourceHash ?? null,
          card_type: input.cardType ?? "manual",
          front: input.front.trim(),
          back: input.back.trim(),
          parent_context: input.parentContext?.trim() ?? "",
          tags: (input.tags ?? []).map((t) => t.trim()).filter(Boolean),
          image_occlusion: input.imageOcclusion ?? null,
          archived: false,
          due_at: fsrs.dueAt,
          stability: fsrs.stability,
          difficulty: fsrs.difficulty,
          reps: fsrs.reps,
          lapses: fsrs.lapses,
          state: fsrs.state,
          last_review: fsrs.lastReview,
        })
        .select()
        .single(),
    );
    return toFlashcard(row);
  }

  async updateFlashcard(id: string, patch: FlashcardPatch): Promise<Flashcard> {
    const payload: Record<string, unknown> = {};
    if (patch.subjectId !== undefined) payload.subject_id = patch.subjectId;
    if (patch.front !== undefined) payload.front = patch.front.trim();
    if (patch.back !== undefined) payload.back = patch.back.trim();
    if (patch.parentContext !== undefined) payload.parent_context = patch.parentContext.trim();
    if (patch.tags !== undefined) payload.tags = patch.tags.map((t) => t.trim()).filter(Boolean);
    if (patch.imageOcclusion !== undefined) payload.image_occlusion = patch.imageOcclusion;
    if (patch.cardType !== undefined) payload.card_type = patch.cardType;
    if (patch.archived !== undefined) payload.archived = patch.archived;
    if (patch.dueAt !== undefined) payload.due_at = patch.dueAt;
    if (patch.stability !== undefined) payload.stability = patch.stability;
    if (patch.difficulty !== undefined) payload.difficulty = patch.difficulty;
    if (patch.reps !== undefined) payload.reps = patch.reps;
    if (patch.lapses !== undefined) payload.lapses = patch.lapses;
    if (patch.state !== undefined) payload.state = patch.state;
    if (patch.lastReview !== undefined) payload.last_review = patch.lastReview;

    const row = check<FlashcardRow>(
      await this.sb.from("flashcards").update(payload).eq("id", id).select().single(),
    );
    return toFlashcard(row);
  }

  async deleteFlashcard(id: string): Promise<void> {
    check(await this.sb.from("flashcards").delete().eq("id", id));
  }

  async syncNoteFlashcards(
    noteId: string,
    subjectId: string,
    parsed: ParsedFlashcard[],
  ): Promise<SyncNoteFlashcardsResult> {
    const existingRows = check<FlashcardRow[]>(
      await this.sb.from("flashcards").select("*").eq("note_id", noteId),
    );
    const existing = existingRows.map(toFlashcard);
    const byHash = new Map<string, Flashcard>();
    for (const card of existing) {
      if (card.sourceHash) byHash.set(card.sourceHash, card);
    }

    const userId = await this.userId();
    const matchedIds = new Set<string>();
    const unmatchedExisting = new Set(existing.map((c) => c.id));
    const toInsert: Record<string, unknown>[] = [];
    const toUpdate: { id: string; payload: Record<string, unknown> }[] = [];
    const toArchiveIds: string[] = [];
    const toDeleteIds: string[] = [];
    const unchangedCards: Flashcard[] = [];

    const fsrsInit = createInitialFSRS();

    for (const p of parsed) {
      let match = byHash.get(p.sourceHash);
      if (match && matchedIds.has(match.id)) match = undefined;
      if (!match) {
        match = existing.find(
          (c) =>
            unmatchedExisting.has(c.id) &&
            c.cardType === p.cardType &&
            c.front.trim().toLowerCase() === p.front.trim().toLowerCase(),
        );
      }

      if (match) {
        matchedIds.add(match.id);
        unmatchedExisting.delete(match.id);
        const changed =
          match.front !== p.front ||
          match.back !== p.back ||
          match.parentContext !== p.parentContext ||
          match.sourceHash !== p.sourceHash ||
          match.subjectId !== subjectId ||
          match.archived;
        if (changed) {
          toUpdate.push({
            id: match.id,
            payload: {
              subject_id: subjectId,
              source_hash: p.sourceHash,
              card_type: p.cardType,
              front: p.front,
              back: p.back,
              parent_context: p.parentContext,
              archived: false,
            },
          });
        } else {
          unchangedCards.push(match);
        }
      } else {
        toInsert.push({
          user_id: userId,
          subject_id: subjectId,
          note_id: noteId,
          source_hash: p.sourceHash,
          card_type: p.cardType,
          front: p.front,
          back: p.back,
          parent_context: p.parentContext,
          tags: [],
          archived: false,
          due_at: fsrsInit.dueAt,
          stability: fsrsInit.stability,
          difficulty: fsrsInit.difficulty,
          reps: fsrsInit.reps,
          lapses: fsrsInit.lapses,
          state: fsrsInit.state,
          last_review: fsrsInit.lastReview,
        });
      }
    }

    for (const old of existing) {
      if (matchedIds.has(old.id)) continue;
      if (old.reps > 0) {
        if (!old.archived) toArchiveIds.push(old.id);
      } else {
        toDeleteIds.push(old.id);
      }
    }

    const resultCards: Flashcard[] = [...unchangedCards];

    if (toInsert.length > 0) {
      const inserted = check<FlashcardRow[]>(
        await this.sb.from("flashcards").insert(toInsert).select(),
      );
      resultCards.push(...inserted.map(toFlashcard));
    }

    for (const u of toUpdate) {
      const row = check<FlashcardRow>(
        await this.sb.from("flashcards").update(u.payload).eq("id", u.id).select().single(),
      );
      resultCards.push(toFlashcard(row));
    }

    if (toArchiveIds.length > 0) {
      check(await this.sb.from("flashcards").update({ archived: true }).in("id", toArchiveIds));
    }

    if (toDeleteIds.length > 0) {
      check(await this.sb.from("flashcards").delete().in("id", toDeleteIds));
    }

    return {
      created: toInsert.length,
      updated: toUpdate.length,
      archived: toArchiveIds.length,
      deleted: toDeleteIds.length,
      cards: resultCards,
    };
  }

  async reviewFlashcard(
    id: string,
    rating: FlashcardRating,
    desiredRetention?: number,
  ): Promise<{ card: Flashcard; review: FlashcardReview; stats: StudyStats }> {
    const currentRow = check<FlashcardRow>(
      await this.sb.from("flashcards").select("*").eq("id", id).single(),
    );
    const current = toFlashcard(currentRow);
    const now = new Date();
    const scheduled = scheduleFSRS(current, rating, now, desiredRetention);

    const updatedRow = check<FlashcardRow>(
      await this.sb
        .from("flashcards")
        .update({
          due_at: scheduled.card.dueAt,
          stability: scheduled.card.stability,
          difficulty: scheduled.card.difficulty,
          reps: scheduled.card.reps,
          lapses: scheduled.card.lapses,
          state: scheduled.card.state,
          last_review: scheduled.card.lastReview,
        })
        .eq("id", id)
        .select()
        .single(),
    );

    const userId = await this.userId();
    const reviewRow = check<FlashcardReviewRow>(
      await this.sb
        .from("flashcard_reviews")
        .insert({
          user_id: userId,
          flashcard_id: current.id,
          subject_id: current.subjectId,
          rating,
          prev_state: current.state,
          next_state: scheduled.card.state,
          interval_days: scheduled.intervalDays,
          reviewed_at: now.toISOString(),
        })
        .select()
        .single(),
    );

    const prevStatsRow = check<StudyStatsRow | null>(
      await this.sb.from("study_stats").select("*").maybeSingle(),
    );
    const prevStats: StudyStats = prevStatsRow
      ? toStudyStats(prevStatsRow)
      : {
          currentStreak: 0,
          longestStreak: 0,
          lastStudyDate: null,
          totalReviews: 0,
          todayReviews: 0,
          todayDate: null,
          updatedAt: nowIso(),
        };

    const today = getLocalDateKey(now);
    const yesterdayDate = new Date(now);
    yesterdayDate.setDate(yesterdayDate.getDate() - 1);
    const yesterday = getLocalDateKey(yesterdayDate);

    let currentStreak = prevStats.currentStreak;
    if (prevStats.lastStudyDate === today) {
      currentStreak = Math.max(1, prevStats.currentStreak);
    } else if (prevStats.lastStudyDate === yesterday) {
      currentStreak = prevStats.currentStreak + 1;
    } else {
      currentStreak = 1;
    }

    const statsRow = check<StudyStatsRow>(
      await this.sb
        .from("study_stats")
        .upsert(
          {
            user_id: userId,
            current_streak: currentStreak,
            longest_streak: Math.max(prevStats.longestStreak, currentStreak),
            last_study_date: today,
            total_reviews: prevStats.totalReviews + 1,
            today_reviews: prevStats.todayDate === today ? prevStats.todayReviews + 1 : 1,
            today_date: today,
          },
          { onConflict: "user_id" },
        )
        .select()
        .single(),
    );

    return {
      card: toFlashcard(updatedRow),
      review: toFlashcardReview(reviewRow),
      stats: toStudyStats(statsRow),
    };
  }

  async getStudyStats(): Promise<StudyStats> {
    const row = check<StudyStatsRow | null>(
      await this.sb.from("study_stats").select("*").maybeSingle(),
    );
    if (!row) {
      return {
        currentStreak: 0,
        longestStreak: 0,
        lastStudyDate: null,
        totalReviews: 0,
        todayReviews: 0,
        todayDate: null,
        updatedAt: nowIso(),
      };
    }
    const stats = toStudyStats(row);
    const today = getLocalDateKey();
    const yesterdayDate = new Date();
    yesterdayDate.setDate(yesterdayDate.getDate() - 1);
    const yesterday = getLocalDateKey(yesterdayDate);
    const streakAlive = stats.lastStudyDate === today || stats.lastStudyDate === yesterday;
    return {
      ...stats,
      currentStreak: streakAlive ? stats.currentStreak : 0,
      todayReviews: stats.todayDate === today ? stats.todayReviews : 0,
    };
  }

  // --- Fase 5B · Imágenes de Oclusión y Exámenes (Clases y PAU) ---------------

  async uploadFlashcardImage(subjectId: string, file: File | Blob): Promise<string> {
    if (file.size > MAX_IMAGE_BYTES) {
      throw new Error("La imagen supera el límite de 15 MB.");
    }
    const userId = await this.userId();
    const id = uid();
    const mime = file.type && file.type.startsWith("image/") ? file.type : "image/png";
    const ext =
      mime === "image/jpeg"
        ? "jpg"
        : mime === "image/webp"
          ? "webp"
          : mime === "image/gif"
            ? "gif"
            : "png";
    const path = `${userId}/${subjectId}/${id}.${ext}`;
    const up = await this.sb.storage
      .from(IMAGES_BUCKET)
      .upload(path, file, { contentType: mime, upsert: false });
    if (up.error) throw new Error(up.error.message);
    return path;
  }

  async getFlashcardImageBlob(imageRef: string): Promise<Blob> {
    if (imageRef.startsWith("data:")) {
      const res = await fetch(imageRef);
      return res.blob();
    }
    const { data, error } = await this.sb.storage.from(IMAGES_BUCKET).download(imageRef);
    if (error || !data) throw new Error(error?.message ?? "No se pudo descargar la imagen.");
    return data;
  }

  async listExams(): Promise<Exam[]> {
    const rows = check<ExamRow[]>(
      await this.sb.from("exams").select("*").order("exam_date", { ascending: true }),
    );
    return rows.map(toExam);
  }

  async createExam(input: ExamInput): Promise<Exam> {
    const row = check<ExamRow>(
      await this.sb
        .from("exams")
        .insert({
          user_id: await this.userId(),
          title: input.title.trim() || "Examen",
          modality: input.modality,
          exam_date: input.examDate,
          exam_time: input.examTime?.trim() || null,
          subject_ids: [...new Set(input.subjectIds)],
          note_ids: [...new Set(input.noteIds ?? [])],
          tags: (input.tags ?? []).map((t) => t.trim()).filter(Boolean),
          calendar_event_id: input.calendarEventId ?? null,
          notes: input.notes?.trim() ?? "",
        })
        .select()
        .single(),
    );
    return toExam(row);
  }

  async updateExam(id: string, patch: ExamPatch): Promise<Exam> {
    const payload: Record<string, unknown> = {};
    if (patch.title !== undefined) payload.title = patch.title.trim() || "Examen";
    if (patch.modality !== undefined) payload.modality = patch.modality;
    if (patch.examDate !== undefined) payload.exam_date = patch.examDate;
    if (patch.examTime !== undefined) payload.exam_time = patch.examTime?.trim() || null;
    if (patch.subjectIds !== undefined) payload.subject_ids = [...new Set(patch.subjectIds)];
    if (patch.noteIds !== undefined) payload.note_ids = [...new Set(patch.noteIds)];
    if (patch.tags !== undefined) payload.tags = patch.tags.map((t) => t.trim()).filter(Boolean);
    if (patch.calendarEventId !== undefined) payload.calendar_event_id = patch.calendarEventId;
    if (patch.notes !== undefined) payload.notes = patch.notes.trim();

    const row = check<ExamRow>(
      await this.sb.from("exams").update(payload).eq("id", id).select().single(),
    );
    return toExam(row);
  }

  async deleteExam(id: string): Promise<void> {
    check(await this.sb.from("exams").delete().eq("id", id));
  }

  async listMemories(): Promise<AIMemory[]> {
    const rows = check<AIMemoryRow[]>(
      await this.sb.from("ai_memories").select("*").order("updated_at", { ascending: false }),
    );
    return rows.map((r) => ({
      id: r.id,
      category: r.category,
      content: r.content,
      active: Boolean(r.active),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  async createMemory(input: AIMemoryInput): Promise<AIMemory> {
    const content = input.content.trim().slice(0, 1000);
    if (!content) throw new Error("El recuerdo no puede estar vacío.");
    const row = check<AIMemoryRow>(
      await this.sb
        .from("ai_memories")
        .insert({
          user_id: await this.userId(),
          category: input.category,
          content,
          active: input.active ?? true,
        })
        .select()
        .single(),
    );
    return {
      id: row.id,
      category: row.category,
      content: row.content,
      active: Boolean(row.active),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  async updateMemory(id: string, patch: AIMemoryPatch): Promise<AIMemory> {
    const payload: Record<string, unknown> = {};
    if (patch.category !== undefined) payload.category = patch.category;
    if (patch.content !== undefined) {
      const trimmed = patch.content.trim().slice(0, 1000);
      if (trimmed) payload.content = trimmed;
    }
    if (patch.active !== undefined) payload.active = patch.active;

    const row = check<AIMemoryRow>(
      await this.sb.from("ai_memories").update(payload).eq("id", id).select().single(),
    );
    return {
      id: row.id,
      category: row.category,
      content: row.content,
      active: Boolean(row.active),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  async deleteMemory(id: string): Promise<void> {
    check(await this.sb.from("ai_memories").delete().eq("id", id));
  }

  // --- Fase 6B · Historial de chats persistente y adjuntos -----------------

  async listConversations(
    module?: AIConversationModule,
    limit = 50,
  ): Promise<AIConversation[]> {
    let query = this.sb
      .from("ai_conversations")
      .select("*")
      .order("updated_at", { ascending: false })
      .limit(Math.max(1, limit));
    if (module) {
      query = query.eq("module", module);
    }
    const rows = check<AIConversationRow[]>(await query);
    return rows.map(toAIConversation);
  }

  async createConversation(input: AIConversationInput): Promise<AIConversation> {
    const title = (input.title || "Nueva conversación").trim().slice(0, 200) || "Nueva conversación";
    const row = check<AIConversationRow>(
      await this.sb
        .from("ai_conversations")
        .insert({
          user_id: await this.userId(),
          module: input.module,
          context_id: input.contextId ?? null,
          title,
          model_id: input.modelId ?? null,
        })
        .select()
        .single(),
    );
    return toAIConversation(row);
  }

  async updateConversation(id: string, patch: AIConversationPatch): Promise<AIConversation> {
    const payload: Record<string, unknown> = {};
    if (patch.title !== undefined) {
      const trimmed = patch.title.trim().slice(0, 200);
      if (trimmed) payload.title = trimmed;
    }
    if (patch.modelId !== undefined) payload.model_id = patch.modelId;
    if (patch.contextId !== undefined) payload.context_id = patch.contextId;

    const row = check<AIConversationRow>(
      await this.sb.from("ai_conversations").update(payload).eq("id", id).select().single(),
    );
    return toAIConversation(row);
  }

  async deleteConversation(id: string): Promise<void> {
    const msgs = await this.listMessages(id).catch(() => [] as AIMessageRecord[]);
    const pathsToRemove = msgs
      .flatMap((m) => m.attachments ?? [])
      .map((a) => a.storagePath)
      .filter((p): p is string => Boolean(p && !p.startsWith("local-att:") && !p.startsWith("data:")));
    if (pathsToRemove.length > 0) {
      await this.sb.storage.from(AI_ATTACHMENTS_BUCKET).remove(pathsToRemove).catch(() => undefined);
    }
    check(await this.sb.from("ai_conversations").delete().eq("id", id));
  }

  async listMessages(conversationId: string): Promise<AIMessageRecord[]> {
    const rows = check<AIMessageRow[]>(
      await this.sb
        .from("ai_messages")
        .select("*")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: true }),
    );
    return rows.map(toAIMessageRecord);
  }

  async addMessage(input: AIMessageInput): Promise<AIMessageRecord> {
    const row = check<AIMessageRow>(
      await this.sb
        .from("ai_messages")
        .insert({
          conversation_id: input.conversationId,
          user_id: await this.userId(),
          role: input.role,
          content: input.content,
          attachments: input.attachments ?? [],
          model_used: input.modelUsed ?? null,
        })
        .select()
        .single(),
    );
    await this.sb
      .from("ai_conversations")
      .update({ updated_at: nowIso() })
      .eq("id", input.conversationId);
    return toAIMessageRecord(row);
  }

  async uploadChatAttachment(
    file: File | Blob,
    fileName: string,
    conversationId?: string | null,
  ): Promise<{ storagePath: string; mimeType: string; size: number }> {
    if (file.size > MAX_CHAT_ATTACHMENT_BYTES) {
      throw new Error(`"${fileName}" supera el límite de 25 MB.`);
    }
    const userId = await this.userId();
    const mimeType = file.type || "application/octet-stream";
    const extMatch = fileName.toLowerCase().match(/\.([a-z0-9]{1,8})$/);
    const ext =
      extMatch?.[1] ??
      (mimeType === "application/pdf"
        ? "pdf"
        : mimeType === "image/jpeg"
          ? "jpg"
          : mimeType === "image/webp"
            ? "webp"
            : mimeType === "image/png"
              ? "png"
              : mimeType === "text/csv"
                ? "csv"
                : mimeType === "text/markdown"
                  ? "md"
                  : "txt");
    const folder = conversationId?.trim() || "general";
    const path = `${userId}/${folder}/${uid()}.${ext}`;
    const up = await this.sb.storage
      .from(AI_ATTACHMENTS_BUCKET)
      .upload(path, file, { contentType: mimeType, upsert: false });
    if (up.error) throw new Error(up.error.message);
    return {
      storagePath: path,
      mimeType,
      size: file.size,
    };
  }

  async getChatAttachmentUrl(storagePath: string): Promise<string> {
    if (storagePath.startsWith("data:") || storagePath.startsWith("http")) {
      return storagePath;
    }
    const { data, error } = await this.sb.storage
      .from(AI_ATTACHMENTS_BUCKET)
      .createSignedUrl(storagePath, 3600);
    if (error || !data?.signedUrl) {
      throw new Error(error?.message ?? "No se pudo generar enlace del adjunto.");
    }
    return data.signedUrl;
  }

  // --- Fase 7 · Anotaciones PDF y preferencias sincronizadas ----------------

  async getPdfAnnotations(pdfId: string): Promise<PdfAnnotationsDoc | null> {
    const localDoc = await loadLocalPdfAnnotations(pdfId);
    const { data, error } = await this.sb
      .from("pdf_annotations")
      .select("pdf_id, pages, updated_at")
      .eq("pdf_id", pdfId)
      .maybeSingle();

    if (error) {
      if (isMissingTableError(error)) return localDoc;
      throw new Error(error.message);
    }

    if (!data) return localDoc;

    const row = data as PdfAnnotationsRow;
    const remoteDoc: PdfAnnotationsDoc = {
      pdfId: row.pdf_id,
      pages: row.pages && typeof row.pages === "object" ? row.pages : {},
      updatedAt: row.updated_at,
    };
    const merged = mergePdfAnnotationsDocs(localDoc, remoteDoc);
    if (merged.source === "remote") {
      await saveLocalPdfAnnotations(merged.doc);
    }
    return merged.doc;
  }

  async listAllPdfAnnotations(): Promise<PdfAnnotationsDoc[]> {
    const { data, error } = await this.sb
      .from("pdf_annotations")
      .select("pdf_id, pages, updated_at");
    if (error) {
      if (isMissingTableError(error)) {
        return listAllLocalPdfAnnotations();
      }
      throw new Error(error.message);
    }
    return ((data ?? []) as PdfAnnotationsRow[]).map((row) => ({
      pdfId: row.pdf_id,
      pages: row.pages && typeof row.pages === "object" ? row.pages : {},
      updatedAt: row.updated_at,
    }));
  }

  async savePdfAnnotations(pdfId: string, doc: PdfAnnotationsDoc): Promise<PdfAnnotationsDoc> {
    const normalized: PdfAnnotationsDoc = {
      pdfId,
      pages: doc.pages ?? {},
      updatedAt: doc.updatedAt || nowIso(),
    };
    await saveLocalPdfAnnotations(normalized);

    const { data, error } = await this.sb
      .from("pdf_annotations")
      .upsert(
        {
          user_id: await this.userId(),
          pdf_id: pdfId,
          pages: normalized.pages,
          updated_at: normalized.updatedAt,
        },
        { onConflict: "user_id,pdf_id" },
      )
      .select("pdf_id, pages, updated_at")
      .single();

    if (error) {
      if (isMissingTableError(error)) return normalized;
      throw new Error(error.message);
    }

    const row = data as PdfAnnotationsRow;
    return {
      pdfId: row.pdf_id,
      pages: row.pages && typeof row.pages === "object" ? row.pages : normalized.pages,
      updatedAt: row.updated_at,
    };
  }

  async deletePdfAnnotations(pdfId: string): Promise<void> {
    await deleteLocalPdfAnnotations(pdfId);
    const { error } = await this.sb.from("pdf_annotations").delete().eq("pdf_id", pdfId);
    if (error && !isMissingTableError(error)) {
      throw new Error(error.message);
    }
  }

  async getUserSetting<T = unknown>(key: UserSettingKey): Promise<UserSettingRecord<T> | null> {
    const { data, error } = await this.sb
      .from("user_settings")
      .select("key, value, updated_at")
      .eq("key", key)
      .maybeSingle();

    if (error) {
      if (isMissingTableError(error)) return null;
      throw new Error(error.message);
    }
    if (!data) return null;
    const row = data as UserSettingRow;
    return {
      key: row.key,
      value: row.value as T,
      updatedAt: row.updated_at,
    };
  }

  async setUserSetting<T = unknown>(
    key: UserSettingKey,
    value: T,
  ): Promise<UserSettingRecord<T>> {
    const updatedAt = nowIso();
    const { data, error } = await this.sb
      .from("user_settings")
      .upsert(
        {
          user_id: await this.userId(),
          key,
          value,
          updated_at: updatedAt,
        },
        { onConflict: "user_id,key" },
      )
      .select("key, value, updated_at")
      .single();

    if (error) {
      if (isMissingTableError(error) || isUserSettingConstraintError(error)) {
        return { key, value, updatedAt };
      }
      throw new Error(error.message);
    }
    const row = data as UserSettingRow;
    return {
      key: row.key,
      value: row.value as T,
      updatedAt: row.updated_at,
    };
  }

  async listUserSettings(): Promise<UserSettingRecord[]> {
    const { data, error } = await this.sb
      .from("user_settings")
      .select("key, value, updated_at");
    if (error) {
      if (isMissingTableError(error)) return [];
      throw new Error(error.message);
    }
    return ((data ?? []) as UserSettingRow[]).map((row) => ({
      key: row.key,
      value: row.value,
      updatedAt: row.updated_at,
    }));
  }
}

/**
 * Repositorio Supabase: Postgres (tablas subjects / notes / pdf_documents) + Storage (bucket "pdfs").
 * Requiere sesión iniciada (RLS por auth.uid()). Ver supabase/schema.sql.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_BRIEFING_PREFERENCES } from "./briefing-catalog";
import { assertPdf, type Repository } from "./storage";
import { getSupabase } from "./supabase-client";
import type {
  Account,
  AccountInput,
  AccountType,
  AssetCategory,
  BriefingCategory,
  BriefingFeedSource,
  BriefingNewsItem,
  BriefingPreferences,
  BriefingPreferencesInput,
  DailyBriefing,
  DailyBriefingInput,
  Note,
  NoteInput,
  PdfDocument,
  PortfolioPosition,
  PortfolioPositionInput,
  Subject,
  SubjectInput,
  Transaction,
  TransactionCategory,
  TransactionInput,
  TransactionType,
} from "./types";
import { uid } from "./utils";

const BUCKET = "pdfs";

interface SubjectRow {
  id: string;
  name: string;
  color: string;
  icon: string;
  position: number;
  created_at: string;
  updated_at: string;
}
interface NoteRow {
  id: string;
  subject_id: string;
  title: string;
  content: string;
  created_at: string;
  updated_at: string;
}
interface PdfRow {
  id: string;
  subject_id: string;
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

const toSubject = (r: SubjectRow): Subject => ({
  id: r.id,
  name: r.name,
  color: r.color,
  icon: r.icon,
  position: r.position,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});
const toNote = (r: NoteRow): Note => ({
  id: r.id,
  subjectId: r.subject_id,
  title: r.title,
  content: r.content,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});
const toPdf = (r: PdfRow): PdfDocument => ({
  id: r.id,
  subjectId: r.subject_id,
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

function check<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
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
          title: input?.title ?? "Sin título",
          content: input?.content ?? "",
        })
        .select()
        .single(),
    );
    return toNote(row);
  }

  async updateNote(id: string, patch: Partial<NoteInput>): Promise<Note> {
    const row = check<NoteRow>(await this.sb.from("notes").update(patch).eq("id", id).select().single());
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

  async uploadPdf(subjectId: string, file: File): Promise<PdfDocument> {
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
        .insert({ id, user_id: userId, subject_id: subjectId, name: file.name, size: file.size, storage_path: path })
        .select()
        .single(),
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
}

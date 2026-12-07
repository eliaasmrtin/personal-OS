/**
 * Repositorio local basado en IndexedDB (fallback sin configuración).
 * Stores: subjects · notes · pdfs · pdf_blobs · accounts · portfolio_positions · transactions · daily_briefings · briefing_preferences
 */
import { DEFAULT_BRIEFING_PREFERENCES } from "./briefing-catalog";
import { assertPdf, type Repository } from "./storage";
import type {
  Account,
  AccountInput,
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
  TransactionInput,
} from "./types";
import { nowIso, uid } from "./utils";

const DB_NAME = "personal-os";
const DB_VERSION = 3;

type StoreName =
  | "subjects"
  | "notes"
  | "pdfs"
  | "pdf_blobs"
  | "accounts"
  | "portfolio_positions"
  | "transactions"
  | "daily_briefings"
  | "briefing_preferences";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("subjects")) db.createObjectStore("subjects", { keyPath: "id" });
      if (!db.objectStoreNames.contains("notes")) {
        db.createObjectStore("notes", { keyPath: "id" }).createIndex("subjectId", "subjectId");
      }
      if (!db.objectStoreNames.contains("pdfs")) {
        db.createObjectStore("pdfs", { keyPath: "id" }).createIndex("subjectId", "subjectId");
      }
      if (!db.objectStoreNames.contains("pdf_blobs")) db.createObjectStore("pdf_blobs");
      if (!db.objectStoreNames.contains("accounts")) db.createObjectStore("accounts", { keyPath: "id" });
      if (!db.objectStoreNames.contains("portfolio_positions")) {
        db.createObjectStore("portfolio_positions", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("transactions")) {
        db.createObjectStore("transactions", { keyPath: "id" }).createIndex("date", "date");
      }
      if (!db.objectStoreNames.contains("daily_briefings")) {
        db.createObjectStore("daily_briefings", { keyPath: "date" });
      }
      if (!db.objectStoreNames.contains("briefing_preferences")) {
        db.createObjectStore("briefing_preferences", { keyPath: "id" });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  });
}

function promisify<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export class LocalRepository implements Repository {
  readonly kind = "local" as const;
  private dbPromise: Promise<IDBDatabase> | null = null;

  private db(): Promise<IDBDatabase> {
    if (!this.dbPromise) this.dbPromise = openDb();
    return this.dbPromise;
  }

  private async getAll<T>(store: StoreName): Promise<T[]> {
    const db = await this.db();
    return promisify(db.transaction(store).objectStore(store).getAll()) as Promise<T[]>;
  }

  private async getAllByIndex<T>(store: StoreName, index: string, key: string): Promise<T[]> {
    const db = await this.db();
    return promisify(db.transaction(store).objectStore(store).index(index).getAll(key)) as Promise<T[]>;
  }

  private async get<T>(store: StoreName, key: string): Promise<T | undefined> {
    const db = await this.db();
    return promisify(db.transaction(store).objectStore(store).get(key)) as Promise<T | undefined>;
  }

  private async put(store: StoreName, value: unknown, key?: string): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(store, "readwrite");
    tx.objectStore(store).put(value, key);
    await txDone(tx);
  }

  // --- Asignaturas -----------------------------------------------------------

  async listSubjects(): Promise<Subject[]> {
    const all = await this.getAll<Subject>("subjects");
    return all.sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt));
  }

  async createSubject(input: SubjectInput): Promise<Subject> {
    const existing = await this.listSubjects();
    const now = nowIso();
    const subject: Subject = {
      id: uid(),
      name: input.name.trim() || "Nueva asignatura",
      color: input.color,
      icon: input.icon,
      position: input.position ?? (existing.at(-1)?.position ?? -1) + 1,
      createdAt: now,
      updatedAt: now,
    };
    await this.put("subjects", subject);
    return subject;
  }

  async updateSubject(id: string, patch: Partial<SubjectInput>): Promise<Subject> {
    const current = await this.get<Subject>("subjects", id);
    if (!current) throw new Error("Asignatura no encontrada");
    const next: Subject = { ...current, ...patch, updatedAt: nowIso() };
    await this.put("subjects", next);
    return next;
  }

  async deleteSubject(id: string): Promise<void> {
    const [notes, pdfs] = await Promise.all([this.listNotes(id), this.listPdfs(id)]);
    const db = await this.db();
    const tx = db.transaction(["subjects", "notes", "pdfs", "pdf_blobs"], "readwrite");
    tx.objectStore("subjects").delete(id);
    notes.forEach((n) => tx.objectStore("notes").delete(n.id));
    pdfs.forEach((p) => {
      tx.objectStore("pdfs").delete(p.id);
      tx.objectStore("pdf_blobs").delete(p.id);
    });
    await txDone(tx);
  }

  // --- Apuntes ---------------------------------------------------------------

  async listNotes(subjectId: string): Promise<Note[]> {
    const notes = await this.getAllByIndex<Note>("notes", "subjectId", subjectId);
    return notes.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async getLatestNote(): Promise<Note | null> {
    const all = await this.getAll<Note>("notes");
    if (all.length === 0) return null;
    return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ?? null;
  }

  async createNote(subjectId: string, input?: Partial<NoteInput>): Promise<Note> {
    const now = nowIso();
    const note: Note = {
      id: uid(),
      subjectId,
      title: input?.title ?? "Sin título",
      content: input?.content ?? "",
      createdAt: now,
      updatedAt: now,
    };
    await this.put("notes", note);
    return note;
  }

  async updateNote(id: string, patch: Partial<NoteInput>): Promise<Note> {
    const current = await this.get<Note>("notes", id);
    if (!current) throw new Error("Apunte no encontrado");
    const next: Note = { ...current, ...patch, updatedAt: nowIso() };
    await this.put("notes", next);
    return next;
  }

  async deleteNote(id: string): Promise<void> {
    const db = await this.db();
    const tx = db.transaction("notes", "readwrite");
    tx.objectStore("notes").delete(id);
    await txDone(tx);
  }

  // --- PDFs ------------------------------------------------------------------

  async listPdfs(subjectId: string): Promise<PdfDocument[]> {
    const pdfs = await this.getAllByIndex<PdfDocument>("pdfs", "subjectId", subjectId);
    return pdfs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async uploadPdf(subjectId: string, file: File): Promise<PdfDocument> {
    assertPdf(file);
    const id = uid();
    const pdf: PdfDocument = {
      id,
      subjectId,
      name: file.name,
      size: file.size,
      storagePath: `local/${subjectId}/${id}.pdf`,
      createdAt: nowIso(),
    };
    // Guardamos un Blob tipado (algunos navegadores no serializan bien File en IDB).
    const blob = new Blob([await file.arrayBuffer()], { type: "application/pdf" });
    const db = await this.db();
    const tx = db.transaction(["pdfs", "pdf_blobs"], "readwrite");
    tx.objectStore("pdfs").put(pdf);
    tx.objectStore("pdf_blobs").put(blob, id);
    await txDone(tx);
    return pdf;
  }

  async getPdfBlob(pdf: PdfDocument): Promise<Blob> {
    const blob = await this.get<Blob>("pdf_blobs", pdf.id);
    if (!blob) throw new Error("No se encontró el archivo PDF en el almacenamiento local.");
    return blob;
  }

  async deletePdf(pdf: PdfDocument): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(["pdfs", "pdf_blobs"], "readwrite");
    tx.objectStore("pdfs").delete(pdf.id);
    tx.objectStore("pdf_blobs").delete(pdf.id);
    await txDone(tx);
  }

  // --- Economía · Cuentas ----------------------------------------------------

  async listAccounts(): Promise<Account[]> {
    const all = await this.getAll<Account>("accounts");
    return all.sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt));
  }

  async createAccount(input: AccountInput): Promise<Account> {
    const existing = await this.listAccounts();
    const now = nowIso();
    const account: Account = {
      id: uid(),
      name: input.name.trim() || "Cuenta",
      type: input.type,
      balance: Number(input.balance) || 0,
      position: input.position ?? (existing.at(-1)?.position ?? -1) + 1,
      createdAt: now,
      updatedAt: now,
    };
    await this.put("accounts", account);
    return account;
  }

  async updateAccount(id: string, patch: Partial<AccountInput>): Promise<Account> {
    const current = await this.get<Account>("accounts", id);
    if (!current) throw new Error("Cuenta no encontrada");
    const next: Account = {
      ...current,
      ...patch,
      balance: patch.balance !== undefined ? Number(patch.balance) : current.balance,
      updatedAt: nowIso(),
    };
    await this.put("accounts", next);
    return next;
  }

  async deleteAccount(id: string): Promise<void> {
    const txs = await this.listTransactions();
    const db = await this.db();
    const tx = db.transaction(["accounts", "transactions"], "readwrite");
    tx.objectStore("accounts").delete(id);
    const txStore = tx.objectStore("transactions");
    for (const item of txs) {
      if (item.accountId === id) txStore.put({ ...item, accountId: null });
    }
    await txDone(tx);
  }

  // --- Economía · Cartera de inversión ---------------------------------------

  async listPositions(): Promise<PortfolioPosition[]> {
    const all = await this.getAll<PortfolioPosition>("portfolio_positions");
    return all.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async createPosition(input: PortfolioPositionInput): Promise<PortfolioPosition> {
    const now = nowIso();
    const pos: PortfolioPosition = {
      id: uid(),
      ticker: input.ticker.trim().toUpperCase(),
      name: input.name.trim() || input.ticker.trim().toUpperCase(),
      category: input.category,
      shares: Number(input.shares) || 0,
      avgBuyPriceEur: Number(input.avgBuyPriceEur) || 0,
      createdAt: now,
      updatedAt: now,
    };
    await this.put("portfolio_positions", pos);
    return pos;
  }

  async updatePosition(id: string, patch: Partial<PortfolioPositionInput>): Promise<PortfolioPosition> {
    const current = await this.get<PortfolioPosition>("portfolio_positions", id);
    if (!current) throw new Error("Posición no encontrada");
    const next: PortfolioPosition = {
      ...current,
      ...patch,
      ticker: patch.ticker !== undefined ? patch.ticker.trim().toUpperCase() : current.ticker,
      shares: patch.shares !== undefined ? Number(patch.shares) : current.shares,
      avgBuyPriceEur:
        patch.avgBuyPriceEur !== undefined ? Number(patch.avgBuyPriceEur) : current.avgBuyPriceEur,
      updatedAt: nowIso(),
    };
    await this.put("portfolio_positions", next);
    return next;
  }

  async deletePosition(id: string): Promise<void> {
    const db = await this.db();
    const tx = db.transaction("portfolio_positions", "readwrite");
    tx.objectStore("portfolio_positions").delete(id);
    await txDone(tx);
  }

  // --- Economía · Movimientos ------------------------------------------------

  async listTransactions(): Promise<Transaction[]> {
    const all = await this.getAll<Transaction>("transactions");
    return all.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  }

  async createTransaction(input: TransactionInput): Promise<Transaction> {
    const item: Transaction = {
      id: uid(),
      accountId: input.accountId || null,
      type: input.type,
      amount: Math.max(0, Number(input.amount) || 0),
      category: input.category,
      date: input.date,
      note: input.note.trim(),
      createdAt: nowIso(),
    };
    await this.put("transactions", item);
    return item;
  }

  async updateTransaction(id: string, patch: Partial<TransactionInput>): Promise<Transaction> {
    const current = await this.get<Transaction>("transactions", id);
    if (!current) throw new Error("Movimiento no encontrado");
    const next: Transaction = {
      ...current,
      ...patch,
      amount: patch.amount !== undefined ? Math.max(0, Number(patch.amount)) : current.amount,
      note: patch.note !== undefined ? patch.note.trim() : current.note,
    };
    await this.put("transactions", next);
    return next;
  }

  async deleteTransaction(id: string): Promise<void> {
    const db = await this.db();
    const tx = db.transaction("transactions", "readwrite");
    tx.objectStore("transactions").delete(id);
    await txDone(tx);
  }

  // --- Morning Briefing ------------------------------------------------------

  async getDailyBriefing(date: string): Promise<DailyBriefing | null> {
    const record = await this.get<DailyBriefing>("daily_briefings", date);
    return record ?? null;
  }

  async saveDailyBriefing(input: DailyBriefingInput): Promise<DailyBriefing> {
    const existing = await this.getDailyBriefing(input.date);
    const now = nowIso();
    const record: DailyBriefing = {
      id: existing?.id ?? uid(),
      date: input.date,
      executiveSummary: input.executiveSummary,
      items: input.items,
      aiGenerated: input.aiGenerated,
      model: input.model,
      notice: input.notice,
      sourcesUsed: input.sourcesUsed,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    await this.put("daily_briefings", record);
    return record;
  }

  async getBriefingPreferences(): Promise<BriefingPreferences> {
    const stored = await this.get<BriefingPreferences & { id: string }>(
      "briefing_preferences",
      "default",
    );
    if (!stored) return { ...DEFAULT_BRIEFING_PREFERENCES };
    return {
      enabledCategories: stored.enabledCategories?.length
        ? stored.enabledCategories
        : [...DEFAULT_BRIEFING_PREFERENCES.enabledCategories],
      disabledFeedIds: stored.disabledFeedIds ?? [],
      customFeeds: stored.customFeeds ?? [],
      updatedAt: stored.updatedAt ?? nowIso(),
    };
  }

  async saveBriefingPreferences(
    input: BriefingPreferencesInput,
  ): Promise<BriefingPreferences> {
    const record: BriefingPreferences & { id: string } = {
      id: "default",
      enabledCategories: input.enabledCategories.length
        ? input.enabledCategories
        : [...DEFAULT_BRIEFING_PREFERENCES.enabledCategories],
      disabledFeedIds: input.disabledFeedIds,
      customFeeds: input.customFeeds,
      updatedAt: nowIso(),
    };
    await this.put("briefing_preferences", record);
    return {
      enabledCategories: record.enabledCategories,
      disabledFeedIds: record.disabledFeedIds,
      customFeeds: record.customFeeds,
      updatedAt: record.updatedAt,
    };
  }
}

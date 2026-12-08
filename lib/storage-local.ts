/**
 * Repositorio local basado en IndexedDB (fallback sin configuración).
 * Stores: subjects · notes · pdfs · pdf_blobs · accounts · portfolio_positions · transactions · daily_briefings · briefing_preferences
 */
import { DEFAULT_BRIEFING_PREFERENCES } from "./briefing-catalog";
import { createInitialFSRS, scheduleFSRS } from "./fsrs";
import {
  deletePdfAnnotations as deleteLocalPdfAnnotations,
  listAllLocalPdfAnnotations,
  loadPdfAnnotations as loadLocalPdfAnnotations,
  savePdfAnnotations as saveLocalPdfAnnotations,
} from "./pdf-annotations";
import type { ParsedFlashcard } from "./remnote-parser";
import { assertPdf, MAX_CHAT_ATTACHMENT_BYTES, type Repository } from "./storage";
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

const DB_NAME = "personal-os";
const DB_VERSION = 9;
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;

type StoreName =
  | "subjects"
  | "study_folders"
  | "notes"
  | "pdfs"
  | "pdf_blobs"
  | "accounts"
  | "portfolio_positions"
  | "transactions"
  | "daily_briefings"
  | "briefing_preferences"
  | "flashcards"
  | "flashcard_reviews"
  | "study_stats"
  | "flashcard_images"
  | "exams"
  | "ai_memories"
  | "ai_conversations"
  | "ai_messages"
  | "ai_attachment_blobs"
  | "user_settings";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("subjects")) db.createObjectStore("subjects", { keyPath: "id" });
      if (!db.objectStoreNames.contains("study_folders")) {
        db.createObjectStore("study_folders", { keyPath: "id" }).createIndex("subjectId", "subjectId");
      }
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
      if (!db.objectStoreNames.contains("flashcards")) {
        const fcStore = db.createObjectStore("flashcards", { keyPath: "id" });
        fcStore.createIndex("subjectId", "subjectId");
        fcStore.createIndex("noteId", "noteId");
      }
      if (!db.objectStoreNames.contains("flashcard_reviews")) {
        db.createObjectStore("flashcard_reviews", { keyPath: "id" }).createIndex(
          "reviewedAt",
          "reviewedAt",
        );
      }
      if (!db.objectStoreNames.contains("study_stats")) {
        db.createObjectStore("study_stats", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("flashcard_images")) {
        db.createObjectStore("flashcard_images");
      }
      if (!db.objectStoreNames.contains("exams")) {
        db.createObjectStore("exams", { keyPath: "id" }).createIndex("examDate", "examDate");
      }
      if (!db.objectStoreNames.contains("ai_memories")) {
        db.createObjectStore("ai_memories", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("ai_conversations")) {
        db.createObjectStore("ai_conversations", { keyPath: "id" }).createIndex("module", "module");
      }
      if (!db.objectStoreNames.contains("ai_messages")) {
        db.createObjectStore("ai_messages", { keyPath: "id" }).createIndex(
          "conversationId",
          "conversationId",
        );
      }
      if (!db.objectStoreNames.contains("ai_attachment_blobs")) {
        db.createObjectStore("ai_attachment_blobs");
      }
      if (!db.objectStoreNames.contains("user_settings")) {
        db.createObjectStore("user_settings", { keyPath: "key" });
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
    const [folders, notes, pdfs, cards] = await Promise.all([
      this.listFolders(id),
      this.listNotes(id),
      this.listPdfs(id),
      this.getAllByIndex<Flashcard>("flashcards", "subjectId", id),
    ]);
    const db = await this.db();
    const tx = db.transaction(
      ["subjects", "study_folders", "notes", "pdfs", "pdf_blobs", "flashcards"],
      "readwrite",
    );
    tx.objectStore("subjects").delete(id);
    folders.forEach((f) => tx.objectStore("study_folders").delete(f.id));
    notes.forEach((n) => tx.objectStore("notes").delete(n.id));
    pdfs.forEach((p) => {
      tx.objectStore("pdfs").delete(p.id);
      tx.objectStore("pdf_blobs").delete(p.id);
    });
    cards.forEach((c) => tx.objectStore("flashcards").delete(c.id));
    await txDone(tx);
  }

  // --- Carpetas dentro de asignaturas ----------------------------------------

  async listFolders(subjectId: string): Promise<StudyFolder[]> {
    const folders = await this.getAllByIndex<StudyFolder>("study_folders", "subjectId", subjectId);
    return folders.sort((a, b) => a.position - b.position || a.name.localeCompare(b.name, "es"));
  }

  async listAllFolders(): Promise<StudyFolder[]> {
    const folders = await this.getAll<StudyFolder>("study_folders");
    return folders.sort((a, b) => a.position - b.position || a.name.localeCompare(b.name, "es"));
  }

  async createFolder(subjectId: string, input: StudyFolderInput): Promise<StudyFolder> {
    const existing = await this.listFolders(subjectId);
    const now = nowIso();
    const folder: StudyFolder = {
      id: uid(),
      subjectId,
      parentId: input.parentId ?? null,
      name: input.name.trim() || "Nueva carpeta",
      position: input.position ?? (existing.at(-1)?.position ?? -1) + 1,
      createdAt: now,
      updatedAt: now,
    };
    await this.put("study_folders", folder);
    return folder;
  }

  async updateFolder(id: string, patch: Partial<StudyFolderInput>): Promise<StudyFolder> {
    const current = await this.get<StudyFolder>("study_folders", id);
    if (!current) throw new Error("Carpeta no encontrada");
    const next: StudyFolder = {
      ...current,
      ...patch,
      name: patch.name !== undefined ? patch.name.trim() || current.name : current.name,
      parentId: patch.parentId !== undefined ? patch.parentId : current.parentId,
      updatedAt: nowIso(),
    };
    await this.put("study_folders", next);
    return next;
  }

  async deleteFolder(id: string): Promise<void> {
    const target = await this.get<StudyFolder>("study_folders", id);
    if (!target) return;
    const [allFolders, notes, pdfs] = await Promise.all([
      this.listFolders(target.subjectId),
      this.listNotes(target.subjectId),
      this.listPdfs(target.subjectId),
    ]);

    const toDelete = new Set<string>([id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const f of allFolders) {
        if (f.parentId && toDelete.has(f.parentId) && !toDelete.has(f.id)) {
          toDelete.add(f.id);
          changed = true;
        }
      }
    }

    const db = await this.db();
    const tx = db.transaction(["study_folders", "notes", "pdfs"], "readwrite");
    const folderStore = tx.objectStore("study_folders");
    const noteStore = tx.objectStore("notes");
    const pdfStore = tx.objectStore("pdfs");

    for (const fid of toDelete) folderStore.delete(fid);
    for (const n of notes) {
      if (n.folderId && toDelete.has(n.folderId)) {
        noteStore.put({ ...n, folderId: null, updatedAt: nowIso() });
      }
    }
    for (const p of pdfs) {
      if (p.folderId && toDelete.has(p.folderId)) {
        pdfStore.put({ ...p, folderId: null });
      }
    }
    await txDone(tx);
  }

  // --- Apuntes ---------------------------------------------------------------

  async listNotes(subjectId: string): Promise<Note[]> {
    const notes = await this.getAllByIndex<Note>("notes", "subjectId", subjectId);
    return notes.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async listAllNotes(): Promise<Note[]> {
    const notes = await this.getAll<Note>("notes");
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
      folderId: input?.folderId ?? null,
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
    const cards = await this.getAllByIndex<Flashcard>("flashcards", "noteId", id);
    const db = await this.db();
    const tx = db.transaction(["notes", "flashcards"], "readwrite");
    tx.objectStore("notes").delete(id);
    cards.forEach((c) => tx.objectStore("flashcards").delete(c.id));
    await txDone(tx);
  }

  // --- PDFs ------------------------------------------------------------------

  async listPdfs(subjectId: string): Promise<PdfDocument[]> {
    const pdfs = await this.getAllByIndex<PdfDocument>("pdfs", "subjectId", subjectId);
    return pdfs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async listAllPdfs(): Promise<PdfDocument[]> {
    const pdfs = await this.getAll<PdfDocument>("pdfs");
    return pdfs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async uploadPdf(subjectId: string, file: File, folderId?: string | null): Promise<PdfDocument> {
    assertPdf(file);
    const id = uid();
    const pdf: PdfDocument = {
      id,
      subjectId,
      folderId: folderId ?? null,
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

  async updatePdf(
    id: string,
    patch: { name?: string; folderId?: string | null },
  ): Promise<PdfDocument> {
    const current = await this.get<PdfDocument>("pdfs", id);
    if (!current) throw new Error("PDF no encontrado");
    const next: PdfDocument = {
      ...current,
      name: patch.name !== undefined ? patch.name : current.name,
      folderId: patch.folderId !== undefined ? patch.folderId : (current.folderId ?? null),
    };
    await this.put("pdfs", next);
    return next;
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

  // --- Fase 5A · Flashcards RemNote + FSRS -----------------------------------

  async listFlashcards(subjectId?: string): Promise<Flashcard[]> {
    const rows = subjectId
      ? await this.getAllByIndex<Flashcard>("flashcards", "subjectId", subjectId)
      : await this.getAll<Flashcard>("flashcards");
    return rows
      .filter((c) => !c.archived)
      .sort((a, b) => a.dueAt.localeCompare(b.dueAt) || a.createdAt.localeCompare(b.createdAt));
  }

  async createFlashcard(input: FlashcardInput): Promise<Flashcard> {
    const now = new Date();
    const iso = now.toISOString();
    const fsrs = createInitialFSRS(now);
    const card: Flashcard = {
      id: uid(),
      subjectId: input.subjectId,
      noteId: input.noteId ?? null,
      sourceHash: input.sourceHash ?? null,
      cardType: input.cardType ?? "manual",
      front: input.front.trim(),
      back: input.back.trim(),
      parentContext: input.parentContext?.trim() ?? "",
      tags: (input.tags ?? []).map((t) => t.trim()).filter(Boolean),
      imageOcclusion: input.imageOcclusion ?? null,
      archived: false,
      ...fsrs,
      createdAt: iso,
      updatedAt: iso,
    };
    await this.put("flashcards", card);
    return card;
  }

  async updateFlashcard(id: string, patch: FlashcardPatch): Promise<Flashcard> {
    const current = await this.get<Flashcard>("flashcards", id);
    if (!current) throw new Error("Flashcard no encontrada");
    const next: Flashcard = {
      ...current,
      ...patch,
      front: patch.front !== undefined ? patch.front.trim() : current.front,
      back: patch.back !== undefined ? patch.back.trim() : current.back,
      parentContext:
        patch.parentContext !== undefined ? patch.parentContext.trim() : current.parentContext,
      tags:
        patch.tags !== undefined
          ? patch.tags.map((t) => t.trim()).filter(Boolean)
          : current.tags,
      updatedAt: nowIso(),
    };
    await this.put("flashcards", next);
    return next;
  }

  async deleteFlashcard(id: string): Promise<void> {
    const db = await this.db();
    const tx = db.transaction("flashcards", "readwrite");
    tx.objectStore("flashcards").delete(id);
    await txDone(tx);
  }

  async syncNoteFlashcards(
    noteId: string,
    subjectId: string,
    parsed: ParsedFlashcard[],
  ): Promise<SyncNoteFlashcardsResult> {
    const existing = await this.getAllByIndex<Flashcard>("flashcards", "noteId", noteId);
    const byHash = new Map<string, Flashcard>();
    for (const card of existing) {
      if (card.sourceHash) byHash.set(card.sourceHash, card);
    }

    const now = new Date();
    const iso = now.toISOString();
    const matchedIds = new Set<string>();
    const toPut: Flashcard[] = [];
    const toDelete: string[] = [];
    const resultCards: Flashcard[] = [];

    let created = 0;
    let updated = 0;
    let archived = 0;
    let deleted = 0;

    // 1. Emparejamiento exacto por sourceHash (y fallback por front idéntico si fue editado el contexto)
    const unmatchedExisting = new Set(existing.map((c) => c.id));

    for (const p of parsed) {
      let match = byHash.get(p.sourceHash);
      if (match && matchedIds.has(match.id)) {
        match = undefined;
      }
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
          const next: Flashcard = {
            ...match,
            subjectId,
            sourceHash: p.sourceHash,
            cardType: p.cardType,
            front: p.front,
            back: p.back,
            parentContext: p.parentContext,
            archived: false,
            updatedAt: iso,
          };
          toPut.push(next);
          resultCards.push(next);
          updated += 1;
        } else {
          resultCards.push(match);
        }
      } else {
        const fsrs = createInitialFSRS(now);
        const card: Flashcard = {
          id: uid(),
          subjectId,
          noteId,
          sourceHash: p.sourceHash,
          cardType: p.cardType,
          front: p.front,
          back: p.back,
          parentContext: p.parentContext,
          tags: [],
          archived: false,
          ...fsrs,
          createdAt: iso,
          updatedAt: iso,
        };
        toPut.push(card);
        resultCards.push(card);
        created += 1;
      }
    }

    // 2. Tarjetas que ya no existen en el apunte: si tienen historial se archivan; si no, se borran
    for (const old of existing) {
      if (matchedIds.has(old.id)) continue;
      if (old.reps > 0) {
        if (!old.archived) {
          toPut.push({ ...old, archived: true, updatedAt: iso });
          archived += 1;
        }
      } else {
        toDelete.push(old.id);
        deleted += 1;
      }
    }

    if (toPut.length > 0 || toDelete.length > 0) {
      const db = await this.db();
      const tx = db.transaction("flashcards", "readwrite");
      const store = tx.objectStore("flashcards");
      for (const c of toPut) store.put(c);
      for (const id of toDelete) store.delete(id);
      await txDone(tx);
    }

    return { created, updated, archived, deleted, cards: resultCards };
  }

  async reviewFlashcard(
    id: string,
    rating: FlashcardRating,
    desiredRetention?: number,
  ): Promise<{ card: Flashcard; review: FlashcardReview; stats: StudyStats }> {
    const current = await this.get<Flashcard>("flashcards", id);
    if (!current) throw new Error("Flashcard no encontrada");

    const now = new Date();
    const iso = now.toISOString();
    const scheduled = scheduleFSRS(current, rating, now, desiredRetention);

    const updatedCard: Flashcard = {
      ...current,
      ...scheduled.card,
      updatedAt: iso,
    };

    const review: FlashcardReview = {
      id: uid(),
      flashcardId: current.id,
      subjectId: current.subjectId,
      rating,
      prevState: current.state,
      nextState: scheduled.card.state,
      intervalDays: scheduled.intervalDays,
      reviewedAt: iso,
    };

    const prevStats = await this.getRawStudyStats();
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

    const nextStats: StudyStats = {
      currentStreak,
      longestStreak: Math.max(prevStats.longestStreak, currentStreak),
      lastStudyDate: today,
      totalReviews: prevStats.totalReviews + 1,
      todayReviews: prevStats.todayDate === today ? prevStats.todayReviews + 1 : 1,
      todayDate: today,
      updatedAt: iso,
    };

    const db = await this.db();
    const tx = db.transaction(["flashcards", "flashcard_reviews", "study_stats"], "readwrite");
    tx.objectStore("flashcards").put(updatedCard);
    tx.objectStore("flashcard_reviews").put(review);
    tx.objectStore("study_stats").put({ id: "default", ...nextStats });
    await txDone(tx);

    return { card: updatedCard, review, stats: nextStats };
  }

  private async getRawStudyStats(): Promise<StudyStats> {
    const stored = await this.get<StudyStats & { id: string }>("study_stats", "default");
    if (!stored) {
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
    return {
      currentStreak: stored.currentStreak ?? 0,
      longestStreak: stored.longestStreak ?? 0,
      lastStudyDate: stored.lastStudyDate ?? null,
      totalReviews: stored.totalReviews ?? 0,
      todayReviews: stored.todayReviews ?? 0,
      todayDate: stored.todayDate ?? null,
      updatedAt: stored.updatedAt ?? nowIso(),
    };
  }

  async getStudyStats(): Promise<StudyStats> {
    const stats = await this.getRawStudyStats();
    const today = getLocalDateKey();
    const yesterdayDate = new Date();
    yesterdayDate.setDate(yesterdayDate.getDate() - 1);
    const yesterday = getLocalDateKey(yesterdayDate);

    const streakAlive =
      stats.lastStudyDate === today || stats.lastStudyDate === yesterday;

    return {
      ...stats,
      currentStreak: streakAlive ? stats.currentStreak : 0,
      todayReviews: stats.todayDate === today ? stats.todayReviews : 0,
    };
  }

  // --- Fase 5B · Imágenes de Oclusión y Exámenes (Clases y PAU) ---------------

  async uploadFlashcardImage(_subjectId: string, file: File | Blob): Promise<string> {
    if (file.size > MAX_IMAGE_BYTES) {
      throw new Error("La imagen supera el límite de 15 MB.");
    }
    const id = uid();
    const mime = file.type && file.type.startsWith("image/") ? file.type : "image/png";
    const blob = new Blob([await file.arrayBuffer()], { type: mime });
    const db = await this.db();
    const tx = db.transaction("flashcard_images", "readwrite");
    tx.objectStore("flashcard_images").put(blob, id);
    await txDone(tx);
    return `local-img:${id}`;
  }

  async getFlashcardImageBlob(imageRef: string): Promise<Blob> {
    if (imageRef.startsWith("data:")) {
      const res = await fetch(imageRef);
      return res.blob();
    }
    const key = imageRef.startsWith("local-img:") ? imageRef.slice("local-img:".length) : imageRef;
    const blob = await this.get<Blob>("flashcard_images", key);
    if (!blob) throw new Error("No se encontró la imagen de la flashcard en local.");
    return blob;
  }

  async listExams(): Promise<Exam[]> {
    const all = await this.getAll<Exam>("exams");
    return all.sort((a, b) => a.examDate.localeCompare(b.examDate) || a.createdAt.localeCompare(b.createdAt));
  }

  async createExam(input: ExamInput): Promise<Exam> {
    const now = nowIso();
    const exam: Exam = {
      id: uid(),
      title: input.title.trim() || "Examen",
      modality: input.modality,
      examDate: input.examDate,
      examTime: input.examTime?.trim() || null,
      subjectIds: [...new Set(input.subjectIds)],
      noteIds: [...new Set(input.noteIds ?? [])],
      tags: (input.tags ?? []).map((t) => t.trim()).filter(Boolean),
      calendarEventId: input.calendarEventId ?? null,
      notes: input.notes?.trim() ?? "",
      createdAt: now,
      updatedAt: now,
    };
    await this.put("exams", exam);
    return exam;
  }

  async updateExam(id: string, patch: ExamPatch): Promise<Exam> {
    const current = await this.get<Exam>("exams", id);
    if (!current) throw new Error("Examen no encontrado");
    const next: Exam = {
      ...current,
      ...patch,
      title: patch.title !== undefined ? patch.title.trim() || current.title : current.title,
      examTime: patch.examTime !== undefined ? patch.examTime?.trim() || null : current.examTime,
      subjectIds: patch.subjectIds !== undefined ? [...new Set(patch.subjectIds)] : current.subjectIds,
      noteIds: patch.noteIds !== undefined ? [...new Set(patch.noteIds)] : current.noteIds,
      tags:
        patch.tags !== undefined
          ? patch.tags.map((t) => t.trim()).filter(Boolean)
          : current.tags,
      notes: patch.notes !== undefined ? patch.notes.trim() : current.notes,
      updatedAt: nowIso(),
    };
    await this.put("exams", next);
    return next;
  }

  async deleteExam(id: string): Promise<void> {
    const db = await this.db();
    const tx = db.transaction("exams", "readwrite");
    tx.objectStore("exams").delete(id);
    await txDone(tx);
  }

  async listMemories(): Promise<AIMemory[]> {
    const all = await this.getAll<AIMemory>("ai_memories");
    return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.createdAt.localeCompare(a.createdAt));
  }

  async createMemory(input: AIMemoryInput): Promise<AIMemory> {
    const content = input.content.trim().slice(0, 1000);
    if (!content) throw new Error("El recuerdo no puede estar vacío.");
    const now = nowIso();
    const mem: AIMemory = {
      id: uid(),
      category: input.category,
      content,
      active: input.active ?? true,
      createdAt: now,
      updatedAt: now,
    };
    await this.put("ai_memories", mem);
    return mem;
  }

  async updateMemory(id: string, patch: AIMemoryPatch): Promise<AIMemory> {
    const current = await this.get<AIMemory>("ai_memories", id);
    if (!current) throw new Error("Recuerdo no encontrado");
    const nextContent =
      patch.content !== undefined ? patch.content.trim().slice(0, 1000) || current.content : current.content;
    const next: AIMemory = {
      ...current,
      category: patch.category ?? current.category,
      content: nextContent,
      active: patch.active ?? current.active,
      updatedAt: nowIso(),
    };
    await this.put("ai_memories", next);
    return next;
  }

  async deleteMemory(id: string): Promise<void> {
    const db = await this.db();
    const tx = db.transaction("ai_memories", "readwrite");
    tx.objectStore("ai_memories").delete(id);
    await txDone(tx);
  }

  // --- Fase 6B · Historial de chats persistente y adjuntos -----------------

  async listConversations(
    module?: AIConversationModule,
    limit = 50,
  ): Promise<AIConversation[]> {
    const rows = module
      ? await this.getAllByIndex<AIConversation>("ai_conversations", "module", module)
      : await this.getAll<AIConversation>("ai_conversations");
    return rows
      .sort(
        (a, b) =>
          b.updatedAt.localeCompare(a.updatedAt) || b.createdAt.localeCompare(a.createdAt),
      )
      .slice(0, Math.max(1, limit));
  }

  async createConversation(input: AIConversationInput): Promise<AIConversation> {
    const now = nowIso();
    const conv: AIConversation = {
      id: uid(),
      module: input.module,
      contextId: input.contextId ?? null,
      title: (input.title || "Nueva conversación").trim().slice(0, 200) || "Nueva conversación",
      modelId: input.modelId ?? null,
      createdAt: now,
      updatedAt: now,
    };
    await this.put("ai_conversations", conv);
    return conv;
  }

  async updateConversation(id: string, patch: AIConversationPatch): Promise<AIConversation> {
    const current = await this.get<AIConversation>("ai_conversations", id);
    if (!current) throw new Error("Conversación no encontrada.");
    const next: AIConversation = {
      ...current,
      title:
        patch.title !== undefined
          ? patch.title.trim().slice(0, 200) || current.title
          : current.title,
      modelId: patch.modelId !== undefined ? patch.modelId : current.modelId,
      contextId: patch.contextId !== undefined ? patch.contextId : current.contextId,
      updatedAt: nowIso(),
    };
    await this.put("ai_conversations", next);
    return next;
  }

  async deleteConversation(id: string): Promise<void> {
    const msgs = await this.getAllByIndex<AIMessageRecord>("ai_messages", "conversationId", id);
    const db = await this.db();
    const tx = db.transaction(["ai_conversations", "ai_messages", "ai_attachment_blobs"], "readwrite");
    tx.objectStore("ai_conversations").delete(id);
    const msgStore = tx.objectStore("ai_messages");
    const blobStore = tx.objectStore("ai_attachment_blobs");
    for (const msg of msgs) {
      msgStore.delete(msg.id);
      for (const att of msg.attachments ?? []) {
        if (att.storagePath?.startsWith("local-att:")) {
          blobStore.delete(att.storagePath.slice("local-att:".length));
        }
      }
    }
    await txDone(tx);
  }

  async listMessages(conversationId: string): Promise<AIMessageRecord[]> {
    const msgs = await this.getAllByIndex<AIMessageRecord>(
      "ai_messages",
      "conversationId",
      conversationId,
    );
    return msgs.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async addMessage(input: AIMessageInput): Promise<AIMessageRecord> {
    const now = nowIso();
    const record: AIMessageRecord = {
      id: uid(),
      conversationId: input.conversationId,
      role: input.role,
      content: input.content,
      attachments: input.attachments ?? [],
      modelUsed: input.modelUsed ?? null,
      createdAt: now,
    };
    const conv = await this.get<AIConversation>("ai_conversations", input.conversationId);
    const db = await this.db();
    const tx = db.transaction(["ai_messages", "ai_conversations"], "readwrite");
    tx.objectStore("ai_messages").put(record);
    if (conv) {
      tx.objectStore("ai_conversations").put({ ...conv, updatedAt: now });
    }
    await txDone(tx);
    return record;
  }

  async uploadChatAttachment(
    file: File | Blob,
    fileName: string,
  ): Promise<{ storagePath: string; mimeType: string; size: number }> {
    if (file.size > MAX_CHAT_ATTACHMENT_BYTES) {
      throw new Error(`"${fileName}" supera el límite de 25 MB.`);
    }
    const id = uid();
    const mimeType = file.type || "application/octet-stream";
    const blob = new Blob([await file.arrayBuffer()], { type: mimeType });
    const db = await this.db();
    const tx = db.transaction("ai_attachment_blobs", "readwrite");
    tx.objectStore("ai_attachment_blobs").put(blob, id);
    await txDone(tx);
    return {
      storagePath: `local-att:${id}`,
      mimeType,
      size: blob.size,
    };
  }

  async getChatAttachmentUrl(storagePath: string): Promise<string> {
    if (storagePath.startsWith("data:") || storagePath.startsWith("http")) {
      return storagePath;
    }
    const key = storagePath.startsWith("local-att:")
      ? storagePath.slice("local-att:".length)
      : storagePath;
    const blob = await this.get<Blob>("ai_attachment_blobs", key);
    if (!blob) throw new Error("No se encontró el adjunto en almacenamiento local.");
    return URL.createObjectURL(blob);
  }

  // --- Fase 7 · Anotaciones PDF y preferencias sincronizadas ----------------

  async getPdfAnnotations(pdfId: string): Promise<PdfAnnotationsDoc | null> {
    return loadLocalPdfAnnotations(pdfId);
  }

  async listAllPdfAnnotations(): Promise<PdfAnnotationsDoc[]> {
    return listAllLocalPdfAnnotations();
  }

  async savePdfAnnotations(pdfId: string, doc: PdfAnnotationsDoc): Promise<PdfAnnotationsDoc> {
    const normalized: PdfAnnotationsDoc = {
      pdfId,
      pages: doc.pages ?? {},
      updatedAt: doc.updatedAt || nowIso(),
    };
    await saveLocalPdfAnnotations(normalized);
    return normalized;
  }

  async deletePdfAnnotations(pdfId: string): Promise<void> {
    await deleteLocalPdfAnnotations(pdfId);
  }

  async getUserSetting<T = unknown>(key: UserSettingKey): Promise<UserSettingRecord<T> | null> {
    const found = await this.get<UserSettingRecord<T>>("user_settings", key);
    return found ?? null;
  }

  async setUserSetting<T = unknown>(
    key: UserSettingKey,
    value: T,
  ): Promise<UserSettingRecord<T>> {
    const record: UserSettingRecord<T> = {
      key,
      value,
      updatedAt: nowIso(),
    };
    await this.put("user_settings", record);
    return record;
  }

  async listUserSettings(): Promise<UserSettingRecord[]> {
    return this.getAll<UserSettingRecord>("user_settings");
  }
}

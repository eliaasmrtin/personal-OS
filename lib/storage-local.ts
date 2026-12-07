/**
 * Repositorio local basado en IndexedDB (fallback sin configuración).
 * Stores: subjects · notes · pdfs (metadatos) · pdf_blobs (binarios)
 */
import { assertPdf, type Repository } from "./storage";
import type { Note, NoteInput, PdfDocument, Subject, SubjectInput } from "./types";
import { nowIso, uid } from "./utils";

const DB_NAME = "personal-os";
const DB_VERSION = 1;

type StoreName = "subjects" | "notes" | "pdfs" | "pdf_blobs";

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
    };
    req.onsuccess = () => resolve(req.result);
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
}

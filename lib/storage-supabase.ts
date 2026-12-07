/**
 * Repositorio Supabase: Postgres (tablas subjects / notes / pdf_documents) + Storage (bucket "pdfs").
 * Requiere sesión iniciada (RLS por auth.uid()). Ver supabase/schema.sql.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { assertPdf, type Repository } from "./storage";
import { getSupabase } from "./supabase-client";
import type { Note, NoteInput, PdfDocument, Subject, SubjectInput } from "./types";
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
}

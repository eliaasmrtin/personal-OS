"use client";

import { useRef, useState } from "react";
import {
  FileText,
  FileUp,
  FolderOpen,
  MessageSquare,
  Pencil,
  Plus,
  Search,
  StickyNote,
  Trash2,
} from "lucide-react";
import type { Note, PdfDocument, Subject } from "@/lib/types";
import { cn, formatBytes, formatRelative } from "@/lib/utils";
import { SubjectIcon } from "./subject-catalog";

interface SubjectSidebarProps {
  subjects: Subject[];
  activeSubjectId: string | null;
  notes: Note[];
  pdfs: PdfDocument[];
  activeNoteId: string | null;
  activePdfId: string | null;
  uploadingPdf: boolean;
  onSelectSubject: (id: string) => void;
  onCreateSubject: () => void;
  onEditSubject: (subject: Subject) => void;
  onDeleteSubject: (subject: Subject) => void;
  onSelectNote: (noteId: string) => void;
  onCreateNote: () => void;
  onDeleteNote: (note: Note) => void;
  onSelectPdf: (pdfId: string) => void;
  onUploadPdfs: (files: FileList | File[]) => void;
  onDeletePdf: (pdf: PdfDocument) => void;
  onAskAiAboutPdf: (pdf: PdfDocument) => void;
}

export function SubjectSidebar({
  subjects,
  activeSubjectId,
  notes,
  pdfs,
  activeNoteId,
  activePdfId,
  uploadingPdf,
  onSelectSubject,
  onCreateSubject,
  onEditSubject,
  onDeleteSubject,
  onSelectNote,
  onCreateNote,
  onDeleteNote,
  onSelectPdf,
  onUploadPdfs,
  onDeletePdf,
  onAskAiAboutPdf,
}: SubjectSidebarProps) {
  const [query, setQuery] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const q = query.trim().toLowerCase();
  const filteredNotes = q
    ? notes.filter(
        (n) => n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q),
      )
    : notes;
  const filteredPdfs = q ? pdfs.filter((p) => p.name.toLowerCase().includes(q)) : pdfs;

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files?.length) onUploadPdfs(e.dataTransfer.files);
  }

  return (
    <div className="flex flex-col h-full bg-canvas select-none">
      {/* Sección: Asignaturas */}
      <div className="px-3 pt-3 pb-2.5 border-b border-white/[0.06]">
        <div className="flex items-center justify-between mb-2 px-1">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-label-3">
            Asignaturas
          </span>
          <button
            type="button"
            onClick={onCreateSubject}
            title="Nueva asignatura"
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06] transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Nueva</span>
          </button>
        </div>

        {subjects.length === 0 ? (
          <button
            type="button"
            onClick={onCreateSubject}
            className="w-full rounded-xl border border-dashed border-white/[0.12] py-3 text-[12.5px] text-label-2 hover:text-label hover:border-white/[0.2] transition-colors"
          >
            + Crear primera asignatura
          </button>
        ) : (
          <div className="space-y-0.5 max-h-44 overflow-y-auto pr-0.5">
            {subjects.map((subject) => {
              const active = subject.id === activeSubjectId;
              return (
                <div
                  key={subject.id}
                  className={cn(
                    "group flex items-center gap-2 rounded-lg px-2 py-1.5 transition-colors",
                    active ? "bg-white/[0.08]" : "hover:bg-white/[0.04]",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => onSelectSubject(subject.id)}
                    className="flex-1 min-w-0 flex items-center gap-2.5 text-left"
                  >
                    <span
                      className="w-6 h-6 rounded-lg flex items-center justify-center shrink-0"
                      style={{ backgroundColor: `${subject.color}22`, color: subject.color }}
                    >
                      <SubjectIcon icon={subject.icon} className="w-3.5 h-3.5" />
                    </span>
                    <span
                      className={cn(
                        "text-[13px] truncate",
                        active ? "font-semibold text-label" : "font-medium text-label-2",
                      )}
                    >
                      {subject.name}
                    </span>
                  </button>
                  <div className="flex items-center gap-0.5 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity">
                    <button
                      type="button"
                      onClick={() => onEditSubject(subject)}
                      title="Renombrar / cambiar estilo"
                      className="p-1 rounded-md text-label-3 hover:text-label hover:bg-white/[0.08]"
                      aria-label={`Editar ${subject.name}`}
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteSubject(subject)}
                      title="Eliminar asignatura"
                      className="p-1 rounded-md text-label-3 hover:text-sys-red hover:bg-sys-red/15"
                      aria-label={`Eliminar ${subject.name}`}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Buscador dentro de la asignatura */}
      {activeSubjectId && (
        <div className="px-3 py-2.5 border-b border-white/[0.06]">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-label-3 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar apuntes o PDFs…"
              className="w-full rounded-lg bg-surface border border-white/[0.07] pl-8 pr-2.5 py-1.5 text-[12.5px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent/60"
            />
          </div>
        </div>
      )}

      {/* Contenido de la asignatura: Apuntes + PDFs */}
      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-5">
        {!activeSubjectId ? (
          <p className="text-[12.5px] text-label-3 text-center py-8 px-3">
            Crea o selecciona una asignatura para empezar.
          </p>
        ) : (
          <>
            {/* Apuntes */}
            <section>
              <div className="flex items-center justify-between mb-1.5 px-1">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-label-3">
                  <StickyNote className="w-3 h-3" />
                  Apuntes ({filteredNotes.length})
                </span>
                <button
                  type="button"
                  onClick={onCreateNote}
                  title="Nuevo apunte"
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06] transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Apunte</span>
                </button>
              </div>

              {filteredNotes.length === 0 ? (
                <p className="text-[12px] text-label-3 px-2 py-2">
                  {q ? "Sin resultados." : "Sin apuntes todavía."}
                </p>
              ) : (
                <div className="space-y-1">
                  {filteredNotes.map((note) => {
                    const active = note.id === activeNoteId && !activePdfId;
                    return (
                      <div
                        key={note.id}
                        className={cn(
                          "group flex items-start justify-between gap-2 rounded-lg px-2.5 py-2 transition-colors",
                          active
                            ? "bg-white/[0.08] border border-white/[0.09]"
                            : "border border-transparent hover:bg-white/[0.04]",
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => onSelectNote(note.id)}
                          className="flex-1 min-w-0 text-left"
                        >
                          <div
                            className={cn(
                              "text-[13px] truncate",
                              active ? "font-semibold text-label" : "font-medium text-label-2",
                            )}
                          >
                            {note.title || "Sin título"}
                          </div>
                          <div className="text-[11px] text-label-3 mt-0.5">
                            {formatRelative(note.updatedAt)}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteNote(note)}
                          title="Eliminar apunte"
                          aria-label={`Eliminar ${note.title}`}
                          className="opacity-100 md:opacity-0 md:group-hover:opacity-100 p-1 rounded-md text-label-3 hover:text-sys-red hover:bg-sys-red/15 transition-opacity shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Carpeta de PDFs */}
            <section
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={handleDrop}
              className={cn(
                "rounded-xl transition-colors",
                dragOver && "ring-1 ring-accent bg-accent/10 p-1.5 -m-1.5",
              )}
            >
              <div className="flex items-center justify-between mb-1.5 px-1">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-label-3">
                  <FolderOpen className="w-3 h-3" />
                  PDFs ({filteredPdfs.length})
                </span>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploadingPdf}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06] disabled:opacity-50 transition-colors"
                >
                  <FileUp className="w-3.5 h-3.5" />
                  <span>{uploadingPdf ? "Subiendo…" : "Subir"}</span>
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/pdf,.pdf"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.length) onUploadPdfs(e.target.files);
                    e.target.value = "";
                  }}
                />
              </div>

              {filteredPdfs.length === 0 ? (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full rounded-xl border border-dashed border-white/[0.1] hover:border-white/[0.2] py-3 px-2 text-center text-[12px] text-label-3 hover:text-label-2 transition-colors"
                >
                  {q ? "Ningún PDF coincide." : "Arrastra o sube tus PDFs de clase"}
                </button>
              ) : (
                <div className="space-y-1">
                  {filteredPdfs.map((pdf) => {
                    const active = pdf.id === activePdfId;
                    return (
                      <div
                        key={pdf.id}
                        className={cn(
                          "group flex items-center gap-2 rounded-lg px-2.5 py-2 transition-colors",
                          active
                            ? "bg-white/[0.08] border border-white/[0.09]"
                            : "border border-transparent hover:bg-white/[0.04]",
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => onSelectPdf(pdf.id)}
                          className="flex-1 min-w-0 flex items-start gap-2 text-left"
                        >
                          <FileText
                            className={cn(
                              "w-4 h-4 mt-0.5 shrink-0",
                              active ? "text-accent" : "text-label-3",
                            )}
                          />
                          <div className="min-w-0">
                            <div
                              className={cn(
                                "text-[12.5px] truncate",
                                active ? "font-semibold text-label" : "font-medium text-label-2",
                              )}
                            >
                              {pdf.name}
                            </div>
                            <div className="text-[11px] text-label-3">{formatBytes(pdf.size)}</div>
                          </div>
                        </button>
                        <div className="flex items-center gap-0.5 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity shrink-0">
                          <button
                            type="button"
                            onClick={() => onAskAiAboutPdf(pdf)}
                            title="Consultar este PDF"
                            aria-label={`Consultar ${pdf.name}`}
                            className="p-1 rounded-md text-label-3 hover:text-label hover:bg-white/[0.08]"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeletePdf(pdf)}
                            title="Eliminar PDF"
                            aria-label={`Eliminar ${pdf.name}`}
                            className="p-1 rounded-md text-label-3 hover:text-sys-red hover:bg-sys-red/15"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}

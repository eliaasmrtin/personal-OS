"use client";

import { useMemo, useState } from "react";
import { Award, BookOpen, Calendar, Layers, Tag } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { getExamFlashcards } from "@/lib/exam-scheduler";
import type { Exam, ExamInput, ExamModality, Flashcard, Note, Subject } from "@/lib/types";
import { cn, getLocalDateKey } from "@/lib/utils";
import { SubjectIcon } from "./subject-catalog";

interface ExamModalProps {
  open: boolean;
  subjects: Subject[];
  allNotes: Note[];
  flashcards: Flashcard[];
  defaultSubjectId: string | null;
  editing: Exam | null;
  onClose: () => void;
  onSave: (input: ExamInput, editingId?: string) => Promise<void>;
}

function defaultFutureDate(daysAhead = 14): string {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  return getLocalDateKey(d);
}

export function ExamModal({
  open,
  subjects,
  allNotes,
  flashcards,
  defaultSubjectId,
  editing,
  onClose,
  onSave,
}: ExamModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? "Editar examen" : "Nuevo examen"}
      subtitle="Planifica automáticamente tu carga diaria de flashcards FSRS hasta el día del examen."
      maxWidthClass="max-w-xl"
    >
      {open && (
        <ExamModalForm
          key={editing?.id ?? `new:${defaultSubjectId ?? ""}`}
          subjects={subjects}
          allNotes={allNotes}
          flashcards={flashcards}
          defaultSubjectId={defaultSubjectId}
          editing={editing}
          onClose={onClose}
          onSave={onSave}
        />
      )}
    </Modal>
  );
}

function ExamModalForm({
  subjects,
  allNotes,
  flashcards,
  defaultSubjectId,
  editing,
  onClose,
  onSave,
}: Omit<ExamModalProps, "open">) {
  const [title, setTitle] = useState(editing?.title ?? "");
  const [modality, setModality] = useState<ExamModality>(editing?.modality ?? "course");
  const [examDate, setExamDate] = useState(
    () => editing?.examDate ?? defaultFutureDate(14),
  );
  const [examTime, setExamTime] = useState(
    editing ? (editing.examTime ?? "") : "09:30",
  );
  const [subjectIds, setSubjectIds] = useState<string[]>(() =>
    editing
      ? editing.subjectIds
      : defaultSubjectId
        ? [defaultSubjectId]
        : subjects[0]
          ? [subjects[0].id]
          : [],
  );
  const [noteIds, setNoteIds] = useState<string[]>(editing?.noteIds ?? []);
  const [tagsRaw, setTagsRaw] = useState(() => (editing ? editing.tags.join(", ") : ""));
  const [notes, setNotes] = useState(editing?.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsedTags = useMemo(
    () =>
      tagsRaw
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean),
    [tagsRaw],
  );

  // Notas candidatas: si hay asignaturas seleccionadas, priorizamos las de esas asignaturas
  const visibleNotes = useMemo(() => {
    if (subjectIds.length === 0) return allNotes.slice(0, 30);
    const set = new Set(subjectIds);
    return allNotes.filter((n) => set.has(n.subjectId)).slice(0, 40);
  }, [allNotes, subjectIds]);

  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);

  const matchedCardCount = useMemo(() => {
    const draft: Exam = {
      id: "draft",
      title: title || "Examen",
      modality,
      examDate,
      examTime: examTime || null,
      subjectIds,
      noteIds,
      tags: parsedTags,
      calendarEventId: null,
      notes,
      createdAt: "",
      updatedAt: "",
    };
    return getExamFlashcards(draft, flashcards).length;
  }, [title, modality, examDate, examTime, subjectIds, noteIds, parsedTags, notes, flashcards]);

  function toggleSubject(id: string) {
    setSubjectIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  function toggleNote(id: string) {
    setNoteIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      setError("Escribe un título para el examen.");
      return;
    }
    if (!examDate) {
      setError("Selecciona la fecha del examen.");
      return;
    }
    if (subjectIds.length === 0 && noteIds.length === 0 && parsedTags.length === 0) {
      setError("Selecciona al menos una asignatura, apunte o etiqueta para vincular flashcards.");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await onSave(
        {
          title: title.trim(),
          modality,
          examDate,
          examTime: examTime.trim() || null,
          subjectIds,
          noteIds,
          tags: parsedTags,
          notes: notes.trim(),
        },
        editing?.id,
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar el examen.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        {/* Título + Modalidad */}
        <div className="space-y-3">
          <div>
            <label className="block text-[12px] font-medium text-label-2 mb-1.5">
              Título del examen
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ej. Parcial Cálculo / PAU Matemáticas II"
              className="w-full rounded-xl bg-surface border border-white/[0.09] px-3 py-2 text-[13.5px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent/60"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[12px] font-medium text-label-2 mb-1.5">
                Modalidad
              </label>
              <div className="grid grid-cols-2 rounded-xl bg-surface p-0.5 border border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setModality("course")}
                  className={cn(
                    "inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[12px] font-medium transition-colors",
                    modality === "course"
                      ? "bg-elevated-2 text-label"
                      : "text-label-2 hover:text-label",
                  )}
                >
                  <BookOpen className="w-3.5 h-3.5 text-accent" />
                  <span>Clase</span>
                </button>
                <button
                  type="button"
                  onClick={() => setModality("pau")}
                  className={cn(
                    "inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[12px] font-medium transition-colors",
                    modality === "pau"
                      ? "bg-sys-purple/25 text-sys-purple"
                      : "text-label-2 hover:text-label",
                  )}
                >
                  <Award className="w-3.5 h-3.5" />
                  <span>PAU</span>
                </button>
              </div>
            </div>

            <div>
              <label className="inline-flex items-center gap-1 text-[12px] font-medium text-label-2 mb-1.5">
                <Calendar className="w-3.5 h-3.5 text-label-3" />
                <span>Fecha</span>
              </label>
              <input
                type="date"
                value={examDate}
                onChange={(e) => setExamDate(e.target.value)}
                className="w-full rounded-xl bg-surface border border-white/[0.09] px-3 py-1.5 text-[13px] text-label focus:outline-none focus:border-accent/60"
              />
            </div>

            <div>
              <label className="block text-[12px] font-medium text-label-2 mb-1.5">
                Hora (opcional)
              </label>
              <input
                type="time"
                value={examTime}
                onChange={(e) => setExamTime(e.target.value)}
                className="w-full rounded-xl bg-surface border border-white/[0.09] px-3 py-1.5 text-[13px] text-label focus:outline-none focus:border-accent/60"
              />
            </div>
          </div>
        </div>

        {/* Alcance por asignaturas */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="text-[12px] font-medium text-label-2">
              Asignaturas incluidas
            </label>
            <span className="text-[11px] text-label-3">
              {subjectIds.length} seleccionadas
            </span>
          </div>
          {subjects.length === 0 ? (
            <p className="text-[12px] text-label-3">No hay asignaturas creadas.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {subjects.map((s) => {
                const active = subjectIds.includes(s.id);
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => toggleSubject(s.id)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[12px] font-medium border transition-colors",
                      active
                        ? "bg-elevated border-accent/45 text-label"
                        : "bg-surface border-white/[0.07] text-label-2 hover:text-label",
                    )}
                  >
                    <span
                      className="w-4 h-4 rounded flex items-center justify-center shrink-0"
                      style={{ backgroundColor: `${s.color}25`, color: s.color }}
                    >
                      <SubjectIcon icon={s.icon} className="w-2.5 h-2.5" />
                    </span>
                    <span>{s.name}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Alcance adicional por apuntes concretos */}
        {visibleNotes.length > 0 && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-[12px] font-medium text-label-2">
                Apuntes específicos (opcional)
              </label>
              <span className="text-[11px] text-label-3">
                {noteIds.length > 0 ? `${noteIds.length} marcados` : "Opcional"}
              </span>
            </div>
            <div className="max-h-28 overflow-y-auto rounded-xl bg-surface border border-white/[0.07] p-2 flex flex-wrap gap-1.5">
              {visibleNotes.map((n) => {
                const active = noteIds.includes(n.id);
                const subj = subjectMap.get(n.subjectId);
                return (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => toggleNote(n.id)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11.5px] border transition-colors",
                      active
                        ? "bg-accent/15 border-accent/40 text-accent font-medium"
                        : "bg-canvas/70 border-white/[0.06] text-label-2 hover:text-label",
                    )}
                  >
                    {subj && (
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: subj.color }}
                      />
                    )}
                    <span className="truncate max-w-[180px]">{n.title || "Sin título"}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Etiquetas + Notas */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="inline-flex items-center gap-1 text-[12px] font-medium text-label-2 mb-1.5">
              <Tag className="w-3.5 h-3.5 text-label-3" />
              <span>Etiquetas (opcional, comas)</span>
            </label>
            <input
              type="text"
              value={tagsRaw}
              onChange={(e) => setTagsRaw(e.target.value)}
              placeholder="Ej. tema-4, integrales"
              className="w-full rounded-xl bg-surface border border-white/[0.09] px-3 py-2 text-[12.5px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent/60"
            />
          </div>
          <div>
            <label className="block text-[12px] font-medium text-label-2 mb-1.5">
              Notas / aula (opcional)
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ej. Aula 2.4 · Calculadora permitida"
              className="w-full rounded-xl bg-surface border border-white/[0.09] px-3 py-2 text-[12.5px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent/60"
            />
          </div>
        </div>

        {/* Resumen de flashcards vinculadas */}
        <div className="rounded-xl bg-elevated/60 border border-white/[0.08] px-3.5 py-2.5 flex items-center justify-between text-[12.5px]">
          <span className="inline-flex items-center gap-2 text-label-2">
            <Layers className="w-4 h-4 text-accent" />
            <span>Flashcards detectadas para este examen:</span>
          </span>
          <span className="font-semibold text-label tabular-nums">{matchedCardCount}</span>
        </div>

        {error && (
          <p className="text-[12.5px] text-sys-red bg-sys-red/10 border border-sys-red/20 rounded-xl px-3 py-2">
            {error}
          </p>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-3.5 py-2 text-[13px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06] transition-colors"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-50 px-4 py-2 text-[13px] font-semibold text-white transition-colors"
          >
            {saving ? "Guardando…" : editing ? "Guardar cambios" : "Crear examen"}
          </button>
        </div>
      </form>
  );
}

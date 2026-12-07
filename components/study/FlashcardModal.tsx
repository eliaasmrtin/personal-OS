"use client";

import { useState } from "react";
import { Eye, PenLine, Tag } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { FLASHCARD_PRIORITY_META } from "@/lib/flashcard-priority";
import type {
  Flashcard,
  FlashcardInput,
  FlashcardPatch,
  FlashcardPriority,
  Subject,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { FlashcardContent } from "./FlashcardContent";

interface FlashcardModalProps {
  open: boolean;
  subjects: Subject[];
  defaultSubjectId: string | null;
  editing: Flashcard | null;
  initialPriority?: FlashcardPriority;
  onClose: () => void;
  onCreate: (input: FlashcardInput) => Promise<void>;
  onUpdate: (id: string, patch: FlashcardPatch) => Promise<void>;
}

export function FlashcardModal({
  open,
  subjects,
  defaultSubjectId,
  editing,
  initialPriority,
  onClose,
  onCreate,
  onUpdate,
}: FlashcardModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? "Editar flashcard" : "Nueva flashcard manual"}
      subtitle="Soporta Markdown y fórmulas LaTeX ($...$ y $$...$$)."
      maxWidthClass="max-w-xl"
    >
      {open && (
        <FlashcardModalForm
          key={editing?.id ?? `new:${defaultSubjectId ?? ""}`}
          subjects={subjects}
          defaultSubjectId={defaultSubjectId}
          editing={editing}
          initialPriority={initialPriority}
          onClose={onClose}
          onCreate={onCreate}
          onUpdate={onUpdate}
        />
      )}
    </Modal>
  );
}

function FlashcardModalForm({
  subjects,
  defaultSubjectId,
  editing,
  initialPriority,
  onClose,
  onCreate,
  onUpdate,
}: Omit<FlashcardModalProps, "open">) {
  const [subjectId, setSubjectId] = useState(
    editing?.subjectId ?? defaultSubjectId ?? subjects[0]?.id ?? "",
  );
  const [front, setFront] = useState(editing?.front ?? "");
  const [back, setBack] = useState(editing?.back ?? "");
  const [parentContext, setParentContext] = useState(editing?.parentContext ?? "");
  const [tagsRaw, setTagsRaw] = useState(() => (editing ? editing.tags.join(", ") : ""));
  const [priority, setPriority] = useState<FlashcardPriority>(
    initialPriority ?? editing?.priority ?? "none",
  );
  const [preview, setPreview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!subjectId) {
      setError("Selecciona una asignatura.");
      return;
    }
    if (!front.trim() || !back.trim()) {
      setError("Completa tanto el anverso (pregunta) como el reverso (respuesta).");
      return;
    }
    const tags = tagsRaw
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);

    setSaving(true);
    setError(null);
    try {
      if (editing) {
        await onUpdate(editing.id, {
          subjectId,
          front: front.trim(),
          back: back.trim(),
          parentContext: parentContext.trim(),
          tags,
          priority,
        });
      } else {
        await onCreate({
          subjectId,
          front: front.trim(),
          back: back.trim(),
          parentContext: parentContext.trim(),
          tags,
          priority,
          cardType: "manual",
        });
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar la flashcard.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[12px] font-medium text-label-2 mb-1.5">Asignatura</label>
            <select
              value={subjectId}
              onChange={(e) => setSubjectId(e.target.value)}
              className="w-full rounded-xl bg-surface border border-white/[0.09] px-3 py-2 text-[13px] text-label focus:outline-none focus:border-accent/60"
            >
              {subjects.map((s) => (
                <option key={s.id} value={s.id} className="bg-elevated text-label">
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[12px] font-medium text-label-2 mb-1.5">
              Tema / contexto (opcional)
            </label>
            <input
              type="text"
              value={parentContext}
              onChange={(e) => setParentContext(e.target.value)}
              placeholder="Ej. Tema 3 › Integrales"
              className="w-full rounded-xl bg-surface border border-white/[0.09] px-3 py-2 text-[13px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent/60"
            />
          </div>
        </div>

        <div className="flex items-center justify-between">
          <span className="text-[12px] font-medium text-label-2">Contenido de la tarjeta</span>
          <div className="inline-flex items-center rounded-lg bg-surface p-0.5 border border-white/[0.07]">
            <button
              type="button"
              onClick={() => setPreview(false)}
              className={cn(
                "inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                !preview ? "bg-elevated-2 text-label" : "text-label-2 hover:text-label",
              )}
            >
              <PenLine className="w-3 h-3" />
              <span>Editar</span>
            </button>
            <button
              type="button"
              onClick={() => setPreview(true)}
              className={cn(
                "inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                preview ? "bg-elevated-2 text-label" : "text-label-2 hover:text-label",
              )}
            >
              <Eye className="w-3 h-3" />
              <span>Vista previa</span>
            </button>
          </div>
        </div>

        {!preview ? (
          <div className="space-y-3">
            <div>
              <label className="block text-[12px] font-medium text-label-2 mb-1.5">
                Anverso (Pregunta / Concepto)
              </label>
              <textarea
                rows={3}
                value={front}
                onChange={(e) => setFront(e.target.value)}
                placeholder="Ej. ¿Cuál es la derivada de $f(x) = \ln(x)$?"
                className="w-full rounded-xl bg-surface border border-white/[0.09] px-3 py-2.5 text-[13px] font-mono text-label placeholder:text-label-3 focus:outline-none focus:border-accent/60 resize-y"
              />
            </div>

            <div>
              <label className="block text-[12px] font-medium text-label-2 mb-1.5">
                Reverso (Respuesta / Definición)
              </label>
              <textarea
                rows={4}
                value={back}
                onChange={(e) => setBack(e.target.value)}
                placeholder="Ej. $f'(x) = \frac{1}{x}$ para todo $x > 0$."
                className="w-full rounded-xl bg-surface border border-white/[0.09] px-3 py-2.5 text-[13px] font-mono text-label placeholder:text-label-3 focus:outline-none focus:border-accent/60 resize-y"
              />
            </div>
          </div>
        ) : (
          <div className="space-y-3 rounded-xl bg-surface border border-white/[0.08] p-4">
            <div>
              <div className="text-[11px] uppercase tracking-wider text-label-3 mb-1">Anverso</div>
              <FlashcardContent content={front || "_Vacío_"} compact />
            </div>
            <div className="border-t border-white/[0.07] pt-3">
              <div className="text-[11px] uppercase tracking-wider text-label-3 mb-1">Reverso</div>
              <FlashcardContent content={back || "_Vacío_"} compact />
            </div>
          </div>
        )}

        <div>
          <label className="inline-flex items-center gap-1.5 text-[12px] font-medium text-label-2 mb-1.5">
            <Tag className="w-3.5 h-3.5 text-label-3" />
            <span>Etiquetas (separadas por comas)</span>
          </label>
          <input
            type="text"
            value={tagsRaw}
            onChange={(e) => setTagsRaw(e.target.value)}
            placeholder="Ej. fórmula, examen, tema-2"
            className="w-full rounded-xl bg-surface border border-white/[0.09] px-3 py-2 text-[13px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent/60"
          />
        </div>

        <div>
          <label className="block text-[12px] font-medium text-label-2 mb-1.5">
            Prioridad de repaso
          </label>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {(["none", "maintenance", "active", "exam"] as const).map((pid) => {
              const meta = FLASHCARD_PRIORITY_META[pid];
              const selected = priority === pid;
              return (
                <button
                  key={pid}
                  type="button"
                  onClick={() => setPriority(pid)}
                  title={meta.description}
                  className={cn(
                    "inline-flex items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-[12px] font-medium border transition-colors",
                    selected
                      ? meta.activeBtnClass
                      : "bg-surface border-white/[0.08] text-label-2 hover:text-label hover:bg-white/[0.05]",
                  )}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: meta.dotColor }}
                  />
                  <span className="truncate">{meta.label}</span>
                </button>
              );
            })}
          </div>
          <p className="text-[11px] text-label-3 mt-1.5">
            {FLASHCARD_PRIORITY_META[priority].description}
          </p>
        </div>

        {error && (
          <p className="text-[12.5px] text-sys-red bg-sys-red/10 border border-sys-red/20 rounded-xl px-3 py-2">
            {error}
          </p>
        )}

        <div className="flex items-center justify-end gap-2 pt-2">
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
            className="rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-50 px-4 py-2 text-[13px] font-medium text-white transition-colors"
          >
            {saving ? "Guardando…" : editing ? "Guardar cambios" : "Crear flashcard"}
          </button>
        </div>
      </form>
  );
}

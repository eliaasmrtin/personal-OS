"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { SubjectIcon } from "@/components/study/subject-catalog";
import { Modal } from "@/components/ui/Modal";
import { buildStudyNoteFromNews } from "@/lib/briefing-catalog";
import type { Repository } from "@/lib/storage";
import type { BriefingNewsItem, Note, Subject } from "@/lib/types";
import { cn } from "@/lib/utils";

interface SaveToStudyModalProps {
  open: boolean;
  repo: Repository | null;
  newsItem: BriefingNewsItem | null;
  briefingDate: string;
  subjects: Subject[];
  customMarkdown?: string | null;
  onClose: () => void;
  onSubjectCreated: (subject: Subject) => void;
  onSaved: (result: { note: Note; subject: Subject }) => void;
}

export function SaveToStudyModal({
  open,
  repo,
  newsItem,
  briefingDate,
  subjects,
  customMarkdown,
  onClose,
  onSubjectCreated,
  onSaved,
}: SaveToStudyModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Guardar en Estudio"
      subtitle="Convierte esta pieza en un apunte Markdown editable dentro de tu asignatura."
      maxWidthClass="max-w-md"
    >
      {open && newsItem && (
        <SaveToStudyForm
          key={`${newsItem.id}-${customMarkdown ? "ai" : "news"}`}
          repo={repo}
          newsItem={newsItem}
          briefingDate={briefingDate}
          subjects={subjects}
          customMarkdown={customMarkdown}
          onClose={onClose}
          onSubjectCreated={onSubjectCreated}
          onSaved={onSaved}
        />
      )}
    </Modal>
  );
}

function SaveToStudyForm({
  repo,
  newsItem,
  briefingDate,
  subjects,
  customMarkdown,
  onClose,
  onSubjectCreated,
  onSaved,
}: {
  repo: Repository | null;
  newsItem: BriefingNewsItem;
  briefingDate: string;
  subjects: Subject[];
  customMarkdown?: string | null;
  onClose: () => void;
  onSubjectCreated: (subject: Subject) => void;
  onSaved: (result: { note: Note; subject: Subject }) => void;
}) {
  const draft = buildStudyNoteFromNews(newsItem, briefingDate);
  const initialContent = customMarkdown
    ? `${draft.content}\n## Profundización con IA\n\n${customMarkdown}\n`
    : draft.content;

  const [title, setTitle] = useState(draft.title);
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>(
    subjects[0]?.id ?? "__new__",
  );
  const [newSubjectName, setNewSubjectName] = useState("Actualidad y Ensayo");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!repo) return;

    setSaving(true);
    setError(null);
    try {
      let targetSubject: Subject | undefined = subjects.find(
        (s) => s.id === selectedSubjectId,
      );

      if (selectedSubjectId === "__new__" || !targetSubject) {
        const cleanName = newSubjectName.trim() || "Actualidad y Ensayo";
        targetSubject = await repo.createSubject({
          name: cleanName,
          color: "#0A84FF",
          icon: "globe",
        });
        onSubjectCreated(targetSubject);
      }

      const note = await repo.createNote(targetSubject.id, {
        title: title.trim() || draft.title,
        content: initialContent,
      });

      onSaved({ note, subject: targetSubject });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar el apunte.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
      <div className="space-y-1.5">
        <label
          htmlFor="study-note-title"
          className="text-[11px] font-mono uppercase tracking-[0.1em] text-label-3"
        >
          Título del apunte
        </label>
        <input
          id="study-note-title"
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="w-full rounded-lg bg-surface border border-white/[0.08] px-3 py-2 text-[13px] text-label focus:outline-none focus:border-white/[0.24]"
        />
      </div>

      <div className="space-y-2">
        <span className="text-[11px] font-mono uppercase tracking-[0.1em] text-label-3 block">
          Asignatura de destino
        </span>
        <div className="grid grid-cols-1 gap-1.5 max-h-48 overflow-y-auto pr-0.5">
          {subjects.map((sub) => {
            const active = selectedSubjectId === sub.id;
            return (
              <button
                key={sub.id}
                type="button"
                onClick={() => setSelectedSubjectId(sub.id)}
                className={cn(
                  "flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] border transition-colors",
                  active
                    ? "bg-white/[0.08] border-white/[0.18] text-label"
                    : "bg-surface border-white/[0.06] text-label-2 hover:text-label",
                )}
              >
                <span
                  className="w-6 h-6 rounded-md flex items-center justify-center shrink-0"
                  style={{ backgroundColor: `${sub.color}1F`, color: sub.color }}
                >
                  <SubjectIcon icon={sub.icon} className="w-3.5 h-3.5" />
                </span>
                <span className="truncate font-medium">{sub.name}</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setSelectedSubjectId("__new__")}
            className={cn(
              "flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] border transition-colors",
              selectedSubjectId === "__new__"
                ? "bg-white/[0.08] border-white/[0.18] text-label"
                : "bg-surface border-white/[0.06] text-label-2 hover:text-label",
            )}
          >
            <span className="w-6 h-6 rounded-md bg-white/[0.06] flex items-center justify-center shrink-0 text-accent">
              <Plus className="w-3.5 h-3.5" />
            </span>
            <span className="font-medium">Crear asignatura nueva…</span>
          </button>
        </div>

        {selectedSubjectId === "__new__" && (
          <input
            type="text"
            value={newSubjectName}
            onChange={(e) => setNewSubjectName(e.target.value)}
            placeholder="Nombre de la nueva asignatura"
            className="w-full rounded-lg bg-surface border border-white/[0.08] px-3 py-2 text-[13px] text-label focus:outline-none focus:border-white/[0.24]"
          />
        )}
      </div>

      {error && (
        <div className="rounded-lg bg-sys-red/10 border border-sys-red/25 px-3 py-2 text-[12px] text-sys-red">
          {error}
        </div>
      )}

      <div className="flex justify-end gap-2 pt-2 border-t border-white/[0.06]">
        <button
          type="button"
          onClick={onClose}
          disabled={saving}
          className="rounded-lg px-3.5 py-1.5 text-[13px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06]"
        >
          Cancelar
        </button>
        <button
          type="submit"
          disabled={saving}
          className="rounded-lg bg-accent hover:bg-accent-hover px-3.5 py-1.5 text-[13px] font-medium text-white transition-colors disabled:opacity-50"
        >
          {saving ? "Guardando…" : "Guardar apunte"}
        </button>
      </div>
    </form>
  );
}

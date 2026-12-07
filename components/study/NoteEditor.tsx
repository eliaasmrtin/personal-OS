"use client";

import { useEffect, useImperativeHandle, useRef, useState } from "react";
import {
  Check,
  Columns2,
  Download,
  Eye,
  LoaderCircle,
  Maximize2,
  Minimize2,
  PenLine,
} from "lucide-react";
import { MarkdownRenderer } from "@/components/markdown/MarkdownRenderer";
import type { Note } from "@/lib/types";
import { cn, countWords, downloadText, slugify } from "@/lib/utils";
import { EditorToolbar, type SnippetInsertion } from "./EditorToolbar";

export type EditorViewMode = "write" | "split" | "read";

export interface NoteEditorHandle {
  appendMarkdown: (markdown: string) => void;
  applyExternalUpdate: (patch: { title?: string; content: string }) => void;
}

interface NoteEditorProps {
  ref?: React.Ref<NoteEditorHandle>;
  note: Note;
  focusMode: boolean;
  onToggleFocus: () => void;
  onSave: (noteId: string, patch: { title: string; content: string }) => Promise<void>;
  onSelectionChange: (selection: string) => void;
}

export function NoteEditor({
  ref,
  note,
  focusMode,
  onToggleFocus,
  onSave,
  onSelectionChange,
}: NoteEditorProps) {
  const [title, setTitle] = useState(note.title);
  const [content, setContent] = useState(note.content);
  const [view, setView] = useState<EditorViewMode>(() =>
    typeof window !== "undefined" && window.innerWidth < 768 ? "write" : "split",
  );
  const [saveState, setSaveState] = useState<"saved" | "dirty" | "saving">("saved");

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const latestRef = useRef({ id: note.id, title: note.title, content: note.content, dirty: false });
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Flush al desmontar (al cambiar de apunte con key={note.id} o salir de la página)
  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      const snap = latestRef.current;
      if (snap.dirty) {
        void onSave(snap.id, { title: snap.title, content: snap.content });
      }
    };
  }, [onSave]);

  function scheduleSave(nextTitle: string, nextContent: string) {
    latestRef.current = { id: note.id, title: nextTitle, content: nextContent, dirty: true };
    setSaveState("dirty");
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      void flushSave();
    }, 450);
  }

  async function flushSave() {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const snap = latestRef.current;
    if (!snap.dirty) return;
    setSaveState("saving");
    snap.dirty = false;
    await onSave(snap.id, { title: snap.title, content: snap.content });
    setSaveState("saved");
  }

  useImperativeHandle(ref, () => ({
    appendMarkdown(markdown: string) {
      const separator = content.endsWith("\n") ? "\n" : "\n\n";
      const nextContent = `${content}${separator}---\n\n${markdown}\n`;
      setContent(nextContent);
      latestRef.current = { id: note.id, title, content: nextContent, dirty: true };
      void flushSave();
    },
    applyExternalUpdate(patch: { title?: string; content: string }) {
      const nextTitle = patch.title !== undefined ? patch.title : title;
      setTitle(nextTitle);
      setContent(patch.content);
      latestRef.current = { id: note.id, title: nextTitle, content: patch.content, dirty: true };
      void flushSave();
    },
  }));

  function handleInsert(snippet: SnippetInsertion) {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = content.slice(start, end);
    const body = selected || snippet.placeholder || "";

    let prefix = snippet.before;
    if (snippet.block && start > 0 && content[start - 1] !== "\n") {
      prefix = `\n\n${prefix}`;
    }
    const suffix = snippet.after ?? "";
    const inserted = `${prefix}${body}${suffix}`;
    const next = `${content.slice(0, start)}${inserted}${content.slice(end)}`;

    setContent(next);
    scheduleSave(title, next);

    requestAnimationFrame(() => {
      el.focus();
      const cursorStart = start + prefix.length;
      const cursorEnd = cursorStart + body.length;
      el.setSelectionRange(cursorStart, cursorEnd);
    });
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Tab") {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const next = `${content.slice(0, start)}  ${content.slice(end)}`;
      setContent(next);
      scheduleSave(title, next);
      requestAnimationFrame(() => el.setSelectionRange(start + 2, start + 2));
      return;
    }

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      void flushSave();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
      e.preventDefault();
      handleInsert({ before: "**", after: "**", placeholder: "texto" });
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "i") {
      e.preventDefault();
      handleInsert({ before: "*", after: "*", placeholder: "texto" });
    }
  }

  function handleSelect() {
    const el = textareaRef.current;
    if (!el) return;
    const selected = content.slice(el.selectionStart, el.selectionEnd).trim();
    onSelectionChange(selected.length >= 2 ? selected : "");
  }

  const words = countWords(content);

  return (
    <div className="flex flex-col h-full min-h-0 bg-base">
      {/* Cabecera del apunte */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-white/[0.06] bg-canvas/70">
        <input
          type="text"
          value={title}
          onChange={(e) => {
            const v = e.target.value;
            setTitle(v);
            scheduleSave(v, content);
          }}
          placeholder="Título del apunte"
          className="flex-1 min-w-[180px] bg-transparent text-[15.5px] font-semibold tracking-tight text-label placeholder:text-label-3 focus:outline-none"
        />

        <div className="flex items-center gap-2 flex-wrap">
          {/* Indicador discreto de autoguardado */}
          <span className="hidden sm:inline-flex items-center gap-1.5 text-[11.5px] text-label-3 mr-1">
            {saveState === "saving" ? (
              <>
                <LoaderCircle className="w-3 h-3 animate-spin text-accent" />
                <span>Guardando…</span>
              </>
            ) : saveState === "dirty" ? (
              <span className="text-label-2">Sin guardar</span>
            ) : (
              <>
                <Check className="w-3 h-3 text-label-3" />
                <span>Guardado</span>
              </>
            )}
            <span className="text-label-4">·</span>
            <span>{words} pal.</span>
          </span>

          {/* Selector de los 3 modos de vista */}
          <div
            role="tablist"
            aria-label="Modo de vista del editor"
            className="inline-flex items-center rounded-lg bg-surface p-0.5 border border-white/[0.07]"
          >
            {(
              [
                { id: "write", label: "Escribir", Icon: PenLine },
                { id: "split", label: "Dividida", Icon: Columns2 },
                { id: "read", label: "Lectura", Icon: Eye },
              ] as const
            ).map(({ id, label, Icon }) => {
              const active = view === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setView(id)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors",
                    active
                      ? "bg-elevated-2 text-label shadow-sm"
                      : "text-label-2 hover:text-label",
                  )}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{label}</span>
                </button>
              );
            })}
          </div>

          {/* Modo Enfoque */}
          <button
            type="button"
            onClick={onToggleFocus}
            title={focusMode ? "Salir de Modo Enfoque" : "Modo Enfoque (sin distracciones)"}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-medium border transition-colors",
              focusMode
                ? "bg-white/[0.09] border-white/[0.16] text-label"
                : "bg-surface border-white/[0.07] text-label-2 hover:text-label hover:bg-white/[0.06]",
            )}
          >
            {focusMode ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
            <span className="hidden lg:inline">{focusMode ? "Salir enfoque" : "Enfoque"}</span>
          </button>

          {/* Exportar .md */}
          <button
            type="button"
            onClick={() => downloadText(content, `${slugify(title)}.md`)}
            title="Exportar apunte a Markdown (.md)"
            className="inline-flex items-center gap-1.5 rounded-lg bg-surface border border-white/[0.07] px-2.5 py-1.5 text-[12px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06] transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">.md</span>
          </button>
        </div>
      </div>

      {/* Barra de herramientas Markdown + LaTeX (oculta en modo lectura pura) */}
      {view !== "read" && <EditorToolbar onInsert={handleInsert} />}

      {/* Área principal */}
      <div
        className={cn(
          "flex-1 min-h-0 grid",
          view === "split" ? "grid-cols-1 lg:grid-cols-2" : "grid-cols-1",
        )}
      >
        {view !== "read" && (
          <div
            className={cn(
              "min-h-0 flex flex-col",
              view === "split" && "border-b lg:border-b-0 lg:border-r border-white/[0.06]",
            )}
          >
            <textarea
              ref={textareaRef}
              value={content}
              onChange={(e) => {
                const v = e.target.value;
                setContent(v);
                scheduleSave(title, v);
              }}
              onKeyDown={handleKeyDown}
              onSelect={handleSelect}
              onMouseUp={handleSelect}
              onKeyUp={handleSelect}
              spellCheck={false}
              placeholder="Escribe tus apuntes en Markdown y fórmulas LaTeX con $...$ o $$...$$"
              className="editor-textarea flex-1 w-full h-full resize-none bg-transparent p-5 sm:p-6 text-label placeholder:text-label-3 focus:outline-none overflow-y-auto"
            />
          </div>
        )}

        {view !== "write" && (
          <div className="min-h-0 overflow-y-auto bg-canvas/35 p-5 sm:p-8">
            <div className={cn("mx-auto", view === "read" ? "max-w-3xl py-2" : "max-w-none")}>
              {content.trim() ? (
                <MarkdownRenderer content={content} />
              ) : (
                <p className="text-[14px] text-label-3 italic">
                  La vista previa de Markdown y LaTeX aparecerá aquí…
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

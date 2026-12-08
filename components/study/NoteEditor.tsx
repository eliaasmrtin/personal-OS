"use client";

import { useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import {
  BookOpenCheck,
  Check,
  ChevronDown,
  Columns2,
  Copy,
  Download,
  Eye,
  FileText,
  Layers,
  LoaderCircle,
  Maximize2,
  Minimize2,
  PenLine,
  Play,
  Wand2,
} from "lucide-react";
import { MarkdownRenderer } from "@/components/markdown/MarkdownRenderer";
import { Modal } from "@/components/ui/Modal";
import { FLASHCARD_PRIORITIES, FLASHCARD_PRIORITY_META } from "@/lib/flashcard-priority";
import { flashcardTypeLabel, parseRemNoteMarkdown } from "@/lib/remnote-parser";
import {
  NOTE_DRAFT_PREFIX,
  NOTE_SCROLL_PREFIX,
  readStoredState,
  removeStoredState,
  resolveInitialNoteDraft,
  saveNoteDraft,
  writeStoredState,
} from "@/lib/session-state";
import type { FlashcardPriority, Note } from "@/lib/types";
import { cn, countWords, downloadBlob, downloadText, slugify } from "@/lib/utils";
import {
  exportMarkdownToDocxBlob,
  exportMarkdownToPlainText,
  getNoteEditorModePref,
  setNoteEditorModePref,
} from "@/lib/word-documents";
import { EditorToolbar, type SnippetInsertion } from "./EditorToolbar";
import { FlashcardContent } from "./FlashcardContent";
import { VisualWordEditor } from "./VisualWordEditor";

const REMNOTE_GUIDE_ITEMS: {
  label: string;
  token: string;
  example: string;
  snippet: SnippetInsertion;
}[] = [
  {
    label: "Básica adelante",
    token: ">>",
    example: "Pregunta >> Respuesta",
    snippet: { before: "", after: " >> Respuesta", placeholder: "Pregunta", block: true },
  },
  {
    label: "Inversa",
    token: "<<",
    example: "Respuesta << Pregunta",
    snippet: { before: "", after: " << Pregunta", placeholder: "Respuesta", block: true },
  },
  {
    label: "Bidireccional",
    token: "<>",
    example: "Concepto <> Definición",
    snippet: { before: "", after: " <> Definición", placeholder: "Concepto", block: true },
  },
  {
    label: "Concepto (negrita)",
    token: "::",
    example: "Entropía :: Medida del desorden",
    snippet: { before: "", after: " :: Definición", placeholder: "Concepto", block: true },
  },
  {
    label: "Descriptor (con padre)",
    token: ";;",
    example: "Función ;; Producir ATP",
    snippet: { before: "- ", after: " ;; Valor", placeholder: "Descriptor", block: true },
  },
  {
    label: "Multi-línea",
    token: ">>>",
    example: "Teorema >>> \\n  - Paso 1",
    snippet: {
      before: "",
      after: " >>>\n  - Punto 1\n  - Punto 2",
      placeholder: "Teorema o pasos",
      block: true,
    },
  },
  {
    label: "Cloze / Hueco",
    token: "{{}}",
    example: "La integral de {{$e^x$}} es {{$e^x + C$}}",
    snippet: { before: "{{", after: "}}", placeholder: "texto o $fórmula$" },
  },
  {
    label: "Cloze agrupado",
    token: "{{c1::}}",
    example: "{{c1::F}} = {{c2::m \\cdot a}}",
    snippet: { before: "{{c1::", after: "}}", placeholder: "hueco" },
  },
];

export type EditorViewMode = "visual" | "write" | "split" | "read";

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
  flashcardPriority?: FlashcardPriority;
  onChangeFlashcardPriority?: (priority: FlashcardPriority) => void;
  onOpenFlashcards?: () => void;
  onReviewNoteFlashcards?: (noteId: string, noteTitle: string) => void;
  onGenerateAiFlashcards?: () => void;
}

export function NoteEditor({
  ref,
  note,
  focusMode,
  onToggleFocus,
  onSave,
  onSelectionChange,
  flashcardPriority = "none",
  onChangeFlashcardPriority,
  onOpenFlashcards,
  onReviewNoteFlashcards,
  onGenerateAiFlashcards,
}: NoteEditorProps) {
  const [initialDraft] = useState(() => resolveInitialNoteDraft(note));

  const [title, setTitle] = useState(initialDraft.title);
  const [content, setContent] = useState(initialDraft.content);
  const [view, setView] = useState<EditorViewMode>(() => {
    const saved = getNoteEditorModePref(note.id);
    if (saved) return saved;
    return typeof window !== "undefined" && window.innerWidth < 768 ? "write" : "split";
  });
  const [saveState, setSaveState] = useState<"saved" | "dirty" | "saving">(
    initialDraft.dirty ? "dirty" : "saved",
  );
  const [guideOpen, setGuideOpen] = useState(false);
  const [priorityOpen, setPriorityOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportingDocx, setExportingDocx] = useState(false);
  const [cardsPreviewOpen, setCardsPreviewOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const guideRef = useRef<HTMLDivElement>(null);
  const priorityRef = useRef<HTMLDivElement>(null);
  const exportRef = useRef<HTMLDivElement>(null);
  const latestRef = useRef({
    id: note.id,
    title: initialDraft.title,
    content: initialDraft.content,
    dirty: initialDraft.dirty,
  });
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushSaveRef = useRef<() => Promise<void>>(async () => {});

  function changeView(nextView: EditorViewMode) {
    setView(nextView);
    setNoteEditorModePref(note.id, nextView);
  }

  useEffect(() => {
    if (!guideOpen && !priorityOpen && !exportOpen) return;
    const onDown = (e: MouseEvent) => {
      if (guideOpen && guideRef.current && !guideRef.current.contains(e.target as Node)) {
        setGuideOpen(false);
      }
      if (priorityOpen && priorityRef.current && !priorityRef.current.contains(e.target as Node)) {
        setPriorityOpen(false);
      }
      if (exportOpen && exportRef.current && !exportRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [guideOpen, priorityOpen, exportOpen]);

  const activePriorityMeta = FLASHCARD_PRIORITY_META[flashcardPriority];

  const detectedFlashcards = useMemo(
    () => parseRemNoteMarkdown(content, note.id),
    [content, note.id],
  );

  // Flush al desmontar, al pasar a segundo plano o al recargar (mantiene el borrador local si estaba pendiente)
  useEffect(() => {
    if (latestRef.current.dirty) {
      void flushSaveRef.current();
    }
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        const snap = latestRef.current;
        if (snap.dirty) {
          saveNoteDraft(snap.id, snap.title, snap.content);
          void flushSaveRef.current();
        }
        if (textareaRef.current) {
          writeStoredState<number>(`${NOTE_SCROLL_PREFIX}${snap.id}`, textareaRef.current.scrollTop);
        }
      }
    };
    const onPageHide = () => {
      const snap = latestRef.current;
      if (snap.dirty) {
        saveNoteDraft(snap.id, snap.title, snap.content);
        void flushSaveRef.current();
      }
      if (textareaRef.current) {
        writeStoredState<number>(`${NOTE_SCROLL_PREFIX}${snap.id}`, textareaRef.current.scrollTop);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      if (timerRef.current) clearTimeout(timerRef.current);
      const snap = latestRef.current;
      if (snap.dirty) {
        void onSave(snap.id, { title: snap.title, content: snap.content });
      }
    };
  }, [onSave]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    const savedScroll = readStoredState<number>(`${NOTE_SCROLL_PREFIX}${note.id}`);
    if (typeof savedScroll === "number" && savedScroll > 0) {
      requestAnimationFrame(() => {
        if (textareaRef.current) textareaRef.current.scrollTop = savedScroll;
      });
    }
  }, [note.id]);

  function scheduleSave(nextTitle: string, nextContent: string) {
    latestRef.current = { id: note.id, title: nextTitle, content: nextContent, dirty: true };
    saveNoteDraft(note.id, nextTitle, nextContent);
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
    try {
      await onSave(snap.id, { title: snap.title, content: snap.content });
      removeStoredState(`${NOTE_DRAFT_PREFIX}${snap.id}`);
      setSaveState("saved");
    } catch {
      snap.dirty = true;
      setSaveState("dirty");
    }
  }

  useEffect(() => {
    flushSaveRef.current = flushSave;
  });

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
  const readMinutes = Math.max(1, Math.ceil(words / 200));

  async function handleCopyMarkdown() {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  }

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
          <span className="hidden xl:inline-flex items-center gap-1.5 text-[11.5px] text-label-3 mr-1">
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
            {words > 0 && (
              <>
                <span className="text-label-4">·</span>
                <span>~{readMinutes} min</span>
              </>
            )}
          </span>

          {/* Indicador discreto de flashcards RemNote detectadas */}
          <button
            type="button"
            onClick={() => setCardsPreviewOpen(true)}
            title="Previsualizar y repasar las flashcards de este apunte"
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11.5px] font-medium border transition-colors",
              detectedFlashcards.length > 0
                ? "bg-accent/12 border-accent/30 text-accent hover:bg-accent/20"
                : "bg-surface border-white/[0.07] text-label-3 hover:text-label-2",
            )}
          >
            <Layers className="w-3.5 h-3.5" />
            <span className="tabular-nums">
              {detectedFlashcards.length}{" "}
              <span className="hidden sm:inline">
                {detectedFlashcards.length === 1 ? "flashcard" : "flashcards"}
              </span>
            </span>
          </button>

          {/* Prioridad de flashcards del apunte */}
          {onChangeFlashcardPriority && (
            <div className="relative" ref={priorityRef}>
              <button
                type="button"
                onClick={() => setPriorityOpen((v) => !v)}
                title={`Prioridad de flashcards: ${activePriorityMeta.label}`}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11.5px] font-medium border transition-colors",
                  flashcardPriority === "none"
                    ? "bg-surface border-white/[0.07] text-label-2 hover:text-label hover:bg-white/[0.06]"
                    : activePriorityMeta.badgeClass,
                )}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: activePriorityMeta.dotColor }}
                />
                <span className="hidden sm:inline">{activePriorityMeta.shortLabel}</span>
              </button>

              {priorityOpen && (
                <div className="fixed sm:absolute right-4 sm:right-0 mt-2 z-40 w-80 rounded-xl bg-elevated border border-white/[0.1] shadow-2xl shadow-black/75 p-2 space-y-1 animate-scale-in">
                  <div className="px-2 py-1 flex items-center justify-between">
                    <span className="text-[11.5px] font-semibold text-label">
                      Prioridad de flashcards del apunte
                    </span>
                  </div>
                  {FLASHCARD_PRIORITIES.map((pid) => {
                    const meta = FLASHCARD_PRIORITY_META[pid];
                    const selected = flashcardPriority === pid;
                    return (
                      <button
                        key={pid}
                        type="button"
                        onClick={() => {
                          onChangeFlashcardPriority(pid);
                          setPriorityOpen(false);
                        }}
                        className={cn(
                          "w-full flex flex-col gap-0.5 rounded-lg px-2.5 py-2 text-left border transition-colors",
                          selected
                            ? meta.activeBtnClass
                            : "border-transparent hover:bg-white/[0.05] text-label-2",
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-2 text-[12px] font-semibold text-label">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: meta.dotColor }}
                            />
                            <span>{meta.label}</span>
                          </span>
                          <span className="text-[10.5px] font-mono text-label-3">
                            {Math.round(meta.desiredRetention * 100)}% ret.
                          </span>
                        </div>
                        <span className="text-[11px] text-label-3 leading-snug">
                          {meta.description}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Guía de sintaxis RemNote (inserción en 1 clic) */}
          <div className="relative" ref={guideRef}>
            <button
              type="button"
              onClick={() => setGuideOpen((v) => !v)}
              title="Guía de sintaxis RemNote (insertar en 1 clic)"
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11.5px] font-medium border transition-colors",
                guideOpen
                  ? "bg-elevated-2 border-white/[0.16] text-label"
                  : "bg-surface border-white/[0.07] text-label-2 hover:text-label hover:bg-white/[0.06]",
              )}
            >
              <BookOpenCheck className="w-3.5 h-3.5 text-label-3" />
              <span className="hidden lg:inline">Sintaxis RemNote</span>
            </button>

            {guideOpen && (
              <div className="fixed sm:absolute right-4 sm:right-0 mt-2 z-40 w-80 rounded-xl bg-elevated border border-white/[0.1] shadow-2xl shadow-black/75 p-2.5 animate-scale-in">
                <div className="px-2 py-1 flex items-center justify-between">
                  <span className="text-[11.5px] font-semibold text-label">
                    Guía sintaxis RemNote
                  </span>
                  <span className="text-[10.5px] text-label-3">Clic para insertar</span>
                </div>
                <div className="mt-1 space-y-0.5 max-h-80 overflow-y-auto">
                  {REMNOTE_GUIDE_ITEMS.map((item) => (
                    <button
                      key={item.token}
                      type="button"
                      onClick={() => {
                        if (view === "read" || view === "visual") changeView("split");
                        setTimeout(() => handleInsert(item.snippet), 0);
                        setGuideOpen(false);
                      }}
                      className="w-full flex flex-col gap-0.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-white/[0.06] transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[12px] font-medium text-label">{item.label}</span>
                        <code className="text-[11px] font-mono text-accent bg-accent/12 px-1.5 py-0.5 rounded">
                          {item.token}
                        </code>
                      </div>
                      <span className="text-[11px] font-mono text-label-3 truncate">
                        {item.example}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Botón Generar flashcards con IA */}
          {onGenerateAiFlashcards && (
            <button
              type="button"
              onClick={onGenerateAiFlashcards}
              title="Generar flashcards RemNote con IA a partir de este apunte"
              className="inline-flex items-center gap-1.5 rounded-lg bg-surface hover:bg-elevated border border-white/[0.08] px-2.5 py-1 text-[11.5px] font-medium text-label-2 hover:text-label transition-colors"
            >
              <Wand2 className="w-3.5 h-3.5 text-accent" />
              <span className="hidden xl:inline">IA Flashcards</span>
            </button>
          )}

          {/* Selector de los 4 modos de vista */}
          <div
            role="tablist"
            aria-label="Modo de vista del editor"
            className="inline-flex items-center rounded-lg bg-surface p-0.5 border border-white/[0.07]"
          >
            {(
              [
                { id: "visual", label: "Word", Icon: FileText },
                { id: "write", label: "Markdown", Icon: PenLine },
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
                  onClick={() => changeView(id)}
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

          {/* Copiar Markdown */}
          <button
            type="button"
            onClick={() => void handleCopyMarkdown()}
            title="Copiar contenido Markdown"
            className="inline-flex items-center gap-1.5 rounded-lg bg-surface border border-white/[0.07] px-2.5 py-1.5 text-[12px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06] transition-colors"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-sys-green" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span className="hidden xl:inline">{copied ? "Copiado" : "Copiar"}</span>
          </button>

          {/* Exportar (.docx Word / .md / .txt) */}
          <div className="relative" ref={exportRef}>
            <button
              type="button"
              disabled={exportingDocx}
              onClick={() => setExportOpen((v) => !v)}
              title="Exportar como Word (.docx), Markdown (.md) o Texto (.txt)"
              className="inline-flex items-center gap-1 rounded-lg bg-surface border border-white/[0.07] px-2.5 py-1.5 text-[12px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06] disabled:opacity-50 transition-colors"
            >
              {exportingDocx ? (
                <LoaderCircle className="w-3.5 h-3.5 animate-spin text-accent" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span className="hidden xl:inline">Exportar</span>
              <ChevronDown className="w-3 h-3 text-label-3" />
            </button>

            {exportOpen && (
              <div className="fixed sm:absolute right-4 sm:right-0 mt-1.5 z-40 w-48 rounded-xl bg-elevated border border-white/[0.1] shadow-2xl shadow-black/75 p-1.5 space-y-0.5 animate-scale-in">
                <button
                  type="button"
                  onClick={async () => {
                    setExportOpen(false);
                    setExportingDocx(true);
                    try {
                      const blob = await exportMarkdownToDocxBlob(title, content);
                      downloadBlob(blob, `${slugify(title)}.docx`);
                    } finally {
                      setExportingDocx(false);
                    }
                  }}
                  className="w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-[12px] text-label hover:bg-white/[0.07] transition-colors"
                >
                  <span>Word (.docx)</span>
                  <span className="text-[10px] font-mono text-accent">DOCX</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setExportOpen(false);
                    downloadText(content, `${slugify(title)}.md`);
                  }}
                  className="w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-[12px] text-label hover:bg-white/[0.07] transition-colors"
                >
                  <span>Markdown (.md)</span>
                  <span className="text-[10px] font-mono text-label-3">MD</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setExportOpen(false);
                    downloadText(exportMarkdownToPlainText(title, content), `${slugify(title)}.txt`);
                  }}
                  className="w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-[12px] text-label hover:bg-white/[0.07] transition-colors"
                >
                  <span>Texto plano (.txt)</span>
                  <span className="text-[10px] font-mono text-label-3">TXT</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Barra de herramientas Markdown + LaTeX (oculta en lectura y en modo Word que tiene su propia barra) */}
      {(view === "write" || view === "split") && <EditorToolbar onInsert={handleInsert} />}

      {/* Área principal */}
      {view === "visual" ? (
        <VisualWordEditor
          markdown={content}
          onChangeMarkdown={(nextMd) => {
            setContent(nextMd);
            scheduleSave(title, nextMd);
          }}
          onSaveNow={() => void flushSave()}
          onSelectionChange={(sel) => onSelectionChange(sel)}
        />
      ) : (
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
                onScroll={(e) => {
                  writeStoredState<number>(
                    `${NOTE_SCROLL_PREFIX}${note.id}`,
                    e.currentTarget.scrollTop,
                  );
                }}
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
      )}
      {/* Modal de previsualización rápida y repaso directo de flashcards del apunte */}
      <Modal
        open={cardsPreviewOpen}
        onClose={() => setCardsPreviewOpen(false)}
        title={`Flashcards de "${title || "Sin título"}"`}
        subtitle={`${detectedFlashcards.length} ${detectedFlashcards.length === 1 ? "tarjeta detectada" : "tarjetas detectadas"} en sintaxis RemNote`}
        maxWidthClass="max-w-2xl"
      >
        <div className="space-y-4">
          {onChangeFlashcardPriority && (
            <div className="rounded-xl bg-surface border border-white/[0.07] p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2 px-1">
                <span className="text-[11.5px] font-medium text-label-2">
                  Modo de prioridad de este apunte
                </span>
                <span className="text-[11px] text-label-3">
                  {activePriorityMeta.description}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {FLASHCARD_PRIORITIES.map((pid) => {
                  const meta = FLASHCARD_PRIORITY_META[pid];
                  const selected = flashcardPriority === pid;
                  return (
                    <button
                      key={pid}
                      type="button"
                      onClick={() => onChangeFlashcardPriority(pid)}
                      className={cn(
                        "inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11.5px] font-medium border transition-colors",
                        selected
                          ? meta.activeBtnClass
                          : "bg-canvas/60 border-white/[0.06] text-label-2 hover:text-label hover:bg-white/[0.05]",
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
            </div>
          )}

          {detectedFlashcards.length === 0 ? (
            <div className="rounded-xl bg-surface border border-white/[0.07] p-6 text-center space-y-2">
              <p className="text-[13.5px] text-label">
                Todavía no hay flashcards en este apunte
              </p>
              <p className="text-[12.5px] text-label-2">
                Usa <code className="font-mono text-accent">&gt;&gt;</code>,{" "}
                <code className="font-mono text-accent">&lt;&gt;</code>,{" "}
                <code className="font-mono text-accent">::</code>,{" "}
                <code className="font-mono text-accent">;;</code>,{" "}
                <code className="font-mono text-accent">&gt;&gt;&gt;</code> o{" "}
                <code className="font-mono text-accent">{"{{hueco}}"}</code> en el texto, o pulsa{" "}
                <strong>IA Flashcards</strong>.
              </p>
            </div>
          ) : (
            <div className="max-h-[52vh] overflow-y-auto space-y-2 pr-1">
              {detectedFlashcards.map((card) => (
                <div
                  key={card.sourceHash}
                  className="rounded-xl bg-surface border border-white/[0.07] p-3 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] text-label-3">
                    <span>{flashcardTypeLabel(card.cardType)}</span>
                    {card.parentContext && (
                      <span className="truncate max-w-xs">{card.parentContext}</span>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div className="rounded-lg bg-canvas/70 border border-white/[0.05] px-3 py-2">
                      <div className="text-[10px] uppercase tracking-wider text-label-3 mb-0.5">
                        Anverso
                      </div>
                      <FlashcardContent content={card.front} compact />
                    </div>
                    <div className="rounded-lg bg-canvas/70 border border-white/[0.05] px-3 py-2">
                      <div className="text-[10px] uppercase tracking-wider text-label-3 mb-0.5">
                        Reverso
                      </div>
                      <FlashcardContent content={card.back} compact />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-white/[0.07]">
            <button
              type="button"
              onClick={() => setCardsPreviewOpen(false)}
              className="rounded-xl px-3.5 py-2 text-[12.5px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06] transition-colors"
            >
              Cerrar
            </button>
            {onOpenFlashcards && (
              <button
                type="button"
                onClick={() => {
                  setCardsPreviewOpen(false);
                  onOpenFlashcards();
                }}
                className="rounded-xl bg-elevated hover:bg-elevated-2 border border-white/[0.09] px-3.5 py-2 text-[12.5px] font-medium text-label transition-colors"
              >
                Ir a Flashcards
              </button>
            )}
            {onReviewNoteFlashcards && detectedFlashcards.length > 0 && (
              <button
                type="button"
                onClick={async () => {
                  await flushSave();
                  setCardsPreviewOpen(false);
                  onReviewNoteFlashcards(note.id, title);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-accent hover:bg-accent-hover px-4 py-2 text-[12.5px] font-semibold text-white transition-colors"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Repasar este apunte ahora</span>
              </button>
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
}

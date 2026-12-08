"use client";

import { useEffect, useRef, useState } from "react";
import {
  Bold,
  Check,
  Code,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  Pilcrow,
  Quote,
  Redo2,
  RemoveFormatting,
  Strikethrough,
  Table2,
  Undo2,
  X,
} from "lucide-react";
import { editorDomToMarkdown, markdownToEditorHtml } from "@/lib/word-documents";
import { cn } from "@/lib/utils";

interface VisualWordEditorProps {
  markdown: string;
  onChangeMarkdown: (next: string) => void;
  onSaveNow: () => void;
  onSelectionChange: (selectedText: string) => void;
}

export function VisualWordEditor({
  markdown,
  onChangeMarkdown,
  onSaveNow,
  onSelectionChange,
}: VisualWordEditorProps) {
  const editorRef = useRef<HTMLDivElement>(null);
  const lastEmittedMdRef = useRef<string | null>(null);
  const savedRangeRef = useRef<Range | null>(null);

  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("https://");

  // Sincroniza Markdown externo -> DOM editable sin reiniciar el cursor al escribir
  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    if (lastEmittedMdRef.current === markdown) return;
    el.innerHTML = markdownToEditorHtml(markdown);
    lastEmittedMdRef.current = markdown;
  }, [markdown]);

  function syncFromDom() {
    const el = editorRef.current;
    if (!el) return;
    const nextMd = editorDomToMarkdown(el);
    lastEmittedMdRef.current = nextMd;
    onChangeMarkdown(nextMd);
  }

  function saveCurrentSelection() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const el = editorRef.current;
    if (!el) return;
    const range = sel.getRangeAt(0);
    if (el.contains(range.commonAncestorContainer)) {
      savedRangeRef.current = range.cloneRange();
    }
  }

  function restoreSelection() {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    const range = savedRangeRef.current;
    if (!range) return;
    const sel = window.getSelection();
    if (!sel) return;
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function runCommand(command: string, value?: string) {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    document.execCommand(command, false, value);
    syncFromDom();
  }

  function handleInlineCode() {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (!el.contains(range.commonAncestorContainer)) return;

    const selected = range.toString();
    const codeEl = document.createElement("code");
    codeEl.textContent = selected || "código";
    range.deleteContents();
    range.insertNode(codeEl);

    const nextRange = document.createRange();
    nextRange.setStartAfter(codeEl);
    nextRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(nextRange);
    syncFromDom();
  }

  function handleInsertTable() {
    const html =
      "<table><thead><tr><th>Columna 1</th><th>Columna 2</th><th>Columna 3</th></tr></thead>" +
      "<tbody><tr><td>Dato</td><td>Dato</td><td>Dato</td></tr>" +
      "<tr><td>Dato</td><td>Dato</td><td>Dato</td></tr></tbody></table><p><br></p>";
    runCommand("insertHTML", html);
  }

  function handleOpenLinkPopover() {
    saveCurrentSelection();
    setLinkUrl("https://");
    setLinkModalOpen((v) => !v);
  }

  function handleApplyLink(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = linkUrl.trim();
    setLinkModalOpen(false);
    if (!trimmed || /^javascript:/i.test(trimmed)) return;
    restoreSelection();
    const sel = window.getSelection();
    if (sel && sel.toString().trim()) {
      document.execCommand("createLink", false, trimmed);
    } else {
      const safeHref = trimmed.replace(/"/g, "&quot;");
      document.execCommand(
        "insertHTML",
        false,
        `<a href="${safeHref}" target="_blank" rel="noopener noreferrer">${safeHref}</a>`,
      );
    }
    syncFromDom();
  }

  function handleSelectionReport() {
    const el = editorRef.current;
    const sel = window.getSelection();
    if (!el || !sel || sel.rangeCount === 0) {
      onSelectionChange("");
      return;
    }
    const range = sel.getRangeAt(0);
    if (!el.contains(range.commonAncestorContainer)) {
      onSelectionChange("");
      return;
    }
    const txt = sel.toString().trim();
    onSelectionChange(txt.length >= 2 ? txt : "");
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      syncFromDom();
      onSaveNow();
      return;
    }

    if (e.key === "Tab") {
      const sel = window.getSelection();
      const anchorNode = sel?.anchorNode ?? null;
      const anchorEl =
        anchorNode instanceof Element ? anchorNode : anchorNode?.parentElement ?? null;
      const cell = anchorEl?.closest("td, th") as HTMLElement | null;
      if (cell) {
        e.preventDefault();
        const table = cell.closest("table");
        if (table) {
          const cells = Array.from(table.querySelectorAll<HTMLElement>("th, td"));
          const idx = cells.indexOf(cell);
          const nextCell = cells[e.shiftKey ? idx - 1 : idx + 1];
          if (nextCell) {
            const range = document.createRange();
            range.selectNodeContents(nextCell);
            sel?.removeAllRanges();
            sel?.addRange(range);
          }
        }
        return;
      }

      const listItem = anchorEl?.closest("li");
      if (listItem) {
        e.preventDefault();
        runCommand(e.shiftKey ? "outdent" : "indent");
        return;
      }

      e.preventDefault();
      runCommand("insertText", "  ");
    }
  }

  function handlePaste(e: React.ClipboardEvent<HTMLDivElement>) {
    const html = e.clipboardData?.getData("text/html");
    const plain = e.clipboardData?.getData("text/plain") ?? "";
    if (!html && !plain) return;

    // Si viene HTML rico (Word/Docs/Web), lo normalizamos a Markdown -> HTML limpio
    if (html && html.trim()) {
      e.preventDefault();
      const doc = new DOMParser().parseFromString(html, "text/html");
      doc.querySelectorAll("script, style, meta, link").forEach((n) => n.remove());
      const cleanedMd = editorDomToMarkdown(doc.body);
      if (cleanedMd) {
        const cleanHtml = markdownToEditorHtml(cleanedMd);
        runCommand("insertHTML", cleanHtml);
        return;
      }
    }
    if (plain) {
      e.preventDefault();
      runCommand("insertText", plain.replace(/\r\n/g, "\n"));
    }
  }

  const BUTTON_CLS =
    "rounded-md p-1.5 text-label-2 hover:text-label hover:bg-white/[0.08] transition-colors";

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-base">
      {/* Barra de formato tipo Word */}
      <div className="shrink-0 border-b border-white/[0.06] bg-canvas/85 px-3 py-1.5">
        <div className="flex flex-wrap items-center gap-1">
          <div className="inline-flex items-center gap-0.5 pr-1.5 border-r border-white/[0.08]">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => runCommand("undo")}
              title="Deshacer (Ctrl+Z)"
              className={BUTTON_CLS}
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => runCommand("redo")}
              title="Rehacer (Ctrl+Y)"
              className={BUTTON_CLS}
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="inline-flex items-center gap-0.5 pr-1.5 border-r border-white/[0.08]">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => runCommand("formatBlock", "<p>")}
              title="Párrafo normal"
              className={BUTTON_CLS}
            >
              <Pilcrow className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => runCommand("formatBlock", "<h1>")}
              title="Título 1"
              className={BUTTON_CLS}
            >
              <Heading1 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => runCommand("formatBlock", "<h2>")}
              title="Título 2"
              className={BUTTON_CLS}
            >
              <Heading2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => runCommand("formatBlock", "<h3>")}
              title="Título 3"
              className={BUTTON_CLS}
            >
              <Heading3 className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="inline-flex items-center gap-0.5 pr-1.5 border-r border-white/[0.08]">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => runCommand("bold")}
              title="Negrita (Ctrl+B)"
              className={BUTTON_CLS}
            >
              <Bold className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => runCommand("italic")}
              title="Cursiva (Ctrl+I)"
              className={BUTTON_CLS}
            >
              <Italic className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => runCommand("strikeThrough")}
              title="Tachado"
              className={BUTTON_CLS}
            >
              <Strikethrough className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleInlineCode}
              title="Código en línea"
              className={BUTTON_CLS}
            >
              <Code className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="inline-flex items-center gap-0.5 pr-1.5 border-r border-white/[0.08]">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => runCommand("insertUnorderedList")}
              title="Lista de viñetas"
              className={BUTTON_CLS}
            >
              <List className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => runCommand("insertOrderedList")}
              title="Lista numerada"
              className={BUTTON_CLS}
            >
              <ListOrdered className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => runCommand("formatBlock", "<blockquote>")}
              title="Cita"
              className={BUTTON_CLS}
            >
              <Quote className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="inline-flex items-center gap-0.5">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleOpenLinkPopover}
              title="Insertar enlace"
              className={cn(BUTTON_CLS, linkModalOpen && "bg-white/[0.1] text-label")}
            >
              <Link2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleInsertTable}
              title="Insertar tabla 3×3"
              className={BUTTON_CLS}
            >
              <Table2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => runCommand("insertHorizontalRule")}
              title="Línea separadora"
              className={BUTTON_CLS}
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => runCommand("removeFormat")}
              title="Limpiar formato"
              className={BUTTON_CLS}
            >
              <RemoveFormatting className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {linkModalOpen && (
          <form
            onSubmit={handleApplyLink}
            className="mt-1.5 flex items-center gap-2 rounded-lg bg-surface border border-white/[0.1] px-2.5 py-1.5 max-w-md"
          >
            <Link2 className="w-3.5 h-3.5 text-accent shrink-0" />
            <input
              type="url"
              autoFocus
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              placeholder="https://..."
              className="flex-1 bg-transparent text-[12px] text-label placeholder:text-label-3 focus:outline-none"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1 rounded bg-accent hover:bg-accent-hover px-2 py-0.5 text-[11px] font-medium text-white"
            >
              <Check className="w-3 h-3" />
              <span>Aplicar</span>
            </button>
            <button
              type="button"
              onClick={() => setLinkModalOpen(false)}
              className="rounded p-0.5 text-label-3 hover:text-label"
              aria-label="Cancelar"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </form>
        )}
      </div>

      {/* Hoja de documento estilo Word */}
      <div className="flex-1 min-h-0 overflow-y-auto bg-[#101115] p-4 sm:p-8">
        <div className="max-w-3xl mx-auto rounded-2xl border border-white/[0.08] bg-[#16171d] shadow-xl px-6 py-7 sm:px-11 sm:py-10 min-h-[560px]">
          <div
            ref={editorRef}
            contentEditable
            suppressContentEditableWarning
            onInput={syncFromDom}
            onKeyDown={handleKeyDown}
            onKeyUp={handleSelectionReport}
            onMouseUp={handleSelectionReport}
            onPaste={handlePaste}
            data-placeholder="Empieza a escribir tu documento…"
            className="md word-sheet min-h-[480px] focus:outline-none text-label"
          />
        </div>
      </div>
    </div>
  );
}

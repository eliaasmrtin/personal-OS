"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  Copy,
  FilePlus2,
  FileText,
  PanelRightClose,
  RotateCcw,
  Send,
  Square,
  StickyNote,
  X,
} from "lucide-react";
import { MarkdownRenderer } from "@/components/markdown/MarkdownRenderer";
import type { Repository } from "@/lib/storage";
import { QUICK_ACTIONS } from "@/lib/study-prompts";
import type { ChatMessage, Note, PdfDocument, StudyAction, StudyRequestBody } from "@/lib/types";
import { blobToBase64, cn, uid } from "@/lib/utils";

interface AIPanelProps {
  repo: Repository;
  subjectName?: string;
  note: Note | null;
  pdfs: PdfDocument[];
  selectedPdfId: string | null;
  onSelectPdfId: (id: string | null) => void;
  selection: string;
  onClearSelection: () => void;
  onAppendToNote: (markdown: string) => void;
  onClose?: () => void;
}

interface AIStatus {
  configured: boolean;
  label?: string;
  model?: string;
}

export function AIPanel({
  repo,
  subjectName,
  note,
  pdfs,
  selectedPdfId,
  onSelectPdfId,
  selection,
  onClearSelection,
  onAppendToNote,
  onClose,
}: AIPanelProps) {
  const [status, setStatus] = useState<AIStatus | null>(null);
  const [includeNote, setIncludeNote] = useState(true);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetch("/api/ai/status")
      .then((r) => r.json())
      .then((d: AIStatus) => setStatus(d))
      .catch(() => setStatus({ configured: false }));
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, streaming]);

  const selectedPdf = pdfs.find((p) => p.id === selectedPdfId) ?? null;

  async function sendMessage(text: string, opts?: { action?: StudyAction; label?: string }) {
    const trimmed = text.trim();
    if (!trimmed || streaming) return;

    const userMsg: ChatMessage = {
      id: uid(),
      role: "user",
      content: trimmed,
      label: opts?.label,
    };
    const assistantId = uid();
    const history = [...messages, userMsg];

    setMessages([...history, { id: assistantId, role: "assistant", content: "" }]);
    if (!opts?.action) setInput("");
    setStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      let pdfPayload: StudyRequestBody["pdf"] = null;
      if (selectedPdf) {
        if (selectedPdf.size > 18 * 1024 * 1024) {
          throw new Error(
            `"${selectedPdf.name}" supera el límite de 18 MB para envío directo.`,
          );
        }
        const blob = await repo.getPdfBlob(selectedPdf);
        pdfPayload = { name: selectedPdf.name, base64: await blobToBase64(blob) };
      }

      const body: StudyRequestBody = {
        messages: history.map((m) => ({ role: m.role, content: m.content })),
        action: opts?.action,
        selection: selection || undefined,
        subjectName,
        note:
          includeNote && note
            ? { title: note.title, content: note.content }
            : null,
        pdf: pdfPayload,
      };

      const res = await fetch("/api/ai/study", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errJson = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(errJson?.error || `Error ${res.status} del servidor.`);
      }

      const reader = res.body?.getReader();
      if (!reader) throw new Error("Respuesta vacía del servidor.");

      const decoder = new TextDecoder();
      let acc = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const nextText = acc + decoder.decode(value, { stream: true });
        acc = nextText;
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId ? { ...m, content: nextText } : m)),
        );
      }
      if (!acc.trim()) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, content: "_Sin respuesta del modelo._" }
              : m,
          ),
        );
      }
    } catch (err) {
      if ((err as Error).name === "AbortError") {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId && !m.content
              ? { ...m, content: "_Generación detenida._" }
              : m,
          ),
        );
      } else {
        const msg = err instanceof Error ? err.message : "Error inesperado.";
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId ? { ...m, content: msg, error: true } : m,
          ),
        );
      }
    } finally {
      abortRef.current = null;
      setStreaming(false);
    }
  }

  function handleStop() {
    abortRef.current?.abort();
  }

  function handleCopy(id: string, text: string) {
    navigator.clipboard?.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1500);
  }

  return (
    <div className="flex flex-col h-full min-h-0 bg-canvas">
      {/* Cabecera */}
      <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-white/[0.06]">
        <div className="min-w-0">
          <div className="text-[13px] font-semibold text-label truncate">Consulta documental</div>
          <div className="text-[10.5px] font-mono text-label-3 truncate">
            {status?.configured ? `${status.label ?? "IA"} · ${status.model}` : "Clave API pendiente"}
          </div>
        </div>
        <div className="flex items-center gap-1">
          {messages.length > 0 && !streaming && (
            <button
              type="button"
              onClick={() => setMessages([])}
              title="Reiniciar consulta"
              className="rounded-md p-1.5 text-label-3 hover:text-label hover:bg-white/[0.06] transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              title="Ocultar panel"
              className="rounded-md p-1.5 text-label-3 hover:text-label hover:bg-white/[0.06] transition-colors"
            >
              <PanelRightClose className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Aviso si falta GEMINI_API_KEY */}
      {status && !status.configured && (
        <div className="mx-3 mt-3 rounded-lg bg-surface border border-white/[0.08] p-3 text-[12px] text-label-2 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 text-label-3 shrink-0 mt-0.5" />
          <div className="leading-relaxed">
            Para habilitar las consultas, define{" "}
            <code className="font-mono text-label">GEMINI_API_KEY</code> en{" "}
            <code className="font-mono text-label">.env.local</code> y reinicia el servidor.
          </div>
        </div>
      )}

      {/* Contexto activo */}
      <div className="px-3 py-2.5 border-b border-white/[0.06] space-y-2">
        <div className="text-[10.5px] font-mono uppercase tracking-wider text-label-3">
          Contexto activo
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            disabled={!note}
            onClick={() => setIncludeNote((v) => !v)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11.5px] font-medium border transition-colors max-w-full",
              includeNote && note
                ? "bg-white/[0.08] border-white/[0.14] text-label"
                : "bg-surface border-white/[0.06] text-label-3 hover:text-label-2",
              !note && "opacity-40 cursor-not-allowed",
            )}
          >
            <StickyNote className="w-3 h-3 shrink-0 text-label-3" />
            <span className="truncate">{note ? note.title || "Apunte actual" : "Sin apunte"}</span>
          </button>

          <div className="inline-flex items-center gap-1 rounded-md bg-surface border border-white/[0.07] px-2 py-1 text-[11.5px] text-label-2 max-w-full">
            <FileText className="w-3 h-3 text-label-3 shrink-0" />
            <select
              value={selectedPdfId ?? ""}
              onChange={(e) => onSelectPdfId(e.target.value || null)}
              aria-label="PDF de contexto"
              className="bg-transparent text-label-2 focus:outline-none max-w-[165px] truncate cursor-pointer"
            >
              <option value="" className="bg-elevated text-label">
                Sin PDF adjunto
              </option>
              {pdfs.map((p) => (
                <option key={p.id} value={p.id} className="bg-elevated text-label">
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {selection && (
          <div className="flex items-center justify-between gap-2 rounded-md bg-surface border border-white/[0.09] px-2.5 py-1 text-[11.5px] text-label-2">
            <span className="truncate font-mono">Sel: {selection}</span>
            <button
              type="button"
              onClick={onClearSelection}
              aria-label="Limpiar selección"
              className="text-label-3 hover:text-label shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Acciones rápidas en 1 clic */}
      <div className="px-3 py-2.5 border-b border-white/[0.06] grid grid-cols-2 gap-1.5">
        {QUICK_ACTIONS.map((qa) => (
          <button
            key={qa.id}
            type="button"
            disabled={streaming || (!note && !selectedPdf)}
            onClick={() => sendMessage(qa.userText, { action: qa.id, label: qa.label })}
            title={qa.label}
            className="rounded-lg bg-surface hover:bg-elevated border border-white/[0.07] hover:border-white/[0.13] disabled:opacity-40 disabled:pointer-events-none px-2.5 py-2 text-left text-[11.5px] font-medium text-label-2 hover:text-label transition-colors leading-snug"
          >
            {qa.label}
          </button>
        ))}
      </div>

      {/* Historial de consulta */}
      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto px-3 py-3 space-y-3">
        {messages.length === 0 ? (
          <div className="h-full flex items-center justify-center text-center px-5 py-8">
            <p className="text-[12.5px] text-label-3 leading-relaxed">
              Selecciona el material de contexto o ejecuta una operación sobre el documento activo.
            </p>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={cn(
                "text-[13px]",
                msg.role === "user"
                  ? "rounded-lg bg-elevated border border-white/[0.08] px-3 py-2 text-label"
                  : msg.error
                    ? "rounded-lg bg-sys-red/10 border border-sys-red/25 px-3 py-2 text-sys-red"
                    : "px-1 py-1.5 border-b border-white/[0.06] last:border-b-0",
              )}
            >
              {msg.role === "user" ? (
                <div className="whitespace-pre-wrap leading-relaxed">
                  {msg.label ? (
                    <span className="font-medium text-label">{msg.label}</span>
                  ) : (
                    msg.content
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  {msg.content ? (
                    <MarkdownRenderer content={msg.content} compact />
                  ) : (
                    <span className="inline-block w-1.5 h-3.5 bg-label-2 animate-pulse-soft" />
                  )}

                  {msg.content && !msg.error && !streaming && (
                    <div className="flex items-center gap-3 pt-1">
                      <button
                        type="button"
                        onClick={() => handleCopy(msg.id, msg.content)}
                        className="inline-flex items-center gap-1 text-[11px] text-label-3 hover:text-label transition-colors"
                      >
                        {copiedId === msg.id ? (
                          <Check className="w-3 h-3 text-label-2" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedId === msg.id ? "Copiado" : "Copiar"}</span>
                      </button>
                      {note && (
                        <button
                          type="button"
                          onClick={() => onAppendToNote(msg.content)}
                          className="inline-flex items-center gap-1 text-[11px] text-label-3 hover:text-label transition-colors"
                        >
                          <FilePlus2 className="w-3 h-3" />
                          <span>Insertar en apunte</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {/* Entrada de consulta */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendMessage(input);
        }}
        className="p-3 border-t border-white/[0.06]"
      >
        <div className="flex items-end gap-2 rounded-lg bg-surface border border-white/[0.09] focus-within:border-white/[0.22] px-3 py-2 transition-colors">
          <textarea
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void sendMessage(input);
              }
            }}
            placeholder="Formula una consulta sobre el apunte o PDF…"
            className="flex-1 resize-none bg-transparent text-[13px] text-label placeholder:text-label-3 focus:outline-none max-h-32"
          />
          {streaming ? (
            <button
              type="button"
              onClick={handleStop}
              title="Detener"
              className="rounded-md bg-sys-red/20 hover:bg-sys-red/30 p-2 text-sys-red transition-colors shrink-0"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim()}
              title="Enviar (Enter)"
              className="rounded-md bg-accent hover:bg-accent-hover disabled:opacity-35 p-2 text-white transition-colors shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </form>
    </div>
  );
}

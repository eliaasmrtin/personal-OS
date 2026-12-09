"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  AlertCircle,
  Brain,
  Check,
  Copy,
  FilePlus2,
  FileText,
  PanelRightClose,
  StickyNote,
  X,
} from "lucide-react";
import { MarkdownRenderer } from "@/components/markdown/MarkdownRenderer";
import { AIPanelExpandButton, AIMessageExtras } from "@/components/ui/AIMessageExtras";
import { ChatComposer } from "@/components/ui/ChatComposer";
import { ChatHistoryBar } from "@/components/ui/ChatHistoryBar";
import { ChatMessageAttachments } from "@/components/ui/ChatMessageAttachments";
import { ModelSelector } from "@/components/ui/ModelSelector";
import { prepareAttachmentsForSend, type DraftAttachment } from "@/lib/ai-attachments";
import { consumeAIStream, getAIRequestContext, saveAIMemory } from "@/lib/ai-client";
import { parseMemoryTags } from "@/lib/ai-memory";
import { useAIPreferences } from "@/lib/ai-preferences";
import { formatGradesSummaryForAI, loadGradesState } from "@/lib/grades";
import { MAX_AI_PDF_BYTES, type Repository } from "@/lib/storage";
import { QUICK_ACTIONS } from "@/lib/study-prompts";
import type {
  AIIncomingAttachment,
  AIMediaItem,
  AISource,
  ChatActionItem,
  ChatAttachmentMeta,
  ChatMessage,
  ClientAIAction,
  Note,
  PdfAnnotationsContext,
  PdfDocument,
  StudyAction,
  StudyRequestBody,
} from "@/lib/types";
import {
  useChatDraftPersistence,
  usePersistentChat,
} from "@/lib/use-persistent-chat";
import { blobToBase64, cn, formatBytes, getClientTimeZone, uid } from "@/lib/utils";

export interface ExecutedActionResult {
  detail?: string;
  undo?: () => Promise<void>;
}

interface AIPanelProps {
  repo: Repository;
  subjectName?: string;
  catalog: {
    subjects: { id: string; name: string }[];
    notes: { id: string; title: string }[];
  };
  note: Note | null;
  pdfs: PdfDocument[];
  selectedPdfId: string | null;
  onSelectPdfId: (id: string | null) => void;
  hasActivePdfVisual?: boolean;
  getActivePdfVisualContext?: () => Promise<{
    annotationsContext: PdfAnnotationsContext;
    pageImage: { pageNumber: number; base64: string; mimeType: "image/jpeg" } | null;
  } | null>;
  selection: string;
  onClearSelection: () => void;
  onAppendToNote: (markdown: string) => void;
  onExecuteAction: (action: ClientAIAction) => Promise<ExecutedActionResult>;
  expanded?: boolean;
  onToggleExpand?: () => void;
  onClose?: () => void;
}

const SOCRATIC_KEY = "pos:study-socratic-mode";
const SOCRATIC_EVENT = "pos:study-socratic-change";

function subscribeSocratic(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(SOCRATIC_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(SOCRATIC_EVENT, cb);
  };
}

function getSocraticSnapshot(): boolean {
  try {
    return window.localStorage.getItem(SOCRATIC_KEY) !== "0";
  } catch {
    return true;
  }
}

export function AIPanel({
  repo,
  subjectName,
  catalog,
  note,
  pdfs,
  selectedPdfId,
  onSelectPdfId,
  hasActivePdfVisual = false,
  getActivePdfVisualContext,
  selection,
  onClearSelection,
  onAppendToNote,
  onExecuteAction,
  expanded = false,
  onToggleExpand,
  onClose,
}: AIPanelProps) {
  const {
    status,
    models,
    modelId,
    thinkingLevel,
    reasoning,
    setModelId,
    setThinkingLevel,
  } = useAIPreferences();
  const [includeNote, setIncludeNote] = useState(true);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [drafts, setDrafts] = useState<DraftAttachment[]>([]);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [rememberedIds, setRememberedIds] = useState<Set<string>>(new Set());

  const socraticMode = useSyncExternalStore(subscribeSocratic, getSocraticSnapshot, () => true);

  function updateSocraticMode(next: boolean) {
    try {
      window.localStorage.setItem(SOCRATIC_KEY, next ? "1" : "0");
      window.dispatchEvent(new Event(SOCRATIC_EVENT));
    } catch {
      // ignore
    }
  }

  const {
    conversations,
    activeConversationId,
    selectConversation,
    startNewChat,
    renameConversation,
    deleteConversation,
    persistTurnStart,
    persistAssistantReply,
  } = usePersistentChat({
    module: "estudio",
    contextId: note?.id ?? null,
    repo,
    onRestoreMessages: setMessages,
  });

  useChatDraftPersistence("estudio", input, setInput);

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const undoMapRef = useRef<Map<string, () => Promise<void>>>(new Map());

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, streaming]);

  const selectedPdf = pdfs.find((p) => p.id === selectedPdfId) ?? null;

  function patchActionItem(
    msgId: string,
    actionId: string,
    updater: (item: ChatActionItem) => ChatActionItem,
  ) {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId
          ? {
              ...m,
              actions: (m.actions ?? []).map((item) =>
                item.action.id === actionId ? updater(item) : item,
              ),
            }
          : m,
      ),
    );
  }

  async function runAutoAction(msgId: string, action: ClientAIAction) {
    const placeholder: ChatActionItem = { action, status: "applied", canUndo: false };
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId ? { ...m, actions: [...(m.actions ?? []), placeholder] } : m,
      ),
    );

    try {
      const res = await onExecuteAction(action);
      if (res.undo) undoMapRef.current.set(action.id, res.undo);
      patchActionItem(msgId, action.id, (item) => ({
        ...item,
        status: "applied",
        detail: res.detail ?? action.summary,
        canUndo: Boolean(res.undo),
      }));
    } catch (err) {
      patchActionItem(msgId, action.id, (item) => ({
        ...item,
        status: "failed",
        detail: err instanceof Error ? err.message : "No se pudo aplicar el cambio.",
        canUndo: false,
      }));
    }
  }

  async function handleConfirmAction(msgId: string, actionId: string) {
    const msg = messages.find((m) => m.id === msgId);
    const target = msg?.actions?.find((a) => a.action.id === actionId);
    if (!target) return;
    try {
      const res = await onExecuteAction(target.action);
      if (res.undo) undoMapRef.current.set(actionId, res.undo);
      patchActionItem(msgId, actionId, (item) => ({
        ...item,
        status: "confirmed",
        detail: res.detail ?? item.action.summary,
        canUndo: Boolean(res.undo),
      }));
    } catch (err) {
      patchActionItem(msgId, actionId, (item) => ({
        ...item,
        status: "failed",
        detail: err instanceof Error ? err.message : "Error al eliminar.",
      }));
    }
  }

  async function handleUndoAction(msgId: string, actionId: string) {
    const undoFn = undoMapRef.current.get(actionId);
    if (!undoFn) return;
    try {
      await undoFn();
      undoMapRef.current.delete(actionId);
      patchActionItem(msgId, actionId, (item) => ({
        ...item,
        status: "undone",
        canUndo: false,
      }));
    } catch (err) {
      patchActionItem(msgId, actionId, (item) => ({
        ...item,
        status: "failed",
        detail: err instanceof Error ? err.message : "No se pudo deshacer.",
      }));
    }
  }

  async function sendMessage(text: string, opts?: { action?: StudyAction; label?: string }) {
    const isGradeAction = opts?.action === "grade_attempt";
    const typedInput = input.trim();
    const trimmed = isGradeAction && typedInput ? typedInput : text.trim();
    const currentDrafts = !opts?.action || isGradeAction ? drafts : [];
    if ((!trimmed && currentDrafts.length === 0) || streaming) return;

    setAttachError(null);
    const assistantId = uid();

    const controller = new AbortController();
    abortRef.current = controller;
    setStreaming(true);

    let activeConvId = activeConversationId;
    let resolvedModelUsed: string | null = modelId ?? null;

    try {
      let incomingAttachments: AIIncomingAttachment[] = [];
      let persistedAttachments: ChatAttachmentMeta[] = [];

      if (currentDrafts.length > 0) {
        const prepared = await prepareAttachmentsForSend(currentDrafts, {
          repo,
          conversationId: activeConvId,
        });
        incomingAttachments = prepared.incoming;
        persistedAttachments = prepared.persisted;
      }

      const userMsg: ChatMessage = {
        id: uid(),
        role: "user",
        content: trimmed,
        label: opts?.label,
        attachments: persistedAttachments.length > 0 ? persistedAttachments : undefined,
      };
      const history = [...messages, userMsg];

      setMessages([...history, { id: assistantId, role: "assistant", content: "" }]);
      if (!opts?.action || isGradeAction) {
        setInput("");
        setDrafts([]);
      }

      try {
        activeConvId = await persistTurnStart({
          conversationId: activeConvId,
          text: opts?.label ? `${opts.label}: ${trimmed}` : trimmed,
          attachments: persistedAttachments,
          modelId,
        });
      } catch {
        // continuar aunque falle persistencia local/remota
      }

      let pdfAnnotationsContext: PdfAnnotationsContext | null = null;
      let visualPageImage: { pageNumber: number; base64: string; mimeType: "image/jpeg" } | null = null;
      if (selectedPdf && getActivePdfVisualContext) {
        const visualCtx = await getActivePdfVisualContext().catch(() => null);
        if (visualCtx) {
          pdfAnnotationsContext = visualCtx.annotationsContext;
          visualPageImage = visualCtx.pageImage;
        }
      }

      let pdfPayload: StudyRequestBody["pdf"] = null;
      if (selectedPdf) {
        if (selectedPdf.size > MAX_AI_PDF_BYTES) {
          if (!visualPageImage) {
            throw new Error(
              `"${selectedPdf.name}" (${formatBytes(selectedPdf.size)}) supera el límite de 3 MB para análisis directo en servidor (límite de 4,5 MB en Vercel). Ábrelo en el visor para analizar la página visible o copia fragmentos al chat.`,
            );
          }
        } else {
          const blob = await repo.getPdfBlob(selectedPdf);
          if (blob.size > MAX_AI_PDF_BYTES) {
            if (!visualPageImage) {
              throw new Error(
                `"${selectedPdf.name}" (${formatBytes(blob.size)}) supera el límite de 3 MB para análisis directo en servidor (límite de 4,5 MB en Vercel).`,
              );
            }
          } else {
            pdfPayload = { name: selectedPdf.name, base64: await blobToBase64(blob) };
          }
        }
      }

      if (visualPageImage) {
        incomingAttachments.push({
          kind: "image",
          name: `pagina_${visualPageImage.pageNumber}_anotada.jpg`,
          mimeType: visualPageImage.mimeType,
          base64: visualPageImage.base64,
        });
      }

      const { headers, memories } = await getAIRequestContext();

      let gradesSummary: string | undefined;
      try {
        gradesSummary = formatGradesSummaryForAI(loadGradesState());
      } catch {
        // ignore localStorage errors
      }

      const body: StudyRequestBody = {
        messages: history.map((m) => ({
          role: m.role,
          content: m.content || (m.attachments?.length ? "Analiza los archivos adjuntos." : ""),
        })),
        action: opts?.action,
        socraticMode,
        selection: selection || undefined,
        subjectName,
        gradesSummary,
        catalog,
        timeZone: getClientTimeZone(),
        reasoning,
        modelId,
        thinkingLevel,
        memories,
        note:
          includeNote && note
            ? { title: note.title, content: note.content }
            : null,
        pdf: pdfPayload,
        pdfAnnotationsContext,
        attachments: incomingAttachments.length > 0 ? incomingAttachments : undefined,
      };

      const res = await fetch("/api/ai/study", {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!res.ok) {
        if (res.status === 413) {
          throw new Error(
            "El archivo adjunto supera el límite de 4,5 MB por petición en Vercel (máximo ~3 MB de PDF). Prueba a seleccionar menos texto o copiar fragmentos clave.",
          );
        }
        const errJson = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(errJson?.error || `Error ${res.status} del servidor.`);
      }

      let streamErr: string | null = null;
      const collectedMedia: AIMediaItem[] = [];
      const finalText = await consumeAIStream(res, {
        onText: (fullText) => {
          const { cleanText } = parseMemoryTags(fullText);
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId ? { ...m, content: cleanText, statusLabel: undefined } : m,
            ),
          );
        },
        onStatus: (label) => {
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, statusLabel: label } : m)),
          );
        },
        onMeta: (meta) => {
          resolvedModelUsed = meta.modelId || meta.model;
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, modelMeta: meta } : m)),
          );
        },
        onSources: (sources: AISource[]) => {
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, sources } : m)),
          );
        },
        onMedia: (media: AIMediaItem[]) => {
          collectedMedia.push(...media);
          const snapshot = [...collectedMedia];
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, media: snapshot } : m)),
          );
        },
        onAction: (action: ClientAIAction) => {
          if (action.mode === "confirm") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, actions: [...(m.actions ?? []), { action, status: "pending" }] }
                  : m,
              ),
            );
          } else {
            void runAutoAction(assistantId, action);
          }
        },
        onError: (msg) => {
          streamErr = msg;
        },
      });

      if (streamErr) {
        throw new Error(streamErr);
      }

      const parsed = parseMemoryTags(finalText);
      if (parsed.memories.length > 0) {
        await Promise.all(parsed.memories.map((m) => saveAIMemory(m)));
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, content: parsed.cleanText, savedMemories: parsed.memories }
              : m,
          ),
        );
      }

      const assistantReply = parsed.cleanText.trim() || "_Sin respuesta del modelo._";
      if (!parsed.cleanText.trim()) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId && !(m.actions?.length) && !(m.media?.length)
              ? { ...m, content: "_Sin respuesta del modelo._", statusLabel: undefined }
              : { ...m, statusLabel: undefined },
          ),
        );
      }

      if (activeConvId) {
        await persistAssistantReply({
          conversationId: activeConvId,
          content: assistantReply,
          media: collectedMedia.length > 0 ? collectedMedia : undefined,
          modelUsed: resolvedModelUsed,
        }).catch(() => undefined);
      }
    } catch (err) {
      if ((err as Error).name === "AbortError") {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId && !m.content
              ? { ...m, content: "_Generación detenida._", statusLabel: undefined }
              : { ...m, statusLabel: undefined },
          ),
        );
      } else {
        const msg = err instanceof Error ? err.message : "Error inesperado.";
        setMessages((prev) => {
          const exists = prev.some((m) => m.id === assistantId);
          if (!exists) {
            setAttachError(msg);
            return prev;
          }
          return prev.map((m) =>
            m.id === assistantId
              ? { ...m, content: msg, error: true, statusLabel: undefined }
              : m,
          );
        });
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

  async function handleRememberMessage(id: string, text: string) {
    const clean = text.trim().slice(0, 500);
    if (!clean) return;
    await saveAIMemory({ category: "estudios", content: clean });
    setRememberedIds((prev) => new Set(prev).add(id));
  }

  return (
    <div className="flex flex-col h-full min-h-0 bg-canvas">
      {/* Cabecera */}
      <div className="px-3.5 py-2.5 border-b border-white/[0.06] space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="text-[13px] font-semibold text-label truncate">Consulta documental</div>
          <div className="flex items-center gap-1">
            <ChatHistoryBar
              conversations={conversations}
              activeConversationId={activeConversationId}
              disabled={streaming}
              onNewChat={() => {
                startNewChat();
                setMessages([]);
                setDrafts([]);
                setAttachError(null);
                undoMapRef.current.clear();
              }}
              onSelectConversation={async (id) => {
                const loaded = await selectConversation(id);
                setMessages(loaded);
                setDrafts([]);
                setAttachError(null);
                undoMapRef.current.clear();
              }}
              onRenameConversation={renameConversation}
              onDeleteConversation={async (id) => {
                const wasActive = activeConversationId === id;
                await deleteConversation(id);
                if (wasActive) {
                  setMessages([]);
                  undoMapRef.current.clear();
                }
              }}
            />
            {onToggleExpand && (
              <AIPanelExpandButton
                expanded={expanded}
                onToggle={onToggleExpand}
                restoreLabel="Estudio"
              />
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

        <div className="flex flex-wrap items-center justify-between gap-2">
          <ModelSelector
            variant="pill"
            align="left"
            models={models}
            modelId={modelId}
            thinkingLevel={thinkingLevel}
            onSelectModel={setModelId}
            onSelectThinking={setThinkingLevel}
            disabled={streaming}
          />

          <div
            role="group"
            aria-label="Modo pedagógico"
            title={
              socraticMode
                ? "Modo Activo (socrático): exige tu intento y da pistas antes de revelar la solución."
                : "Modo Directo: entrega explicaciones y resoluciones completas al instante."
            }
            className="inline-flex items-center rounded-lg bg-surface p-0.5 border border-white/[0.08] shrink-0"
          >
            <button
              type="button"
              disabled={streaming}
              onClick={() => updateSocraticMode(true)}
              className={cn(
                "rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors",
                socraticMode
                  ? "bg-accent/20 text-accent"
                  : "text-label-3 hover:text-label-2",
              )}
            >
              Activo
            </button>
            <button
              type="button"
              disabled={streaming}
              onClick={() => updateSocraticMode(false)}
              className={cn(
                "rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors",
                !socraticMode
                  ? "bg-elevated-2 text-label"
                  : "text-label-3 hover:text-label-2",
              )}
            >
              Directo
            </button>
          </div>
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
          {hasActivePdfVisual && selectedPdf && (
            <span
              title="La IA recibe la página actual con tus dibujos y puede editarlos"
              className="inline-flex items-center gap-1 rounded-md bg-sys-purple/12 border border-sys-purple/25 px-2 py-0.5 text-[10.5px] font-medium text-label-2"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-sys-purple" />
              <span>Trazos visibles para IA</span>
            </span>
          )}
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

      {/* Acciones rápidas en 1 clic (solo antes del primer mensaje) */}
      {messages.length === 0 && (
        <div className="px-3 py-2.5 border-b border-white/[0.06] grid grid-cols-2 gap-1.5">
          {QUICK_ACTIONS.map((qa) => {
            const canRun =
              qa.id === "grade_attempt"
                ? Boolean(note || selectedPdf || selection.trim() || drafts.length > 0 || input.trim())
                : Boolean(note || selectedPdf);
            return (
              <button
                key={qa.id}
                type="button"
                disabled={streaming || !canRun}
                onClick={() =>
                  sendMessage(
                    qa.id === "grade_attempt" && input.trim() ? input.trim() : qa.userText,
                    { action: qa.id, label: qa.label },
                  )
                }
                title={qa.label}
                className="rounded-lg bg-surface hover:bg-elevated border border-white/[0.07] hover:border-white/[0.13] disabled:opacity-40 disabled:pointer-events-none px-2.5 py-2 text-left text-[11.5px] font-medium text-label-2 hover:text-label transition-colors leading-snug"
              >
                {qa.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Historial de consulta */}
      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto px-3 py-3">
        <div
          className={cn(
            messages.length === 0 ? "h-full" : "space-y-3",
            expanded && "max-w-4xl mx-auto w-full py-2",
          )}
        >
        {messages.length === 0 ? (
          <div className="h-full flex items-center justify-center text-center px-5 py-8">
            <p className="text-[12.5px] text-label-3 leading-relaxed">
              Consulta apuntes, busca información verificada en internet o pídele que cree y edite
              asignaturas o notas directamente.
            </p>
          </div>
        ) : (
          messages.map((msg, idx) => {
            const isLastAssistant = streaming && idx === messages.length - 1 && msg.role === "assistant";
            return (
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
                  <div className="space-y-1.5">
                    {(msg.label || msg.content) && (
                      <div className="whitespace-pre-wrap leading-relaxed">
                        {msg.label ? (
                          <span className="font-medium text-label">{msg.label}</span>
                        ) : (
                          msg.content
                        )}
                      </div>
                    )}
                    <ChatMessageAttachments attachments={msg.attachments} repo={repo} />
                    {!msg.label && msg.content.trim().length > 0 && (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => void handleRememberMessage(msg.id, msg.content)}
                          className={cn(
                            "inline-flex items-center gap-1 text-[10.5px] transition-colors",
                            rememberedIds.has(msg.id)
                              ? "text-sys-purple"
                              : "text-label-3 hover:text-label",
                          )}
                        >
                          <Brain className="w-3 h-3" />
                          <span>{rememberedIds.has(msg.id) ? "Recordado" : "Recordar esto"}</span>
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {msg.content ? (
                      <MarkdownRenderer content={msg.content} compact />
                    ) : !msg.statusLabel && !(msg.actions?.length) ? (
                      <span className="inline-block w-1.5 h-3.5 bg-label-2 animate-pulse-soft" />
                    ) : null}

                    <AIMessageExtras
                      statusLabel={msg.statusLabel}
                      isStreaming={isLastAssistant}
                      actions={msg.actions}
                      sources={msg.sources}
                      media={msg.media}
                      savedMemories={msg.savedMemories}
                      modelMeta={msg.modelMeta}
                      onUndoAction={(aid) => void handleUndoAction(msg.id, aid)}
                      onConfirmAction={(aid) => void handleConfirmAction(msg.id, aid)}
                      onCancelAction={(aid) =>
                        patchActionItem(msg.id, aid, (item) => ({
                          ...item,
                          status: "cancelled",
                        }))
                      }
                      onInsertMediaToNote={
                        note
                          ? (item) => {
                              const label = (item.caption || item.alt || "Imagen").replace(/[\[\]]/g, "");
                              onAppendToNote(`![${label}](${item.url})`);
                            }
                          : undefined
                      }
                    />

                    {msg.content && !msg.error && !streaming && (
                      <div className="flex flex-wrap items-center gap-3 pt-1">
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
                        <button
                          type="button"
                          onClick={() => void handleRememberMessage(msg.id, msg.content)}
                          className={cn(
                            "inline-flex items-center gap-1 text-[11px] transition-colors",
                            rememberedIds.has(msg.id)
                              ? "text-sys-purple"
                              : "text-label-3 hover:text-label",
                          )}
                        >
                          <Brain className="w-3 h-3" />
                          <span>{rememberedIds.has(msg.id) ? "Recordado" : "Recordar esto"}</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
        </div>
      </div>

      {/* Entrada de consulta */}
      <div className="p-3 border-t border-white/[0.06]">
        <div className={cn(expanded && "max-w-4xl mx-auto w-full")}>
          <ChatComposer
            value={input}
            onChange={setInput}
            drafts={drafts}
            onDraftsChange={setDrafts}
            onSend={() => void sendMessage(input)}
            onStop={handleStop}
            streaming={streaming}
            error={attachError}
            onError={setAttachError}
            placeholder="Consulta, adjunta imágenes/PDFs/Word o pide editar apuntes…"
          />
        </div>
      </div>
    </div>
  );
}

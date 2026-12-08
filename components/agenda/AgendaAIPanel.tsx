"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Brain,
  Check,
  Copy,
  PanelRightClose,
} from "lucide-react";
import { MarkdownRenderer } from "@/components/markdown/MarkdownRenderer";
import { AIPanelExpandButton, AIMessageExtras } from "@/components/ui/AIMessageExtras";
import { ChatComposer } from "@/components/ui/ChatComposer";
import { ChatHistoryBar } from "@/components/ui/ChatHistoryBar";
import { ChatMessageAttachments } from "@/components/ui/ChatMessageAttachments";
import { ModelSelector } from "@/components/ui/ModelSelector";
import { WORKSPACE_QUICK_ACTIONS } from "@/lib/agenda-prompts";
import { prepareAttachmentsForSend, type DraftAttachment } from "@/lib/ai-attachments";
import { consumeAIStream, getAIRequestContext, saveAIMemory } from "@/lib/ai-client";
import { parseMemoryTags } from "@/lib/ai-memory";
import { useAIPreferences } from "@/lib/ai-preferences";
import type {
  AIIncomingAttachment,
  AIMediaItem,
  AISource,
  CalendarEventItem,
  ChatActionItem,
  ChatAttachmentMeta,
  ChatMessage,
  ClientAIAction,
  EmailMessageItem,
  WorkspaceAIRequestBody,
  WorkspaceQuickAction,
} from "@/lib/types";
import {
  mediaItemsToAttachments,
  useChatDraftPersistence,
  usePersistentChat,
} from "@/lib/use-persistent-chat";
import { cn, uid } from "@/lib/utils";

export interface WorkspaceActionResult {
  detail?: string;
  undo?: () => Promise<void>;
}

interface AgendaAIPanelProps {
  events: CalendarEventItem[];
  emails: EmailMessageItem[];
  focusedEmail: EmailMessageItem | null;
  onExecuteAction: (action: ClientAIAction) => Promise<WorkspaceActionResult>;
  expanded?: boolean;
  onToggleExpand?: () => void;
  onClose?: () => void;
}

export function AgendaAIPanel({
  events,
  emails,
  focusedEmail,
  onExecuteAction,
  expanded = false,
  onToggleExpand,
  onClose,
}: AgendaAIPanelProps) {
  const {
    status,
    models,
    modelId,
    thinkingLevel,
    reasoning,
    setModelId,
    setThinkingLevel,
  } = useAIPreferences();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [drafts, setDrafts] = useState<DraftAttachment[]>([]);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [rememberedIds, setRememberedIds] = useState<Set<string>>(new Set());

  const {
    repo,
    ensureRepo,
    conversations,
    activeConversationId,
    selectConversation,
    startNewChat,
    renameConversation,
    deleteConversation,
    persistTurnStart,
    persistAssistantReply,
  } = usePersistentChat({
    module: "agenda",
    contextId: focusedEmail?.id ?? null,
    onRestoreMessages: setMessages,
  });

  useChatDraftPersistence("agenda", input, setInput);

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const undoMapRef = useRef<Map<string, () => Promise<void>>>(new Map());

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, streaming]);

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
        detail: err instanceof Error ? err.message : "No se pudo completar la acción.",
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

  function handleCancelAction(msgId: string, actionId: string) {
    patchActionItem(msgId, actionId, (item) => ({
      ...item,
      status: "cancelled",
      canUndo: false,
    }));
  }

  async function sendMessage(
    text: string,
    opts?: { action?: WorkspaceQuickAction; label?: string },
  ) {
    const trimmed = text.trim();
    const currentDrafts = opts?.action ? [] : drafts;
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
        const activeRepo = await ensureRepo();
        const prepared = await prepareAttachmentsForSend(currentDrafts, {
          repo: activeRepo,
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
      if (!opts?.action) {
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
        // continuar aunque falle persistencia
      }

      const { headers, memories } = await getAIRequestContext();

      const body: WorkspaceAIRequestBody = {
        mode: "chat",
        messages: history.map((m) => ({
          role: m.role,
          content: m.content || (m.attachments?.length ? "Analiza los archivos adjuntos." : ""),
        })),
        action: opts?.action,
        events,
        emails,
        focusedEmail,
        attachments: incomingAttachments.length > 0 ? incomingAttachments : undefined,
        reasoning,
        modelId,
        thinkingLevel,
        memories,
      };

      const res = await fetch("/api/ai/workspace", {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!res.ok) {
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

      if (streamErr) throw new Error(streamErr);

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
          attachments:
            collectedMedia.length > 0 ? mediaItemsToAttachments(collectedMedia) : undefined,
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

  function handleCopy(id: string, text: string) {
    navigator.clipboard?.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1500);
  }

  async function handleRememberMessage(id: string, text: string) {
    const clean = text.trim().slice(0, 500);
    if (!clean) return;
    await saveAIMemory({ category: "preferencias", content: clean });
    setRememberedIds((prev) => new Set(prev).add(id));
  }

  return (
    <div className="flex flex-col h-full min-h-0 bg-canvas">
      {/* Cabecera */}
      <div className="px-3.5 py-2.5 border-b border-white/[0.06] space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="text-[13px] font-semibold text-label truncate">Asistente Agenda y Correo</div>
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
                restoreLabel="Agenda"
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
      </div>

      {status && !status.configured && (
        <div className="mx-3 mt-3 rounded-lg bg-surface border border-white/[0.08] p-3 text-[12px] text-label-2 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 text-label-3 shrink-0 mt-0.5" />
          <div className="leading-relaxed">
            Configura una clave en <code className="font-mono text-label">.env.local</code>{" "}
            (Gemini, OpenRouter, Groq u Ollama) para activar el asistente.
          </div>
        </div>
      )}

      {/* Contexto activo */}
      <div className="px-3 py-2 border-b border-white/[0.06] flex items-center justify-between text-[11px] font-mono text-label-3">
        <span>{events.length} eventos</span>
        <span>·</span>
        <span>{emails.length} correos</span>
        {focusedEmail && <span className="truncate max-w-[110px] text-accent">1 abierto</span>}
      </div>

      {/* Acciones rápidas en 1 clic (solo antes del primer mensaje) */}
      {messages.length === 0 && (
        <div className="px-3 py-2.5 border-b border-white/[0.06] space-y-1.5">
          {WORKSPACE_QUICK_ACTIONS.map((qa) => (
            <button
              key={qa.id}
              type="button"
              disabled={streaming}
              onClick={() => void sendMessage(qa.prompt, { action: qa.id, label: qa.label })}
              className="w-full rounded-lg bg-surface hover:bg-elevated border border-white/[0.07] hover:border-white/[0.13] disabled:opacity-40 px-2.5 py-2 text-left text-[11.5px] font-medium text-label-2 hover:text-label transition-colors leading-snug"
            >
              {qa.label}
            </button>
          ))}
        </div>
      )}

      {/* Conversación */}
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
              Pídeme añadir o quitar citas, detectar fechas en correos o redactar y enviar un correo
              directamente.
            </p>
          </div>
        ) : (
          messages.map((msg, idx) => {
            const isLastAssistant =
              streaming && idx === messages.length - 1 && msg.role === "assistant";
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
                        {msg.label ? <span className="font-medium text-label">{msg.label}</span> : msg.content}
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
                      onUndoAction={(actionId) => void handleUndoAction(msg.id, actionId)}
                      onConfirmAction={(actionId) => void handleConfirmAction(msg.id, actionId)}
                      onCancelAction={(actionId) => handleCancelAction(msg.id, actionId)}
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

      {/* Entrada */}
      <div className="p-3 border-t border-white/[0.06]">
        <div className={cn(expanded && "max-w-4xl mx-auto w-full")}>
          <ChatComposer
            value={input}
            onChange={setInput}
            drafts={drafts}
            onDraftsChange={setDrafts}
            onSend={() => void sendMessage(input)}
            onStop={() => abortRef.current?.abort()}
            streaming={streaming}
            error={attachError}
            onError={setAttachError}
            placeholder="Añade una cita, adjunta un PDF/imagen o redacta un correo…"
          />
        </div>
      </div>
    </div>
  );
}

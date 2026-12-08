"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  AlertCircle,
  BookOpen,
  Brain,
  Calendar,
  CalendarClock,
  Check,
  Copy,
  Layers,
  Menu,
  MessageSquare,
  Newspaper,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Wallet,
  X,
} from "lucide-react";
import { MarkdownRenderer } from "@/components/markdown/MarkdownRenderer";
import { AIMessageExtras } from "@/components/ui/AIMessageExtras";
import { ChatComposer } from "@/components/ui/ChatComposer";
import { ChatMessageAttachments } from "@/components/ui/ChatMessageAttachments";
import { ModelSelector } from "@/components/ui/ModelSelector";
import { prepareAttachmentsForSend, type DraftAttachment } from "@/lib/ai-attachments";
import { consumeAIStream, getAIRequestContext, saveAIMemory } from "@/lib/ai-client";
import { parseMemoryTags } from "@/lib/ai-memory";
import { useAIPreferences } from "@/lib/ai-preferences";
import { executeGlobalClientAction } from "@/lib/global-ai-actions";
import { GLOBAL_CHAT_STARTERS } from "@/lib/global-chat-prompts";
import {
  buildFullAppContextSummary,
  countAllEnabledContextToggles,
} from "@/lib/global-context-builder";
import type { Repository } from "@/lib/storage";
import type {
  AIConversation,
  AIConversationModule,
  AIIncomingAttachment,
  AIMediaItem,
  AISource,
  ChatActionItem,
  ChatAttachmentMeta,
  ChatMessage,
  ClientAIAction,
  GlobalAIRequestBody,
  GlobalChatContextToggles,
} from "@/lib/types";
import {
  useChatDraftPersistence,
  usePersistentChat,
} from "@/lib/use-persistent-chat";
import { cn, DEFAULT_APP_TIMEZONE, formatRelative, uid } from "@/lib/utils";

const CONTEXT_TOGGLES_KEY = "pos:global-chat-context-v2";
const CONTEXT_TOGGLES_EVENT = "pos:global-chat-context-change";
export const GLOBAL_CHAT_QUERY_EVENT = "pos:global-chat-query";

const DEFAULT_TOGGLES: GlobalChatContextToggles = {
  includeNotes: true,
  includeFlashcards: true,
  includeExams: true,
  includeBriefing: true,
  includePortfolio: true,
  includeAgenda: true,
};

let cachedTogglesRaw: string | null = null;
let cachedTogglesSnapshot: GlobalChatContextToggles = DEFAULT_TOGGLES;

function subscribeToggles(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(CONTEXT_TOGGLES_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(CONTEXT_TOGGLES_EVENT, cb);
  };
}

function getTogglesSnapshot(): GlobalChatContextToggles {
  try {
    const raw = window.localStorage.getItem(CONTEXT_TOGGLES_KEY);
    if (!raw) return DEFAULT_TOGGLES;
    if (raw === cachedTogglesRaw) return cachedTogglesSnapshot;
    const parsed = JSON.parse(raw) as Partial<GlobalChatContextToggles>;
    cachedTogglesRaw = raw;
    cachedTogglesSnapshot = {
      includeNotes: parsed.includeNotes ?? true,
      includeFlashcards: parsed.includeFlashcards ?? true,
      includeExams: parsed.includeExams ?? true,
      includeBriefing: parsed.includeBriefing ?? true,
      includePortfolio: parsed.includePortfolio ?? true,
      includeAgenda: parsed.includeAgenda ?? true,
    };
    return cachedTogglesSnapshot;
  } catch {
    return DEFAULT_TOGGLES;
  }
}

const MODULE_META: Record<
  AIConversationModule,
  { label: string; shortLabel: string; badgeClass: string }
> = {
  global: {
    label: "Global",
    shortLabel: "Global",
    badgeClass: "bg-accent/15 text-accent border-accent/30",
  },
  estudio: {
    label: "Estudio",
    shortLabel: "Estudio",
    badgeClass: "bg-sys-indigo/15 text-sys-indigo border-sys-indigo/30",
  },
  briefing: {
    label: "Briefing",
    shortLabel: "Briefing",
    badgeClass: "bg-sys-orange/15 text-sys-orange border-sys-orange/30",
  },
  economia: {
    label: "Economía",
    shortLabel: "Economía",
    badgeClass: "bg-sys-green/15 text-sys-green border-sys-green/30",
  },
  agenda: {
    label: "Agenda",
    shortLabel: "Agenda",
    badgeClass: "bg-sys-teal/15 text-sys-teal border-sys-teal/30",
  },
};

const QUICK_MODULE_LINKS = [
  { href: "/estudio", label: "Estudio", Icon: BookOpen },
  { href: "/flashcards", label: "Flashcards", Icon: Layers },
  { href: "/briefing", label: "Briefing", Icon: Newspaper },
  { href: "/economia", label: "Economía", Icon: Wallet },
  { href: "/agenda", label: "Agenda", Icon: Calendar },
] as const;

type ModuleFilter = "all" | AIConversationModule;

export function GlobalChatWorkspace() {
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

  const hasInitialUrlQuery = () =>
    Boolean(new URLSearchParams(window.location.search).get("q")?.trim());

  const {
    repo,
    ensureRepo,
    conversations,
    activeConversationId,
    activeConversation,
    loadingHistory,
    selectConversation,
    startNewChat,
    renameConversation,
    deleteConversation,
    persistTurnStart,
    persistAssistantReply,
  } = usePersistentChat({
    module: "global",
    includeAllModules: true,
    shouldRestore: () => !hasInitialUrlQuery(),
    onRestoreMessages: setMessages,
  });

  useChatDraftPersistence("global", input, setInput, hasInitialUrlQuery);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [historyFilter, setHistoryFilter] = useState("");
  const [moduleFilter, setModuleFilter] = useState<ModuleFilter>("all");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const toggles = useSyncExternalStore(
    subscribeToggles,
    getTogglesSnapshot,
    () => DEFAULT_TOGGLES,
  );

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const activeRepoRef = useRef<Repository | null>(null);
  const undoMapRef = useRef<Map<string, () => Promise<void>>>(new Map());

  useEffect(() => {
    if (repo) activeRepoRef.current = repo;
  }, [repo]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, streaming]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const q = params.get("q");
    let timer: number | undefined;
    if (q && q.trim()) {
      timer = window.setTimeout(() => setInput(q.trim()), 0);
    }
    const onQueryEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<{ query?: string }>).detail;
      if (detail?.query?.trim()) {
        setInput(detail.query.trim());
      }
    };
    window.addEventListener(GLOBAL_CHAT_QUERY_EVENT, onQueryEvent);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      window.removeEventListener(GLOBAL_CHAT_QUERY_EVENT, onQueryEvent);
    };
  }, []);

  function persistToggles(next: GlobalChatContextToggles) {
    try {
      window.localStorage.setItem(CONTEXT_TOGGLES_KEY, JSON.stringify(next));
      window.dispatchEvent(new Event(CONTEXT_TOGGLES_EVENT));
    } catch {
      // ignore
    }
  }

  function updateToggle(key: keyof GlobalChatContextToggles) {
    const current = getTogglesSnapshot();
    persistToggles({ ...current, [key]: !current[key] });
  }

  function toggleAllContext() {
    const current = getTogglesSnapshot();
    const allEnabled = countAllEnabledContextToggles(current) === 6;
    const nextValue = !allEnabled;
    persistToggles({
      includeNotes: nextValue,
      includeFlashcards: nextValue,
      includeExams: nextValue,
      includeBriefing: nextValue,
      includePortfolio: nextValue,
      includeAgenda: nextValue,
    });
  }

  const filteredConversations = useMemo(() => {
    const q = historyFilter.trim().toLowerCase();
    return conversations.filter((c) => {
      if (moduleFilter !== "all" && c.module !== moduleFilter) return false;
      if (q && !c.title.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [conversations, historyFilter, moduleFilter]);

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

  async function runAutoAction(msgId: string, action: ClientAIAction, activeRepo: Repository) {
    const placeholder: ChatActionItem = { action, status: "applied", canUndo: false };
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId ? { ...m, actions: [...(m.actions ?? []), placeholder] } : m,
      ),
    );

    try {
      const res = await executeGlobalClientAction(activeRepo, action);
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
      const activeRepo = activeRepoRef.current ?? (await ensureRepo());
      const res = await executeGlobalClientAction(activeRepo, target.action);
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
        detail: err instanceof Error ? err.message : "No se pudo ejecutar la acción.",
        canUndo: false,
      }));
    }
  }

  function handleCancelAction(msgId: string, actionId: string) {
    patchActionItem(msgId, actionId, (item) => ({
      ...item,
      status: "cancelled",
      detail: "Acción cancelada",
      canUndo: false,
    }));
  }

  async function handleUndoAction(msgId: string, actionId: string) {
    const undo = undoMapRef.current.get(actionId);
    if (!undo) return;
    try {
      await undo();
      undoMapRef.current.delete(actionId);
      patchActionItem(msgId, actionId, (item) => ({
        ...item,
        status: "undone",
        detail: "Cambio deshecho",
        canUndo: false,
      }));
    } catch (err) {
      patchActionItem(msgId, actionId, (item) => ({
        ...item,
        status: "failed",
        detail: err instanceof Error ? err.message : "No se pudo deshacer el cambio.",
        canUndo: false,
      }));
    }
  }

  async function sendMessage(overrideText?: string) {
    const trimmed = (overrideText ?? input).trim();
    if ((!trimmed && drafts.length === 0) || streaming) return;

    setAttachError(null);
    const assistantId = uid();
    const controller = new AbortController();
    abortRef.current = controller;
    setStreaming(true);

    let activeConvId = activeConversationId;
    let resolvedModelUsed: string | null = modelId ?? null;

    try {
      const activeRepo = await ensureRepo();
      activeRepoRef.current = activeRepo;

      let incomingAttachments: AIIncomingAttachment[] = [];
      let persistedAttachments: ChatAttachmentMeta[] = [];
      if (drafts.length > 0) {
        const prepared = await prepareAttachmentsForSend(drafts, {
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
        attachments: persistedAttachments.length > 0 ? persistedAttachments : undefined,
      };
      const history = [...messages, userMsg];

      setMessages([...history, { id: assistantId, role: "assistant", content: "" }]);
      if (!overrideText) {
        setInput("");
      } else {
        setInput("");
      }
      setDrafts([]);

      try {
        activeConvId = await persistTurnStart({
          conversationId: activeConvId,
          text: trimmed,
          attachments: persistedAttachments,
          modelId,
        });
      } catch {
        // continuar aunque falle persistencia
      }

      const [{ headers, memories }, contextSummary] = await Promise.all([
        getAIRequestContext(),
        buildFullAppContextSummary(activeRepo, toggles),
      ]);

      const timeZone =
        typeof Intl !== "undefined"
          ? Intl.DateTimeFormat().resolvedOptions().timeZone || DEFAULT_APP_TIMEZONE
          : DEFAULT_APP_TIMEZONE;

      const body: GlobalAIRequestBody = {
        messages: history.map((m) => ({
          role: m.role,
          content: m.content || (m.attachments?.length ? "Analiza los archivos adjuntos." : ""),
        })),
        attachments: incomingAttachments.length > 0 ? incomingAttachments : undefined,
        contextSummary,
        timeZone,
        reasoning,
        modelId,
        thinkingLevel,
        memories,
      };

      const res = await fetch("/api/ai/chat", {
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
          if (action.mode === "auto") {
            void runAutoAction(assistantId, action, activeRepo);
          } else {
            const pendingItem: ChatActionItem = {
              action,
              status: "pending",
              canUndo: false,
            };
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, actions: [...(m.actions ?? []), pendingItem] }
                  : m,
              ),
            );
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
            m.id === assistantId && !(m.media?.length)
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

  function startEdit(conv: AIConversation) {
    setEditingId(conv.id);
    setEditTitle(conv.title);
  }

  async function commitEdit(id: string) {
    const trimmed = editTitle.trim();
    setEditingId(null);
    if (!trimmed) return;
    await renameConversation(id, trimmed);
  }

  function handleNewChat() {
    if (streaming) return;
    startNewChat();
    setMessages([]);
    setDrafts([]);
    setAttachError(null);
    setMobileDrawerOpen(false);
  }

  async function handleSelectConversation(id: string) {
    if (streaming) return;
    const loaded = await selectConversation(id);
    setMessages(loaded);
    setDrafts([]);
    setAttachError(null);
    setMobileDrawerOpen(false);
  }

  const sidebarContent = (
    <div className="flex flex-col h-full min-h-0 bg-canvas">
      <div className="p-3 border-b border-white/[0.06] space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12px] font-semibold text-label flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-accent" />
            <span>Chats Globales</span>
          </span>
          <button
            type="button"
            disabled={streaming}
            onClick={handleNewChat}
            className="inline-flex items-center gap-1 rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-45 px-2.5 py-1 text-[11.5px] font-medium text-white transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Nuevo chat</span>
          </button>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-label-3 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={historyFilter}
            onChange={(e) => setHistoryFilter(e.target.value)}
            placeholder="Filtrar todos los chats…"
            className="w-full rounded-lg bg-surface border border-white/[0.07] pl-8 pr-2.5 py-1 text-[12px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent/50"
          />
        </div>

        <div className="flex flex-wrap gap-1 pt-0.5">
          {(
            [
              { id: "all", label: "Todos" },
              { id: "global", label: "Global" },
              { id: "estudio", label: "Estudio" },
              { id: "briefing", label: "Briefing" },
              { id: "economia", label: "Economía" },
              { id: "agenda", label: "Agenda" },
            ] as const
          ).map((tab) => {
            const active = moduleFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setModuleFilter(tab.id)}
                className={cn(
                  "rounded-md px-1.5 py-0.5 text-[10px] font-medium border transition-colors",
                  active
                    ? "bg-accent/15 border-accent/40 text-accent"
                    : "bg-surface/70 border-white/[0.07] text-label-3 hover:text-label-2",
                )}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-0.5">
        {loadingHistory ? (
          <div className="py-8 text-center text-[12px] text-label-3">Cargando historial…</div>
        ) : filteredConversations.length === 0 ? (
          <div className="py-10 px-3 text-center space-y-1">
            <MessageSquare className="w-5 h-5 text-label-3 mx-auto" />
            <p className="text-[12px] text-label-2">
              {historyFilter || moduleFilter !== "all" ? "Sin coincidencias" : "Sin chats guardados aún"}
            </p>
            <p className="text-[11px] text-label-3">
              Aquí aparecen tus conversaciones de toda la app (Global, Estudio, Briefing, Economía y Agenda).
            </p>
          </div>
        ) : (
          filteredConversations.map((conv) => {
            const isActive = conv.id === activeConversationId;
            const isEditing = editingId === conv.id;
            const modMeta = MODULE_META[conv.module] ?? MODULE_META.global;

            return (
              <div
                key={conv.id}
                className={cn(
                  "group flex items-center gap-1.5 rounded-lg px-2.5 py-2 transition-colors",
                  isActive
                    ? "bg-accent/15 border border-accent/30"
                    : "border border-transparent hover:bg-white/[0.05]",
                )}
              >
                {isEditing ? (
                  <div className="flex-1 flex items-center gap-1 min-w-0">
                    <input
                      type="text"
                      autoFocus
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void commitEdit(conv.id);
                        } else if (e.key === "Escape") {
                          setEditingId(null);
                        }
                      }}
                      className="flex-1 min-w-0 rounded bg-surface border border-white/[0.15] px-1.5 py-0.5 text-[12px] text-label focus:outline-none focus:border-accent"
                    />
                    <button
                      type="button"
                      onClick={() => void commitEdit(conv.id)}
                      className="rounded p-1 text-sys-green hover:bg-white/[0.07]"
                    >
                      <Check className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="rounded p-1 text-label-3 hover:text-label hover:bg-white/[0.07]"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={streaming}
                      onClick={() => void handleSelectConversation(conv.id)}
                      className="flex-1 min-w-0 text-left disabled:opacity-50"
                    >
                      <div
                        className={cn(
                          "text-[12.5px] font-medium truncate",
                          isActive ? "text-accent" : "text-label",
                        )}
                      >
                        {conv.title}
                      </div>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <span
                          className={cn(
                            "rounded border px-1 py-0 text-[9.5px] font-medium leading-4",
                            modMeta.badgeClass,
                          )}
                        >
                          {modMeta.shortLabel}
                        </span>
                        <span className="text-[10.5px] text-label-3 truncate">
                          {formatRelative(conv.updatedAt)}
                        </span>
                      </div>
                    </button>

                    <div className="flex items-center gap-0.5 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity shrink-0">
                      <button
                        type="button"
                        onClick={() => startEdit(conv)}
                        title="Renombrar"
                        className="rounded p-1 text-label-3 hover:text-label hover:bg-white/[0.08] transition-colors"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const wasActive = activeConversationId === conv.id;
                          void deleteConversation(conv.id).then(() => {
                            if (wasActive) setMessages([]);
                          });
                        }}
                        title="Eliminar chat"
                        className="rounded p-1 text-label-3 hover:text-sys-red hover:bg-sys-red/10 transition-colors"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Accesos directos a toda la app */}
      <div className="shrink-0 p-2.5 border-t border-white/[0.06] bg-surface/40 space-y-1.5">
        <div className="text-[10px] font-mono uppercase tracking-wider text-label-3 px-0.5">
          Accesos de la app
        </div>
        <div className="grid grid-cols-3 gap-1">
          {QUICK_MODULE_LINKS.map(({ href, label, Icon }) => (
            <Link
              key={href}
              href={href}
              onClick={() => setMobileDrawerOpen(false)}
              className="flex items-center gap-1 rounded-md bg-surface hover:bg-elevated border border-white/[0.07] px-2 py-1 text-[10.5px] text-label-2 hover:text-label transition-colors truncate"
            >
              <Icon className="w-3 h-3 shrink-0 text-label-3" />
              <span className="truncate">{label}</span>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex h-full min-h-0 bg-base overflow-hidden relative">
      {/* Sidebar historial escritorio */}
      {sidebarOpen && (
        <aside className="hidden md:flex w-[264px] shrink-0 border-r border-white/[0.08] flex-col min-h-0">
          {sidebarContent}
        </aside>
      )}

      {/* Drawer móvil */}
      {mobileDrawerOpen && (
        <div
          className="md:hidden fixed inset-0 z-50 flex bg-black/65 backdrop-blur-sm animate-fade-in"
          onClick={() => setMobileDrawerOpen(false)}
        >
          <div
            className="w-[82vw] max-w-[300px] h-full border-r border-white/[0.1] bg-canvas shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Área principal */}
      <div className="flex-1 min-w-0 flex flex-col min-h-0">
        {/* Cabecera */}
        <header className="shrink-0 px-3 sm:px-5 py-2.5 border-b border-white/[0.07] bg-canvas/70 backdrop-blur-md space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(true)}
                className="md:hidden rounded-lg p-1.5 text-label-2 hover:text-label hover:bg-white/[0.06]"
                aria-label="Abrir historial"
              >
                <Menu className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setSidebarOpen((v) => !v)}
                className="hidden md:inline-flex rounded-lg p-1.5 text-label-3 hover:text-label hover:bg-white/[0.06] transition-colors"
                title={sidebarOpen ? "Ocultar historial" : "Mostrar historial"}
              >
                {sidebarOpen ? (
                  <PanelLeftClose className="w-4 h-4" />
                ) : (
                  <PanelLeftOpen className="w-4 h-4" />
                )}
              </button>

              <div className="min-w-0">
                <h1 className="text-[14px] font-semibold text-label truncate">
                  {activeConversation?.title || "Chat Global (Copiloto)"}
                </h1>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <ModelSelector
                variant="pill"
                align="right"
                models={models}
                modelId={modelId}
                thinkingLevel={thinkingLevel}
                onSelectModel={setModelId}
                onSelectThinking={setThinkingLevel}
                disabled={streaming}
              />
            </div>
          </div>

          {/* Toggles de contexto transversal (toda la app) */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={toggleAllContext}
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold border transition-colors",
                countAllEnabledContextToggles(toggles) === 6
                  ? "bg-accent border-accent text-white"
                  : "bg-surface border-white/[0.1] text-label-2 hover:text-label",
              )}
              title="Activar o desactivar contexto completo de toda la app"
            >
              <Sparkles className="w-3 h-3" />
              <span>Toda la app</span>
            </button>
            {(
              [
                { key: "includeNotes", label: "Apuntes y PDFs", Icon: BookOpen },
                { key: "includeFlashcards", label: "Flashcards", Icon: Layers },
                { key: "includeExams", label: "Exámenes", Icon: CalendarClock },
                { key: "includeBriefing", label: "Briefing", Icon: Newspaper },
                { key: "includePortfolio", label: "Economía y DCA", Icon: Wallet },
                { key: "includeAgenda", label: "Agenda y Gmail", Icon: Calendar },
              ] as const
            ).map(({ key, label, Icon }) => {
              const active = toggles[key];
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => updateToggle(key)}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium border transition-colors",
                    active
                      ? "bg-accent/15 border-accent/40 text-accent"
                      : "bg-surface border-white/[0.08] text-label-3 hover:text-label-2",
                  )}
                >
                  <Icon className="w-3 h-3" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </header>

        {status && !status.configured && (
          <div className="max-w-3xl w-full mx-auto px-4 pt-3">
            <div className="rounded-xl bg-surface border border-white/[0.08] p-3 text-[12px] text-label-2 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-label-3 shrink-0 mt-0.5" />
              <div>
                Configura una clave en <code className="font-mono text-label">.env.local</code>{" "}
                (Gemini, Vertex AI, OpenRouter, Groq u Ollama) para usar el Copiloto Global.
              </div>
            </div>
          </div>
        )}

        {/* Mensajes */}
        <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-6 py-5">
          <div className="max-w-3xl mx-auto space-y-5">
            {messages.length === 0 ? (
              <div className="py-10 sm:py-16 space-y-7">
                <div className="text-center space-y-2">
                  <div className="w-11 h-11 rounded-2xl bg-accent/15 border border-accent/30 text-accent flex items-center justify-center mx-auto">
                    <Sparkles className="w-5 h-5" />
                  </div>
                  <h2 className="text-[18px] font-semibold tracking-tight text-label">
                    Copiloto Global de Personal OS
                  </h2>
                  <p className="text-[13px] text-label-2 max-w-md mx-auto leading-relaxed">
                    Acceso completo a toda tu app: Estudio y PDFs, Flashcards FSRS, Exámenes,
                    Briefing, Economía/DCA, Google Calendar y Gmail, además de todo tu historial de
                    chats.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {GLOBAL_CHAT_STARTERS.map((starter) => (
                    <button
                      key={starter.id}
                      type="button"
                      onClick={() => {
                        if (starter.id === "deep_research" || starter.id === "analyze_doc") {
                          setInput(starter.prompt);
                        } else {
                          void sendMessage(starter.prompt);
                        }
                      }}
                      className="rounded-xl bg-surface hover:bg-elevated border border-white/[0.08] hover:border-white/[0.15] p-3.5 text-left transition-colors space-y-1"
                    >
                      <div className="text-[13px] font-medium text-label">{starter.title}</div>
                      <div className="text-[11.5px] text-label-3">{starter.subtitle}</div>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg, idx) => {
                const isLastAssistant =
                  streaming && idx === messages.length - 1 && msg.role === "assistant";
                return (
                  <div
                    key={msg.id}
                    className={cn(
                      msg.role === "user"
                        ? "ml-auto max-w-[85%] rounded-2xl bg-elevated border border-white/[0.09] px-4 py-2.5 text-[13.5px] text-label"
                        : msg.error
                          ? "rounded-xl bg-sys-red/10 border border-sys-red/25 px-4 py-3 text-[13.5px] text-sys-red"
                          : "py-1 text-[14px]",
                    )}
                  >
                    {msg.role === "user" ? (
                      <div className="space-y-1.5">
                        {msg.content && (
                          <div className="whitespace-pre-wrap leading-relaxed">{msg.content}</div>
                        )}
                        <ChatMessageAttachments attachments={msg.attachments} repo={repo} />
                        {msg.content.trim().length > 0 && (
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
                      <div className="space-y-2.5">
                        {msg.content ? (
                          <MarkdownRenderer content={msg.content} />
                        ) : !msg.statusLabel ? (
                          <span className="inline-block w-1.5 h-4 bg-label-2 animate-pulse-soft" />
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
                              className="inline-flex items-center gap-1 text-[11.5px] text-label-3 hover:text-label transition-colors"
                            >
                              {copiedId === msg.id ? (
                                <Check className="w-3.5 h-3.5 text-label-2" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                              <span>{copiedId === msg.id ? "Copiado" : "Copiar"}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRememberMessage(msg.id, msg.content)}
                              className={cn(
                                "inline-flex items-center gap-1 text-[11.5px] transition-colors",
                                rememberedIds.has(msg.id)
                                  ? "text-sys-purple"
                                  : "text-label-3 hover:text-label",
                              )}
                            >
                              <Brain className="w-3.5 h-3.5" />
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

        {/* Compositor inferior */}
        <div className="shrink-0 px-3 sm:px-6 pb-3 pt-2 border-t border-white/[0.06] bg-canvas/50">
          <div className="max-w-3xl mx-auto">
            <ChatComposer
              value={input}
              onChange={setInput}
              drafts={drafts}
              onDraftsChange={setDrafts}
              onSend={() => void sendMessage()}
              onStop={() => abortRef.current?.abort()}
              streaming={streaming}
              error={attachError}
              onError={setAttachError}
              rows={2}
              placeholder="Pregunta lo que quieras, pega una imagen (Ctrl+V) o adjunta un PDF…"
            />
          </div>
        </div>
      </div>
    </div>
  );
}

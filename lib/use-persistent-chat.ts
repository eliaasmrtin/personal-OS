"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ACTIVE_CHAT_PREFIX,
  readChatDraft,
  readStoredState,
  removeStoredState,
  writeChatDraft,
  writeStoredState,
  type PersistedActiveChat,
} from "./session-state";
import { getRepository, isSupabaseConfigured, type Repository } from "./storage";
import { LocalRepository } from "./storage-local";
import { getSupabase } from "./supabase-client";
import type {
  AIConversation,
  AIConversationModule,
  AIMediaItem,
  AIMessageRecord,
  ChatAttachmentMeta,
  ChatMessage,
} from "./types";

export const AI_CONVERSATIONS_UPDATED_EVENT = "pos:ai-conversations-updated";

export function generateConversationTitle(
  firstText: string,
  attachments?: ChatAttachmentMeta[],
): string {
  const cleaned = firstText
    .replace(/\s+/g, " ")
    .replace(/^#+\s*/, "")
    .trim();

  if (cleaned) {
    if (cleaned.length <= 52) return cleaned;
    const cut = cleaned.slice(0, 50);
    const lastSpace = cut.lastIndexOf(" ");
    const base = lastSpace > 24 ? cut.slice(0, lastSpace) : cut;
    return `${base.trim()}…`;
  }

  const firstAtt = attachments?.[0];
  if (firstAtt) {
    const label = firstAtt.kind === "image" ? "Imagen" : firstAtt.name;
    return label.length <= 52 ? label : `${label.slice(0, 49)}…`;
  }

  return "Nueva conversación";
}

function dispatchConversationsUpdated(module: AIConversationModule) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(AI_CONVERSATIONS_UPDATED_EVENT, { detail: { module } }));
  }
}

async function resolveActiveRepository(): Promise<Repository> {
  if (isSupabaseConfigured()) {
    const sb = getSupabase();
    const { data } = (await sb?.auth.getSession()) ?? { data: { session: null } };
    if (data.session) return getRepository();
    return new LocalRepository();
  }
  return getRepository();
}

interface PersistedMediaPayload {
  mediaKind: "generated_image" | "web_image";
  url?: string;
  storagePath?: string;
  alt?: string;
  caption?: string;
  sourceUrl?: string;
  attribution?: string;
  aspectRatio?: string;
}

function dataUrlToBlob(dataUrl: string): Blob | null {
  try {
    const commaIdx = dataUrl.indexOf(",");
    if (commaIdx < 0) return null;
    const header = dataUrl.slice(0, commaIdx);
    const body = dataUrl.slice(commaIdx + 1);
    const mimeMatch = header.match(/^data:([^;]+)/);
    const mimeType = mimeMatch?.[1] || "image/png";
    const isBase64 = /;base64$/i.test(header);
    if (!isBase64) {
      return new Blob([decodeURIComponent(body)], { type: mimeType });
    }
    const binary = atob(body);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mimeType });
  } catch {
    return null;
  }
}

export async function persistMediaItemsToAttachments(
  repo: Repository,
  conversationId: string,
  media: AIMediaItem[],
): Promise<ChatAttachmentMeta[]> {
  const out: ChatAttachmentMeta[] = [];

  for (const item of media) {
    const isDataUrl = item.url.startsWith("data:");
    let storagePath: string | undefined;
    let mimeType = "image/png";
    let size = item.url.length;

    if (isDataUrl) {
      const mimeMatch = item.url.match(/^data:([^;]+);/);
      mimeType = mimeMatch?.[1] || "image/png";
      const blob = dataUrlToBlob(item.url);
      if (blob) {
        size = blob.size;
        const ext = mimeType.split("/")[1]?.replace(/[^a-z0-9]/gi, "") || "png";
        const fileName = `${item.id || "image"}.${ext}`;
        try {
          const uploaded = await repo.uploadChatAttachment(blob, fileName, conversationId);
          storagePath = uploaded.storagePath;
          mimeType = uploaded.mimeType || mimeType;
          size = uploaded.size || size;
        } catch {
          // fallback below if upload fails
        }
      }
    }

    const isSmallDataUrl = isDataUrl && item.url.length <= 180_000;
    const payload: PersistedMediaPayload = {
      mediaKind: item.kind,
      url: isDataUrl ? undefined : item.url,
      storagePath,
      alt: item.alt,
      caption: item.caption,
      sourceUrl: item.sourceUrl,
      attribution: item.attribution,
      aspectRatio: item.aspectRatio,
    };

    out.push({
      id: item.id,
      kind: "image",
      name: item.caption || item.alt || "imagen.png",
      mimeType,
      size,
      storagePath,
      previewDataUrl: !storagePath && isDataUrl && item.url.length <= 450_000
        ? item.url
        : isSmallDataUrl || !isDataUrl
          ? item.url
          : undefined,
      textPreview: JSON.stringify(payload),
    });
  }

  return out;
}

export function mediaItemsToAttachments(media: AIMediaItem[]): ChatAttachmentMeta[] {
  return media.map((item) => {
    const isDataUrl = item.url.startsWith("data:");
    const isSmallDataUrl = isDataUrl && item.url.length <= 450_000;
    const payload: PersistedMediaPayload = {
      mediaKind: item.kind,
      url: isDataUrl ? undefined : item.url,
      alt: item.alt,
      caption: item.caption,
      sourceUrl: item.sourceUrl,
      attribution: item.attribution,
      aspectRatio: item.aspectRatio,
    };
    const mimeMatch = isDataUrl ? item.url.match(/^data:([^;]+);/) : null;
    return {
      id: item.id,
      kind: "image",
      name: item.caption || item.alt || "imagen.png",
      mimeType: mimeMatch?.[1] || "image/png",
      size: item.url.length,
      previewDataUrl: isSmallDataUrl || !isDataUrl ? item.url : undefined,
      textPreview: JSON.stringify(payload),
    };
  });
}

function attachmentsToMediaItems(attachments?: ChatAttachmentMeta[]): {
  media: AIMediaItem[];
  pendingResolve: Array<{ mediaId: string; storagePath: string }>;
  remaining: ChatAttachmentMeta[];
} {
  if (!attachments?.length) return { media: [], pendingResolve: [], remaining: [] };
  const media: AIMediaItem[] = [];
  const pendingResolve: Array<{ mediaId: string; storagePath: string }> = [];
  const remaining: ChatAttachmentMeta[] = [];

  for (const att of attachments) {
    if (att.textPreview) {
      try {
        const parsed = JSON.parse(att.textPreview) as Partial<PersistedMediaPayload>;
        if (parsed.mediaKind === "generated_image" || parsed.mediaKind === "web_image") {
          const storagePath = parsed.storagePath || att.storagePath;
          const url = parsed.url || att.previewDataUrl || "";
          if (url || storagePath) {
            media.push({
              id: att.id,
              kind: parsed.mediaKind,
              url,
              alt: parsed.alt || att.name,
              caption: parsed.caption,
              sourceUrl: parsed.sourceUrl,
              attribution: parsed.attribution,
              aspectRatio: parsed.aspectRatio,
            });
            if (!url && storagePath) {
              pendingResolve.push({ mediaId: att.id, storagePath });
            }
            continue;
          }
        }
      } catch {
        // not a media JSON payload; keep as regular attachment
      }
    }
    remaining.push(att);
  }

  return { media, pendingResolve, remaining };
}

export async function mapAndHydrateRecordsToChatMessages(
  repo: Repository,
  records: AIMessageRecord[],
): Promise<ChatMessage[]> {
  const pendingByMessage = new Map<
    string,
    Array<{ mediaId: string; storagePath: string }>
  >();

  const messages = records.map((r) => {
    if (r.role === "assistant") {
      const { media, pendingResolve, remaining } = attachmentsToMediaItems(r.attachments);
      if (pendingResolve.length > 0) {
        pendingByMessage.set(r.id, pendingResolve);
      }
      return {
        id: r.id,
        role: r.role,
        content: r.content,
        media: media.length > 0 ? media : undefined,
        attachments: remaining.length > 0 ? remaining : undefined,
        createdAt: r.createdAt,
        modelUsed: r.modelUsed,
      };
    }
    return {
      id: r.id,
      role: r.role,
      content: r.content,
      attachments: r.attachments?.length ? r.attachments : undefined,
      createdAt: r.createdAt,
      modelUsed: r.modelUsed,
    };
  });

  if (pendingByMessage.size === 0) return messages;

  await Promise.all(
    messages.map(async (msg) => {
      const pending = pendingByMessage.get(msg.id);
      if (!pending || !msg.media) return;
      const resolvedMap = new Map<string, string>();
      await Promise.all(
        pending.map(async ({ mediaId, storagePath }) => {
          try {
            const url = await repo.getChatAttachmentUrl(storagePath);
            if (url) resolvedMap.set(mediaId, url);
          } catch {
            // keep empty if blob missing
          }
        }),
      );
      msg.media = msg.media
        .map((m) => (m.url ? m : { ...m, url: resolvedMap.get(m.id) ?? "" }))
        .filter((m) => Boolean(m.url));
      if (msg.media.length === 0) msg.media = undefined;
    }),
  );

  return messages;
}

export function mapRecordsToChatMessages(records: AIMessageRecord[]): ChatMessage[] {
  return records.map((r) => {
    if (r.role === "assistant") {
      const { media, remaining } = attachmentsToMediaItems(r.attachments);
      const readyMedia = media.filter((m) => Boolean(m.url));
      return {
        id: r.id,
        role: r.role,
        content: r.content,
        media: readyMedia.length > 0 ? readyMedia : undefined,
        attachments: remaining.length > 0 ? remaining : undefined,
        createdAt: r.createdAt,
        modelUsed: r.modelUsed,
      };
    }
    return {
      id: r.id,
      role: r.role,
      content: r.content,
      attachments: r.attachments?.length ? r.attachments : undefined,
      createdAt: r.createdAt,
      modelUsed: r.modelUsed,
    };
  });
}

interface UsePersistentChatOptions {
  module: AIConversationModule;
  contextId?: string | null;
  includeAllModules?: boolean;
  repo?: Repository | null;
  shouldRestore?: () => boolean;
  onRestoreMessages?: (messages: ChatMessage[]) => void;
}

export function usePersistentChat({
  module,
  contextId = null,
  includeAllModules = false,
  repo: propRepo,
  shouldRestore,
  onRestoreMessages,
}: UsePersistentChatOptions) {
  const [resolvedRepo, setResolvedRepo] = useState<Repository | null>(propRepo ?? null);
  const [conversations, setConversations] = useState<AIConversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);

  const repoRef = useRef<Repository | null>(propRepo ?? null);
  const activeConvIdRef = useRef<string | null>(null);
  const contextIdRef = useRef<string | null>(contextId ?? null);
  const shouldRestoreRef = useRef(shouldRestore);
  const onRestoreMessagesRef = useRef(onRestoreMessages);
  const hasRestoredRef = useRef(false);

  useEffect(() => {
    contextIdRef.current = contextId ?? null;
    shouldRestoreRef.current = shouldRestore;
    onRestoreMessagesRef.current = onRestoreMessages;
  }, [contextId, shouldRestore, onRestoreMessages]);

  useEffect(() => {
    if (propRepo) {
      repoRef.current = propRepo;
    }
  }, [propRepo]);

  const setActiveConvIdSynced = useCallback(
    (id: string | null) => {
      activeConvIdRef.current = id;
      setActiveConversationId(id);
      if (id) {
        writeStoredState<PersistedActiveChat>(`${ACTIVE_CHAT_PREFIX}${module}`, {
          conversationId: id,
          contextId: contextIdRef.current,
        });
      } else {
        removeStoredState(`${ACTIVE_CHAT_PREFIX}${module}`);
      }
    },
    [module],
  );

  const ensureRepo = useCallback(async (): Promise<Repository> => {
    if (propRepo) {
      repoRef.current = propRepo;
      return propRepo;
    }
    if (repoRef.current) return repoRef.current;
    const r = await resolveActiveRepository();
    repoRef.current = r;
    setResolvedRepo(r);
    return r;
  }, [propRepo]);

  const fallbackToLocalRepo = useCallback((err: unknown): Repository => {
    console.warn("[usePersistentChat] Fallo en repositorio remoto; usando IndexedDB local:", err);
    const local = new LocalRepository();
    repoRef.current = local;
    setResolvedRepo(local);
    return local;
  }, []);

  const refreshConversations = useCallback(async () => {
    const queryModule = includeAllModules ? undefined : module;
    const limit = includeAllModules ? 80 : 40;
    try {
      const r = await ensureRepo();
      const list = await r.listConversations(queryModule, limit);
      setConversations(list);
    } catch (err) {
      try {
        const local = fallbackToLocalRepo(err);
        const list = await local.listConversations(queryModule, limit);
        setConversations(list);
      } catch {
        // ignore
      }
    } finally {
      setLoadingHistory(false);
    }
  }, [ensureRepo, fallbackToLocalRepo, includeAllModules, module]);

  useEffect(() => {
    let active = true;
    async function tryRestoreLastChat(r: Repository, list: AIConversation[]) {
      if (
        !active ||
        hasRestoredRef.current ||
        !onRestoreMessagesRef.current ||
        activeConvIdRef.current
      ) {
        return;
      }
      hasRestoredRef.current = true;
      if (shouldRestoreRef.current && !shouldRestoreRef.current()) {
        return;
      }
      const saved = readStoredState<PersistedActiveChat>(`${ACTIVE_CHAT_PREFIX}${module}`);
      const savedId = saved?.conversationId;
      const contextMatches =
        module !== "estudio" ||
        !saved?.contextId ||
        saved.contextId === contextIdRef.current;
      if (savedId && contextMatches && list.some((c) => c.id === savedId)) {
        const records = await r.listMessages(savedId).catch(() => null);
        if (active && records && records.length > 0) {
          const hydrated = await mapAndHydrateRecordsToChatMessages(r, records);
          if (!active) return;
          setActiveConvIdSynced(savedId);
          onRestoreMessagesRef.current(hydrated);
        }
      }
    }

    async function init() {
      const queryModule = includeAllModules ? undefined : module;
      const limit = includeAllModules ? 80 : 40;
      try {
        const r = await ensureRepo();
        if (!active) return;
        setResolvedRepo(r);
        const list = await r.listConversations(queryModule, limit);
        if (active) {
          setConversations(list);
          await tryRestoreLastChat(r, list);
        }
      } catch (err) {
        try {
          const local = fallbackToLocalRepo(err);
          const list = await local.listConversations(queryModule, limit);
          if (active) {
            setConversations(list);
            await tryRestoreLastChat(local, list);
          }
        } catch {
          // ignore
        }
      } finally {
        if (active) setLoadingHistory(false);
      }
    }
    void init();

    const sb = !propRepo && isSupabaseConfigured() ? getSupabase() : null;
    const authSub = sb?.auth.onAuthStateChange((event, session) => {
      if (!active || event === "TOKEN_REFRESHED" || event === "INITIAL_SESSION") return;
      void (async () => {
        const nextRepo = session ? await getRepository() : new LocalRepository();
        if (!active) return;
        repoRef.current = nextRepo;
        setResolvedRepo(nextRepo);
        const queryModule = includeAllModules ? undefined : module;
        const list = await nextRepo
          .listConversations(queryModule, includeAllModules ? 80 : 40)
          .catch(() => [] as AIConversation[]);
        if (active) setConversations(list);
      })();
    });

    const onUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<{ module?: AIConversationModule }>).detail;
      if (includeAllModules || !detail?.module || detail.module === module) {
        void refreshConversations();
      }
    };
    window.addEventListener(AI_CONVERSATIONS_UPDATED_EVENT, onUpdated);
    return () => {
      active = false;
      authSub?.data.subscription.unsubscribe();
      window.removeEventListener(AI_CONVERSATIONS_UPDATED_EVENT, onUpdated);
    };
  }, [
    ensureRepo,
    fallbackToLocalRepo,
    includeAllModules,
    module,
    propRepo,
    refreshConversations,
    setActiveConvIdSynced,
  ]);

  const activeConversation =
    conversations.find((c) => c.id === activeConversationId) ?? null;

  const selectConversation = useCallback(
    async (id: string): Promise<ChatMessage[]> => {
      setLoadingMessages(true);
      try {
        const r = await ensureRepo();
        const records = await r.listMessages(id);
        setActiveConvIdSynced(id);
        return mapAndHydrateRecordsToChatMessages(r, records);
      } finally {
        setLoadingMessages(false);
      }
    },
    [ensureRepo, setActiveConvIdSynced],
  );

  const startNewChat = useCallback(() => {
    setActiveConvIdSynced(null);
  }, [setActiveConvIdSynced]);

  const renameConversation = useCallback(
    async (id: string, title: string) => {
      const trimmed = title.trim();
      if (!trimmed) return;
      const r = await ensureRepo();
      const updated = await r.updateConversation(id, { title: trimmed });
      setConversations((prev) =>
        prev.map((c) => (c.id === id ? updated : c)),
      );
      dispatchConversationsUpdated(module);
    },
    [ensureRepo, module],
  );

  const deleteConversation = useCallback(
    async (id: string) => {
      const r = await ensureRepo();
      await r.deleteConversation(id);
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (activeConvIdRef.current === id) {
        setActiveConvIdSynced(null);
      }
      dispatchConversationsUpdated(module);
    },
    [ensureRepo, module, setActiveConvIdSynced],
  );

  const persistTurnStart = useCallback(
    async (opts: {
      conversationId?: string | null;
      text: string;
      attachments?: ChatAttachmentMeta[];
      modelId?: string | null;
    }): Promise<string> => {
      const runWithRepo = async (r: Repository): Promise<string> => {
        let convId = opts.conversationId ?? activeConvIdRef.current;
        if (!convId) {
          const title = generateConversationTitle(opts.text, opts.attachments);
          const created = await r.createConversation({
            module,
            contextId: contextId ?? null,
            title,
            modelId: opts.modelId ?? null,
          });
          convId = created.id;
          setActiveConvIdSynced(convId);
          setConversations((prev) => [created, ...prev]);
        }

        await r.addMessage({
          conversationId: convId,
          role: "user",
          content: opts.text,
          attachments: opts.attachments ?? [],
          modelUsed: opts.modelId ?? null,
        });

        await refreshConversations();
        dispatchConversationsUpdated(module);
        return convId;
      };

      const r = await ensureRepo();
      try {
        return await runWithRepo(r);
      } catch (err) {
        if (r.kind === "supabase" && !propRepo) {
          const local = fallbackToLocalRepo(err);
          return runWithRepo(local);
        }
        throw err;
      }
    },
    [contextId, ensureRepo, fallbackToLocalRepo, module, propRepo, refreshConversations, setActiveConvIdSynced],
  );

  const persistAssistantReply = useCallback(
    async (opts: {
      conversationId: string;
      content: string;
      media?: AIMediaItem[];
      attachments?: ChatAttachmentMeta[];
      modelUsed?: string | null;
    }) => {
      const r = await ensureRepo();
      const buildAttachments = async (targetRepo: Repository): Promise<ChatAttachmentMeta[]> => {
        const mediaAtts =
          opts.media && opts.media.length > 0
            ? await persistMediaItemsToAttachments(targetRepo, opts.conversationId, opts.media)
            : [];
        return [...(opts.attachments ?? []), ...mediaAtts];
      };

      try {
        const finalAttachments = await buildAttachments(r);
        await r.addMessage({
          conversationId: opts.conversationId,
          role: "assistant",
          content: opts.content,
          attachments: finalAttachments,
          modelUsed: opts.modelUsed ?? null,
        });
      } catch (err) {
        if (r.kind === "supabase" && !propRepo) {
          const local = fallbackToLocalRepo(err);
          const localAttachments = await buildAttachments(local);
          await local.addMessage({
            conversationId: opts.conversationId,
            role: "assistant",
            content: opts.content,
            attachments: localAttachments,
            modelUsed: opts.modelUsed ?? null,
          });
        } else {
          throw err;
        }
      }
      await refreshConversations();
      dispatchConversationsUpdated(module);
    },
    [ensureRepo, fallbackToLocalRepo, module, propRepo, refreshConversations],
  );

  return {
    repo: propRepo ?? resolvedRepo,
    ensureRepo,
    conversations,
    activeConversationId,
    activeConversation,
    loadingHistory,
    loadingMessages,
    setActiveConversationId: setActiveConvIdSynced,
    refreshConversations,
    selectConversation,
    startNewChat,
    renameConversation,
    deleteConversation,
    persistTurnStart,
    persistAssistantReply,
  };
}

export function useChatDraftPersistence(
  draftKey: string,
  value: string,
  setValue: (v: string) => void,
  skipRestore?: () => boolean,
) {
  const hydratedRef = useRef(false);
  const latestValueRef = useRef(value);
  const setValueRef = useRef(setValue);
  const skipRestoreRef = useRef(skipRestore);

  useEffect(() => {
    latestValueRef.current = value;
  }, [value]);

  useEffect(() => {
    setValueRef.current = setValue;
    skipRestoreRef.current = skipRestore;
  }, [setValue, skipRestore]);

  useEffect(() => {
    if (hydratedRef.current) return;
    if (skipRestoreRef.current?.()) {
      hydratedRef.current = true;
      return;
    }
    const saved = readChatDraft(draftKey);
    if (!saved) {
      hydratedRef.current = true;
      return;
    }
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      if (!latestValueRef.current) {
        setValueRef.current(saved);
      }
      hydratedRef.current = true;
    });
    return () => {
      cancelled = true;
    };
  }, [draftKey]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    const t = window.setTimeout(() => {
      writeChatDraft(draftKey, value);
    }, 150);
    return () => window.clearTimeout(t);
  }, [draftKey, value]);

  useEffect(() => {
    const flush = () => {
      if (hydratedRef.current) {
        writeChatDraft(draftKey, latestValueRef.current);
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [draftKey]);
}

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getRepository, isSupabaseConfigured, type Repository } from "./storage";
import { LocalRepository } from "./storage-local";
import { getSupabase } from "./supabase-client";
import type {
  AIConversation,
  AIConversationModule,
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

export function mapRecordsToChatMessages(records: AIMessageRecord[]): ChatMessage[] {
  return records.map((r) => ({
    id: r.id,
    role: r.role,
    content: r.content,
    attachments: r.attachments?.length ? r.attachments : undefined,
    createdAt: r.createdAt,
    modelUsed: r.modelUsed,
  }));
}

interface UsePersistentChatOptions {
  module: AIConversationModule;
  contextId?: string | null;
  repo?: Repository | null;
}

export function usePersistentChat({ module, contextId = null, repo: propRepo }: UsePersistentChatOptions) {
  const [resolvedRepo, setResolvedRepo] = useState<Repository | null>(propRepo ?? null);
  const [conversations, setConversations] = useState<AIConversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);

  const repoRef = useRef<Repository | null>(propRepo ?? null);
  useEffect(() => {
    if (propRepo) {
      repoRef.current = propRepo;
    }
  }, [propRepo]);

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

  const refreshConversations = useCallback(async () => {
    try {
      const r = await ensureRepo();
      const list = await r.listConversations(module, 40);
      setConversations(list);
    } catch {
      // ignore transient errors
    } finally {
      setLoadingHistory(false);
    }
  }, [ensureRepo, module]);

  useEffect(() => {
    let active = true;
    async function init() {
      try {
        const r = await ensureRepo();
        if (!active) return;
        setResolvedRepo(r);
        const list = await r.listConversations(module, 40);
        if (active) setConversations(list);
      } catch {
        // ignore
      } finally {
        if (active) setLoadingHistory(false);
      }
    }
    void init();

    const onUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<{ module?: AIConversationModule }>).detail;
      if (!detail?.module || detail.module === module) {
        void refreshConversations();
      }
    };
    window.addEventListener(AI_CONVERSATIONS_UPDATED_EVENT, onUpdated);
    return () => {
      active = false;
      window.removeEventListener(AI_CONVERSATIONS_UPDATED_EVENT, onUpdated);
    };
  }, [ensureRepo, module, refreshConversations]);

  const activeConversation =
    conversations.find((c) => c.id === activeConversationId) ?? null;

  const selectConversation = useCallback(
    async (id: string): Promise<ChatMessage[]> => {
      setLoadingMessages(true);
      try {
        const r = await ensureRepo();
        const records = await r.listMessages(id);
        setActiveConversationId(id);
        return mapRecordsToChatMessages(records);
      } finally {
        setLoadingMessages(false);
      }
    },
    [ensureRepo],
  );

  const startNewChat = useCallback(() => {
    setActiveConversationId(null);
  }, []);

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
      setActiveConversationId((curr) => (curr === id ? null : curr));
      dispatchConversationsUpdated(module);
    },
    [ensureRepo, module],
  );

  const persistTurnStart = useCallback(
    async (opts: {
      conversationId?: string | null;
      text: string;
      attachments?: ChatAttachmentMeta[];
      modelId?: string | null;
    }): Promise<string> => {
      const r = await ensureRepo();
      let convId = opts.conversationId ?? activeConversationId;
      if (!convId) {
        const title = generateConversationTitle(opts.text, opts.attachments);
        const created = await r.createConversation({
          module,
          contextId: contextId ?? null,
          title,
          modelId: opts.modelId ?? null,
        });
        convId = created.id;
        setActiveConversationId(convId);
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
    },
    [activeConversationId, contextId, ensureRepo, module, refreshConversations],
  );

  const persistAssistantReply = useCallback(
    async (opts: {
      conversationId: string;
      content: string;
      modelUsed?: string | null;
    }) => {
      const r = await ensureRepo();
      await r.addMessage({
        conversationId: opts.conversationId,
        role: "assistant",
        content: opts.content,
        modelUsed: opts.modelUsed ?? null,
      });
      await refreshConversations();
      dispatchConversationsUpdated(module);
    },
    [ensureRepo, module, refreshConversations],
  );

  return {
    repo: propRepo ?? resolvedRepo,
    ensureRepo,
    conversations,
    activeConversationId,
    activeConversation,
    loadingHistory,
    loadingMessages,
    setActiveConversationId,
    refreshConversations,
    selectConversation,
    startNewChat,
    renameConversation,
    deleteConversation,
    persistTurnStart,
    persistAssistantReply,
  };
}

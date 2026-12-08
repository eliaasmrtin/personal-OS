import { AI_MEMORIES_UPDATED_EVENT } from "./ai-memory";
import { getRepository } from "./storage";
import { getSupabase } from "./supabase-client";
import type {
  AILastUsedInfo,
  AIMediaItem,
  AIMemory,
  AIMemoryContextItem,
  AIMemoryInput,
  AIProviderId,
  AISource,
  AIStreamEvent,
  AIThinkingLevel,
  ClientAIAction,
} from "./types";

export const AI_LAST_USED_STORAGE_KEY = "pos:ai-last-used";
export const AI_LAST_USED_EVENT = "pos:ai-last-used";

export interface StreamHandlers {
  onText?: (fullText: string, delta: string) => void;
  onStatus?: (label: string) => void;
  onMeta?: (meta: {
    providerId: AIProviderId;
    providerLabel: string;
    model: string;
    modelId?: string;
    thinkingLevel?: AIThinkingLevel;
    fallbackFrom?: string;
  }) => void;
  onSources?: (sources: AISource[]) => void;
  onMedia?: (media: AIMediaItem[]) => void;
  onAction?: (action: ClientAIAction) => void;
  onError?: (message: string) => void;
}

/**
 * Consume un stream NDJSON (application/x-ndjson) emitido por /api/ai/*,
 * con fallback automático a texto plano si el Content-Type no es NDJSON.
 */
export async function consumeAIStream(res: Response, handlers: StreamHandlers): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) throw new Error("Respuesta vacía del servidor.");

  const ct = res.headers.get("content-type") || "";
  const isNdjson = ct.includes("ndjson");
  const decoder = new TextDecoder();

  let buffer = "";
  let fullText = "";

  const processLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let ev: AIStreamEvent;
    try {
      ev = JSON.parse(trimmed) as AIStreamEvent;
    } catch {
      return;
    }
    if (ev.type === "text") {
      fullText += ev.delta;
      handlers.onText?.(fullText, ev.delta);
    } else if (ev.type === "status") {
      handlers.onStatus?.(ev.label);
    } else if (ev.type === "meta") {
      const detail: AILastUsedInfo = {
        providerId: ev.providerId,
        providerLabel: ev.providerLabel,
        model: ev.model,
        modelId: ev.modelId,
        thinkingLevel: ev.thinkingLevel,
        timestamp: new Date().toISOString(),
        fallbackFrom: ev.fallbackFrom,
      };
      if (typeof window !== "undefined") {
        try {
          window.localStorage.setItem(AI_LAST_USED_STORAGE_KEY, JSON.stringify(detail));
          window.dispatchEvent(new CustomEvent(AI_LAST_USED_EVENT, { detail }));
        } catch {
          // ignore storage errors
        }
      }
      handlers.onMeta?.({
        providerId: ev.providerId,
        providerLabel: ev.providerLabel,
        model: ev.model,
        modelId: ev.modelId,
        thinkingLevel: ev.thinkingLevel,
        fallbackFrom: ev.fallbackFrom,
      });
    } else if (ev.type === "sources") {
      handlers.onSources?.(ev.sources);
    } else if (ev.type === "media") {
      handlers.onMedia?.(ev.media);
    } else if (ev.type === "action") {
      handlers.onAction?.(ev.action);
    } else if (ev.type === "error") {
      handlers.onError?.(ev.message);
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = decoder.decode(value, { stream: true });

    if (!isNdjson) {
      fullText += chunk;
      handlers.onText?.(fullText, chunk);
      continue;
    }

    buffer += chunk;
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) processLine(line);
  }

  if (isNdjson && buffer.trim()) {
    processLine(buffer);
  }

  return fullText;
}

/**
 * Obtiene cabeceras opcionales de autenticación Supabase y los recuerdos activos
 * para inyectarlos de forma segura en cualquier petición `/api/ai/*`.
 */
export async function getAIRequestContext(): Promise<{
  headers: Record<string, string>;
  memories: AIMemoryContextItem[];
}> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  let memories: AIMemoryContextItem[] = [];

  try {
    const sb = getSupabase();
    if (sb) {
      const { data } = await sb.auth.getSession();
      const token = data.session?.access_token;
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
    }
  } catch {
    // continue without auth header
  }

  try {
    const repo = await getRepository();
    const list = await repo.listMemories();
    memories = list
      .filter((m) => m.active && m.content.trim().length > 0)
      .slice(0, 50)
      .map((m) => ({
        category: m.category,
        content: m.content.trim(),
      }));
  } catch {
    // ignore storage errors
  }

  return { headers, memories };
}

/**
 * Guarda un nuevo recuerdo evitando duplicados exactos (case-insensitive)
 * y notifica al resto de la UI.
 */
export async function saveAIMemory(input: AIMemoryInput): Promise<AIMemory | null> {
  const trimmed = input.content.trim();
  if (!trimmed) return null;

  const repo = await getRepository();
  const existing = await repo.listMemories();
  const duplicate = existing.find(
    (m) => m.content.trim().toLowerCase() === trimmed.toLowerCase(),
  );
  if (duplicate) {
    if (!duplicate.active) {
      const reactivated = await repo.updateMemory(duplicate.id, { active: true });
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(AI_MEMORIES_UPDATED_EVENT));
      }
      return reactivated;
    }
    return duplicate;
  }

  const created = await repo.createMemory({
    category: input.category,
    content: trimmed,
    active: input.active ?? true,
  });

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(AI_MEMORIES_UPDATED_EVENT));
  }
  return created;
}

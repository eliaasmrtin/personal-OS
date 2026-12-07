import type { AILastUsedInfo, AIProviderId, AISource, AIStreamEvent, ClientAIAction } from "./types";

export const AI_LAST_USED_STORAGE_KEY = "pos:ai-last-used";
export const AI_LAST_USED_EVENT = "pos:ai-last-used";

export interface StreamHandlers {
  onText?: (fullText: string, delta: string) => void;
  onStatus?: (label: string) => void;
  onMeta?: (meta: {
    providerId: AIProviderId;
    providerLabel: string;
    model: string;
    fallbackFrom?: string;
  }) => void;
  onSources?: (sources: AISource[]) => void;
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
        fallbackFrom: ev.fallbackFrom,
      });
    } else if (ev.type === "sources") {
      handlers.onSources?.(ev.sources);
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

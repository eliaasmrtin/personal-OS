/**
 * Servicio de IA agnóstico multi-proveedor con fallback automático (solo servidor).
 *
 * Orden de prioridad por defecto:
 *   1. Google Gemini (`GEMINI_API_KEY`, soporta PDFs nativamente)
 *   2. OpenRouter (`OPENROUTER_API_KEY`, fallback gratuito compatible con OpenAI)
 *   3. Groq (`GROQ_API_KEY`, fallback rápido compatible con OpenAI)
 *   4. Ollama (`OLLAMA_BASE_URL`, modelo local opcional)
 *
 * Las rutas /api/ai/* dependen únicamente de la interfaz `AIProvider`.
 */
import "server-only";
import { GeminiProvider } from "./ai-providers/gemini";
import {
  createGroqProvider,
  createOllamaProvider,
  createOpenRouterProvider,
} from "./ai-providers/openai-compatible";
import type {
  AILastUsedInfo,
  AIProviderId,
  AIProviderStatusItem,
  AIReasoningMode,
  AISource,
  AIStreamEvent,
  ClientAIAction,
} from "./types";

export type AIRole = "user" | "assistant";

export interface AIMessage {
  role: AIRole;
  content: string;
}

export interface AIAttachment {
  kind: "pdf";
  name: string;
  mimeType: "application/pdf";
  /** Contenido en base64 (sin prefijo data:) */
  base64: string;
}

export interface AIToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface AIToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface AIToolHandlerResult {
  result: Record<string, unknown>;
  statusLabel?: string;
  sources?: AISource[];
  clientAction?: ClientAIAction;
}

export interface AIChatRequest {
  system?: string;
  messages: AIMessage[];
  attachments?: AIAttachment[];
  reasoning?: AIReasoningMode;
  enableCodeExecution?: boolean;
  responseSchema?: Record<string, unknown>;
  tools?: AIToolDefinition[];
  onToolCall?: (call: AIToolCall) => Promise<AIToolHandlerResult>;
  signal?: AbortSignal;
}

export interface AIProvider {
  readonly id: string;
  readonly label: string;
  readonly model: string;
  readonly deepModel?: string;
  isConfigured(): boolean;
  /** Flujo estructurado con estado, texto, citas web y acciones híbridas. */
  streamEvents(req: AIChatRequest): AsyncIterable<AIStreamEvent>;
  /** Devuelve únicamente trozos de texto (compatibilidad). */
  streamChat(req: AIChatRequest): AsyncIterable<string>;
}

export function sanitizeAIErrorMessage(err: unknown): string {
  let msg = err instanceof Error ? err.message : String(err || "Error desconocido");
  const envSecrets = [
    process.env.GEMINI_API_KEY,
    process.env.GOOGLE_API_KEY,
    process.env.OPENROUTER_API_KEY,
    process.env.GROQ_API_KEY,
    process.env.APP_ACCESS_PASSWORD,
    process.env.CRON_SECRET,
  ];
  for (const secret of envSecrets) {
    if (secret && secret.trim().length >= 6) {
      msg = msg.split(secret.trim()).join("[REDACTED]");
    }
  }
  msg = msg
    .replace(/AIza[A-Za-z0-9_-]{10,}/g, "[REDACTED]")
    .replace(/\bsk-[A-Za-z0-9_-]{10,}/g, "[REDACTED]")
    .replace(/\bgsk_[A-Za-z0-9_-]{10,}/g, "[REDACTED]")
    .replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]")
    .replace(/([?&]key=)[^&\s]+/gi, "$1[REDACTED]");
  if (msg.length > 240) {
    return `${msg.slice(0, 237)}...`;
  }
  return msg;
}

export class AIConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AIConfigError";
  }
}

type ProviderFactory = () => AIProvider;

const DEFAULT_ORDER: AIProviderId[] = ["gemini", "openrouter", "groq", "ollama"];

const registry: Record<AIProviderId, ProviderFactory> = {
  gemini: () => new GeminiProvider(),
  openrouter: () => createOpenRouterProvider(),
  groq: () => createGroqProvider(),
  ollama: () => createOllamaProvider(),
};

const globalStore = globalThis as typeof globalThis & {
  __posLastUsedAI?: AILastUsedInfo | null;
};

export function recordLastUsedAI(info: Omit<AILastUsedInfo, "timestamp">): AILastUsedInfo {
  const entry: AILastUsedInfo = {
    ...info,
    timestamp: new Date().toISOString(),
  };
  globalStore.__posLastUsedAI = entry;
  return entry;
}

export function getLastUsedAI(): AILastUsedInfo | null {
  return globalStore.__posLastUsedAI ?? null;
}

function isKnownProviderId(value: string): value is AIProviderId {
  return value === "gemini" || value === "openrouter" || value === "groq" || value === "ollama";
}

function resolveOrderedIds(preferredId?: string, prioritizeGeminiForPdf = false): AIProviderId[] {
  const base: AIProviderId[] = [...DEFAULT_ORDER];
  const preferred = preferredId && isKnownProviderId(preferredId) ? preferredId : undefined;

  if (preferred) {
    const rest = base.filter((id) => id !== preferred);
    base.splice(0, base.length, preferred, ...rest);
  }

  if (prioritizeGeminiForPdf) {
    const rest = base.filter((id) => id !== "gemini");
    return ["gemini", ...rest];
  }

  return base;
}

export function getAIProvidersStatus(): AIProviderStatusItem[] {
  const preferred = (process.env.AI_PROVIDER || "gemini").trim().toLowerCase();
  const orderedIds = resolveOrderedIds(preferred, false);
  return orderedIds.map((id, idx) => {
    const instance = registry[id]();
    return {
      id,
      label: instance.label,
      model: instance.model,
      configured: instance.isConfigured(),
      supportsPdf: id === "gemini",
      priority: idx + 1,
    };
  });
}

class MultiAIProvider implements AIProvider {
  private readonly preferredId?: string;

  constructor(preferredId?: string) {
    this.preferredId = preferredId;
  }

  private getConfiguredChain(prioritizeGeminiForPdf = false): AIProvider[] {
    const ids = resolveOrderedIds(this.preferredId, prioritizeGeminiForPdf);
    return ids.map((id) => registry[id]()).filter((p) => p.isConfigured());
  }

  private get primary(): AIProvider {
    const configured = this.getConfiguredChain(false);
    if (configured.length > 0) return configured[0];
    const fallbackId =
      this.preferredId && isKnownProviderId(this.preferredId) ? this.preferredId : "gemini";
    return registry[fallbackId]();
  }

  get id(): string {
    return this.primary.id;
  }

  get label(): string {
    return this.primary.label;
  }

  get model(): string {
    return this.primary.model;
  }

  get deepModel(): string | undefined {
    return this.primary.deepModel;
  }

  isConfigured(): boolean {
    return this.getConfiguredChain(false).length > 0;
  }

  async *streamEvents(req: AIChatRequest): AsyncIterable<AIStreamEvent> {
    const hasPdf = Boolean(req.attachments?.some((a) => a.kind === "pdf"));
    const chain = this.getConfiguredChain(hasPdf);

    if (chain.length === 0) {
      throw new AIConfigError(
        "No hay ningún proveedor de IA configurado (GEMINI_API_KEY, OPENROUTER_API_KEY, GROQ_API_KEY u OLLAMA_BASE_URL).",
      );
    }

    let lastError: unknown = null;
    let failedProviderLabel: string | undefined;

    for (let i = 0; i < chain.length; i++) {
      const provider = chain[i];
      if (req.signal?.aborted) return;

      let emittedText = false;
      const usedModel =
        req.reasoning === "deep" && provider.deepModel ? provider.deepModel : provider.model;

      try {
        for await (const ev of provider.streamEvents(req)) {
          if (req.signal?.aborted) return;
          if (ev.type === "text" && ev.delta) {
            if (!emittedText) {
              emittedText = true;
              const providerId = isKnownProviderId(provider.id) ? provider.id : "gemini";
              recordLastUsedAI({
                providerId,
                providerLabel: provider.label,
                model: usedModel,
                fallbackFrom: failedProviderLabel,
              });
              yield {
                type: "meta",
                providerId,
                providerLabel: provider.label,
                model: usedModel,
                fallbackFrom: failedProviderLabel,
              };
            }
          }
          yield ev;
        }

        if (!emittedText) {
          const providerId = isKnownProviderId(provider.id) ? provider.id : "gemini";
          recordLastUsedAI({
            providerId,
            providerLabel: provider.label,
            model: usedModel,
            fallbackFrom: failedProviderLabel,
          });
          yield {
            type: "meta",
            providerId,
            providerLabel: provider.label,
            model: usedModel,
            fallbackFrom: failedProviderLabel,
          };
        }
        return;
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError" && req.signal?.aborted) {
          throw err;
        }
        lastError = err;

        // Si ya habíamos empezado a emitir texto al usuario, no podemos reiniciar limpiamente en otro proveedor.
        if (emittedText) {
          throw err;
        }

        const next = chain[i + 1];
        if (next) {
          failedProviderLabel = provider.label;
          yield {
            type: "status",
            label: `${provider.label} no disponible; cambiando automáticamente a ${next.label}…`,
          };
          continue;
        }
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error("Todos los proveedores de IA configurados fallaron.");
  }

  async *streamChat(req: AIChatRequest): AsyncIterable<string> {
    for await (const ev of this.streamEvents(req)) {
      if (ev.type === "text") yield ev.delta;
    }
  }
}

export function getAIProvider(id = process.env.AI_PROVIDER || "gemini"): AIProvider {
  const normalized = id.trim().toLowerCase();
  if (normalized && !isKnownProviderId(normalized)) {
    throw new AIConfigError(`Proveedor de IA desconocido: "${id}"`);
  }
  return new MultiAIProvider(normalized || "gemini");
}

export function listAIProviders(): string[] {
  return [...DEFAULT_ORDER];
}

/** Ejecuta una consulta completa y devuelve el texto acumulado tras `AIProvider`. */
export async function completeChat(
  req: AIChatRequest,
  provider = getAIProvider(),
): Promise<string> {
  let out = "";
  for await (const delta of provider.streamChat(req)) {
    out += delta;
  }
  return out;
}

/** Convierte un AsyncIterable<string> en un ReadableStream de texto plano. */
export function toTextStream(iterable: AsyncIterable<string>): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const iterator = iterable[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await iterator.next();
        if (done) controller.close();
        else if (value) controller.enqueue(encoder.encode(value));
      } catch (err) {
        const msg = sanitizeAIErrorMessage(err);
        controller.enqueue(encoder.encode(`\n\n> ⚠️ **Error del proveedor de IA:** ${msg}`));
        controller.close();
      }
    },
    async cancel() {
      await iterator.return?.();
    },
  });
}

/** Serializa eventos AIStreamEvent en líneas NDJSON para streaming al cliente. */
export function toNDJSONStream(events: AsyncIterable<AIStreamEvent>): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const iterator = events[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await iterator.next();
        if (done) controller.close();
        else if (value) controller.enqueue(encoder.encode(`${JSON.stringify(value)}\n`));
      } catch (err) {
        const msg = sanitizeAIErrorMessage(err);
        const ev: AIStreamEvent = { type: "error", message: msg };
        controller.enqueue(encoder.encode(`${JSON.stringify(ev)}\n`));
        controller.close();
      }
    },
    async cancel() {
      await iterator.return?.();
    },
  });
}

/**
 * Servicio de IA agnóstico multi-proveedor con fallback automático (solo servidor).
 *
 * Orden de prioridad por defecto:
 *   1. Google Gemini AI Studio (`GEMINI_API_KEY`, soporta PDFs nativamente)
 *   2. Google Cloud Vertex AI (`GOOGLE_CLOUD_PROJECT` + `GOOGLE_CLOUD_CREDENTIALS_JSON`, PDF nativo)
 *   3. OpenRouter (`OPENROUTER_API_KEY`, fallback gratuito compatible con OpenAI)
 *   4. Groq (`GROQ_API_KEY`, fallback rápido compatible con OpenAI)
 *   5. Ollama (`OLLAMA_BASE_URL`, modelo local opcional)
 *
 * Las rutas /api/ai/* dependen únicamente de la interfaz `AIProvider`.
 */
import "server-only";
import {
  GeminiProvider,
  isGeminiAIStudioConfigured,
  isRetryableProviderError,
  isVertexConfigured,
} from "./ai-providers/gemini";
import {
  createGroqProvider,
  createOllamaProvider,
  createOpenRouterProvider,
} from "./ai-providers/openai-compatible";
import { getSupabaseAdmin } from "./supabase-admin";
import { DEFAULT_APP_TIMEZONE, getZonedDateKey } from "./utils";
import type {
  AILastUsedInfo,
  AIMediaItem,
  AIModelCatalogItem,
  AIProviderId,
  AIProviderStatusItem,
  AIReasoningMode,
  AISource,
  AIStreamEvent,
  AIThinkingLevel,
  AIUsageStatus,
  ClientAIAction,
} from "./types";

export type AIRole = "user" | "assistant";

export interface AIMessage {
  role: AIRole;
  content: string;
}

export interface AIAttachment {
  kind: "pdf" | "image";
  name: string;
  mimeType: string;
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
  media?: AIMediaItem[];
  clientAction?: ClientAIAction;
}

export interface AIChatRequest {
  system?: string;
  messages: AIMessage[];
  attachments?: AIAttachment[];
  reasoning?: AIReasoningMode;
  modelId?: string;
  thinkingLevel?: AIThinkingLevel;
  maxOutputTokens?: number;
  quotaChecked?: boolean;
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
    process.env.VERTEX_API_KEY,
    process.env.GOOGLE_CLOUD_API_KEY,
    process.env.GOOGLE_CLOUD_CREDENTIALS_JSON,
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
    .replace(/-----BEGIN[\s\S]*?PRIVATE KEY-----/g, "[REDACTED_KEY]")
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

export class AIRateLimitError extends Error {
  readonly status = 429;
  readonly kind: "daily" | "minute";
  readonly retryAfterSeconds?: number;

  constructor(message: string, kind: "daily" | "minute", retryAfterSeconds?: number) {
    super(message);
    this.name = "AIRateLimitError";
    this.kind = kind;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

interface AIUsageState {
  dateKey: string;
  todayCount: number;
  minuteTimestamps: number[];
}

const DEFAULT_DAILY_MAX_REQUESTS = 80;
const DEFAULT_RATE_LIMIT_PER_MIN = 12;
const DEFAULT_FAST_MAX_OUTPUT_TOKENS = 4096;
const DEFAULT_DEEP_MAX_OUTPUT_TOKENS = 8192;

function parsePositiveIntEnv(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function getAILimitsConfig(): { dailyMax: number; minuteMax: number } {
  return {
    dailyMax: parsePositiveIntEnv(process.env.AI_DAILY_MAX_REQUESTS, DEFAULT_DAILY_MAX_REQUESTS),
    minuteMax: parsePositiveIntEnv(process.env.AI_RATE_LIMIT_PER_MIN, DEFAULT_RATE_LIMIT_PER_MIN),
  };
}

function currentQuotaDateKey(nowMs = Date.now()): string {
  return getZonedDateKey(new Date(nowMs), DEFAULT_APP_TIMEZONE);
}

const usageGlobalStore = globalThis as typeof globalThis & {
  __posAIUsageState?: AIUsageState;
};

function getPrunedUsageState(nowMs = Date.now()): AIUsageState {
  const dateKey = currentQuotaDateKey(nowMs);
  const cutoff = nowMs - 60_000;
  let state = usageGlobalStore.__posAIUsageState;
  if (!state) {
    state = { dateKey, todayCount: 0, minuteTimestamps: [] };
    usageGlobalStore.__posAIUsageState = state;
  }
  if (state.dateKey !== dateKey) {
    state.dateKey = dateKey;
    state.todayCount = 0;
  }
  state.minuteTimestamps = state.minuteTimestamps.filter((ts) => ts > cutoff);
  return state;
}

export function getAIUsageStatus(): AIUsageStatus {
  const { dailyMax, minuteMax } = getAILimitsConfig();
  const state = getPrunedUsageState();
  return {
    todayCount: state.todayCount,
    dailyMax,
    minuteCount: state.minuteTimestamps.length,
    minuteMax,
    dateKey: state.dateKey,
  };
}

export async function getAIUsageStatusDistributed(): Promise<AIUsageStatus> {
  const local = getAIUsageStatus();
  const admin = getSupabaseAdmin();
  if (!admin) return local;

  try {
    const { data, error } = await admin
      .from("ai_usage_daily")
      .select("request_count")
      .eq("date_key", local.dateKey)
      .maybeSingle();

    if (!error && data && typeof data.request_count === "number") {
      const state = getPrunedUsageState();
      state.todayCount = Math.max(state.todayCount, data.request_count);
      return {
        ...local,
        todayCount: state.todayCount,
      };
    }
  } catch {
    // fallback silencioso a memoria local si la tabla aún no existe
  }
  return local;
}

export function checkAndConsumeAIQuota(): AIUsageStatus {
  const nowMs = Date.now();
  const { dailyMax, minuteMax } = getAILimitsConfig();
  const state = getPrunedUsageState(nowMs);

  if (state.minuteTimestamps.length >= minuteMax) {
    const oldest = state.minuteTimestamps[0] ?? nowMs;
    const waitSec = Math.max(1, Math.ceil((oldest + 60_000 - nowMs) / 1000));
    throw new AIRateLimitError(
      `Protección anti-bucles activada: máximo ${minuteMax} peticiones por minuto. Espera ${waitSec} s antes de reintentar.`,
      "minute",
      waitSec,
    );
  }

  if (state.todayCount >= dailyMax) {
    throw new AIRateLimitError(
      `Límite diario de seguridad alcanzado (${state.todayCount}/${dailyMax} peticiones hoy). Puedes ampliarlo con AI_DAILY_MAX_REQUESTS en tu entorno.`,
      "daily",
    );
  }

  state.minuteTimestamps.push(nowMs);
  state.todayCount += 1;

  return {
    todayCount: state.todayCount,
    dailyMax,
    minuteCount: state.minuteTimestamps.length,
    minuteMax,
    dateKey: state.dateKey,
  };
}

export async function checkAndConsumeAIQuotaDistributed(): Promise<AIUsageStatus> {
  const status = checkAndConsumeAIQuota();
  const admin = getSupabaseAdmin();
  if (!admin) return status;

  try {
    const { data, error } = await admin.rpc("increment_ai_usage_daily", {
      p_date: status.dateKey,
      p_max: status.dailyMax,
    });

    if (!error && Array.isArray(data) && data.length > 0) {
      const row = data[0] as { allowed?: boolean; current_count?: number };
      const count = typeof row.current_count === "number" ? row.current_count : status.todayCount;
      const state = getPrunedUsageState();
      state.todayCount = Math.max(state.todayCount, count);

      if (row.allowed === false) {
        // Revertir el timestamp de minuto ya que se rechazó por cuota diaria
        state.minuteTimestamps.pop();
        throw new AIRateLimitError(
          `Límite diario de seguridad alcanzado (${count}/${status.dailyMax} peticiones hoy). Puedes ampliarlo con AI_DAILY_MAX_REQUESTS en tu entorno.`,
          "daily",
        );
      }

      return {
        ...status,
        todayCount: state.todayCount,
      };
    }
  } catch (err) {
    if (err instanceof AIRateLimitError) throw err;
    // Fallback silencioso a contador en memoria si la función RPC aún no está creada en Supabase
  }

  return status;
}

export function resolveDefaultMaxOutputTokens(req: AIChatRequest): number {
  if (typeof req.maxOutputTokens === "number" && Number.isFinite(req.maxOutputTokens)) {
    return Math.min(16_384, Math.max(256, Math.round(req.maxOutputTokens)));
  }
  if (req.reasoning === "deep" || req.thinkingLevel === "high") {
    return DEFAULT_DEEP_MAX_OUTPUT_TOKENS;
  }
  return DEFAULT_FAST_MAX_OUTPUT_TOKENS;
}

type ProviderFactory = () => AIProvider;

const DEFAULT_ORDER: AIProviderId[] = ["gemini", "vertex", "openrouter", "groq", "ollama"];

const registry: Record<AIProviderId, ProviderFactory> = {
  gemini: () => new GeminiProvider("aistudio"),
  vertex: () => new GeminiProvider("vertex"),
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
  return (
    value === "gemini" ||
    value === "vertex" ||
    value === "openrouter" ||
    value === "groq" ||
    value === "ollama"
  );
}

function resolveProviderFromModelId(modelId?: string): AIProviderId | undefined {
  if (!modelId) return undefined;
  const trimmed = modelId.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith("vertex:")) return "vertex";
  if (trimmed.startsWith("gemini-")) return "gemini";
  if (isKnownProviderId(trimmed)) return trimmed;
  return undefined;
}

function resolveOrderedIds(preferredId?: string, prioritizeGeminiForPdf = false): AIProviderId[] {
  const base: AIProviderId[] = [...DEFAULT_ORDER];
  const preferred = preferredId && isKnownProviderId(preferredId) ? preferredId : undefined;

  if (preferred) {
    const rest = base.filter((id) => id !== preferred);
    base.splice(0, base.length, preferred, ...rest);
  }

  if (prioritizeGeminiForPdf) {
    const pdfCapable = base.filter((id) => id === "gemini" || id === "vertex");
    const rest = base.filter((id) => id !== "gemini" && id !== "vertex");
    return [...pdfCapable, ...rest];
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
      supportsPdf: id === "gemini" || id === "vertex",
      priority: idx + 1,
    };
  });
}

export function getAIModelCatalog(): AIModelCatalogItem[] {
  const vertexReady = isVertexConfigured();
  const geminiReady = isGeminiAIStudioConfigured();
  const openrouter = createOpenRouterProvider();
  const groq = createGroqProvider();
  const ollama = createOllamaProvider();

  const items: AIModelCatalogItem[] = [
    // Google Cloud Vertex AI
    {
      id: "vertex:gemini-4-carbon",
      apiModel: "gemini-4-carbon",
      providerId: "vertex",
      providerGroup: "vertex",
      providerLabel: "Google Cloud Vertex",
      label: "Gemini 4 Carbon",
      description: "Máxima potencia, análisis profundo y matemáticas/PAU complejas",
      tier: "max",
      tierLabel: "Máxima potencia",
      supportsThinking: true,
      supportsPdf: true,
      configured: vertexReady,
    },
    {
      id: "vertex:gemini-4-neon",
      apiModel: "gemini-4-neon",
      providerId: "vertex",
      providerGroup: "vertex",
      providerLabel: "Google Cloud Vertex",
      label: "Gemini 4 Neon",
      description: "Frontera equilibrado y rápido",
      tier: "balanced",
      tierLabel: "Equilibrado",
      supportsThinking: true,
      supportsPdf: true,
      configured: vertexReady,
      recommended: true,
    },
    {
      id: "vertex:gemini-4-hydrogen",
      apiModel: "gemini-4-hydrogen",
      providerId: "vertex",
      providerGroup: "vertex",
      providerLabel: "Google Cloud Vertex",
      label: "Gemini 4 Hydrogen",
      description: "Rápido y económico (créditos GCP)",
      tier: "fast",
      tierLabel: "Rápido",
      supportsThinking: true,
      supportsPdf: true,
      configured: vertexReady,
    },

    // Gemini AI Studio
    {
      id: "gemini-4-carbon",
      apiModel: "gemini-4-carbon",
      providerId: "gemini",
      providerGroup: "gemini",
      providerLabel: "Gemini AI Studio",
      label: "Gemini 4 Carbon",
      description: "Máxima potencia, análisis profundo y matemáticas/PAU complejas",
      tier: "max",
      tierLabel: "Máxima potencia",
      supportsThinking: true,
      supportsPdf: true,
      configured: geminiReady,
    },
    {
      id: "gemini-4-neon",
      apiModel: "gemini-4-neon",
      providerId: "gemini",
      providerGroup: "gemini",
      providerLabel: "Gemini AI Studio",
      label: "Gemini 4 Neon",
      description: "Frontera equilibrado y rápido — recomendado con clave de pago",
      tier: "balanced",
      tierLabel: "Equilibrado",
      supportsThinking: true,
      supportsPdf: true,
      configured: geminiReady,
      recommended: true,
    },
    {
      id: "gemini-4-hydrogen",
      apiModel: "gemini-4-hydrogen",
      providerId: "gemini",
      providerGroup: "gemini",
      providerLabel: "Gemini AI Studio",
      label: "Gemini 4 Hydrogen",
      description: "Rápido y económico, con capa gratuita",
      tier: "fast",
      tierLabel: "Rápido",
      supportsThinking: true,
      supportsPdf: true,
      configured: geminiReady,
    },
    {
      id: "gemini-3.8-flash",
      apiModel: "gemini-3.8-flash",
      providerId: "gemini",
      providerGroup: "gemini",
      providerLabel: "Gemini AI Studio",
      label: "Gemini 3.8 Flash",
      description: "Todoterreno rápido",
      tier: "fast",
      tierLabel: "Rápido",
      supportsThinking: false,
      supportsPdf: true,
      configured: geminiReady,
    },
    {
      id: "gemini-3.5-flash-lite",
      apiModel: "gemini-3.5-flash-lite",
      providerId: "gemini",
      providerGroup: "gemini",
      providerLabel: "Gemini AI Studio",
      label: "Gemini 3.5 Flash-Lite",
      description: "Ultra ligero",
      tier: "fast",
      tierLabel: "Rápido",
      supportsThinking: false,
      supportsPdf: true,
      configured: geminiReady,
    },

    // OpenRouter / Groq / Ollama
    {
      id: "openrouter",
      apiModel: openrouter.model,
      providerId: "openrouter",
      providerGroup: "other",
      providerLabel: "OpenRouter / Groq",
      label: `OpenRouter (${openrouter.model})`,
      description: "Fallback compatible con OpenAI",
      tier: "balanced",
      tierLabel: "Equilibrado",
      supportsThinking: false,
      supportsPdf: false,
      configured: openrouter.isConfigured(),
    },
    {
      id: "groq",
      apiModel: groq.model,
      providerId: "groq",
      providerGroup: "other",
      providerLabel: "OpenRouter / Groq",
      label: `Groq (${groq.model})`,
      description: "Inferencia rápida compatible con OpenAI",
      tier: "fast",
      tierLabel: "Rápido",
      supportsThinking: false,
      supportsPdf: false,
      configured: groq.isConfigured(),
    },
  ];

  if (ollama.isConfigured()) {
    items.push({
      id: "ollama",
      apiModel: ollama.model,
      providerId: "ollama",
      providerGroup: "other",
      providerLabel: "OpenRouter / Groq",
      label: `Ollama (${ollama.model})`,
      description: "Modelo local en tu máquina",
      tier: "fast",
      tierLabel: "Rápido",
      supportsThinking: false,
      supportsPdf: false,
      configured: true,
    });
  }

  return items;
}

export function getDefaultModelId(): string | undefined {
  const catalog = getAIModelCatalog();
  const preferredEnv = (process.env.AI_PROVIDER || "gemini").trim().toLowerCase();

  if (preferredEnv === "vertex") {
    const vertexRec = catalog.find((m) => m.providerId === "vertex" && m.configured && m.recommended);
    if (vertexRec) return vertexRec.id;
  }

  const geminiRec = catalog.find((m) => m.providerId === "gemini" && m.configured && m.recommended);
  if (geminiRec) return geminiRec.id;

  const anyRec = catalog.find((m) => m.configured && m.recommended);
  if (anyRec) return anyRec.id;

  return catalog.find((m) => m.configured)?.id;
}

class MultiAIProvider implements AIProvider {
  private readonly preferredId?: string;

  constructor(preferredId?: string) {
    this.preferredId = preferredId;
  }

  private getConfiguredChain(
    prioritizeGeminiForPdf = false,
    requestedProviderId?: AIProviderId,
  ): AIProvider[] {
    const firstId = requestedProviderId ?? this.preferredId;
    const ids = resolveOrderedIds(firstId, prioritizeGeminiForPdf && !requestedProviderId);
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
    if (!req.quotaChecked) {
      checkAndConsumeAIQuota();
    }
    const maxOutputTokens = resolveDefaultMaxOutputTokens(req);
    const hasBinaryAttachment = Boolean(req.attachments && req.attachments.length > 0);
    const requestedProviderId = resolveProviderFromModelId(req.modelId);
    const chain = this.getConfiguredChain(hasBinaryAttachment, requestedProviderId);

    if (chain.length === 0) {
      throw new AIConfigError(
        "No hay ningún proveedor de IA configurado (GEMINI_API_KEY, GOOGLE_CLOUD_PROJECT, OPENROUTER_API_KEY, GROQ_API_KEY u OLLAMA_BASE_URL).",
      );
    }

    let requestedNotConfiguredNotice: string | undefined;
    if (requestedProviderId && !registry[requestedProviderId]().isConfigured()) {
      const requestedLabel = registry[requestedProviderId]().label;
      requestedNotConfiguredNotice = requestedLabel;
      yield {
        type: "status",
        label: `${requestedLabel} no configurado; usando ${chain[0].label}…`,
      };
    }

    let lastError: unknown = null;
    let failedLabel: string | undefined = requestedNotConfiguredNotice;

    for (let i = 0; i < chain.length; i++) {
      const provider = chain[i];
      if (req.signal?.aborted) return;

      const isFallbackProvider = i > 0 || Boolean(requestedNotConfiguredNotice);
      const providerReq: AIChatRequest = isFallbackProvider
        ? { ...req, modelId: undefined, maxOutputTokens, quotaChecked: true }
        : { ...req, maxOutputTokens, quotaChecked: true };

      let emittedText = false;
      let providerEmittedMeta = false;
      let latestMeta: Extract<AIStreamEvent, { type: "meta" }> | null = null;
      const defaultUsedModel =
        providerReq.reasoning === "deep" && provider.deepModel
          ? provider.deepModel
          : provider.model;

      try {
        for await (const ev of provider.streamEvents(providerReq)) {
          if (req.signal?.aborted) return;

          if (ev.type === "meta") {
            providerEmittedMeta = true;
            const mergedFallback = ev.fallbackFrom || failedLabel;
            latestMeta = {
              ...ev,
              fallbackFrom: mergedFallback,
            };
            const providerId = isKnownProviderId(ev.providerId) ? ev.providerId : "gemini";
            recordLastUsedAI({
              providerId,
              providerLabel: ev.providerLabel,
              model: ev.model,
              modelId: ev.modelId,
              thinkingLevel: ev.thinkingLevel,
              fallbackFrom: mergedFallback,
            });
            yield latestMeta;
            continue;
          }

          if (ev.type === "text" && ev.delta) {
            if (!emittedText) {
              emittedText = true;
              if (!providerEmittedMeta) {
                const providerId = isKnownProviderId(provider.id) ? provider.id : "gemini";
                recordLastUsedAI({
                  providerId,
                  providerLabel: provider.label,
                  model: defaultUsedModel,
                  fallbackFrom: failedLabel,
                });
                yield {
                  type: "meta",
                  providerId,
                  providerLabel: provider.label,
                  model: defaultUsedModel,
                  fallbackFrom: failedLabel,
                };
                providerEmittedMeta = true;
              }
            }
          }
          yield ev;
        }

        if (!providerEmittedMeta) {
          const providerId = isKnownProviderId(provider.id) ? provider.id : "gemini";
          recordLastUsedAI({
            providerId,
            providerLabel: provider.label,
            model: defaultUsedModel,
            fallbackFrom: failedLabel,
          });
          yield {
            type: "meta",
            providerId,
            providerLabel: provider.label,
            model: defaultUsedModel,
            fallbackFrom: failedLabel,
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
        if (next && isRetryableProviderError(err)) {
          failedLabel = req.modelId && i === 0 ? `${provider.label} (${req.modelId})` : provider.label;
          yield {
            type: "status",
            label: `${provider.label} no disponible; cambiando automáticamente a ${next.label}…`,
          };
          continue;
        }

        if (next && i === 0) {
          // También permitimos fallback si el proveedor primario falla por error de configuración/cuota antes de emitir texto
          const status = typeof err === "object" && err !== null ? (err as { status?: number }).status : undefined;
          if (status !== 400 && status !== 422) {
            failedLabel = req.modelId ? `${provider.label} (${req.modelId})` : provider.label;
            yield {
              type: "status",
              label: `${provider.label} falló; cambiando automáticamente a ${next.label}…`,
            };
            continue;
          }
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

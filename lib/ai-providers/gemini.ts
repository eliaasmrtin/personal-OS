/**
 * Proveedor Gemini usando el SDK oficial @google/genai (Interactions API v1).
 * Soporta dos backends:
 *   - Google AI Studio (`GEMINI_API_KEY`)
 *   - Google Cloud Vertex AI (`GOOGLE_CLOUD_PROJECT` + `GOOGLE_CLOUD_CREDENTIALS_JSON`)
 *
 * Modelos Gemini soportados:
 *   - gemini-4-carbon (máxima potencia)
 *   - gemini-4-neon (frontera equilibrado y rápido)
 *   - gemini-4-hydrogen (rápido y económico, capa gratuita)
 *   - gemini-3.8-flash (todoterreno rápido)
 *   - gemini-3.5-flash-lite (ultra ligero)
 */
import "server-only";
import { GoogleGenAI } from "@google/genai";
import type { AIChatRequest, AIProvider } from "../ai";
import type { AISource, AIStreamEvent, AIThinkingLevel } from "../types";

const DEFAULT_MODEL = "gemini-3.8-flash";
const DEFAULT_DEEP_MODEL = "gemini-4-hydrogen";
const MAX_TOOL_HOPS = 4;

export const GEMINI_SELECTABLE_MODELS = new Set([
  "gemini-4-carbon",
  "gemini-4-neon",
  "gemini-4-hydrogen",
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite",
]);

export type GeminiBackendMode = "aistudio" | "vertex";

type InteractionsCreateParam = Parameters<GoogleGenAI["interactions"]["create"]>[0];
type InteractionTool = NonNullable<InteractionsCreateParam["tools"]>[number];
type UserStepContent = Array<
  | { type: "text"; text: string }
  | { type: "document"; data: string; mime_type: "application/pdf" }
  | { type: "image"; data: string; mime_type: string }
>;

export function parseVertexCredentials(): Record<string, unknown> | null {
  const raw = process.env.GOOGLE_CLOUD_CREDENTIALS_JSON?.trim();
  if (!raw) return null;

  const candidates = [raw];
  if (!raw.startsWith("{")) {
    try {
      candidates.push(Buffer.from(raw, "base64").toString("utf8").trim());
    } catch {
      // ignore invalid base64
    }
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const creds = { ...(parsed as Record<string, unknown>) };
        if (typeof creds.private_key === "string") {
          creds.private_key = creds.private_key.replace(/\\n/g, "\n");
        }
        return creds;
      }
    } catch {
      // try next candidate
    }
  }

  return null;
}

export function getVertexApiKey(): string {
  return (process.env.VERTEX_API_KEY || process.env.GOOGLE_CLOUD_API_KEY || "").trim();
}

export function getVertexProject(credentials?: Record<string, unknown> | null): string {
  const envProject = process.env.GOOGLE_CLOUD_PROJECT?.trim();
  if (envProject) return envProject;
  const creds = credentials === undefined ? parseVertexCredentials() : credentials;
  if (creds && typeof creds.project_id === "string") {
    return creds.project_id.trim();
  }
  return "";
}

export function isVertexConfigured(): boolean {
  const credentials = parseVertexCredentials();
  const project = getVertexProject(credentials);
  if (credentials && project) return true;
  return getVertexApiKey().length > 0;
}

export function isGeminiAIStudioConfigured(): boolean {
  return (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim().length > 0;
}

/**
 * Crea un cliente GoogleGenAI para generación de imágenes (AI Studio si hay API key,
 * o Vertex AI si está configurado). Devuelve null si ninguno está disponible.
 */
export function createGeminiMediaClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
  if (apiKey) {
    return new GoogleGenAI({ apiKey });
  }
  const credentials = parseVertexCredentials();
  const project = getVertexProject(credentials);
  const location = (process.env.GOOGLE_CLOUD_LOCATION || "global").trim();
  if (credentials && project) {
    return new GoogleGenAI({
      vertexai: true,
      project,
      location,
      googleAuthOptions: { credentials },
    });
  }
  const vertexApiKey = getVertexApiKey();
  if (vertexApiKey) {
    return new GoogleGenAI({
      vertexai: true,
      apiKey: vertexApiKey,
    });
  }
  return null;
}

export function isRateLimitError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const status = (err as { status?: number }).status;
  if (status === 429) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /429|RESOURCE_EXHAUSTED|rate limit|quota/i.test(msg);
}

export function isRetryableProviderError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof Error && err.name === "AbortError") return false;
  if (isRateLimitError(err)) return true;
  if (typeof err === "object") {
    const status = (err as { status?: number }).status;
    if (typeof status === "number" && (status === 402 || status === 408 || status === 429 || status >= 500)) {
      return true;
    }
  }
  const msg = err instanceof Error ? err.message : String(err);
  return /429|500|502|503|504|timeout|timed out|ECONNREFUSED|ENOTFOUND|fetch failed|overloaded|unavailable|quota/i.test(
    msg,
  );
}

export function stripVertexPrefix(modelId: string): string {
  return modelId.startsWith("vertex:") ? modelId.slice("vertex:".length) : modelId;
}

export function supportsGeminiThinking(modelName: string): boolean {
  return modelName.startsWith("gemini-4-") || modelName === "gemini-3.8-flash";
}

export class GeminiProvider implements AIProvider {
  readonly id: "gemini" | "vertex";
  readonly label: string;
  readonly model: string;
  readonly deepModel: string;
  private readonly mode: GeminiBackendMode;
  private readonly apiKey: string;

  constructor(mode: GeminiBackendMode = "aistudio") {
    this.mode = mode;
    this.id = mode === "vertex" ? "vertex" : "gemini";
    this.label = mode === "vertex" ? "Google Cloud Vertex" : "Gemini AI Studio";
    this.apiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
    this.model =
      mode === "vertex"
        ? process.env.GEMINI_DEEP_MODEL || "gemini-4-neon"
        : process.env.GEMINI_MODEL || DEFAULT_MODEL;
    this.deepModel = process.env.GEMINI_DEEP_MODEL || DEFAULT_DEEP_MODEL;
  }

  isConfigured(): boolean {
    if (this.mode === "vertex") {
      return isVertexConfigured();
    }
    return this.apiKey.length > 0;
  }

  private createClient(): GoogleGenAI {
    if (this.mode === "vertex") {
      const credentials = parseVertexCredentials();
      const project = getVertexProject(credentials);
      const location = (process.env.GOOGLE_CLOUD_LOCATION || "global").trim();
      if (credentials && project) {
        return new GoogleGenAI({
          vertexai: true,
          project,
          location,
          googleAuthOptions: { credentials },
        });
      }
      const vertexApiKey = getVertexApiKey();
      if (vertexApiKey) {
        return new GoogleGenAI({
          vertexai: true,
          apiKey: vertexApiKey,
        });
      }
      throw new Error(
        "Google Cloud Vertex AI no está configurado correctamente (revisa GOOGLE_CLOUD_CREDENTIALS_JSON o VERTEX_API_KEY).",
      );
    }
    return new GoogleGenAI({ apiKey: this.apiKey });
  }

  private buildUserContent(req: AIChatRequest): UserStepContent {
    const history = req.messages.slice(0, -1);
    const last = req.messages.at(-1);
    const parts: string[] = [];
    if (history.length) {
      parts.push(
        "<conversacion_previa>\n" +
          history
            .map((m) => `${m.role === "user" ? "USUARIO" : "ASISTENTE"}:\n${m.content}`)
            .join("\n\n") +
          "\n</conversacion_previa>",
      );
    }
    parts.push(last?.content ?? "");

    const content: UserStepContent = [];
    for (const att of req.attachments ?? []) {
      if (att.kind === "image") {
        content.push({ type: "text", text: `Imagen adjunta: ${att.name}` });
        content.push({ type: "image", data: att.base64, mime_type: att.mimeType });
      } else {
        content.push({ type: "text", text: `Documento adjunto: ${att.name}` });
        content.push({ type: "document", data: att.base64, mime_type: "application/pdf" });
      }
    }
    content.push({ type: "text", text: parts.join("\n\n") });
    return content;
  }

  private resolveTargetModel(req: AIChatRequest): string {
    if (req.modelId) {
      const clean = stripVertexPrefix(req.modelId.trim());
      if (GEMINI_SELECTABLE_MODELS.has(clean)) {
        return clean;
      }
    }
    if (req.reasoning === "deep") {
      return this.deepModel;
    }
    return this.model;
  }

  private resolveThinkingLevel(req: AIChatRequest, targetModel: string): AIThinkingLevel {
    if (req.thinkingLevel === "low" || req.thinkingLevel === "medium" || req.thinkingLevel === "high") {
      return req.thinkingLevel;
    }
    if (req.reasoning === "deep") return "high";
    if (targetModel.startsWith("gemini-4-")) return "medium";
    return "low";
  }

  private async *runWithModel(
    ai: GoogleGenAI,
    targetModel: string,
    thinkingLevel: AIThinkingLevel,
    content: UserStepContent,
    req: AIChatRequest,
  ): AsyncIterable<AIStreamEvent> {
    const hasTools = Boolean(req.tools?.length) || Boolean(req.enableCodeExecution);
    const rawGenConfig: { thinking_level?: AIThinkingLevel; max_output_tokens?: number } = {};
    if (supportsGeminiThinking(targetModel)) {
      rawGenConfig.thinking_level = thinkingLevel;
    }
    if (typeof req.maxOutputTokens === "number") {
      rawGenConfig.max_output_tokens = req.maxOutputTokens;
    }
    const generationConfig = Object.keys(rawGenConfig).length > 0 ? rawGenConfig : undefined;

    if (req.reasoning === "deep" || thinkingLevel === "high") {
      yield { type: "status", label: `Razonando con ${targetModel}…` };
    }

    if (!hasTools && req.responseSchema) {
      const res = await ai.interactions.create({
        model: targetModel,
        input: [{ type: "user_input", content }],
        ...(generationConfig ? { generation_config: generationConfig } : {}),
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: req.responseSchema,
        },
        system_instruction: req.system,
        store: false,
      });
      const text = res.output_text ?? "";
      if (text) yield { type: "text", delta: text };
      return;
    }

    if (!hasTools) {
      const stream = await ai.interactions.create({
        model: targetModel,
        input: [{ type: "user_input", content }],
        ...(generationConfig ? { generation_config: generationConfig } : {}),
        system_instruction: req.system,
        store: false,
        stream: true,
      });

      for await (const event of stream) {
        if (req.signal?.aborted) break;
        if (event.event_type === "step.delta" && event.delta.type === "text") {
          yield { type: "text", delta: event.delta.text };
        }
      }
      return;
    }

    const sdkTools: InteractionTool[] = [];
    if (req.enableCodeExecution) {
      sdkTools.push({ type: "code_execution" });
    }
    for (const tool of req.tools ?? []) {
      sdkTools.push({
        type: "function",
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      });
    }

    const stepsHistory: Array<Record<string, unknown>> = [
      { type: "user_input", content },
    ];
    const collectedSources: AISource[] = [];
    const seenUrls = new Set<string>();

    let emittedFinalText = false;

    for (let hop = 0; hop < MAX_TOOL_HOPS; hop++) {
      if (req.signal?.aborted) return;

      const res = await ai.interactions.create({
        model: targetModel,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        input: stepsHistory as any,
        tools: sdkTools,
        ...(generationConfig ? { generation_config: generationConfig } : {}),
        system_instruction: req.system,
        store: false,
      });

      const steps = res.steps ?? [];
      if (steps.some((s) => s.type === "code_execution_call")) {
        yield { type: "status", label: "Verificando cálculo en Python…" };
      }

      const functionCalls = steps.filter(
        (s): s is Extract<(typeof steps)[number], { type: "function_call" }> =>
          s.type === "function_call",
      );

      if (functionCalls.length === 0 || !req.onToolCall) {
        const text = res.output_text ?? "";
        if (text) {
          yield { type: "text", delta: text };
          emittedFinalText = true;
        }
        break;
      }

      for (const step of steps) {
        stepsHistory.push(step as unknown as Record<string, unknown>);
      }

      for (const fc of functionCalls) {
        if (req.signal?.aborted) return;
        const out = await req.onToolCall({
          id: fc.id,
          name: fc.name,
          arguments: (fc.arguments ?? {}) as Record<string, unknown>,
        });

        if (out.statusLabel) {
          yield { type: "status", label: out.statusLabel };
        }
        if (out.sources?.length) {
          for (const src of out.sources) {
            if (!seenUrls.has(src.url)) {
              seenUrls.add(src.url);
              collectedSources.push(src);
            }
          }
          yield { type: "sources", sources: [...collectedSources] };
        }
        if (out.media?.length) {
          yield { type: "media", media: out.media };
        }
        if (out.clientAction) {
          yield { type: "action", action: out.clientAction };
        }

        stepsHistory.push({
          type: "function_result",
          call_id: fc.id,
          name: fc.name,
          result: JSON.stringify(out.result),
        });
      }
    }

    if (!emittedFinalText && !req.signal?.aborted) {
      const finalStream = await ai.interactions.create({
        model: targetModel,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        input: stepsHistory as any,
        ...(generationConfig ? { generation_config: generationConfig } : {}),
        system_instruction: req.system,
        store: false,
        stream: true,
      });
      for await (const event of finalStream) {
        if (req.signal?.aborted) break;
        if (event.event_type === "step.delta" && event.delta.type === "text") {
          yield { type: "text", delta: event.delta.text };
        }
      }
    }
  }

  private buildMetaEvent(
    actualModel: string,
    thinkingLevel: AIThinkingLevel,
    fallbackFrom?: string,
  ): AIStreamEvent {
    return {
      type: "meta",
      providerId: this.id,
      providerLabel: this.label,
      model: actualModel,
      modelId: this.id === "vertex" ? `vertex:${actualModel}` : actualModel,
      thinkingLevel: actualModel.startsWith("gemini-4-") ? thinkingLevel : undefined,
      fallbackFrom,
    };
  }

  async *streamEvents(req: AIChatRequest): AsyncIterable<AIStreamEvent> {
    const ai = this.createClient();
    const content = this.buildUserContent(req);
    const targetModel = this.resolveTargetModel(req);
    const thinkingLevel = this.resolveThinkingLevel(req, targetModel);
    const fallbackModel =
      this.mode === "vertex"
        ? "gemini-4-hydrogen"
        : this.model !== targetModel
          ? this.model
          : DEFAULT_MODEL;

    let emittedAnyText = false;
    let emittedMeta = false;

    try {
      for await (const ev of this.runWithModel(ai, targetModel, thinkingLevel, content, req)) {
        if (ev.type === "text" && ev.delta) {
          emittedAnyText = true;
          if (!emittedMeta) {
            emittedMeta = true;
            yield this.buildMetaEvent(targetModel, thinkingLevel);
          }
        }
        yield ev;
      }
      if (!emittedMeta) {
        yield this.buildMetaEvent(targetModel, thinkingLevel);
      }
    } catch (err) {
      const canFallbackInsideProvider =
        !emittedAnyText &&
        fallbackModel !== targetModel &&
        (isRateLimitError(err) || isRetryableProviderError(err));

      if (canFallbackInsideProvider) {
        yield {
          type: "status",
          label: `Límite temporal en ${targetModel}; probando con ${fallbackModel}…`,
        };
        const fbThinking: AIThinkingLevel = fallbackModel.startsWith("gemini-4-")
          ? thinkingLevel
          : "low";
        let fbMetaEmitted = false;
        for await (const ev of this.runWithModel(ai, fallbackModel, fbThinking, content, req)) {
          if (ev.type === "text" && ev.delta && !fbMetaEmitted) {
            fbMetaEmitted = true;
            yield this.buildMetaEvent(fallbackModel, fbThinking, targetModel);
          }
          yield ev;
        }
        if (!fbMetaEmitted) {
          yield this.buildMetaEvent(fallbackModel, fbThinking, targetModel);
        }
        return;
      }
      throw err;
    }
  }

  async *streamChat(req: AIChatRequest): AsyncIterable<string> {
    for await (const ev of this.streamEvents(req)) {
      if (ev.type === "text") yield ev.delta;
    }
  }
}

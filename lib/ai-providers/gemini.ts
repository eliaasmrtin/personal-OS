/**
 * Proveedor Gemini usando el SDK oficial @google/genai (Interactions API v1).
 * - Enrutado híbrido gratuito:
 *   - `fast` (por defecto): `GEMINI_MODEL` (`gemini-3.8-flash`) con `thinking_level: "low"` (~1 s).
 *   - `deep`: `GEMINI_DEEP_MODEL` (`gemini-4-hydrogen`) con `thinking_level: "high"` y
 *     fallback transparente a `model` si se alcanza una cuota por minuto en Free Tier.
 * - Soporta herramientas de función, ejecución Python (`code_execution`) y salida JSON estructurada.
 */
import "server-only";
import { GoogleGenAI } from "@google/genai";
import type { AIChatRequest, AIProvider } from "../ai";
import type { AISource, AIStreamEvent } from "../types";

const DEFAULT_MODEL = "gemini-3.8-flash";
const DEFAULT_DEEP_MODEL = "gemini-4-hydrogen";
const MAX_TOOL_HOPS = 4;

type InteractionsCreateParam = Parameters<GoogleGenAI["interactions"]["create"]>[0];
type InteractionTool = NonNullable<InteractionsCreateParam["tools"]>[number];
type UserStepContent = Array<
  | { type: "text"; text: string }
  | { type: "document"; data: string; mime_type: "application/pdf" }
>;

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

export class GeminiProvider implements AIProvider {
  readonly id = "gemini";
  readonly label = "Google Gemini";
  readonly model = process.env.GEMINI_MODEL || DEFAULT_MODEL;
  readonly deepModel = process.env.GEMINI_DEEP_MODEL || DEFAULT_DEEP_MODEL;
  private apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "";

  isConfigured(): boolean {
    return this.apiKey.length > 0;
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
      content.push({ type: "text", text: `Documento adjunto: ${att.name}` });
      content.push({ type: "document", data: att.base64, mime_type: att.mimeType });
    }
    content.push({ type: "text", text: parts.join("\n\n") });
    return content;
  }

  private async *runWithModel(
    ai: GoogleGenAI,
    targetModel: string,
    thinkingLevel: "low" | "high",
    content: UserStepContent,
    req: AIChatRequest,
  ): AsyncIterable<AIStreamEvent> {
    const hasTools = Boolean(req.tools?.length) || Boolean(req.enableCodeExecution);

    if (req.reasoning === "deep") {
      yield { type: "status", label: `Razonando con ${targetModel}…` };
    }

    if (!hasTools && req.responseSchema) {
      const res = await ai.interactions.create({
        model: targetModel,
        input: [{ type: "user_input", content }],
        generation_config: { thinking_level: thinkingLevel },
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
        generation_config: { thinking_level: thinkingLevel },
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
        generation_config: { thinking_level: thinkingLevel },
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
        generation_config: { thinking_level: thinkingLevel },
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

  async *streamEvents(req: AIChatRequest): AsyncIterable<AIStreamEvent> {
    const ai = new GoogleGenAI({ apiKey: this.apiKey });
    const content = this.buildUserContent(req);
    const isDeep = req.reasoning === "deep";
    const thinkingLevel = isDeep ? "high" : "low";
    const targetModel = isDeep ? this.deepModel : this.model;

    let emittedAnyText = false;
    try {
      for await (const ev of this.runWithModel(ai, targetModel, thinkingLevel, content, req)) {
        if (ev.type === "text") emittedAnyText = true;
        yield ev;
      }
    } catch (err) {
      if (isDeep && !emittedAnyText && targetModel !== this.model && isRateLimitError(err)) {
        yield {
          type: "status",
          label: `Límite gratuito de ${targetModel} alcanzado; probando con ${this.model}…`,
        };
        for await (const ev of this.runWithModel(ai, this.model, "high", content, req)) {
          yield ev;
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

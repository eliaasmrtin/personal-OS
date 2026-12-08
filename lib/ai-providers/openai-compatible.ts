/**
 * Proveedor genérico compatible con el estándar Chat Completions de OpenAI.
 * Usado por OpenRouter, Groq y Ollama (local) como fallbacks gratuitos o primarios.
 */
import "server-only";
import type { AIChatRequest, AIProvider } from "../ai";
import type { AIProviderId, AISource, AIStreamEvent } from "../types";

const MAX_TOOL_HOPS = 4;

export interface OpenAICompatibleOptions {
  id: Exclude<AIProviderId, "gemini" | "vertex">;
  label: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  requireApiKey?: boolean;
  extraHeaders?: Record<string, string>;
}

interface OpenAIMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_call_id?: string;
  tool_calls?: OpenAIToolCall[];
}

interface OpenAIToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

class ProviderHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ProviderHttpError";
    this.status = status;
  }
}

function parseToolArgs(raw: string): Record<string, unknown> {
  if (!raw?.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export class OpenAICompatibleProvider implements AIProvider {
  readonly id: Exclude<AIProviderId, "gemini" | "vertex">;
  readonly label: string;
  readonly model: string;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly requireApiKey: boolean;
  private readonly extraHeaders: Record<string, string>;

  constructor(opts: OpenAICompatibleOptions) {
    this.id = opts.id;
    this.label = opts.label;
    this.baseUrl = opts.baseUrl.replace(/\/$/, "");
    this.apiKey = opts.apiKey.trim();
    this.model = opts.model.trim();
    this.requireApiKey = opts.requireApiKey ?? true;
    this.extraHeaders = opts.extraHeaders ?? {};
  }

  isConfigured(): boolean {
    if (!this.baseUrl || !this.model) return false;
    if (this.requireApiKey) return this.apiKey.length > 0;
    return true;
  }

  private get endpoint(): string {
    return `${this.baseUrl}/chat/completions`;
  }

  private buildHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...this.extraHeaders,
    };
    if (this.apiKey) {
      headers.Authorization = `Bearer ${this.apiKey}`;
    }
    return headers;
  }

  private buildInitialMessages(req: AIChatRequest): OpenAIMessage[] {
    const msgs: OpenAIMessage[] = [];
    const sysParts: string[] = [];

    if (req.system?.trim()) sysParts.push(req.system.trim());
    if (req.attachments && req.attachments.length > 0) {
      const names = req.attachments.map((a) => `"${a.name}"`).join(", ");
      sysParts.push(
        `Nota de compatibilidad: el usuario adjuntó archivos multimedia/PDF (${names}), pero este proveedor de respaldo (${this.label}) no admite lectura binaria directa de imágenes o PDFs; usa el contexto textual disponible y pide al usuario detalles si es necesario.`,
      );
    }
    if (req.responseSchema) {
      sysParts.push(
        `IMPORTANTE: Devuelve exclusivamente un objeto JSON válido (sin markdown ni texto adicional) que cumpla este esquema:\n${JSON.stringify(req.responseSchema)}`,
      );
    }

    if (sysParts.length > 0) {
      msgs.push({ role: "system", content: sysParts.join("\n\n") });
    }

    for (const m of req.messages) {
      msgs.push({ role: m.role, content: m.content });
    }
    return msgs;
  }

  private async postJson(payload: Record<string, unknown>, signal?: AbortSignal): Promise<Response> {
    const timeoutSignal = AbortSignal.timeout(25_000);
    const combinedSignal = signal
      ? AbortSignal.any([signal, timeoutSignal])
      : timeoutSignal;

    const res = await fetch(this.endpoint, {
      method: "POST",
      headers: this.buildHeaders(),
      body: JSON.stringify(payload),
      signal: combinedSignal,
    });

    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      let detail = raw.slice(0, 240);
      try {
        const parsed = JSON.parse(raw) as { error?: { message?: string } | string };
        if (typeof parsed.error === "string") detail = parsed.error;
        else if (parsed.error?.message) detail = parsed.error.message;
      } catch {
        // use raw slice
      }
      throw new ProviderHttpError(
        res.status,
        `${this.label} (${res.status}): ${detail || res.statusText || "Error de proveedor"}`,
      );
    }

    return res;
  }

  private async *streamDirect(
    messages: OpenAIMessage[],
    signal?: AbortSignal,
    maxTokens?: number,
  ): AsyncIterable<AIStreamEvent> {
    const res = await this.postJson(
      {
        model: this.model,
        messages,
        ...(typeof maxTokens === "number" ? { max_tokens: maxTokens } : {}),
        stream: true,
      },
      signal,
    );

    const reader = res.body?.getReader();
    if (!reader) return;

    const decoder = new TextDecoder();
    let buffer = "";

    const extractDelta = (line: string): string | null => {
      const trimmed = line.trim();
      if (!trimmed || !trimmed.startsWith("data:")) return null;
      const data = trimmed.slice(5).trim();
      if (!data || data === "[DONE]") return null;
      try {
        const parsed = JSON.parse(data) as {
          choices?: Array<{ delta?: { content?: string | null }; message?: { content?: string | null } }>;
        };
        const delta = parsed.choices?.[0]?.delta?.content ?? parsed.choices?.[0]?.message?.content;
        return typeof delta === "string" && delta.length > 0 ? delta : null;
      } catch {
        return null;
      }
    };

    while (true) {
      if (signal?.aborted) break;
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const delta = extractDelta(line);
        if (delta) yield { type: "text", delta };
      }
    }

    if (buffer.trim()) {
      const delta = extractDelta(buffer);
      if (delta) yield { type: "text", delta };
    }
  }

  async *streamEvents(req: AIChatRequest): AsyncIterable<AIStreamEvent> {
    const messages = this.buildInitialMessages(req);
    const hasTools = Boolean(req.tools?.length && req.onToolCall);

    if (req.reasoning === "deep") {
      yield { type: "status", label: `Consultando ${this.label} (${this.model})…` };
    }

    // 1. Modo JSON estructurado (p.ej. curación Briefing o parseo de eventos)
    if (!hasTools && req.responseSchema) {
      let res: Response;
      try {
        res = await this.postJson(
          {
            model: this.model,
            messages,
            ...(typeof req.maxOutputTokens === "number" ? { max_tokens: req.maxOutputTokens } : {}),
            response_format: { type: "json_object" },
            stream: false,
          },
          req.signal,
        );
      } catch (err) {
        if (err instanceof ProviderHttpError && (err.status === 400 || err.status === 422)) {
          res = await this.postJson(
            {
              model: this.model,
              messages,
              ...(typeof req.maxOutputTokens === "number" ? { max_tokens: req.maxOutputTokens } : {}),
              stream: false,
            },
            req.signal,
          );
        } else {
          throw err;
        }
      }

      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string | null } }>;
      };
      const text = data.choices?.[0]?.message?.content ?? "";
      if (text) yield { type: "text", delta: text };
      return;
    }

    // 2. Chat directo en streaming
    if (!hasTools) {
      yield* this.streamDirect(messages, req.signal, req.maxOutputTokens);
      return;
    }

    // 3. Chat con herramientas (búsqueda web, mercado, acciones) con fallback a streaming directo
    const openAITools = (req.tools ?? []).map((t) => ({
      type: "function" as const,
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      },
    }));

    const history: OpenAIMessage[] = [...messages];
    const collectedSources: AISource[] = [];
    const seenUrls = new Set<string>();
    let emittedFinalText = false;

    for (let hop = 0; hop < MAX_TOOL_HOPS; hop++) {
      if (req.signal?.aborted) return;

      let res: Response;
      try {
        res = await this.postJson(
          {
            model: this.model,
            messages: history,
            tools: openAITools,
            ...(typeof req.maxOutputTokens === "number" ? { max_tokens: req.maxOutputTokens } : {}),
            stream: false,
          },
          req.signal,
        );
      } catch (err) {
        // Algunos modelos gratuitos (e.g. openrouter/free) pueden rechazar `tools` con 400/404/422.
        if (
          hop === 0 &&
          err instanceof ProviderHttpError &&
          (err.status === 400 || err.status === 404 || err.status === 422)
        ) {
          yield* this.streamDirect(messages, req.signal, req.maxOutputTokens);
          return;
        }
        throw err;
      }

      const data = (await res.json()) as {
        choices?: Array<{
          message?: {
            content?: string | null;
            tool_calls?: OpenAIToolCall[];
          };
        }>;
      };

      const msg = data.choices?.[0]?.message;
      const toolCalls = msg?.tool_calls ?? [];

      if (toolCalls.length === 0 || !req.onToolCall) {
        const content = msg?.content ?? "";
        if (content) {
          yield { type: "text", delta: content };
          emittedFinalText = true;
        }
        break;
      }

      history.push({
        role: "assistant",
        content: msg?.content ?? null,
        tool_calls: toolCalls,
      });

      for (const tc of toolCalls) {
        if (req.signal?.aborted) return;
        const args = parseToolArgs(tc.function.arguments);
        const out = await req.onToolCall({
          id: tc.id,
          name: tc.function.name,
          arguments: args,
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

        history.push({
          role: "tool",
          tool_call_id: tc.id,
          content: JSON.stringify(out.result),
        });
      }
    }

    if (!emittedFinalText && !req.signal?.aborted) {
      yield* this.streamDirect(history, req.signal, req.maxOutputTokens);
    }
  }

  async *streamChat(req: AIChatRequest): AsyncIterable<string> {
    for await (const ev of this.streamEvents(req)) {
      if (ev.type === "text") yield ev.delta;
    }
  }
}

export function createOpenRouterProvider(): OpenAICompatibleProvider {
  return new OpenAICompatibleProvider({
    id: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    apiKey: process.env.OPENROUTER_API_KEY || "",
    model: process.env.OPENROUTER_MODEL || "openrouter/free",
    extraHeaders: {
      "HTTP-Referer": process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
      "X-Title": "Personal OS",
    },
  });
}

export function createGroqProvider(): OpenAICompatibleProvider {
  return new OpenAICompatibleProvider({
    id: "groq",
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    apiKey: process.env.GROQ_API_KEY || "",
    model: process.env.GROQ_MODEL || "openai/gpt-oss-120b",
  });
}

export function createOllamaProvider(): OpenAICompatibleProvider {
  const rawBase = (process.env.OLLAMA_BASE_URL || "").trim();
  const baseUrl = rawBase
    ? rawBase.endsWith("/v1")
      ? rawBase
      : `${rawBase.replace(/\/$/, "")}/v1`
    : "";
  return new OpenAICompatibleProvider({
    id: "ollama",
    label: "Ollama (local)",
    baseUrl,
    apiKey: "",
    model: process.env.OLLAMA_MODEL || "llama3.2",
    requireApiKey: false,
  });
}

/**
 * Servicio de IA agnóstico (solo servidor).
 *
 * Las rutas /api/ai/* dependen únicamente de la interfaz `AIProvider`.
 * Para añadir un proveedor (OpenAI, Claude, Ollama…):
 *   1. Crea lib/ai-providers/<id>.ts con una clase que implemente AIProvider.
 *   2. Regístrala en `registry` más abajo.
 *   3. Define AI_PROVIDER=<id> (y sus claves) en .env.local.
 */
import "server-only";
import { GeminiProvider } from "./ai-providers/gemini";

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

export interface AIChatRequest {
  system?: string;
  messages: AIMessage[];
  attachments?: AIAttachment[];
  temperature?: number;
  signal?: AbortSignal;
}

export interface AIProvider {
  readonly id: string;
  readonly label: string;
  readonly model: string;
  isConfigured(): boolean;
  /** Devuelve la respuesta en trozos de texto a medida que se genera. */
  streamChat(req: AIChatRequest): AsyncIterable<string>;
}

export class AIConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AIConfigError";
  }
}

type ProviderFactory = () => AIProvider;

const registry: Record<string, ProviderFactory> = {
  gemini: () => new GeminiProvider(),
  // openai:    () => new OpenAIProvider(),
  // anthropic: () => new AnthropicProvider(),
  // ollama:    () => new OllamaProvider(),
};

export function getAIProvider(id = process.env.AI_PROVIDER || "gemini"): AIProvider {
  const factory = registry[id];
  if (!factory) throw new AIConfigError(`Proveedor de IA desconocido: "${id}"`);
  return factory();
}

export function listAIProviders(): string[] {
  return Object.keys(registry);
}

/** Convierte un AsyncIterable<string> en un ReadableStream de texto para Response. */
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
        const msg = err instanceof Error ? err.message : String(err);
        controller.enqueue(encoder.encode(`\n\n> ⚠️ **Error del proveedor de IA:** ${msg}`));
        controller.close();
      }
    },
    async cancel() {
      await iterator.return?.();
    },
  });
}

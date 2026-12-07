/**
 * Proveedor Gemini usando el SDK oficial @google/genai (Interactions API v1).
 * - Modelo por defecto: gemini-3.5-flash-lite (configurable con GEMINI_MODEL).
 * - Sin estado en servidor (store: false): el historial se envía en cada turno.
 * - Los PDFs se adjuntan como contenido `document` en base64.
 */
import "server-only";
import { GoogleGenAI } from "@google/genai";
import type { AIChatRequest, AIProvider } from "../ai";

const DEFAULT_MODEL = "gemini-3.5-flash-lite";

export class GeminiProvider implements AIProvider {
  readonly id = "gemini";
  readonly label = "Google Gemini";
  readonly model = process.env.GEMINI_MODEL || DEFAULT_MODEL;
  private apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "";

  isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  async *streamChat(req: AIChatRequest): AsyncIterable<string> {
    const ai = new GoogleGenAI({ apiKey: this.apiKey });

    // Aplanamos el historial en un único turno de usuario: robusto, sin estado y
    // fácil de portar a otros proveedores.
    const history = req.messages.slice(0, -1);
    const last = req.messages.at(-1);
    const parts: string[] = [];
    if (history.length) {
      parts.push(
        "<conversacion_previa>\n" +
          history
            .map((m) => `${m.role === "user" ? "ESTUDIANTE" : "ASISTENTE"}:\n${m.content}`)
            .join("\n\n") +
          "\n</conversacion_previa>",
      );
    }
    parts.push(last?.content ?? "");

    const content: Array<
      | { type: "text"; text: string }
      | { type: "document"; data: string; mime_type: "application/pdf" }
    > = [];
    for (const att of req.attachments ?? []) {
      content.push({ type: "text", text: `Documento adjunto: ${att.name}` });
      content.push({ type: "document", data: att.base64, mime_type: att.mimeType });
    }
    content.push({ type: "text", text: parts.join("\n\n") });

    const stream = await ai.interactions.create({
      model: this.model,
      input: [{ type: "user_input", content }],
      system_instruction: req.system,
      store: false,
      stream: true,
    });

    for await (const event of stream) {
      if (req.signal?.aborted) break;
      if (event.event_type === "step.delta" && event.delta.type === "text") {
        yield event.delta.text;
      }
    }
  }
}

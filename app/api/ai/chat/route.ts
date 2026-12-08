import { NextResponse } from "next/server";
import {
  AIRateLimitError,
  checkAndConsumeAIQuotaDistributed,
  getAIProvider,
  sanitizeAIErrorMessage,
  toNDJSONStream,
  type AIMessage,
} from "@/lib/ai";
import { DEFAULT_APP_TIMEZONE, getZonedDateKey, isValidIanaTimeZone } from "@/lib/utils";
import { GLOBAL_APP_DATA_TOOLS, tryHandleGlobalAppDataTool } from "@/lib/ai-action-tools";
import { AttachmentResolveError, resolveIncomingAttachments } from "@/lib/ai-attachments-server";
import { buildMemorySystemBlock, loadUserMemoriesForRequest } from "@/lib/ai-memory-server";
import {
  MEDIA_TOOL_DEFINITIONS,
  tryHandleMediaTool,
} from "@/lib/ai-media-tools";
import {
  MARKET_LOOKUP_TOOL_DEFINITION,
  tryHandleWebTool,
  WEB_TOOL_DEFINITIONS,
} from "@/lib/ai-web-tools";
import { GLOBAL_CHAT_SYSTEM_PROMPT } from "@/lib/global-chat-prompts";
import type { GlobalAIRequestBody } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_CONTEXT_CHARS = 64_000;

export async function POST(req: Request) {
  let provider;
  try {
    provider = getAIProvider();
  } catch (err) {
    return NextResponse.json(
      { error: sanitizeAIErrorMessage(err) || "Proveedor de IA no disponible." },
      { status: 500 },
    );
  }

  if (!provider.isConfigured()) {
    return NextResponse.json(
      {
        error:
          "Configura al menos un proveedor de IA en .env.local (GEMINI_API_KEY, GOOGLE_CLOUD_PROJECT, OPENROUTER_API_KEY, GROQ_API_KEY u OLLAMA_BASE_URL).",
      },
      { status: 503 },
    );
  }

  let body: GlobalAIRequestBody;
  try {
    body = (await req.json()) as GlobalAIRequestBody;
  } catch {
    return NextResponse.json({ error: "Cuerpo JSON inválido." }, { status: 400 });
  }

  const rawMessages = Array.isArray(body.messages) ? body.messages : [];
  const messages: AIMessage[] = rawMessages
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .map((m) => ({ role: m.role, content: m.content }));

  const hasAttachments = Array.isArray(body.attachments) && body.attachments.length > 0;
  if (messages.length === 0 && !hasAttachments) {
    return NextResponse.json({ error: "Falta el mensaje para el asistente." }, { status: 400 });
  }
  if (messages.length === 0 && hasAttachments) {
    messages.push({ role: "user", content: "Analiza los archivos adjuntos." });
  } else {
    const last = messages.at(-1);
    if (last && last.role === "user" && !last.content.trim() && hasAttachments) {
      messages[messages.length - 1] = {
        role: "user",
        content: "Analiza los archivos adjuntos.",
      };
    }
  }

  let resolvedAttachments: Awaited<ReturnType<typeof resolveIncomingAttachments>>;
  try {
    resolvedAttachments = await resolveIncomingAttachments(req, body.attachments);
  } catch (err) {
    const status = err instanceof AttachmentResolveError ? err.status : 400;
    const msg = err instanceof Error ? err.message : "No se pudieron procesar los adjuntos.";
    return NextResponse.json({ error: msg }, { status });
  }

  const timeZone = isValidIanaTimeZone(body.timeZone) ? body.timeZone.trim() : DEFAULT_APP_TIMEZONE;
  const now = new Date();
  const weekday = new Intl.DateTimeFormat("es-ES", { weekday: "long", timeZone }).format(now);

  const contextBlocks: string[] = [
    GLOBAL_CHAT_SYSTEM_PROMPT,
    `Fecha actual: ${getZonedDateKey(now, timeZone)} (${weekday}) · Zona horaria: ${timeZone}`,
  ];

  if (typeof body.contextSummary === "string" && body.contextSummary.trim()) {
    const rawCtx = body.contextSummary.trim();
    const truncated =
      rawCtx.length > MAX_CONTEXT_CHARS
        ? `${rawCtx.slice(0, MAX_CONTEXT_CHARS)}\n\n[... contexto truncado por longitud ...]`
        : rawCtx;
    contextBlocks.push(`<contexto_personal_os>\n${truncated}\n</contexto_personal_os>`);
  }

  if (resolvedAttachments.textContextBlocks.length > 0) {
    contextBlocks.push(...resolvedAttachments.textContextBlocks);
  }

  const memories = await loadUserMemoriesForRequest(req, body.memories);
  const memoryBlock = buildMemorySystemBlock(memories, true);
  if (memoryBlock) {
    contextBlocks.push(memoryBlock);
  }

  const tools = [
    ...GLOBAL_APP_DATA_TOOLS,
    ...WEB_TOOL_DEFINITIONS,
    ...MEDIA_TOOL_DEFINITIONS,
    MARKET_LOOKUP_TOOL_DEFINITION,
  ];

  try {
    await checkAndConsumeAIQuotaDistributed();
  } catch (err) {
    if (err instanceof AIRateLimitError) {
      return NextResponse.json(
        { error: err.message },
        {
          status: 429,
          headers: err.retryAfterSeconds ? { "Retry-After": String(err.retryAfterSeconds) } : undefined,
        },
      );
    }
    throw err;
  }

  const stream = toNDJSONStream(
    provider.streamEvents({
      system: contextBlocks.join("\n\n"),
      messages,
      attachments: resolvedAttachments.binaryAttachments,
      reasoning: body.reasoning ?? (body.thinkingLevel === "high" ? "deep" : "fast"),
      modelId: body.modelId,
      thinkingLevel: body.thinkingLevel,
      quotaChecked: true,
      enableCodeExecution: true,
      tools,
      onToolCall: async (call) => {
        const webRes = await tryHandleWebTool(call.name, call.arguments);
        if (webRes) return webRes;
        const mediaRes = await tryHandleMediaTool(call.name, call.arguments);
        if (mediaRes) return mediaRes;
        const appRes = tryHandleGlobalAppDataTool(call.name, call.arguments, timeZone);
        if (appRes) return appRes;
        return { result: { error: `Herramienta desconocida: ${call.name}` } };
      },
      signal: req.signal,
    }),
  );

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
    },
  });
}

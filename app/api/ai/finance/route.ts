import { NextResponse } from "next/server";
import {
  AIRateLimitError,
  checkAndConsumeAIQuotaDistributed,
  getAIProvider,
  sanitizeAIErrorMessage,
  toNDJSONStream,
  type AIMessage,
} from "@/lib/ai";
import { formatZonedDateTimeContext, resolveAppTimeZone } from "@/lib/utils";
import { FINANCE_DATA_TOOLS, tryHandleFinanceDataTool } from "@/lib/ai-action-tools";
import { AttachmentResolveError, resolveIncomingAttachments } from "@/lib/ai-attachments-server";
import { MEDIA_TOOL_DEFINITIONS, tryHandleMediaTool } from "@/lib/ai-media-tools";
import { buildMemorySystemBlock, loadUserMemoriesForRequest } from "@/lib/ai-memory-server";
import {
  MARKET_LOOKUP_TOOL_DEFINITION,
  tryHandleWebTool,
  WEB_TOOL_DEFINITIONS,
} from "@/lib/ai-web-tools";
import { financeActionInstruction, FINANCE_SYSTEM_PROMPT } from "@/lib/finance-prompts";
import type { FinanceAIRequestBody } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_SUMMARY_CHARS = 30_000;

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
          "Configura al menos un proveedor de IA en .env.local (GEMINI_API_KEY, OPENROUTER_API_KEY, GROQ_API_KEY u OLLAMA_BASE_URL).",
      },
      { status: 503 },
    );
  }

  let body: FinanceAIRequestBody;
  try {
    body = (await req.json()) as FinanceAIRequestBody;
  } catch {
    return NextResponse.json({ error: "Cuerpo JSON inválido." }, { status: 400 });
  }

  const rawMessages = Array.isArray(body.messages) ? body.messages : [];
  const messages: AIMessage[] = rawMessages
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .map((m) => ({ role: m.role, content: m.content }));

  const hasAttachments = Array.isArray(body.attachments) && body.attachments.length > 0;
  if (messages.length === 0 && !body.action && !hasAttachments) {
    return NextResponse.json({ error: "Falta la consulta financiera." }, { status: 400 });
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

  const rawSummary = typeof body.summary === "string" ? body.summary : "";
  const summary =
    rawSummary.length > MAX_SUMMARY_CHARS ? rawSummary.slice(0, MAX_SUMMARY_CHARS) : rawSummary;

  const timeZone = resolveAppTimeZone(body.timeZone);
  const now = new Date();
  const memories = await loadUserMemoriesForRequest(req, body.memories);
  const memoryBlock = buildMemorySystemBlock(memories, !body.action);

  const systemParts = [
    FINANCE_SYSTEM_PROMPT,
    formatZonedDateTimeContext(now, timeZone),
    `<contexto_financiero>\n${summary}\n</contexto_financiero>`,
    ...resolvedAttachments.textContextBlocks,
  ];
  if (memoryBlock) systemParts.push(memoryBlock);
  const system = systemParts.join("\n\n");

  if (body.action) {
    const instruction = financeActionInstruction(body.action);
    const last = messages.at(-1);
    if (last && last.role === "user") {
      messages[messages.length - 1] = {
        role: "user",
        content: `${last.content}\n\n${instruction}`,
      };
    } else {
      messages.push({ role: "user", content: instruction });
    }
  }

  // En chat libre y análisis de activo activamos búsqueda web, mercado en vivo, Python y edición híbrida.
  const enableDataEdits = !body.action;
  const enableSearchAndCalc = !body.action || body.action === "asset_analysis" || body.action === "markets";

  const tools = enableDataEdits
    ? [
        ...WEB_TOOL_DEFINITIONS,
        ...MEDIA_TOOL_DEFINITIONS,
        MARKET_LOOKUP_TOOL_DEFINITION,
        ...FINANCE_DATA_TOOLS,
      ]
    : enableSearchAndCalc
      ? [...WEB_TOOL_DEFINITIONS, ...MEDIA_TOOL_DEFINITIONS, MARKET_LOOKUP_TOOL_DEFINITION]
      : undefined;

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
      system,
      messages,
      attachments: resolvedAttachments.binaryAttachments,
      reasoning: body.reasoning ?? (body.thinkingLevel === "high" ? "deep" : "fast"),
      modelId: body.modelId,
      thinkingLevel: body.thinkingLevel,
      quotaChecked: true,
      enableCodeExecution: true,
      tools,
      onToolCall: tools
        ? async (call) => {
            const webRes = await tryHandleWebTool(call.name, call.arguments);
            if (webRes) return webRes;
            const mediaRes = await tryHandleMediaTool(call.name, call.arguments);
            if (mediaRes) return mediaRes;
            if (enableDataEdits) {
              const finRes = tryHandleFinanceDataTool(call.name, call.arguments, timeZone);
              if (finRes) return finRes;
            }
            return { result: { error: `Herramienta desconocida: ${call.name}` } };
          }
        : undefined,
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

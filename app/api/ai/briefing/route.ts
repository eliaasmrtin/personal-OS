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
import { AttachmentResolveError, resolveIncomingAttachments } from "@/lib/ai-attachments-server";
import { MEDIA_TOOL_DEFINITIONS, tryHandleMediaTool } from "@/lib/ai-media-tools";
import { buildMemorySystemBlock, loadUserMemoriesForRequest } from "@/lib/ai-memory-server";
import {
  MARKET_LOOKUP_TOOL_DEFINITION,
  tryHandleWebTool,
  WEB_TOOL_DEFINITIONS,
} from "@/lib/ai-web-tools";
import {
  briefingActionInstruction,
  BRIEFING_CHAT_SYSTEM_PROMPT,
} from "@/lib/briefing-prompts";
import type { BriefingAIRequestBody } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

  let body: BriefingAIRequestBody;
  try {
    body = (await req.json()) as BriefingAIRequestBody;
  } catch {
    return NextResponse.json({ error: "Cuerpo JSON inválido." }, { status: 400 });
  }

  const rawMessages = Array.isArray(body.messages) ? body.messages : [];
  const messages: AIMessage[] = rawMessages
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .map((m) => ({ role: m.role, content: m.content }));

  const hasAttachments = Array.isArray(body.attachments) && body.attachments.length > 0;
  if (messages.length === 0 && !body.action && !hasAttachments) {
    return NextResponse.json({ error: "Falta el mensaje para la IA." }, { status: 400 });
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

  const timeZone = resolveAppTimeZone(body.timeZone);
  const now = new Date();
  const contextBlocks: string[] = [
    BRIEFING_CHAT_SYSTEM_PROMPT,
    formatZonedDateTimeContext(now, timeZone),
  ];

  if (body.executiveSummary?.trim()) {
    contextBlocks.push(
      `<sintesis_del_dia>\n${body.executiveSummary.trim()}\n</sintesis_del_dia>`,
    );
  }

  if (body.newsItem) {
    const n = body.newsItem;
    contextBlocks.push(
      `<noticia_en_foco>\nTítulo: ${n.titulo}\nCategoría: ${n.categoria}\nFuente: ${n.fuente}\nFecha: ${n.fechaPublicacion}\nURL original: ${n.urlOriginal}\nResumen: ${n.resumen}\nIdea clave: ${n.ideaClave}\n</noticia_en_foco>`,
    );
  }

  if (Array.isArray(body.allItems) && body.allItems.length > 0) {
    const listText = body.allItems
      .map(
        (item, idx) =>
          `${idx + 1}. [${item.categoria}] ${item.titulo} (${item.fuente}) — ${item.ideaClave}`,
      )
      .join("\n");
    contextBlocks.push(`<resumen_briefing_hoy>\n${listText}\n</resumen_briefing_hoy>`);
  }

  if (body.action) {
    const instruction = briefingActionInstruction(body.action);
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

  const tools = [
    ...WEB_TOOL_DEFINITIONS,
    ...MEDIA_TOOL_DEFINITIONS,
    MARKET_LOOKUP_TOOL_DEFINITION,
  ];

  const memories = await loadUserMemoriesForRequest(req, body.memories);
  const memoryBlock = buildMemorySystemBlock(memories, !body.action);
  if (memoryBlock) {
    contextBlocks.push(memoryBlock);
  }
  if (resolvedAttachments.textContextBlocks.length > 0) {
    contextBlocks.push(...resolvedAttachments.textContextBlocks);
  }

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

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
import { tryHandleWebTool, WEB_TOOL_DEFINITIONS } from "@/lib/ai-web-tools";
import { FLASHCARD_TUTOR_SYSTEM_PROMPT } from "@/lib/flashcard-tutor-prompts";
import type { FlashcardTutorRequestBody } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_NOTE_CHARS = 20_000;

function escapeAttr(value: string): string {
  return value.replace(/"/g, "'");
}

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

  let body: FlashcardTutorRequestBody;
  try {
    body = (await req.json()) as FlashcardTutorRequestBody;
  } catch {
    return NextResponse.json({ error: "Cuerpo JSON inválido." }, { status: 400 });
  }

  if (!body.card || typeof body.card.front !== "string") {
    return NextResponse.json({ error: "Falta el contexto de la flashcard." }, { status: 400 });
  }

  const rawMessages = Array.isArray(body.messages) ? body.messages : [];
  const messages: AIMessage[] = rawMessages
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .map((m) => ({ role: m.role, content: m.content }));

  const hasAttachments = Array.isArray(body.attachments) && body.attachments.length > 0;
  if (messages.length === 0 && !hasAttachments) {
    return NextResponse.json({ error: "Escribe una pregunta o intento para el tutor." }, { status: 400 });
  }
  if (messages.length === 0 && hasAttachments) {
    messages.push({ role: "user", content: "Analiza los archivos adjuntos sobre esta flashcard." });
  } else {
    const last = messages.at(-1);
    if (last && last.role === "user" && !last.content.trim() && hasAttachments) {
      messages[messages.length - 1] = {
        role: "user",
        content: "Analiza los archivos adjuntos sobre esta flashcard.",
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

  const revealed = Boolean(body.revealed);
  const backTag = revealed ? "reverso_visible" : "reverso_oculto";

  const cardLines: string[] = [
    `<estado_revelado>${revealed ? "revelada" : "oculta"}</estado_revelado>`,
    `Tipo: ${body.card.cardType}`,
  ];
  if (body.subjectName?.trim()) {
    cardLines.push(`Asignatura: ${body.subjectName.trim()}`);
  }
  if (body.card.parentContext?.trim()) {
    cardLines.push(`Contexto jerárquico: ${body.card.parentContext.trim()}`);
  }
  if (Array.isArray(body.card.tags) && body.card.tags.length > 0) {
    cardLines.push(`Etiquetas: ${body.card.tags.map((t) => `#${t}`).join(", ")}`);
  }
  if (body.card.state) {
    cardLines.push(
      `Estado FSRS: ${body.card.state} (reps=${body.card.reps ?? 0}, fallos=${body.card.lapses ?? 0})`,
    );
  }
  cardLines.push(`<anverso>\n${body.card.front}\n</anverso>`);
  cardLines.push(`<${backTag}>\n${body.card.back}\n</${backTag}>`);

  if (body.card.imageOcclusion) {
    const occ = body.card.imageOcclusion;
    const occParts = [
      `modo="${escapeAttr(occ.mode)}"`,
      `caja_objetivo="${occ.targetGroup}"`,
    ];
    if (occ.caption?.trim()) {
      occParts.push(`titulo="${escapeAttr(occ.caption.trim())}"`);
    }
    const labelsText =
      occ.labels && occ.labels.length > 0
        ? `Etiquetas declaradas en la caja objetivo: ${occ.labels.join(", ")}`
        : "La imagen adjunta marca la caja objetivo con un recuadro azul.";
    cardLines.push(`<oclusion_imagen ${occParts.join(" ")}>\n${labelsText}\n</oclusion_imagen>`);
  }

  const timeZone = resolveAppTimeZone(body.timeZone);
  const now = new Date();
  const contextBlocks: string[] = [
    FLASHCARD_TUTOR_SYSTEM_PROMPT,
    formatZonedDateTimeContext(now, timeZone),
    `<tarjeta_actual>\n${cardLines.join("\n")}\n</tarjeta_actual>`,
  ];

  if (body.scratchpadText?.trim()) {
    contextBlocks.push(
      `<borrador_del_estudiante>\n${body.scratchpadText.trim().slice(0, 4000)}\n</borrador_del_estudiante>`,
    );
  }

  if (body.note && (body.note.title || body.note.content)) {
    const rawContent = body.note.content ?? "";
    const truncated =
      rawContent.length > MAX_NOTE_CHARS
        ? `${rawContent.slice(0, MAX_NOTE_CHARS)}\n\n[... apunte truncado por longitud ...]`
        : rawContent;
    const safeTitle = escapeAttr(body.note.title || "Apunte de origen");
    contextBlocks.push(`<apunte_origen titulo="${safeTitle}">\n${truncated}\n</apunte_origen>`);
  }

  if (resolvedAttachments.textContextBlocks.length > 0) {
    contextBlocks.push(...resolvedAttachments.textContextBlocks);
  }

  const memories = await loadUserMemoriesForRequest(req, body.memories);
  const memoryBlock = buildMemorySystemBlock(memories, true);
  if (memoryBlock) {
    contextBlocks.push(memoryBlock);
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

  const tools = [...WEB_TOOL_DEFINITIONS, ...MEDIA_TOOL_DEFINITIONS];

  const stream = toNDJSONStream(
    provider.streamEvents({
      system: contextBlocks.join("\n\n"),
      messages,
      attachments: resolvedAttachments.binaryAttachments,
      reasoning: body.reasoning ?? (body.thinkingLevel === "high" ? "deep" : "fast"),
      modelId: body.modelId,
      thinkingLevel: body.thinkingLevel,
      maxOutputTokens: body.thinkingLevel === "high" ? 8192 : 4096,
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

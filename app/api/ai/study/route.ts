import { NextResponse } from "next/server";
import {
  AIRateLimitError,
  checkAndConsumeAIQuotaDistributed,
  getAIProvider,
  sanitizeAIErrorMessage,
  toNDJSONStream,
  type AIAttachment,
  type AIMessage,
} from "@/lib/ai";
import { formatZonedDateTimeContext, resolveAppTimeZone } from "@/lib/utils";
import { STUDY_DATA_TOOLS, tryHandleStudyDataTool } from "@/lib/ai-action-tools";
import { AttachmentResolveError, resolveIncomingAttachments } from "@/lib/ai-attachments-server";
import { MEDIA_TOOL_DEFINITIONS, tryHandleMediaTool } from "@/lib/ai-media-tools";
import { buildMemorySystemBlock, loadUserMemoriesForRequest } from "@/lib/ai-memory-server";
import { tryHandleWebTool, WEB_TOOL_DEFINITIONS } from "@/lib/ai-web-tools";
import {
  actionInstruction,
  SOCRATIC_STUDY_DIRECTIVE,
  STUDY_SYSTEM_PROMPT,
} from "@/lib/study-prompts";
import type { StudyRequestBody } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_NOTE_CHARS = 60_000;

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

  let body: StudyRequestBody;
  try {
    body = (await req.json()) as StudyRequestBody;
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

  const socraticMode = body.socraticMode !== false;
  const timeZone = resolveAppTimeZone(body.timeZone);
  const now = new Date();

  const contextBlocks: string[] = [
    STUDY_SYSTEM_PROMPT,
    formatZonedDateTimeContext(now, timeZone),
  ];

  if (socraticMode && body.action !== "improve_latex" && body.action !== "summarize") {
    contextBlocks.push(SOCRATIC_STUDY_DIRECTIVE);
  }

  if (body.subjectName?.trim()) {
    contextBlocks.push(`Asignatura activa: ${body.subjectName.trim()}`);
  }

  if (body.gradesSummary?.trim()) {
    contextBlocks.push(`<notas_y_pau>\n${body.gradesSummary.trim().slice(0, 6000)}\n</notas_y_pau>`);
  }

  if (body.catalog) {
    const subjLine = body.catalog.subjects.map((s) => `${s.name} [id=${s.id}]`).join(", ");
    const notesLine = body.catalog.notes.map((n) => `${n.title} [id=${n.id}]`).join(", ");
    contextBlocks.push(
      `<catalogo_estudio>\nAsignaturas: ${subjLine || "ninguna"}\nApuntes en asignatura activa: ${notesLine || "ninguno"}\n</catalogo_estudio>`,
    );
  }

  if (body.note && (body.note.title || body.note.content)) {
    const rawContent = body.note.content ?? "";
    const truncated =
      rawContent.length > MAX_NOTE_CHARS
        ? `${rawContent.slice(0, MAX_NOTE_CHARS)}\n\n[... contenido truncado por longitud ...]`
        : rawContent;
    const safeTitle = (body.note.title || "Sin título").replace(/"/g, "'");
    contextBlocks.push(`<apunte_actual titulo="${safeTitle}">\n${truncated}\n</apunte_actual>`);
  }

  const attachments: AIAttachment[] = [];
  if (body.pdf?.base64) {
    if (body.pdf.base64.length > 4_200_000) {
      return NextResponse.json(
        {
          error:
            "El PDF supera el límite de 3 MB para análisis directo en servidor (límite de 4,5 MB en Vercel). Copia los fragmentos clave al apunte o al chat.",
        },
        { status: 413 },
      );
    }
    attachments.push({
      kind: "pdf",
      name: body.pdf.name || "documento.pdf",
      mimeType: "application/pdf",
      base64: body.pdf.base64,
    });
    contextBlocks.push(
      `PDF adjunto de la asignatura: "${body.pdf.name}". Úsalo como fuente principal si la pregunta o acción se refiere al documento.`,
    );
  }

  if (body.pdfAnnotationsContext) {
    const pctx = body.pdfAnnotationsContext;
    const pagesSummary =
      pctx.pagesWithAnnotations.length > 0
        ? pctx.pagesWithAnnotations.map((p) => `pág.${p.page} (${p.count})`).join(", ")
        : "ninguna";
    const itemsText =
      pctx.currentPageAnnotations.length > 0
        ? pctx.currentPageAnnotations
            .map((a) => {
              const desc = a.tool || a.shape || a.kind;
              const bounds = `x1=${a.bounds.x1},y1=${a.bounds.y1},x2=${a.bounds.x2},y2=${a.bounds.y2}`;
              const txt = a.text ? ` | texto="${a.text.replace(/\n/g, " ")}"` : "";
              return `- [id=${a.id}] ${a.kind}(${desc}) color=${a.color} [${bounds}]${txt}`;
            })
            .join("\n")
        : "(Sin anotaciones en esta página todavía)";
    contextBlocks.push(
      `<anotaciones_pdf_actual pdfId="${pctx.pdfId}" nombre="${pctx.pdfName.replace(/"/g, "'")}" pagina_actual="${pctx.currentPage}" total_paginas="${pctx.totalPages}" paginas_con_trazos="${pagesSummary}">\n${itemsText}\n</anotaciones_pdf_actual>`,
    );
  }

  try {
    const resolved = await resolveIncomingAttachments(req, body.attachments);
    attachments.push(...resolved.binaryAttachments);
    if (resolved.textContextBlocks.length > 0) {
      contextBlocks.push(...resolved.textContextBlocks);
    }
  } catch (err) {
    const status = err instanceof AttachmentResolveError ? err.status : 400;
    const msg = err instanceof Error ? err.message : "No se pudieron procesar los adjuntos.";
    return NextResponse.json({ error: msg }, { status });
  }

  if (body.action) {
    const instruction = actionInstruction(body.action, body.selection, socraticMode);
    const last = messages.at(-1);
    if (last && last.role === "user") {
      messages[messages.length - 1] = {
        role: "user",
        content: `${last.content}\n\n${instruction}`,
      };
    } else {
      messages.push({ role: "user", content: instruction });
    }
  } else if (body.selection?.trim()) {
    const last = messages.at(-1);
    if (last && last.role === "user") {
      messages[messages.length - 1] = {
        role: "user",
        content: `${last.content}\n\n<fragmento_seleccionado>\n${body.selection.trim()}\n</fragmento_seleccionado>`,
      };
    }
  }

  // En acciones rápidas predefinidas sobre apunte/PDF mantenemos velocidad sin bucle de herramientas;
  // en chat libre activamos búsqueda web + ejecución Python + herramientas de edición híbrida.
  const enableAgenticTools = !body.action;

  const memories = await loadUserMemoriesForRequest(req, body.memories);
  const memoryBlock = buildMemorySystemBlock(memories, enableAgenticTools);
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

  const stream = toNDJSONStream(
    provider.streamEvents({
      system: contextBlocks.join("\n\n"),
      messages,
      attachments,
      reasoning: body.reasoning ?? (body.thinkingLevel === "high" ? "deep" : "fast"),
      modelId: body.modelId,
      thinkingLevel: body.thinkingLevel,
      maxOutputTokens: 8192,
      quotaChecked: true,
      enableCodeExecution: enableAgenticTools,
      tools: enableAgenticTools
        ? [...WEB_TOOL_DEFINITIONS, ...MEDIA_TOOL_DEFINITIONS, ...STUDY_DATA_TOOLS]
        : undefined,
      onToolCall: enableAgenticTools
        ? async (call) => {
            const webRes = await tryHandleWebTool(call.name, call.arguments);
            if (webRes) return webRes;
            const mediaRes = await tryHandleMediaTool(call.name, call.arguments);
            if (mediaRes) return mediaRes;
            const dataRes = tryHandleStudyDataTool(call.name, call.arguments, timeZone);
            if (dataRes) return dataRes;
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

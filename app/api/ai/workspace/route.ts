import { NextResponse } from "next/server";
import {
  DRAFT_REPLY_PROMPT,
  INBOX_EXECUTIVE_SUMMARY_PROMPT,
  PARSE_EVENT_SYSTEM_PROMPT,
  WORKSPACE_QUICK_ACTIONS,
  WORKSPACE_SYSTEM_PROMPT,
} from "@/lib/agenda-prompts";
import {
  AIRateLimitError,
  checkAndConsumeAIQuotaDistributed,
  completeChat,
  getAIProvider,
  sanitizeAIErrorMessage,
  toNDJSONStream,
  type AIMessage,
} from "@/lib/ai";
import { DEFAULT_APP_TIMEZONE, getZonedDateKey, isValidIanaTimeZone } from "@/lib/utils";
import { tryHandleWorkspaceDataTool, WORKSPACE_DATA_TOOLS } from "@/lib/ai-action-tools";
import { AttachmentResolveError, resolveIncomingAttachments } from "@/lib/ai-attachments-server";
import { MEDIA_TOOL_DEFINITIONS, tryHandleMediaTool } from "@/lib/ai-media-tools";
import { buildMemorySystemBlock, loadUserMemoriesForRequest } from "@/lib/ai-memory-server";
import type {
  CalendarEventInput,
  CalendarEventItem,
  EmailMessageItem,
  WorkspaceAIRequestBody,
} from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PARSE_EVENT_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    title: { type: "string" },
    date: { type: "string" },
    startTime: { type: "string" },
    endTime: { type: "string" },
    allDay: { type: "boolean" },
    location: { type: "string" },
    description: { type: "string" },
  },
  required: ["title", "date", "startTime", "endTime", "allDay"],
};

function formatEventsContext(events: CalendarEventItem[]): string {
  if (!events.length) return "No hay eventos próximos registrados.";
  return events
    .slice(0, 40)
    .map((ev) => {
      const when = ev.allDay ? `${ev.start.slice(0, 10)} (todo el día)` : `${ev.start} -> ${ev.end}`;
      const loc = ev.location ? ` · Lugar: ${ev.location}` : "";
      return `- [id=${ev.id}] ${when} | ${ev.title}${loc}`;
    })
    .join("\n");
}

function formatEmailsContext(emails: EmailMessageItem[], includeBody = false): string {
  if (!emails.length) return "No hay correos recientes.";
  return emails
    .slice(0, 20)
    .map((m, idx) => {
      const flags = [
        m.unread ? "NO LEÍDO" : "leído",
        m.important ? "importante" : "",
        m.starred ? "destacado" : "",
      ]
        .filter(Boolean)
        .join(", ");
      const body = includeBody
        ? `\n  Contenido: ${(m.bodyText || m.snippet).slice(0, 400)}`
        : `\n  Resumen: ${m.snippet.slice(0, 240)}`;
      return `${idx + 1}. [id=${m.id}, threadId=${m.threadId}] [${flags}] ${m.date.slice(0, 16)} | De: ${m.fromName} <${m.fromEmail}> | Asunto: ${m.subject}${body}`;
    })
    .join("\n");
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  try {
    return JSON.parse(cleaned) as Record<string, unknown>;
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
      } catch {
        return null;
      }
    }
    return null;
  }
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
          "Configura al menos un proveedor de IA en .env.local (GEMINI_API_KEY, OPENROUTER_API_KEY, GROQ_API_KEY u OLLAMA_BASE_URL).",
      },
      { status: 503 },
    );
  }

  let body: WorkspaceAIRequestBody;
  try {
    body = (await req.json()) as WorkspaceAIRequestBody;
  } catch {
    return NextResponse.json({ error: "Cuerpo JSON inválido." }, { status: 400 });
  }

  const mode = body.mode ?? "chat";
  const now = new Date();
  const timeZone = isValidIanaTimeZone(body.timeZone) ? body.timeZone.trim() : DEFAULT_APP_TIMEZONE;
  const todayIso = getZonedDateKey(now, timeZone);
  const weekday = new Intl.DateTimeFormat("es-ES", { weekday: "long", timeZone }).format(now);
  const events = Array.isArray(body.events) ? body.events : [];
  const emails = Array.isArray(body.emails) ? body.emails : [];
  const memories = await loadUserMemoriesForRequest(req, body.memories);
  const memoryReadonlyBlock = buildMemorySystemBlock(memories, false);
  const memoryInteractiveBlock = buildMemorySystemBlock(memories, true);

  // 1. Parseo de evento desde texto natural -> JSON
  if (mode === "parse_event") {
    const naturalText = body.naturalText?.trim();
    if (!naturalText) {
      return NextResponse.json({ error: "Describe el evento primero." }, { status: 400 });
    }

    try {
      await checkAndConsumeAIQuotaDistributed();
      const parseSystem = memoryReadonlyBlock
        ? `${PARSE_EVENT_SYSTEM_PROMPT}\n\n${memoryReadonlyBlock}`
        : PARSE_EVENT_SYSTEM_PROMPT;
      const raw = await completeChat(
        {
          system: parseSystem,
          messages: [
            {
              role: "user",
              content: `Fecha de referencia: ${todayIso} (${weekday}). Zona horaria: ${body.timeZone || "Europe/Madrid"}.\n\nTexto del usuario: "${naturalText}"`,
            },
          ],
          reasoning: "fast",
          modelId: body.modelId,
          thinkingLevel: body.thinkingLevel,
          quotaChecked: true,
          responseSchema: PARSE_EVENT_SCHEMA,
          signal: req.signal,
        },
        provider,
      );

      const parsed = parseJsonObject(raw);
      if (!parsed || typeof parsed.title !== "string") {
        return NextResponse.json(
          { error: "No pude interpretar los datos del evento. Intenta indicar día y hora." },
          { status: 422 },
        );
      }

      const event: CalendarEventInput = {
        title: parsed.title.trim(),
        date:
          typeof parsed.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date)
            ? parsed.date
            : todayIso,
        startTime:
          typeof parsed.startTime === "string" && /^\d{2}:\d{2}$/.test(parsed.startTime)
            ? parsed.startTime
            : "09:00",
        endTime:
          typeof parsed.endTime === "string" && /^\d{2}:\d{2}$/.test(parsed.endTime)
            ? parsed.endTime
            : "10:00",
        allDay: Boolean(parsed.allDay),
        location: typeof parsed.location === "string" ? parsed.location.trim() : "",
        description: typeof parsed.description === "string" ? parsed.description.trim() : "",
      };

      return NextResponse.json({ event });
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
      return NextResponse.json(
        { error: sanitizeAIErrorMessage(err) || "Error al interpretar el evento." },
        { status: 500 },
      );
    }
  }

  // 2. Resumen ejecutivo de la bandeja (15-20 correos)
  if (mode === "inbox_summary") {
    if (emails.length === 0) {
      return NextResponse.json({ error: "No hay correos para resumir." }, { status: 400 });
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

    const summarySystem = memoryReadonlyBlock
      ? `${INBOX_EXECUTIVE_SUMMARY_PROMPT}\n\nFecha actual: ${todayIso} (${weekday}).\n\n${memoryReadonlyBlock}`
      : `${INBOX_EXECUTIVE_SUMMARY_PROMPT}\n\nFecha actual: ${todayIso} (${weekday}).`;

    const stream = toNDJSONStream(
      provider.streamEvents({
        system: summarySystem,
        messages: [
          {
            role: "user",
            content: `Analiza estos ${Math.min(emails.length, 20)} correos recientes:\n\n${formatEmailsContext(emails, true)}`,
          },
        ],
        reasoning: body.reasoning ?? (body.thinkingLevel === "high" ? "deep" : "fast"),
        modelId: body.modelId,
        thinkingLevel: body.thinkingLevel,
        quotaChecked: true,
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

  // 3. Borrador de respuesta para un correo concreto
  if (mode === "draft_reply") {
    const email = body.focusedEmail;
    if (!email) {
      return NextResponse.json({ error: "Falta el correo de destino." }, { status: 400 });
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

    const instruction = body.replyInstruction?.trim()
      ? `\n\nIndicación del usuario sobre qué responder: ${body.replyInstruction.trim()}`
      : "";

    const draftSystem = memoryReadonlyBlock
      ? `${DRAFT_REPLY_PROMPT}\n\nFecha actual: ${todayIso}.\n\n${memoryReadonlyBlock}`
      : `${DRAFT_REPLY_PROMPT}\n\nFecha actual: ${todayIso}.`;

    const stream = toNDJSONStream(
      provider.streamEvents({
        system: draftSystem,
        messages: [
          {
            role: "user",
            content: `Correo recibido:\nDe: ${email.fromName} <${email.fromEmail}>\nAsunto: ${email.subject}\nFecha: ${email.date}\n\nContenido:\n${(email.bodyText || email.snippet).slice(0, 4000)}${instruction}`,
          },
        ],
        reasoning: body.reasoning ?? (body.thinkingLevel === "high" ? "deep" : "fast"),
        modelId: body.modelId,
        thinkingLevel: body.thinkingLevel,
        quotaChecked: true,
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

  // 4. Chat general / acciones rápidas de Agenda y Correo
  const rawMessages = Array.isArray(body.messages) ? body.messages : [];
  const messages: AIMessage[] = rawMessages
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .map((m) => ({ role: m.role, content: m.content }));

  if (body.action) {
    const qa = WORKSPACE_QUICK_ACTIONS.find((a) => a.id === body.action);
    if (qa) {
      const last = messages.at(-1);
      if (last && last.role === "user") {
        messages[messages.length - 1] = { role: "user", content: qa.prompt };
      } else {
        messages.push({ role: "user", content: qa.prompt });
      }
    }
  }

  const hasAttachments = Array.isArray(body.attachments) && body.attachments.length > 0;
  if (messages.length === 0 && !hasAttachments) {
    return NextResponse.json({ error: "Falta la consulta para la IA." }, { status: 400 });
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

  const contextBlocks = [
    WORKSPACE_SYSTEM_PROMPT,
    `Fecha y hora actual: ${todayIso} (${weekday}).`,
    `<proximos_eventos>\n${formatEventsContext(events)}\n</proximos_eventos>`,
    `<correos_recientes>\n${formatEmailsContext(emails, false)}\n</correos_recientes>`,
  ];

  if (body.focusedEmail) {
    contextBlocks.push(
      `<correo_abierto>\nID: ${body.focusedEmail.id}\nThreadID: ${body.focusedEmail.threadId}\nDe: ${body.focusedEmail.fromName} <${body.focusedEmail.fromEmail}>\nAsunto: ${body.focusedEmail.subject}\nFecha: ${body.focusedEmail.date}\nCuerpo:\n${(body.focusedEmail.bodyText || body.focusedEmail.snippet).slice(0, 3000)}\n</correo_abierto>`,
    );
  }

  const enableTools = !body.action;
  if (enableTools && memoryInteractiveBlock) {
    contextBlocks.push(memoryInteractiveBlock);
  } else if (!enableTools && memoryReadonlyBlock) {
    contextBlocks.push(memoryReadonlyBlock);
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
      tools: enableTools ? [...WORKSPACE_DATA_TOOLS, ...MEDIA_TOOL_DEFINITIONS] : undefined,
      onToolCall: enableTools
        ? async (call) => {
            const handled = tryHandleWorkspaceDataTool(call.name, call.arguments);
            if (handled) return handled;
            const mediaRes = await tryHandleMediaTool(call.name, call.arguments);
            if (mediaRes) return mediaRes;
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

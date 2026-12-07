import { NextResponse } from "next/server";
import { getAIProvider, toTextStream, type AIAttachment, type AIMessage } from "@/lib/ai";
import { actionInstruction, STUDY_SYSTEM_PROMPT } from "@/lib/study-prompts";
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
      { error: err instanceof Error ? err.message : "Proveedor de IA no disponible." },
      { status: 500 },
    );
  }

  if (!provider.isConfigured()) {
    return NextResponse.json(
      { error: "Configura GEMINI_API_KEY en .env.local para activar el asistente de IA." },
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

  if (messages.length === 0 && !body.action) {
    return NextResponse.json({ error: "Falta el mensaje para la IA." }, { status: 400 });
  }

  // Construcción del contexto de estudio en el system prompt
  const contextBlocks: string[] = [STUDY_SYSTEM_PROMPT];

  if (body.subjectName?.trim()) {
    contextBlocks.push(`Asignatura actual: ${body.subjectName.trim()}`);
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

  // Enriquecemos el último turno de usuario si viene una acción rápida o selección
  if (body.action) {
    const instruction = actionInstruction(body.action, body.selection);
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

  const stream = toTextStream(
    provider.streamChat({
      system: contextBlocks.join("\n\n"),
      messages,
      attachments,
      signal: req.signal,
    }),
  );

  return new Response(stream, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
    },
  });
}

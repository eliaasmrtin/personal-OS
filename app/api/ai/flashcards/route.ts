import { NextResponse } from "next/server";
import {
  AIRateLimitError,
  checkAndConsumeAIQuotaDistributed,
  getAIProvider,
  sanitizeAIErrorMessage,
  type AIAttachment,
  type AIMessage,
} from "@/lib/ai";
import { buildMemorySystemBlock, loadUserMemoriesForRequest } from "@/lib/ai-memory-server";
import { parseRemNoteMarkdown } from "@/lib/remnote-parser";
import type {
  FlashcardsAIRequestBody,
  FlashcardsAIResponse,
  GeneratedFlashcardBlock,
} from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_NOTE_CHARS = 50_000;

const FLASHCARDS_SYSTEM_PROMPT = `Eres un experto en pedagogía cognitiva, repetición espaciada (FSRS) y sintaxis de RemNote para estudiantes universitarios y de bachillerato/PAU.
Tu tarea es analizar el apunte o PDF proporcionado y generar flashcards atómicas, precisas y listas para repasar en sintaxis exacta de RemNote.

REGLAS DE SINTAXIS REMNOTE PERMITIDAS (elige la más adecuada para cada idea):
1. Básica directa: \`Pregunta >> Respuesta\`
2. Bidireccional: \`Concepto <> Definición\`
3. Concepto (término clave + definición): \`Concepto :: Definición\`
4. Multi-línea (teoremas, pasos, clasificaciones):
   \`\`\`
   Pregunta o teorema >>>
     - Paso o punto 1
     - Paso o punto 2
   \`\`\`
5. Cloze / huecos (ideal para fórmulas, leyes o definiciones exactas):
   \`La derivada de {{\\sin x}} es {{$\\cos x$}}\` o \`En {{c1::termodinámica}}, la entropía cumple {{c2::$\\Delta S \\ge 0$}}\`

REGLAS DE CALIDAD:
- Responde SIEMPRE en español (salvo términos técnicos o citas originales).
- Si el contenido incluye matemáticas, física, química o economía, usa SIEMPRE LaTeX válido con \`$...$\` (en línea) o \`$$...$$\` (bloque).
- Cada bloque debe ser atómico, auto-contenido y evaluable en 5–15 segundos.
- NO repitas tarjetas triviales ni inventes datos que contradigan el documento.
- Devuelve EXCLUSIVAMENTE un JSON válido con esta forma exacta:
{
  "blocks": [
    {
      "syntax": "bloque en sintaxis RemNote exacta",
      "context": "tema o sección padre breve (ej. Integrales › Por partes)",
      "tags": ["etiqueta1", "etiqueta2"]
    }
  ]
}`;

const RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    blocks: {
      type: "array",
      items: {
        type: "object",
        properties: {
          syntax: { type: "string" },
          context: { type: "string" },
          tags: {
            type: "array",
            items: { type: "string" },
          },
        },
        required: ["syntax"],
      },
    },
  },
  required: ["blocks"],
};

function extractJsonObject(raw: string): { blocks?: unknown[] } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Intento directo
  try {
    return JSON.parse(trimmed) as { blocks?: unknown[] };
  } catch {
    // Continuar con extracción de bloque ```json o llaves externas
  }

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    try {
      return JSON.parse(fenceMatch[1].trim()) as { blocks?: unknown[] };
    } catch {
      // Continuar
    }
  }

  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1)) as { blocks?: unknown[] };
    } catch {
      return null;
    }
  }

  return null;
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

  let body: FlashcardsAIRequestBody;
  try {
    body = (await req.json()) as FlashcardsAIRequestBody;
  } catch {
    return NextResponse.json({ error: "Cuerpo JSON inválido." }, { status: 400 });
  }

  const hasNote = Boolean(body.note?.content?.trim());
  const hasPdf = Boolean(body.pdf?.base64);

  if (!hasNote && !hasPdf) {
    return NextResponse.json(
      { error: "Proporciona un apunte con contenido o un PDF para generar flashcards." },
      { status: 400 },
    );
  }

  const rawCount = body.count;
  const hasManualCount =
    typeof rawCount === "number" && Number.isFinite(rawCount) && rawCount > 0;
  const targetCount = hasManualCount
    ? Math.min(60, Math.max(1, Math.round(rawCount)))
    : null;
  const systemParts: string[] = [FLASHCARDS_SYSTEM_PROMPT];
  if (body.subjectName?.trim()) {
    systemParts.push(`Asignatura: ${body.subjectName.trim()}`);
  }
  const memories = await loadUserMemoriesForRequest(req, body.memories);
  const memoryBlock = buildMemorySystemBlock(memories, false);
  if (memoryBlock) {
    systemParts.push(memoryBlock);
  }

  const userParts: string[] = [
    targetCount !== null
      ? `Genera aproximadamente ${targetCount} bloques de flashcards en sintaxis RemNote cubriendo los conceptos, fórmulas, definiciones y teoremas más importantes del material.`
      : `Analiza la extensión, densidad conceptual y relevancia del material y genera el número de bloques de flashcards en sintaxis RemNote que consideres oportuno (sin rellenar con tarjetas triviales ni omitir conceptos clave) para cubrir bien los conceptos, fórmulas, definiciones y teoremas importantes.`,
  ];

  if (body.focus?.trim()) {
    userParts.push(`Enfoque adicional del estudiante: ${body.focus.trim()}`);
  }

  if (body.note?.content?.trim()) {
    const rawContent = body.note.content;
    const truncated =
      rawContent.length > MAX_NOTE_CHARS
        ? `${rawContent.slice(0, MAX_NOTE_CHARS)}\n\n[... contenido truncado ...]`
        : rawContent;
    const safeTitle = (body.note.title || "Apunte").replace(/"/g, "'");
    userParts.push(`<apunte titulo="${safeTitle}">\n${truncated}\n</apunte>`);
  }

  const attachments: AIAttachment[] = [];
  if (body.pdf?.base64) {
    if (body.pdf.base64.length > 4_200_000) {
      return NextResponse.json(
        {
          error:
            "El PDF supera el límite de 3 MB para análisis directo en servidor (límite de 4,5 MB en Vercel). Prueba a copiar el texto relevante en un apunte.",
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
    userParts.push(
      `Analiza el PDF adjunto "${body.pdf.name || "documento.pdf"}" y extrae las flashcards clave en sintaxis RemNote.`,
    );
  }

  const messages: AIMessage[] = [{ role: "user", content: userParts.join("\n\n") }];

  let rawText = "";
  let providerLabel: string | undefined;
  let model: string | undefined;
  let modelId: string | undefined;
  let thinkingLevel = body.thinkingLevel;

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

  try {
    for await (const ev of provider.streamEvents({
      system: systemParts.join("\n\n"),
      messages,
      attachments,
      reasoning: body.reasoning ?? (body.thinkingLevel === "low" ? "fast" : "deep"),
      modelId: body.modelId,
      thinkingLevel: body.thinkingLevel,
      maxOutputTokens: 8192,
      quotaChecked: true,
      responseSchema: RESPONSE_SCHEMA,
      signal: req.signal,
    })) {
      if (ev.type === "meta") {
        providerLabel = ev.providerLabel;
        model = ev.model;
        modelId = ev.modelId;
        thinkingLevel = ev.thinkingLevel ?? thinkingLevel;
      } else if (ev.type === "text") {
        rawText += ev.delta;
      } else if (ev.type === "error") {
        throw new Error(ev.message);
      }
    }
  } catch (err) {
    return NextResponse.json(
      { error: sanitizeAIErrorMessage(err) || "Error al generar flashcards con IA." },
      { status: 500 },
    );
  }

  const parsedJson = extractJsonObject(rawText);
  const blocks: GeneratedFlashcardBlock[] = [];

  if (parsedJson && Array.isArray(parsedJson.blocks)) {
    parsedJson.blocks.forEach((item, idx) => {
      if (!item || typeof item !== "object") return;
      const obj = item as Record<string, unknown>;
      const syntax = typeof obj.syntax === "string" ? obj.syntax.trim() : "";
      if (!syntax) return;
      // Verificamos que el parser RemNote realmente extraiga al menos 1 tarjeta
      const testParsed = parseRemNoteMarkdown(syntax, `ai_${idx}`);
      if (testParsed.length === 0) return;

      const context = typeof obj.context === "string" ? obj.context.trim() : "";
      const tags = Array.isArray(obj.tags)
        ? obj.tags
            .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
            .map((t) => t.trim())
            .slice(0, 5)
        : [];

      blocks.push({
        id: `gen_${idx}_${Date.now()}`,
        syntax,
        context: context || undefined,
        tags: tags.length ? tags : undefined,
      });
    });
  }

  // Fallback: si el modelo devolvió texto RemNote plano en lugar de JSON
  if (blocks.length === 0 && rawText.trim()) {
    const lines = rawText
      .replace(/```[\s\S]*?```/g, (m) => m.replace(/^```[^\n]*\n?/, "").replace(/```$/, ""))
      .split(/\n{2,}/)
      .map((b) => b.trim())
      .filter(Boolean);

    lines.forEach((chunk, idx) => {
      if (parseRemNoteMarkdown(chunk, `ai_fb_${idx}`).length > 0) {
        blocks.push({
          id: `gen_fb_${idx}_${Date.now()}`,
          syntax: chunk,
        });
      }
    });
  }

  if (blocks.length === 0) {
    return NextResponse.json(
      {
        error:
          "La IA no pudo extraer flashcards válidas en sintaxis RemNote de este contenido. Prueba con más texto o un enfoque concreto.",
      },
      { status: 422 },
    );
  }

  const response: FlashcardsAIResponse = {
    blocks,
    providerLabel,
    model,
    modelId,
    thinkingLevel,
  };

  return NextResponse.json(response);
}

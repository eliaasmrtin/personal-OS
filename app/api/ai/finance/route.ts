import { NextResponse } from "next/server";
import { getAIProvider, toTextStream, type AIMessage } from "@/lib/ai";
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
      { error: err instanceof Error ? err.message : "Proveedor de IA no disponible." },
      { status: 500 },
    );
  }

  if (!provider.isConfigured()) {
    return NextResponse.json(
      { error: "Define GEMINI_API_KEY en .env.local para activar el analista financiero." },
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

  if (messages.length === 0 && !body.action) {
    return NextResponse.json({ error: "Falta la consulta financiera." }, { status: 400 });
  }

  const rawSummary = typeof body.summary === "string" ? body.summary : "";
  const summary =
    rawSummary.length > MAX_SUMMARY_CHARS ? rawSummary.slice(0, MAX_SUMMARY_CHARS) : rawSummary;

  const system = `${FINANCE_SYSTEM_PROMPT}\n\n<contexto_financiero>\n${summary}\n</contexto_financiero>`;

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

  const stream = toTextStream(
    provider.streamChat({
      system,
      messages,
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

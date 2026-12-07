import { NextResponse } from "next/server";
import { getAIProvider, getAIProvidersStatus, getLastUsedAI } from "@/lib/ai";
import type { AIProviderId, AIStatusResponse } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const provider = getAIProvider();
    const providers = getAIProvidersStatus();
    const lastUsed = getLastUsedAI();
    const body: AIStatusResponse = {
      configured: provider.isConfigured(),
      provider: provider.id as AIProviderId,
      label: provider.label,
      model: provider.model,
      deepModel: provider.deepModel ?? provider.model,
      providers,
      lastUsed,
    };
    return NextResponse.json(body);
  } catch (err) {
    const body: AIStatusResponse = {
      configured: false,
      providers: getAIProvidersStatus(),
      lastUsed: getLastUsedAI(),
      error: err instanceof Error ? err.message : "Error al inicializar el proveedor de IA.",
    };
    return NextResponse.json(body);
  }
}

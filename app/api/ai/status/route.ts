import { NextResponse } from "next/server";
import {
  getAIModelCatalog,
  getAIProvider,
  getAIProvidersStatus,
  getAIUsageStatusDistributed,
  getDefaultModelId,
  getLastUsedAI,
} from "@/lib/ai";
import { isVertexConfigured } from "@/lib/ai-providers/gemini";
import type { AIProviderId, AIStatusResponse } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const models = getAIModelCatalog();
  const defaultModelId = getDefaultModelId();
  const vertexConfigured = isVertexConfigured();
  const usage = await getAIUsageStatusDistributed();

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
      models,
      defaultModelId,
      vertexConfigured,
      lastUsed,
      usage,
    };
    return NextResponse.json(body);
  } catch (err) {
    const body: AIStatusResponse = {
      configured: false,
      providers: getAIProvidersStatus(),
      models,
      defaultModelId,
      vertexConfigured,
      lastUsed: getLastUsedAI(),
      usage,
      error: err instanceof Error ? err.message : "Error al inicializar el proveedor de IA.",
    };
    return NextResponse.json(body);
  }
}

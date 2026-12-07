import { NextResponse } from "next/server";
import { getAIProvider } from "@/lib/ai";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const provider = getAIProvider();
    return NextResponse.json({
      configured: provider.isConfigured(),
      provider: provider.id,
      label: provider.label,
      model: provider.model,
    });
  } catch (err) {
    return NextResponse.json({
      configured: false,
      error: err instanceof Error ? err.message : "Error al inicializar el proveedor de IA.",
    });
  }
}

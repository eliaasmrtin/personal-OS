import { NextResponse } from "next/server";
import { MACRO_RADAR_ITEMS } from "@/lib/finance-catalog";
import { fetchMarketQuotes } from "@/lib/finance-quotes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const extraRaw = searchParams.get("symbols") || "";
  const fresh = searchParams.get("fresh") === "1";
  const extra = extraRaw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const radarSymbols = MACRO_RADAR_ITEMS.map((item) => item.symbol);
  const allSymbols = Array.from(new Set([...radarSymbols, ...extra]));

  try {
    const data = await fetchMarketQuotes(allSymbols, fresh);
    return NextResponse.json(data);
  } catch (err) {
    return NextResponse.json(
      {
        quotes: {},
        fx: { eurUsd: 1.0826, eurGbp: 0.854 },
        updatedAt: new Date().toISOString(),
        fallbackUsed: true,
        warning: err instanceof Error ? err.message : "No se pudieron obtener las cotizaciones.",
      },
      { status: 500 },
    );
  }
}

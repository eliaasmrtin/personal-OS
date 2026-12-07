import { NextResponse } from "next/server";
import { fetchAssetDetail, isValidSymbol } from "@/lib/finance-quotes";
import type { ChartRange } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VALID_RANGES = new Set<ChartRange>([
  "1D",
  "1S",
  "1M",
  "3M",
  "6M",
  "1A",
  "3A",
  "5A",
  "MAX",
]);

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const symbol = (searchParams.get("symbol") || "").trim().toUpperCase();
  const rawRange = (searchParams.get("range") || "6M").toUpperCase() as ChartRange;
  const fresh = searchParams.get("fresh") === "1";

  if (!symbol || !isValidSymbol(symbol)) {
    return NextResponse.json({ error: "Símbolo inválido." }, { status: 400 });
  }

  const range: ChartRange = VALID_RANGES.has(rawRange) ? rawRange : "6M";

  try {
    const detail = await fetchAssetDetail(symbol, range, fresh);
    return NextResponse.json(detail);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : `No se encontró ${symbol}.` },
      { status: 404 },
    );
  }
}

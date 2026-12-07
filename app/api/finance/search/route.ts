import { NextResponse } from "next/server";
import { searchMarketAssets } from "@/lib/finance-quotes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const query = (searchParams.get("q") || "").trim();
  if (!query) {
    return NextResponse.json({ results: [] });
  }

  try {
    const results = await searchMarketAssets(query);
    return NextResponse.json({ results });
  } catch (err) {
    return NextResponse.json(
      {
        results: [],
        error: err instanceof Error ? err.message : "Error al buscar activos.",
      },
      { status: 502 },
    );
  }
}

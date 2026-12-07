import { NextResponse } from "next/server";
import { getVapidPublicKey, isWebPushConfigured } from "@/lib/web-push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const configured = isWebPushConfigured();
  return NextResponse.json({
    configured,
    publicKey: configured ? getVapidPublicKey() : null,
  });
}

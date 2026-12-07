import { NextResponse } from "next/server";
import {
  clearGoogleSession,
  readGoogleSession,
  revokeGoogleTokenBestEffort,
} from "@/lib/google-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function disconnect() {
  const session = await readGoogleSession();
  if (session?.accessToken) {
    await revokeGoogleTokenBestEffort(session.accessToken);
  }
  await clearGoogleSession();
  return NextResponse.json({ disconnected: true });
}

export async function POST() {
  return disconnect();
}

export async function DELETE() {
  return disconnect();
}

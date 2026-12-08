import { NextResponse } from "next/server";
import {
  getValidGoogleAccessToken,
  isGoogleOAuthConfigured,
  resolveHasGoogleDriveScope,
} from "@/lib/google-auth";
import type { GoogleConnectionStatus } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const oauthConfigured = isGoogleOAuthConfigured();
  if (!oauthConfigured) {
    const body: GoogleConnectionStatus = {
      oauthConfigured: false,
      connected: false,
      email: null,
      driveEnabled: false,
    };
    return NextResponse.json(body);
  }

  const session = await getValidGoogleAccessToken();
  const driveEnabled = session ? await resolveHasGoogleDriveScope(session) : false;
  const body: GoogleConnectionStatus = {
    oauthConfigured: true,
    connected: Boolean(session),
    email: session?.email ?? null,
    driveEnabled,
  };
  return NextResponse.json(body);
}

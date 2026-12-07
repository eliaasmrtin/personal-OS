import { NextResponse } from "next/server";
import { getGmailProfile } from "@/lib/google-api";
import {
  consumeOAuthStateCookie,
  exchangeCodeForTokens,
  getGoogleClientConfig,
  isGoogleOAuthConfigured,
  writeGoogleSession,
} from "@/lib/google-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const origin = url.origin;

  if (!isGoogleOAuthConfigured()) {
    return NextResponse.redirect(new URL("/agenda?google_error=not_configured", origin));
  }

  const oauthErr = url.searchParams.get("error");
  if (oauthErr) {
    return NextResponse.redirect(
      new URL(`/agenda?google_error=${encodeURIComponent(oauthErr)}`, origin),
    );
  }

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const expectedState = await consumeOAuthStateCookie();

  if (!code || !state || !expectedState || state !== expectedState) {
    return NextResponse.redirect(new URL("/agenda?google_error=invalid_state", origin));
  }

  try {
    const { redirectUri } = getGoogleClientConfig(req);
    const tokens = await exchangeCodeForTokens({ code, redirectUri });
    const email = await getGmailProfile(tokens.accessToken).catch(() => null);

    await writeGoogleSession({
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt: tokens.expiresAt,
      email,
    });

    return NextResponse.redirect(new URL("/agenda?google_connected=1", origin));
  } catch (err) {
    const msg = err instanceof Error ? err.message : "oauth_failed";
    return NextResponse.redirect(
      new URL(`/agenda?google_error=${encodeURIComponent(msg.slice(0, 120))}`, origin),
    );
  }
}

import { NextResponse } from "next/server";
import { getGmailProfile } from "@/lib/google-api";
import {
  consumeOAuthNextCookie,
  consumeOAuthStateCookie,
  exchangeCodeForTokens,
  getGoogleClientConfig,
  isGoogleOAuthConfigured,
  readGoogleSession,
  verifySignedOAuthState,
  writeGoogleSession,
} from "@/lib/google-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function buildRedirectUrl(origin: string, nextPath: string, params: Record<string, string>) {
  const target = new URL(nextPath, origin);
  for (const [k, v] of Object.entries(params)) {
    target.searchParams.set(k, v);
  }
  return target;
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const origin = url.origin;
  const nextPath = await consumeOAuthNextCookie("/agenda");

  if (!isGoogleOAuthConfigured()) {
    return NextResponse.redirect(
      buildRedirectUrl(origin, nextPath, { google_error: "not_configured" }),
    );
  }

  const oauthErr = url.searchParams.get("error");
  if (oauthErr) {
    return NextResponse.redirect(
      buildRedirectUrl(origin, nextPath, { google_error: oauthErr }),
    );
  }

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const expectedState = await consumeOAuthStateCookie();

  if (!code || !state || !expectedState || !verifySignedOAuthState(state, expectedState)) {
    return NextResponse.redirect(
      buildRedirectUrl(origin, nextPath, { google_error: "invalid_state" }),
    );
  }

  try {
    const { redirectUri } = getGoogleClientConfig(req);
    const tokens = await exchangeCodeForTokens({ code, redirectUri });
    const email = await getGmailProfile(tokens.accessToken).catch(() => null);
    const existing = tokens.refreshToken ? null : await readGoogleSession().catch(() => null);

    await writeGoogleSession({
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken ?? existing?.refreshToken,
      expiresAt: tokens.expiresAt,
      email: email ?? existing?.email ?? null,
      scopes: tokens.scopes,
    });

    return NextResponse.redirect(
      buildRedirectUrl(origin, nextPath, { google_connected: "1" }),
    );
  } catch {
    return NextResponse.redirect(
      buildRedirectUrl(origin, nextPath, { google_error: "oauth_exchange_failed" }),
    );
  }
}

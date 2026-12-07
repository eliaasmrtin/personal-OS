import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import {
  getGoogleClientConfig,
  GOOGLE_OAUTH_SCOPES,
  isGoogleOAuthConfigured,
  setOAuthStateCookie,
} from "@/lib/google-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const origin = new URL(req.url).origin;

  if (!isGoogleOAuthConfigured()) {
    return NextResponse.redirect(new URL("/agenda?google_error=not_configured", origin));
  }

  const { clientId, redirectUri } = getGoogleClientConfig(req);
  const redirectOrigin = new URL(redirectUri).origin;
  if (origin !== redirectOrigin) {
    return NextResponse.redirect(new URL("/agenda", redirectOrigin));
  }
  const state = randomBytes(24).toString("base64url");
  await setOAuthStateCookie(state);

  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.searchParams.set("client_id", clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", GOOGLE_OAUTH_SCOPES.join(" "));
  authUrl.searchParams.set("access_type", "offline");
  authUrl.searchParams.set("prompt", "consent");
  authUrl.searchParams.set("include_granted_scopes", "true");
  authUrl.searchParams.set("state", state);

  return NextResponse.redirect(authUrl.toString());
}

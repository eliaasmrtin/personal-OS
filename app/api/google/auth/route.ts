import { NextResponse } from "next/server";
import { sanitizeNextPath } from "@/lib/access-gate";
import {
  createSignedOAuthState,
  getGoogleClientConfig,
  GOOGLE_OAUTH_SCOPES,
  isGoogleOAuthConfigured,
  setOAuthNextCookie,
  setOAuthStateCookie,
} from "@/lib/google-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const reqUrl = new URL(req.url);
  const origin = reqUrl.origin;
  const rawNext = reqUrl.searchParams.get("next");
  const nextPath = rawNext ? sanitizeNextPath(rawNext) : "/agenda";

  if (!isGoogleOAuthConfigured()) {
    const target = new URL(nextPath, origin);
    target.searchParams.set("google_error", "not_configured");
    return NextResponse.redirect(target);
  }

  const { clientId, redirectUri } = getGoogleClientConfig(req);
  const redirectOrigin = new URL(redirectUri).origin;
  if (origin !== redirectOrigin) {
    return NextResponse.redirect(new URL(nextPath, redirectOrigin));
  }
  const state = createSignedOAuthState();
  await Promise.all([setOAuthStateCookie(state), setOAuthNextCookie(nextPath)]);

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

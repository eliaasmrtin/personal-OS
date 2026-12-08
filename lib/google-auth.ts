/**
 * Gestión segura de Google OAuth 2.0 en servidor con cookies httpOnly cifradas (AES-256-GCM).
 */
import "server-only";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { cookies } from "next/headers";
import { sanitizeNextPath } from "./access-gate";

export const GOOGLE_DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.readonly";

export const GOOGLE_OAUTH_SCOPES = [
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.modify",
  GOOGLE_DRIVE_SCOPE,
] as const;

export const GOOGLE_TOKEN_COOKIE = "pos_google_tokens";
export const GOOGLE_STATE_COOKIE = "pos_google_oauth_state";
export const GOOGLE_NEXT_COOKIE = "pos_google_oauth_next";
const COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

export interface GoogleTokenSession {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  email: string | null;
  scopes?: string[];
}

function parseScopeString(raw?: string | null): string[] | undefined {
  if (!raw || typeof raw !== "string") return undefined;
  const list = raw
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return list.length > 0 ? Array.from(new Set(list)) : undefined;
}

export function isGoogleOAuthConfigured(): boolean {
  return Boolean(
    process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim(),
  );
}

export function getGoogleClientConfig(req?: Request): {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
} {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim() || "";
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || "";
  const envRedirect = process.env.GOOGLE_REDIRECT_URI?.trim();
  const reqOrigin = req ? new URL(req.url).origin : "";
  const reqIsLocal = reqOrigin.includes("localhost") || reqOrigin.includes("127.0.0.1");
  const envIsLocal = Boolean(
    envRedirect && (envRedirect.includes("localhost") || envRedirect.includes("127.0.0.1")),
  );
  let redirectUri = envRedirect || "http://localhost:3000/api/google/callback";
  if (reqOrigin && (!envRedirect || (envIsLocal && !reqIsLocal))) {
    redirectUri = `${reqOrigin}/api/google/callback`;
  }
  return { clientId, clientSecret, redirectUri };
}

function getEncryptionKey(): Buffer {
  const secret =
    process.env.GOOGLE_TOKEN_SECRET?.trim() ||
    process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("Falta GOOGLE_TOKEN_SECRET o GOOGLE_CLIENT_SECRET en producción.");
    }
    return createHash("sha256").update("personal-os-dev-fallback-secret").digest();
  }
  return createHash("sha256").update(secret).digest();
}

const OAUTH_STATE_MAX_AGE_MS = 10 * 60 * 1000;

export function createSignedOAuthState(): string {
  const nonce = randomBytes(24).toString("base64url");
  const tsMs = String(Date.now());
  const payload = `${nonce}.${tsMs}`;
  const sig = createHmac("sha256", getEncryptionKey()).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifySignedOAuthState(
  state: string,
  expectedCookieState: string,
): boolean {
  if (!state || !expectedCookieState) return false;
  const stateBuf = Buffer.from(state, "utf8");
  const expectedBuf = Buffer.from(expectedCookieState, "utf8");
  if (stateBuf.length !== expectedBuf.length || !timingSafeEqual(stateBuf, expectedBuf)) {
    return false;
  }

  const parts = state.split(".");
  if (parts.length !== 3) return false;
  const [nonce, tsStr, sig] = parts;
  if (!nonce || !tsStr || !sig) return false;

  const tsMs = Number(tsStr);
  if (!Number.isFinite(tsMs)) return false;
  const age = Date.now() - tsMs;
  if (age > OAUTH_STATE_MAX_AGE_MS || age < -60_000) return false;

  const expectedSig = createHmac("sha256", getEncryptionKey())
    .update(`${nonce}.${tsStr}`)
    .digest("base64url");
  const sigBuf = Buffer.from(sig, "utf8");
  const expectedSigBuf = Buffer.from(expectedSig, "utf8");
  return sigBuf.length === expectedSigBuf.length && timingSafeEqual(sigBuf, expectedSigBuf);
}

function encryptSession(session: GoogleTokenSession): string {
  const key = getEncryptionKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const plaintext = Buffer.from(JSON.stringify(session), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

function decryptSession(token: string): GoogleTokenSession | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [ivB64, tagB64, dataB64] = parts;
    const iv = Buffer.from(ivB64, "base64url");
    const tag = Buffer.from(tagB64, "base64url");
    const encrypted = Buffer.from(dataB64, "base64url");
    const decipher = createDecipheriv("aes-256-gcm", getEncryptionKey(), iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
    const parsed = JSON.parse(decrypted) as Partial<GoogleTokenSession>;
    if (!parsed.accessToken || typeof parsed.expiresAt !== "number") return null;
    return {
      accessToken: parsed.accessToken,
      refreshToken: parsed.refreshToken,
      expiresAt: parsed.expiresAt,
      email: parsed.email ?? null,
      scopes: Array.isArray(parsed.scopes)
        ? parsed.scopes.filter((s): s is string => typeof s === "string" && s.length > 0)
        : undefined,
    };
  } catch {
    return null;
  }
}

export async function readGoogleSession(): Promise<GoogleTokenSession | null> {
  const store = await cookies();
  const raw = store.get(GOOGLE_TOKEN_COOKIE)?.value;
  if (!raw) return null;
  return decryptSession(raw);
}

export async function writeGoogleSession(session: GoogleTokenSession): Promise<void> {
  const store = await cookies();
  store.set(GOOGLE_TOKEN_COOKIE, encryptSession(session), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: COOKIE_MAX_AGE_SECONDS,
  });
}

export async function clearGoogleSession(): Promise<void> {
  const store = await cookies();
  store.delete(GOOGLE_TOKEN_COOKIE);
}

export async function setOAuthStateCookie(state: string): Promise<void> {
  const store = await cookies();
  store.set(GOOGLE_STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 600,
  });
}

export async function consumeOAuthStateCookie(): Promise<string | null> {
  const store = await cookies();
  const val = store.get(GOOGLE_STATE_COOKIE)?.value ?? null;
  if (val) store.delete(GOOGLE_STATE_COOKIE);
  return val;
}

export async function setOAuthNextCookie(nextPath: string): Promise<void> {
  const safe = sanitizeNextPath(nextPath);
  const store = await cookies();
  store.set(GOOGLE_NEXT_COOKIE, safe, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 600,
  });
}

export async function consumeOAuthNextCookie(fallback = "/agenda"): Promise<string> {
  const store = await cookies();
  const raw = store.get(GOOGLE_NEXT_COOKIE)?.value ?? null;
  if (raw) store.delete(GOOGLE_NEXT_COOKIE);
  if (!raw) return fallback;
  return sanitizeNextPath(raw);
}

export async function exchangeCodeForTokens(params: {
  code: string;
  redirectUri: string;
}): Promise<{
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  scopes?: string[];
}> {
  const { clientId, clientSecret } = getGoogleClientConfig();
  const body = new URLSearchParams({
    code: params.code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: params.redirectUri,
    grant_type: "authorization_code",
  });

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Error al intercambiar código OAuth: ${errText || res.status}`);
  }

  const data = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  };
  if (!data.access_token) {
    throw new Error("Google no devolvió access_token.");
  }

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
    scopes: parseScopeString(data.scope),
  };
}

export async function getValidGoogleAccessToken(): Promise<{
  accessToken: string;
  email: string | null;
  scopes?: string[];
} | null> {
  if (!isGoogleOAuthConfigured()) return null;
  const session = await readGoogleSession();
  if (!session) return null;

  // Token aún válido (margen de 60 s)
  if (session.expiresAt > Date.now() + 60_000) {
    return {
      accessToken: session.accessToken,
      email: session.email,
      scopes: session.scopes,
    };
  }

  if (!session.refreshToken) {
    await clearGoogleSession();
    return null;
  }

  const { clientId, clientSecret } = getGoogleClientConfig();
  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: session.refreshToken,
    grant_type: "refresh_token",
  });

  try {
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });

    if (!res.ok) {
      if (res.status === 400 || res.status === 401) {
        await clearGoogleSession();
      }
      return null;
    }

    const data = (await res.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
    };

    if (!data.access_token) {
      await clearGoogleSession();
      return null;
    }

    const updated: GoogleTokenSession = {
      accessToken: data.access_token,
      refreshToken: data.refresh_token ?? session.refreshToken,
      expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
      email: session.email,
      scopes: parseScopeString(data.scope) ?? session.scopes,
    };
    await writeGoogleSession(updated);
    return {
      accessToken: updated.accessToken,
      email: updated.email,
      scopes: updated.scopes,
    };
  } catch {
    return null;
  }
}

export async function fetchGoogleTokenScopes(accessToken: string): Promise<string[] | null> {
  try {
    const res = await fetch("https://oauth2.googleapis.com/tokeninfo", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ access_token: accessToken }).toString(),
      signal: AbortSignal.timeout(4_000),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { scope?: string };
    return parseScopeString(data.scope) ?? [];
  } catch {
    return null;
  }
}

export async function resolveHasGoogleDriveScope(session: {
  accessToken: string;
  scopes?: string[];
}): Promise<boolean> {
  if (Array.isArray(session.scopes)) {
    return session.scopes.includes(GOOGLE_DRIVE_SCOPE);
  }
  const scopes = await fetchGoogleTokenScopes(session.accessToken);
  if (!scopes) return false;
  const current = await readGoogleSession();
  if (current && current.accessToken === session.accessToken) {
    await writeGoogleSession({ ...current, scopes }).catch(() => undefined);
  }
  return scopes.includes(GOOGLE_DRIVE_SCOPE);
}

export async function revokeGoogleTokenBestEffort(token: string): Promise<void> {
  try {
    await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }).toString(),
    });
  } catch {
    // ignore revoke errors
  }
}

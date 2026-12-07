export const ACCESS_COOKIE = "pos_access";
export const ACCESS_MAX_AGE = 60 * 60 * 24 * 30;

const ACCESS_MESSAGE = "personal-os-access-v1";

export async function computeAccessToken(password: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(ACCESS_MESSAGE));
  const bytes = new Uint8Array(sig);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function isValidAccessCookie(value: string | undefined): Promise<boolean> {
  const expectedPassword = process.env.APP_ACCESS_PASSWORD;
  if (!value || !expectedPassword || !expectedPassword.trim()) return false;
  const expectedToken = await computeAccessToken(expectedPassword);
  return safeEqual(value, expectedToken);
}

const SECRET_COMPARE_KEY = "personal-os-secret-compare-v1";

async function computeSecretHmac(secret: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(SECRET_COMPARE_KEY),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(secret));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Compara dos secretos en tiempo constante sin filtrar su longitud mediante HMAC-SHA256.
 */
export async function safeEqualSecret(a: string, b: string): Promise<boolean> {
  if (!a || !b) return false;
  const [ha, hb] = await Promise.all([computeSecretHmac(a), computeSecretHmac(b)]);
  return safeEqual(ha, hb);
}

export function sanitizeNextPath(raw: string | null): string {
  if (!raw) return "/";
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) {
    return "/";
  }
  if (
    raw === "/login" ||
    raw.startsWith("/login?") ||
    raw.startsWith("/login/") ||
    raw === "/api" ||
    raw.startsWith("/api/")
  ) {
    return "/";
  }
  return raw;
}

export function extractBearerToken(authHeader: string | null): string {
  if (!authHeader) return "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : "";
}

export function isSecureCookieRequest(req: Request): boolean {
  if (process.env.NODE_ENV === "production") {
    return true;
  }
  const forwardedProto = req.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  if (forwardedProto) {
    return forwardedProto === "https";
  }
  try {
    return new URL(req.url).protocol === "https:";
  } catch {
    return false;
  }
}

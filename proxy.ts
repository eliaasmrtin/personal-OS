import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  ACCESS_COOKIE,
  extractBearerToken,
  isValidAccessCookie,
  safeEqualSecret,
  sanitizeNextPath,
} from "@/lib/access-gate";

function getCanonicalRedirectOrigin(request: NextRequest): string | null {
  const { pathname } = request.nextUrl;
  if (pathname.startsWith("/api/")) return null;

  const envRedirect = process.env.GOOGLE_REDIRECT_URI?.trim();
  if (!envRedirect) return null;

  try {
    const canonicalUrl = new URL(envRedirect);
    if (canonicalUrl.protocol !== "https:") return null;
    const reqHostname = request.nextUrl.hostname;
    if (
      reqHostname.endsWith(".vercel.app") &&
      reqHostname.startsWith("personal-os-") &&
      reqHostname !== canonicalUrl.hostname
    ) {
      return canonicalUrl.origin;
    }
  } catch {
    return null;
  }

  return null;
}

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  const canonicalOrigin = getCanonicalRedirectOrigin(request);
  if (canonicalOrigin) {
    return NextResponse.redirect(new URL(`${pathname}${search}`, canonicalOrigin), 307);
  }

  if (
    pathname === "/api/access/login" ||
    pathname === "/api/access/logout" ||
    pathname === "/api/google/callback"
  ) {
    return NextResponse.next();
  }

  if (pathname === "/login") {
    const alreadyValid = await isValidAccessCookie(request.cookies.get(ACCESS_COOKIE)?.value);
    if (alreadyValid) {
      const target = sanitizeNextPath(request.nextUrl.searchParams.get("next"));
      return NextResponse.redirect(new URL(target, request.url));
    }
    return NextResponse.next();
  }

  if (pathname === "/api/briefing/news" || pathname === "/api/notifications/cron") {
    const expected = process.env.CRON_SECRET?.trim();
    if (expected) {
      const headerSecret = request.headers.get("x-cron-secret")?.trim() ?? "";
      const bearer = extractBearerToken(request.headers.get("authorization"));
      if (
        (headerSecret && (await safeEqualSecret(headerSecret, expected))) ||
        (bearer && (await safeEqualSecret(bearer, expected)))
      ) {
        return NextResponse.next();
      }
    }
  }

  const ok = await isValidAccessCookie(request.cookies.get(ACCESS_COOKIE)?.value);
  if (ok) {
    return NextResponse.next();
  }

  if (pathname.startsWith("/api/")) {
    return NextResponse.json(
      { error: "No autorizado. Inicia sesión en Personal OS." },
      { status: 401 },
    );
  }

  const loginUrl = new URL("/login", request.url);
  const nextTarget = `${pathname}${search}`;
  loginUrl.searchParams.set("next", nextTarget);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|icons/|manifest.json|sw.js|offline.html|robots.txt).*)",
  ],
};

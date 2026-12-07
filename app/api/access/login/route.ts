import { NextResponse } from "next/server";
import {
  ACCESS_COOKIE,
  ACCESS_MAX_AGE,
  computeAccessToken,
  isSecureCookieRequest,
  safeEqual,
} from "@/lib/access-gate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function POST(req: Request) {
  const expected = process.env.APP_ACCESS_PASSWORD;
  if (!expected || !expected.trim()) {
    return NextResponse.json(
      { error: "Falta APP_ACCESS_PASSWORD en las variables de entorno." },
      { status: 503 },
    );
  }

  let body: { password?: unknown };
  try {
    body = (await req.json()) as { password?: unknown };
  } catch {
    return NextResponse.json({ error: "Cuerpo JSON inválido." }, { status: 400 });
  }

  const password = typeof body.password === "string" ? body.password : "";
  const [providedToken, expectedToken] = await Promise.all([
    computeAccessToken(password),
    computeAccessToken(expected),
  ]);

  if (!password || !safeEqual(providedToken, expectedToken)) {
    await sleep(600);
    return NextResponse.json({ error: "Contraseña incorrecta." }, { status: 401 });
  }

  const res = NextResponse.json({ ok: true });
  res.cookies.set(ACCESS_COOKIE, expectedToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureCookieRequest(req),
    path: "/",
    maxAge: ACCESS_MAX_AGE,
  });
  return res;
}

import { NextResponse } from "next/server";
import { ACCESS_COOKIE, isSecureCookieRequest } from "@/lib/access-gate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(ACCESS_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureCookieRequest(req),
    path: "/",
    maxAge: 0,
  });
  return res;
}

import { afterEach, describe, expect, it } from "vitest";
import {
  computeAccessToken,
  extractBearerToken,
  isValidAccessCookie,
  safeEqual,
  safeEqualSecret,
  sanitizeNextPath,
} from "@/lib/access-gate";

const originalPassword = process.env.APP_ACCESS_PASSWORD;

afterEach(() => {
  if (originalPassword === undefined) {
    delete process.env.APP_ACCESS_PASSWORD;
  } else {
    process.env.APP_ACCESS_PASSWORD = originalPassword;
  }
});

describe("access-gate security helpers", () => {
  it("computeAccessToken devuelve HMAC-SHA256 hex determinista", async () => {
    const a = await computeAccessToken("mi-clave-secreta");
    const b = await computeAccessToken("mi-clave-secreta");
    const c = await computeAccessToken("otra-clave");

    expect(a).toHaveLength(64);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it("safeEqual y safeEqualSecret comparan en tiempo constante", async () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);

    expect(await safeEqualSecret("secret-123", "secret-123")).toBe(true);
    expect(await safeEqualSecret("secret-123", "secret-124")).toBe(false);
    expect(await safeEqualSecret("short", "much-longer-secret")).toBe(false);
    expect(await safeEqualSecret("", "nonempty")).toBe(false);
  });

  it("isValidAccessCookie valida contra APP_ACCESS_PASSWORD", async () => {
    process.env.APP_ACCESS_PASSWORD = "clave-super-segura";
    const token = await computeAccessToken("clave-super-segura");

    expect(await isValidAccessCookie(token)).toBe(true);
    expect(await isValidAccessCookie("deadbeef")).toBe(false);
    expect(await isValidAccessCookie(undefined)).toBe(false);

    process.env.APP_ACCESS_PASSWORD = "   ";
    expect(await isValidAccessCookie(token)).toBe(false);
  });

  it("sanitizeNextPath bloquea open redirects y rutas sensibles", () => {
    expect(sanitizeNextPath(null)).toBe("/");
    expect(sanitizeNextPath("https://evil.com")).toBe("/");
    expect(sanitizeNextPath("//evil.com/path")).toBe("/");
    expect(sanitizeNextPath("/\\evil.com")).toBe("/");
    expect(sanitizeNextPath("/login")).toBe("/");
    expect(sanitizeNextPath("/login?next=/estudio")).toBe("/");
    expect(sanitizeNextPath("/api/auth/login")).toBe("/");
    expect(sanitizeNextPath("/estudio?nota=42")).toBe("/estudio?nota=42");
  });

  it("extractBearerToken extrae tokens Bearer con case-insensitive", () => {
    expect(extractBearerToken(null)).toBe("");
    expect(extractBearerToken("Basic abc")).toBe("");
    expect(extractBearerToken("Bearer  tok_123  ")).toBe("tok_123");
    expect(extractBearerToken("bearer abc.def")).toBe("abc.def");
  });
});

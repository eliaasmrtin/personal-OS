import "server-only";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

const MAX_REDIRECTS = 3;
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 5000;

function stripIpv6Brackets(host: string): string {
  return host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
}

function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split(".").map((p) => Number.parseInt(p, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved
  return false;
}

export function isBlockedIp(rawIp: string): boolean {
  const clean = stripIpv6Brackets(rawIp.trim().toLowerCase().split("%")[0] ?? "");
  const version = isIP(clean);
  if (version === 4) {
    return isBlockedIpv4(clean);
  }
  if (version === 6) {
    if (clean === "::" || clean === "::1") return true;
    // IPv4-mapped IPv6 (e.g., ::ffff:127.0.0.1 or ::ffff:7f00:1)
    if (clean.startsWith("::ffff:")) {
      const tail = clean.slice("::ffff:".length);
      if (isIP(tail) === 4) {
        return isBlockedIpv4(tail);
      }
      const hexMatch = tail.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
      if (hexMatch) {
        const hi = Number.parseInt(hexMatch[1], 16);
        const lo = Number.parseInt(hexMatch[2], 16);
        const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isBlockedIpv4(ipv4);
      }
      return true;
    }
    const firstHextet = clean.split(":")[0] ?? "";
    const firstVal = Number.parseInt(firstHextet || "0", 16);
    if ((firstVal & 0xfe00) === 0xfc00) return true; // fc00::/7 (ULA)
    if ((firstVal & 0xffc0) === 0xfe80) return true; // fe80::/10 (link-local)
    if ((firstVal & 0xff00) === 0xff00) return true; // ff00::/8 (multicast)
    return false;
  }
  return false;
}

export function isBlockedHostname(hostname: string): boolean {
  const h = stripIpv6Brackets(hostname.trim().toLowerCase());
  if (!h) return true;
  if (
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h.endsWith(".local") ||
    h.endsWith(".internal")
  ) {
    return true;
  }
  if (isIP(h) !== 0) {
    return isBlockedIp(h);
  }
  return false;
}

export async function validatePublicUrl(
  raw: string,
  opts?: { requireHttps?: boolean },
): Promise<URL> {
  const requireHttps = opts?.requireHttps ?? true;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error("URL inválida.");
  }

  if (requireHttps) {
    if (parsed.protocol !== "https:") {
      throw new Error("Solo se permiten URLs públicas con protocolo https://.");
    }
  } else if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Solo se permiten URLs https:// o http://.");
  }

  if (parsed.username || parsed.password) {
    throw new Error("Las URLs con credenciales incrustadas no están permitidas.");
  }

  const hostname = stripIpv6Brackets(parsed.hostname);
  if (isBlockedHostname(hostname)) {
    throw new Error("Host local, interno o privado no permitido.");
  }

  if (isIP(hostname) === 0) {
    let records: Array<{ address: string; family: number }>;
    try {
      records = await lookup(hostname, { all: true, verbatim: true });
    } catch {
      throw new Error(`No se pudo resolver el host ${hostname}.`);
    }
    if (!records.length) {
      throw new Error(`Sin registros DNS públicos para ${hostname}.`);
    }
    for (const rec of records) {
      if (isBlockedIp(rec.address)) {
        throw new Error("La URL resuelve a una dirección IP privada o reservada.");
      }
    }
  }

  return parsed;
}

async function readResponseWithLimit(res: Response, maxBytes: number): Promise<ArrayBuffer> {
  const contentLengthHeader = res.headers.get("content-length");
  if (contentLengthHeader) {
    const declared = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new Error(`La respuesta supera el tamaño máximo permitido (${maxBytes} bytes).`);
    }
  }

  if (!res.body) {
    return new ArrayBuffer(0);
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error(`La respuesta supera el tamaño máximo permitido (${maxBytes} bytes).`);
      }
      chunks.push(value);
    }
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged.buffer;
}

export async function safeFetchPublicUrl(
  rawUrl: string,
  init?: RequestInit & {
    timeoutMs?: number;
    maxBytes?: number;
    requireHttps?: boolean;
  },
): Promise<{ res: Response; finalUrl: string; buffer: ArrayBuffer }> {
  const {
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxBytes = DEFAULT_MAX_BYTES,
    requireHttps = true,
    signal,
    ...restInit
  } = init ?? {};

  let currentUrl = (await validatePublicUrl(rawUrl, { requireHttps })).toString();

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const combinedSignal = signal
      ? AbortSignal.any([signal, timeoutSignal])
      : timeoutSignal;

    const res = await fetch(currentUrl, {
      ...restInit,
      redirect: "manual",
      signal: combinedSignal,
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location || hop === MAX_REDIRECTS) {
        throw new Error("Demasiadas redirecciones o cabecera Location ausente.");
      }
      const nextUrl = new URL(location, currentUrl).toString();
      currentUrl = (await validatePublicUrl(nextUrl, { requireHttps })).toString();
      continue;
    }

    const buffer = await readResponseWithLimit(res, maxBytes);
    return { res, finalUrl: currentUrl, buffer };
  }

  throw new Error("No se pudo completar la petición externa de forma segura.");
}

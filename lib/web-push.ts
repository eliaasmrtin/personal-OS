import "server-only";

import {
  sendNotification,
  setVapidDetails,
  type PushSubscription as WebPushSubscription,
} from "web-push";
import type { FlashcardNotificationPayload } from "./notification-schedule";

let vapidInitialized = false;

export function getVapidPublicKey(): string {
  return process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() ?? "";
}

function getVapidPrivateKey(): string {
  return process.env.VAPID_PRIVATE_KEY?.trim() ?? "";
}

function getVapidSubject(): string {
  const raw = process.env.VAPID_SUBJECT?.trim();
  if (raw && (raw.startsWith("mailto:") || raw.startsWith("https://"))) {
    return raw;
  }
  return "https://personal-os-v9l2.vercel.app";
}

export function isWebPushConfigured(): boolean {
  return Boolean(getVapidPublicKey() && getVapidPrivateKey());
}

function ensureVapidConfigured(): boolean {
  if (!isWebPushConfigured()) return false;
  if (!vapidInitialized) {
    setVapidDetails(getVapidSubject(), getVapidPublicKey(), getVapidPrivateKey());
    vapidInitialized = true;
  }
  return true;
}

function isBlockedPushHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === "localhost" ||
    lower === "127.0.0.1" ||
    lower === "::1" ||
    lower === "0.0.0.0" ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal")
  ) {
    return true;
  }

  // Bloqueo básico de rangos privados IPv4
  if (/^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(lower)) {
    return true;
  }
  return false;
}

export interface ValidatedPushSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export function validatePushSubscriptionInput(
  raw: unknown,
): { ok: true; subscription: ValidatedPushSubscription } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: "Suscripción push inválida." };
  }

  const obj = raw as {
    endpoint?: unknown;
    keys?: { p256dh?: unknown; auth?: unknown };
    p256dh?: unknown;
    auth?: unknown;
  };

  const endpoint = typeof obj.endpoint === "string" ? obj.endpoint.trim() : "";
  const p256dh =
    typeof obj.keys?.p256dh === "string"
      ? obj.keys.p256dh.trim()
      : typeof obj.p256dh === "string"
        ? obj.p256dh.trim()
        : "";
  const auth =
    typeof obj.keys?.auth === "string"
      ? obj.keys.auth.trim()
      : typeof obj.auth === "string"
        ? obj.auth.trim()
        : "";

  if (!endpoint || endpoint.length > 2048) {
    return { ok: false, error: "Endpoint push inválido." };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(endpoint);
  } catch {
    return { ok: false, error: "URL de endpoint push malformada." };
  }

  if (parsedUrl.protocol !== "https:" || isBlockedPushHost(parsedUrl.hostname)) {
    return { ok: false, error: "El endpoint push debe usar HTTPS público." };
  }

  if (p256dh.length < 20 || p256dh.length > 512 || auth.length < 10 || auth.length > 256) {
    return { ok: false, error: "Claves de cifrado push inválidas." };
  }

  return {
    ok: true,
    subscription: { endpoint, p256dh, auth },
  };
}

export type SendPushResult =
  | { ok: true }
  | { ok: false; gone: boolean; statusCode?: number; error: string };

export async function sendWebPush(
  sub: ValidatedPushSubscription,
  payload: FlashcardNotificationPayload,
): Promise<SendPushResult> {
  if (!ensureVapidConfigured()) {
    return { ok: false, gone: false, error: "Claves VAPID no configuradas en el servidor." };
  }

  const target: WebPushSubscription = {
    endpoint: sub.endpoint,
    keys: {
      p256dh: sub.p256dh,
      auth: sub.auth,
    },
  };

  try {
    await sendNotification(target, JSON.stringify(payload), {
      TTL: 60 * 60 * 12,
      urgency: "high",
    });
    return { ok: true };
  } catch (err) {
    const statusCode =
      typeof err === "object" && err !== null && "statusCode" in err
        ? Number((err as { statusCode?: unknown }).statusCode)
        : undefined;
    const message = err instanceof Error ? err.message : "Error enviando notificación push.";
    const gone = statusCode === 404 || statusCode === 410;
    let host = "unknown";
    try {
      host = new URL(sub.endpoint).hostname;
    } catch {
      // ignore
    }
    console.error("[web-push] send failed", { statusCode, host, error: message });
    return { ok: false, gone, statusCode, error: message };
  }
}

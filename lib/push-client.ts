"use client";

import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  normalizeNotificationPreferences,
  type DevicePlatform,
  type FlashcardNotificationPayload,
  type NotificationPreferences,
} from "./notification-schedule";
import { getSupabase } from "./supabase-client";

const PREFS_STORAGE_KEY = "pos:flashcard-reminders-prefs";
const LAST_SLOT_STORAGE_KEY = "pos:flashcard-reminders-last-slot";
export const REMINDER_PREFS_EVENT = "pos:flashcard-reminders-prefs-change";

export interface DetectedDeviceInfo {
  platform: DevicePlatform;
  label: string;
  isIOS: boolean;
  isStandalone: boolean;
  supportsPush: boolean;
  supportsNotifications: boolean;
}

export function detectDeviceInfo(): DetectedDeviceInfo {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return {
      platform: "desktop",
      label: "Ordenador",
      isIOS: false,
      isStandalone: false,
      supportsPush: false,
      supportsNotifications: false,
    };
  }

  const ua = navigator.userAgent || "";
  const isIPad = /iPad/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isIPhone = /iPhone|iPod/i.test(ua);
  const isIOS = isIPad || isIPhone;
  const isAndroid = /Android/i.test(ua);
  const isMobileUA = /Mobi/i.test(ua);

  const platform: DevicePlatform = isIPad
    ? "tablet"
    : isIPhone || (isAndroid && isMobileUA) || isMobileUA
      ? "mobile"
      : isAndroid
        ? "tablet"
        : "desktop";

  let osLabel = "Navegador";
  if (isIPhone) osLabel = "iPhone";
  else if (isIPad) osLabel = "iPad";
  else if (isAndroid) osLabel = "Android";
  else if (/Mac OS X|Macintosh/i.test(ua)) osLabel = "Mac";
  else if (/Windows/i.test(ua)) osLabel = "Windows";
  else if (/Linux/i.test(ua)) osLabel = "Linux";

  let browserLabel = "";
  if (/Edg\//i.test(ua)) browserLabel = "Edge";
  else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browserLabel = "Chrome";
  else if (/Firefox\//i.test(ua)) browserLabel = "Firefox";
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browserLabel = "Safari";

  const label = browserLabel ? `${osLabel} · ${browserLabel}` : osLabel;

  const navStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  const displayStandalone = window.matchMedia?.("(display-mode: standalone)").matches ?? false;
  const isStandalone = navStandalone || displayStandalone;

  const supportsNotifications = "Notification" in window;
  const supportsPush =
    supportsNotifications && "serviceWorker" in navigator && "PushManager" in window;

  return {
    platform,
    label,
    isIOS,
    isStandalone,
    supportsPush,
    supportsNotifications,
  };
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function ensureServiceWorker(): Promise<ServiceWorkerRegistration> {
  if (!("serviceWorker" in navigator)) {
    throw new Error("Este navegador no soporta Service Workers.");
  }
  await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  return navigator.serviceWorker.ready;
}

export async function getCurrentPushSubscription(): Promise<PushSubscription | null> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator) || !("PushManager" in window)) {
    return null;
  }
  try {
    let reg =
      (await navigator.serviceWorker.getRegistration()) ??
      (await navigator.serviceWorker.getRegistration("/"));

    if ((!reg || !reg.active) && "Notification" in window && Notification.permission === "granted") {
      await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      const readyReg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>((resolve) => {
          window.setTimeout(() => resolve(null), 4000);
        }),
      ]);
      if (readyReg) {
        reg = readyReg;
      }
    }

    if (!reg) return null;
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

function applicationServerKeysMatch(
  existingKey: ArrayBuffer | null | undefined,
  expectedKey: Uint8Array,
): boolean {
  if (!existingKey) return true;
  const existingBytes = new Uint8Array(existingKey);
  if (existingBytes.length !== expectedKey.length) return false;
  for (let i = 0; i < expectedKey.length; i += 1) {
    if (existingBytes[i] !== expectedKey[i]) return false;
  }
  return true;
}

export async function subscribeDeviceToPush(publicKey: string): Promise<PushSubscription> {
  if (!("Notification" in window)) {
    throw new Error("Este navegador no soporta notificaciones.");
  }

  let permission = Notification.permission;
  if (permission === "default") {
    permission = await Notification.requestPermission();
  }
  if (permission !== "granted") {
    throw new Error(
      permission === "denied"
        ? "Permiso de notificaciones bloqueado en el navegador. Actívalo en los ajustes del sitio."
        : "No se concedió el permiso de notificaciones.",
    );
  }

  const applicationServerKey = urlBase64ToUint8Array(publicKey);
  const registration = await ensureServiceWorker();
  const existing = await registration.pushManager.getSubscription();
  if (existing) {
    if (applicationServerKeysMatch(existing.options?.applicationServerKey, applicationServerKey)) {
      return existing;
    }
    await existing.unsubscribe().catch(() => false);
  }

  return registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey,
  });
}

export async function unsubscribeDeviceFromPush(): Promise<string | null> {
  const sub = await getCurrentPushSubscription();
  if (!sub) return null;
  const endpoint = sub.endpoint;
  await sub.unsubscribe();
  return endpoint;
}

export async function showLocalServiceWorkerNotification(
  payload: FlashcardNotificationPayload,
): Promise<boolean> {
  if (typeof window === "undefined" || !("Notification" in window)) return false;
  if (Notification.permission !== "granted") return false;

  try {
    if ("serviceWorker" in navigator) {
      const reg = await ensureServiceWorker();
      await reg.showNotification(payload.title, {
        body: payload.body,
        icon: payload.icon,
        badge: payload.badge,
        tag: payload.tag,
        data: { url: payload.url },
      });
      return true;
    }
  } catch {
    // Fallback al constructor Notification estándar
  }

  try {
    const n = new Notification(payload.title, {
      body: payload.body,
      icon: payload.icon,
      tag: payload.tag,
    });
    n.onclick = () => {
      window.focus();
      window.location.href = payload.url;
    };
    return true;
  } catch {
    return false;
  }
}

export function loadLocalNotificationPreferences(): NotificationPreferences {
  if (typeof window === "undefined") return DEFAULT_NOTIFICATION_PREFERENCES;
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_NOTIFICATION_PREFERENCES;
    return normalizeNotificationPreferences(JSON.parse(raw) as Partial<NotificationPreferences>);
  } catch {
    return DEFAULT_NOTIFICATION_PREFERENCES;
  }
}

export function saveLocalNotificationPreferences(prefs: NotificationPreferences): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
    window.dispatchEvent(new Event(REMINDER_PREFS_EVENT));
  } catch {
    // ignore storage quota errors
  }
}

export function getLastTriggeredReminderSlot(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return localStorage.getItem(LAST_SLOT_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setLastTriggeredReminderSlot(slotKey: string): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(LAST_SLOT_STORAGE_KEY, slotKey);
  } catch {
    // ignore
  }
}

export async function getSupabaseAccessToken(): Promise<string | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data } = await sb.auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

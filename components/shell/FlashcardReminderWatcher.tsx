"use client";

import { useEffect } from "react";
import { isCardDue } from "@/lib/fsrs";
import {
  buildFlashcardNotificationPayload,
  findMatchingReminderSlot,
  getZonedNowParts,
  normalizeNotificationPreferences,
  type NotificationPreferences,
} from "@/lib/notification-schedule";
import {
  detectDeviceInfo,
  getCurrentPushSubscription,
  getLastTriggeredReminderSlot,
  getSupabaseAccessToken,
  loadLocalNotificationPreferences,
  REMINDER_PREFS_EVENT,
  saveLocalNotificationPreferences,
  setLastTriggeredReminderSlot,
  showLocalServiceWorkerNotification,
} from "@/lib/push-client";
import { getRepository } from "@/lib/storage";

const CHECK_INTERVAL_MS = 60_000;
const REMOTE_SYNC_THROTTLE_MS = 10 * 60_000;
const PUSH_SYNC_SESSION_KEY = "pos:push-subscription-synced";

export function FlashcardReminderWatcher() {
  useEffect(() => {
    if (typeof window === "undefined" || !("Notification" in window)) return;

    let cancelled = false;
    let running = false;
    let lastRemoteSyncAt = 0;

    async function syncRemoteNotificationState(force = false) {
      if (cancelled) return;
      const nowMs = Date.now();
      if (!force && nowMs - lastRemoteSyncAt < REMOTE_SYNC_THROTTLE_MS) return;

      const token = await getSupabaseAccessToken();
      if (!token || cancelled) return;
      lastRemoteSyncAt = nowMs;

      try {
        const prefsRes = await fetch("/api/notifications/preferences", {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (prefsRes.ok && !cancelled) {
          const data = (await prefsRes.json()) as {
            preferences?: Partial<NotificationPreferences>;
          };
          if (data.preferences) {
            saveLocalNotificationPreferences(normalizeNotificationPreferences(data.preferences));
          }
        }
      } catch {
        // ignore network errors
      }

      if (cancelled || Notification.permission !== "granted") return;

      let alreadySyncedSession = false;
      try {
        alreadySyncedSession = sessionStorage.getItem(PUSH_SYNC_SESSION_KEY) === "1";
      } catch {
        alreadySyncedSession = false;
      }
      if (alreadySyncedSession) return;

      try {
        const sub = await getCurrentPushSubscription();
        if (!sub || cancelled) return;
        const info = detectDeviceInfo();
        const res = await fetch("/api/notifications/subscriptions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            subscription: sub.toJSON(),
            deviceLabel: info.label,
            platform: info.platform,
          }),
        });
        if (res.ok) {
          try {
            sessionStorage.setItem(PUSH_SYNC_SESSION_KEY, "1");
          } catch {
            // ignore storage errors
          }
        }
      } catch {
        // ignore push sync errors
      }
    }

    async function checkAndNotify() {
      if (cancelled || running) return;
      if (Notification.permission !== "granted") return;

      const prefs = loadLocalNotificationPreferences();
      const lastLocalSlot = getLastTriggeredReminderSlot();
      const now = new Date();
      const matched = findMatchingReminderSlot(
        {
          ...prefs,
          lastSentSlot: lastLocalSlot ?? prefs.lastSentSlot ?? null,
        },
        now,
        20,
      );
      if (!matched) return;

      running = true;
      try {
        const repo = await getRepository();
        const [cards, stats] = await Promise.all([
          repo.listFlashcards().catch(() => []),
          repo.getStudyStats().catch(() => null),
        ]);
        if (cancelled) return;

        const dueCount = cards.filter((c) => isCardDue(c, now)).length;
        const zoned = getZonedNowParts(now, prefs.timezone);
        const currentStreak = stats?.currentStreak ?? 0;
        const todayReviews = stats?.todayDate === zoned.dateKey ? (stats.todayReviews ?? 0) : 0;

        const streakNeedsSave =
          prefs.streakProtection &&
          matched.isLastSlotOfDay &&
          currentStreak > 0 &&
          todayReviews === 0;

        if (prefs.onlyWhenDue && dueCount === 0 && !streakNeedsSave) {
          return;
        }

        const payload = buildFlashcardNotificationPayload({
          dueCount,
          currentStreak,
          todayReviews,
          isLastSlotOfDay: matched.isLastSlotOfDay,
          streakProtection: prefs.streakProtection,
          slotKey: matched.slotKey,
        });

        const shown = await showLocalServiceWorkerNotification(payload);
        if (shown) {
          setLastTriggeredReminderSlot(matched.slotKey);
        }
      } catch {
        // Ignorar errores silenciosamente si falta sesión en modo Supabase
      } finally {
        running = false;
      }
    }

    void syncRemoteNotificationState(true).then(() => checkAndNotify());
    const timer = window.setInterval(() => {
      void checkAndNotify();
    }, CHECK_INTERVAL_MS);

    const onVisibilityOrFocus = () => {
      if (document.visibilityState === "visible") {
        void syncRemoteNotificationState(false).then(() => checkAndNotify());
      }
    };
    const onPrefsEvent = () => {
      void checkAndNotify();
    };

    window.addEventListener("focus", onVisibilityOrFocus);
    document.addEventListener("visibilitychange", onVisibilityOrFocus);
    window.addEventListener(REMINDER_PREFS_EVENT, onPrefsEvent);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onVisibilityOrFocus);
      document.removeEventListener("visibilitychange", onVisibilityOrFocus);
      window.removeEventListener(REMINDER_PREFS_EVENT, onPrefsEvent);
    };
  }, []);

  return null;
}

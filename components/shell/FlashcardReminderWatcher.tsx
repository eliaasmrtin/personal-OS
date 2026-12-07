"use client";

import { useEffect } from "react";
import { isCardDue } from "@/lib/fsrs";
import {
  buildFlashcardNotificationPayload,
  findMatchingReminderSlot,
  getZonedNowParts,
} from "@/lib/notification-schedule";
import {
  getLastTriggeredReminderSlot,
  loadLocalNotificationPreferences,
  REMINDER_PREFS_EVENT,
  setLastTriggeredReminderSlot,
  showLocalServiceWorkerNotification,
} from "@/lib/push-client";
import { getRepository } from "@/lib/storage";

const CHECK_INTERVAL_MS = 60_000;

export function FlashcardReminderWatcher() {
  useEffect(() => {
    if (typeof window === "undefined" || !("Notification" in window)) return;

    let cancelled = false;
    let running = false;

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

    void checkAndNotify();
    const timer = window.setInterval(() => {
      void checkAndNotify();
    }, CHECK_INTERVAL_MS);

    const onVisibilityOrPrefs = () => {
      if (document.visibilityState === "visible") {
        void checkAndNotify();
      }
    };

    window.addEventListener("focus", onVisibilityOrPrefs);
    document.addEventListener("visibilitychange", onVisibilityOrPrefs);
    window.addEventListener(REMINDER_PREFS_EVENT, onVisibilityOrPrefs);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onVisibilityOrPrefs);
      document.removeEventListener("visibilitychange", onVisibilityOrPrefs);
      window.removeEventListener(REMINDER_PREFS_EVENT, onVisibilityOrPrefs);
    };
  }, []);

  return null;
}

import { describe, expect, it } from "vitest";
import {
  buildFlashcardNotificationPayload,
  DEFAULT_NOTIFICATION_PREFERENCES,
  findMatchingReminderSlot,
  getZonedNowParts,
  normalizeDaysOfWeek,
  normalizeNotificationPreferences,
  normalizeReminderTimes,
} from "@/lib/notification-schedule";

describe("notification-schedule", () => {
  it("normaliza horas, días de la semana y zona horaria", () => {
    expect(normalizeReminderTimes(["20:00", "bad", "09:15", "20:00"])).toEqual(["09:15", "20:00"]);
    expect(normalizeReminderTimes([])).toEqual(DEFAULT_NOTIFICATION_PREFERENCES.reminderTimes);

    expect(normalizeDaysOfWeek([5, 1, 9, -1, 1])).toEqual([1, 5]);

    const prefs = normalizeNotificationPreferences({
      timezone: "Invalid/Zone",
      reminderTimes: ["08:30"],
      enabled: false,
    });
    expect(prefs.timezone).toBe("Europe/Madrid");
    expect(prefs.reminderTimes).toEqual(["08:30"]);
    expect(prefs.enabled).toBe(false);
  });

  it("calcula getZonedNowParts respetando Europa/Madrid en horario de verano", () => {
    // 2026-06-15 22:30 UTC -> 2026-06-16 00:30 en Europe/Madrid (CEST +2)
    const d = new Date("2026-06-15T22:30:00.000Z");
    const parts = getZonedNowParts(d, "Europe/Madrid");
    expect(parts.dateKey).toBe("2026-06-16");
    expect(parts.hour).toBe(0);
    expect(parts.minute).toBe(30);
    expect(parts.minutesSinceMidnight).toBe(30);
  });

  it("encuentra slot activo dentro de la ventana y evita reenvíos duplicados", () => {
    const prefs = normalizeNotificationPreferences({
      enabled: true,
      reminderTimes: ["10:00", "20:00"],
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      timezone: "Europe/Madrid",
    });

    // 20:10 Madrid (CEST = UTC+2) -> 18:10 UTC
    const now = new Date("2026-06-15T18:10:00.000Z");
    const match = findMatchingReminderSlot(prefs, now, 20);
    expect(match).toEqual({
      slotKey: "2026-06-15 20:00",
      slotTime: "20:00",
      isLastSlotOfDay: true,
    });

    // Mismo slot ya enviado -> null
    expect(
      findMatchingReminderSlot({ ...prefs, lastSentSlot: "2026-06-15 20:00" }, now, 20),
    ).toBeNull();

    // Fuera de ventana -> null
    const tooLate = new Date("2026-06-15T18:30:00.000Z");
    expect(findMatchingReminderSlot(prefs, tooLate, 20)).toBeNull();

    // Desactivado -> null
    expect(findMatchingReminderSlot({ ...prefs, enabled: false }, now, 20)).toBeNull();
  });

  it("construye payload con protección de racha, tarjetas pendientes o al día", () => {
    const streakPayload = buildFlashcardNotificationPayload({
      dueCount: 7,
      currentStreak: 12,
      todayReviews: 0,
      isLastSlotOfDay: true,
      streakProtection: true,
      slotKey: "2026-06-15 20:00",
    });
    expect(streakPayload.title).toContain("Protege tu racha de 12 días");
    expect(streakPayload.url).toBe("/flashcards?autostart=1");

    const duePayload = buildFlashcardNotificationPayload({
      dueCount: 5,
      currentStreak: 3,
      todayReviews: 2,
      isLastSlotOfDay: false,
      streakProtection: true,
      slotKey: "2026-06-15 10:00",
    });
    expect(duePayload.title).toContain("5 flashcards listas");

    const donePayload = buildFlashcardNotificationPayload({
      dueCount: 0,
      currentStreak: 3,
      todayReviews: 5,
      isLastSlotOfDay: false,
      streakProtection: false,
      slotKey: "2026-06-15 10:00",
    });
    expect(donePayload.title).toContain("al día");
  });
});

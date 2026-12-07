export type DevicePlatform = "mobile" | "desktop" | "tablet";

export interface NotificationPreferences {
  enabled: boolean;
  reminderTimes: string[];
  daysOfWeek: number[];
  timezone: string;
  onlyWhenDue: boolean;
  streakProtection: boolean;
  lastSentSlot?: string | null;
  lastSentAt?: string | null;
}

export interface PushSubscriptionSummary {
  id: string;
  endpoint: string;
  deviceLabel: string;
  platform: DevicePlatform;
  lastUsedAt: string;
  createdAt: string;
}

export interface FlashcardNotificationPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
  icon: string;
  badge: string;
}

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  enabled: true,
  reminderTimes: ["10:00", "20:00"],
  daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
  timezone: "Europe/Madrid",
  onlyWhenDue: true,
  streakProtection: true,
  lastSentSlot: null,
  lastSentAt: null,
};

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function isValidTimeZone(tz: string): boolean {
  if (!tz || typeof tz !== "string") return false;
  try {
    Intl.DateTimeFormat("en-US", { timeZone: tz }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function normalizeReminderTimes(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [...DEFAULT_NOTIFICATION_PREFERENCES.reminderTimes];
  const valid = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (TIME_RE.test(trimmed)) {
      valid.add(trimmed);
    }
  }
  const sorted = [...valid].sort();
  if (sorted.length === 0) return [...DEFAULT_NOTIFICATION_PREFERENCES.reminderTimes];
  return sorted.slice(0, 6);
}

export function normalizeDaysOfWeek(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [...DEFAULT_NOTIFICATION_PREFERENCES.daysOfWeek];
  const valid = new Set<number>();
  for (const item of raw) {
    const n = typeof item === "number" ? item : Number(item);
    if (Number.isInteger(n) && n >= 0 && n <= 6) {
      valid.add(n);
    }
  }
  return [...valid].sort((a, b) => a - b);
}

export function normalizeNotificationPreferences(
  raw: Partial<NotificationPreferences> | null | undefined,
): NotificationPreferences {
  const tz =
    typeof raw?.timezone === "string" && isValidTimeZone(raw.timezone.trim())
      ? raw.timezone.trim()
      : DEFAULT_NOTIFICATION_PREFERENCES.timezone;

  return {
    enabled: typeof raw?.enabled === "boolean" ? raw.enabled : DEFAULT_NOTIFICATION_PREFERENCES.enabled,
    reminderTimes: normalizeReminderTimes(raw?.reminderTimes),
    daysOfWeek: normalizeDaysOfWeek(raw?.daysOfWeek),
    timezone: tz,
    onlyWhenDue:
      typeof raw?.onlyWhenDue === "boolean"
        ? raw.onlyWhenDue
        : DEFAULT_NOTIFICATION_PREFERENCES.onlyWhenDue,
    streakProtection:
      typeof raw?.streakProtection === "boolean"
        ? raw.streakProtection
        : DEFAULT_NOTIFICATION_PREFERENCES.streakProtection,
    lastSentSlot: typeof raw?.lastSentSlot === "string" ? raw.lastSentSlot : null,
    lastSentAt: typeof raw?.lastSentAt === "string" ? raw.lastSentAt : null,
  };
}

export interface ZonedNowParts {
  dateKey: string;
  dayOfWeek: number;
  hour: number;
  minute: number;
  minutesSinceMidnight: number;
}

export function getZonedNowParts(now: Date, timeZone: string): ZonedNowParts {
  const safeTz = isValidTimeZone(timeZone) ? timeZone : DEFAULT_NOTIFICATION_PREFERENCES.timezone;
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: safeTz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  const parts = formatter.formatToParts(now);
  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== "literal") {
      map[part.type] = part.value;
    }
  }

  const year = map.year ?? "1970";
  const month = map.month ?? "01";
  const day = map.day ?? "01";
  const rawHour = Number(map.hour ?? "0");
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(map.minute ?? "0");
  const dayOfWeek = WEEKDAY_MAP[map.weekday ?? ""] ?? now.getDay();

  return {
    dateKey: `${year}-${month}-${day}`,
    dayOfWeek,
    hour,
    minute,
    minutesSinceMidnight: hour * 60 + minute,
  };
}

export interface MatchedReminderSlot {
  slotKey: string;
  slotTime: string;
  isLastSlotOfDay: boolean;
}

function parseTimeToMinutes(hhmm: string): number {
  const match = TIME_RE.exec(hhmm);
  if (!match) return -1;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function findMatchingReminderSlot(
  prefs: NotificationPreferences,
  now = new Date(),
  windowMinutes = 20,
): MatchedReminderSlot | null {
  if (!prefs.enabled) return null;

  const zoned = getZonedNowParts(now, prefs.timezone);
  if (!prefs.daysOfWeek.includes(zoned.dayOfWeek)) {
    return null;
  }

  const times = normalizeReminderTimes(prefs.reminderTimes);
  if (times.length === 0) return null;

  // Evaluamos de la hora más reciente a la más temprana dentro de la ventana
  for (let i = times.length - 1; i >= 0; i -= 1) {
    const slotTime = times[i];
    const targetMinutes = parseTimeToMinutes(slotTime);
    if (targetMinutes < 0) continue;

    const delta = zoned.minutesSinceMidnight - targetMinutes;
    if (delta >= 0 && delta < windowMinutes) {
      const slotKey = `${zoned.dateKey} ${slotTime}`;
      if (prefs.lastSentSlot === slotKey) {
        return null;
      }
      return {
        slotKey,
        slotTime,
        isLastSlotOfDay: i === times.length - 1,
      };
    }
  }

  return null;
}

export function buildFlashcardNotificationPayload(params: {
  dueCount: number;
  currentStreak: number;
  todayReviews: number;
  isLastSlotOfDay: boolean;
  streakProtection: boolean;
  slotKey: string;
}): FlashcardNotificationPayload {
  const { dueCount, currentStreak, todayReviews, isLastSlotOfDay, streakProtection, slotKey } =
    params;

  const shouldWarnStreak = streakProtection && isLastSlotOfDay && currentStreak > 0 && todayReviews === 0;

  let title: string;
  let body: string;

  if (shouldWarnStreak) {
    title = `Protege tu racha de ${currentStreak} ${currentStreak === 1 ? "día" : "días"}`;
    body =
      dueCount > 0
        ? `Tienes ${dueCount} ${dueCount === 1 ? "flashcard pendiente" : "flashcards pendientes"} hoy. Un repaso rápido mantiene tu racha viva.`
        : "Aún no has repasado hoy. Haz una sesión corta para conservar tu racha.";
  } else if (dueCount > 0) {
    title =
      dueCount === 1
        ? "Tienes 1 flashcard pendiente"
        : `Tienes ${dueCount} flashcards pendientes`;
    body =
      currentStreak > 0
        ? `Toca para empezar tu sesión FSRS · Racha actual: ${currentStreak} ${currentStreak === 1 ? "día" : "días"}.`
        : "Toca para abrir tus flashcards y empezar el repaso de hoy.";
  } else {
    title = "Recordatorio de Flashcards";
    body = "Estás al día hoy, pero puedes hacer un repaso rápido si quieres adelantar tarjetas.";
  }

  return {
    title,
    body,
    url: "/flashcards?autostart=1",
    tag: `flashcards-reminder-${slotKey}`,
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
  };
}

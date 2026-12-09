export function cn(...classes: (string | false | null | undefined)[]): string {
  return classes.filter(Boolean).join(" ");
}

export function uid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export function nowIso(): string {
  return new Date().toISOString();
}

export const DEFAULT_APP_TIMEZONE = "Europe/Madrid";

export function isValidIanaTimeZone(tz: string | null | undefined): tz is string {
  if (!tz || typeof tz !== "string" || !tz.trim()) return false;
  try {
    Intl.DateTimeFormat("en-US", { timeZone: tz.trim() }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function resolveAppTimeZone(timeZone?: string | null): string {
  return isValidIanaTimeZone(timeZone) ? timeZone.trim() : DEFAULT_APP_TIMEZONE;
}

export function getClientTimeZone(): string {
  if (typeof Intl === "undefined") return DEFAULT_APP_TIMEZONE;
  try {
    return resolveAppTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
  } catch {
    return DEFAULT_APP_TIMEZONE;
  }
}

export function getZonedDateKey(date = new Date(), timeZone = DEFAULT_APP_TIMEZONE): string {
  const safeTz = resolveAppTimeZone(timeZone);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: safeTz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== "literal") map[part.type] = part.value;
  }
  return `${map.year ?? "1970"}-${map.month ?? "01"}-${map.day ?? "01"}`;
}

export function getZonedTimeParts(
  date = new Date(),
  timeZone = DEFAULT_APP_TIMEZONE,
): {
  dateKey: string;
  time24: string;
  hour: number;
  minute: number;
  weekday: string;
  dayPeriod: string;
  timeZone: string;
} {
  const safeTz = resolveAppTimeZone(timeZone);
  const dateKey = getZonedDateKey(date, safeTz);
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: safeTz,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== "literal") map[part.type] = part.value;
  }
  const rawHour = Number(map.hour ?? "0");
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(map.minute ?? "0");
  const time24 = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  const weekday = new Intl.DateTimeFormat("es-ES", { weekday: "long", timeZone: safeTz }).format(
    date,
  );
  const dayPeriod =
    hour < 6 ? "madrugada" : hour < 13 ? "mañana" : hour < 21 ? "tarde" : "noche";
  return { dateKey, time24, hour, minute, weekday, dayPeriod, timeZone: safeTz };
}

export function formatZonedDateTimeContext(
  date = new Date(),
  timeZone = DEFAULT_APP_TIMEZONE,
): string {
  const parts = getZonedTimeParts(date, timeZone);
  const longDate = new Intl.DateTimeFormat("es-ES", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: parts.timeZone,
  }).format(date);
  return `Fecha y hora local actual: ${parts.weekday}, ${longDate} (${parts.dateKey}) · Hora local: ${parts.time24} (${parts.dayPeriod}) · Zona horaria: ${parts.timeZone}`;
}

function getTimeZoneOffsetMs(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== "literal") map[part.type] = part.value;
  }
  const hour = Number(map.hour ?? "0") === 24 ? 0 : Number(map.hour ?? "0");
  const asUtc = Date.UTC(
    Number(map.year ?? "1970"),
    Number(map.month ?? "1") - 1,
    Number(map.day ?? "1"),
    hour,
    Number(map.minute ?? "0"),
    Number(map.second ?? "0"),
  );
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

export function getZonedDayBounds(
  date = new Date(),
  timeZone = DEFAULT_APP_TIMEZONE,
): { dateKey: string; timeMin: string; timeMax: string } {
  const safeTz = isValidIanaTimeZone(timeZone) ? timeZone.trim() : DEFAULT_APP_TIMEZONE;
  const dateKey = getZonedDateKey(date, safeTz);
  const [year, month, day] = dateKey.split("-").map(Number);

  const approxStartUtc = new Date(Date.UTC(year, (month || 1) - 1, day || 1, 0, 0, 0, 0));
  const startOffset = getTimeZoneOffsetMs(approxStartUtc, safeTz);
  const startMs = approxStartUtc.getTime() - startOffset;

  const approxEndUtc = new Date(Date.UTC(year, (month || 1) - 1, day || 1, 23, 59, 59, 999));
  const endOffset = getTimeZoneOffsetMs(approxEndUtc, safeTz);
  const endMs = approxEndUtc.getTime() - endOffset;

  return {
    dateKey,
    timeMin: new Date(startMs).toISOString(),
    timeMax: new Date(endMs).toISOString(),
  };
}

export function getLocalDateKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

const rtf = typeof Intl !== "undefined" ? new Intl.RelativeTimeFormat("es", { numeric: "auto" }) : null;

export function formatRelative(iso: string): string {
  const diff = (new Date(iso).getTime() - Date.now()) / 1000;
  const abs = Math.abs(diff);
  if (!rtf) return new Date(iso).toLocaleDateString("es-ES");
  if (abs < 45) return "ahora";
  if (abs < 3600) return rtf.format(Math.round(diff / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), "hour");
  if (abs < 86400 * 7) return rtf.format(Math.round(diff / 86400), "day");
  return new Date(iso).toLocaleDateString("es-ES", { day: "numeric", month: "short" });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function slugify(text: string): string {
  return (
    text
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "apunte"
  );
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadText(text: string, filename: string, mime = "text/markdown;charset=utf-8"): void {
  downloadBlob(new Blob([text], { type: mime }), filename);
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function countWords(text: string): number {
  const stripped = text.replace(/\$\$[\s\S]*?\$\$/g, " ").replace(/\$[^$\n]*\$/g, " ");
  const m = stripped.match(/[\p{L}\p{N}]+/gu);
  return m ? m.length : 0;
}

/**
 * Valida y normaliza enlaces externos para bloquear esquemas peligrosos como `javascript:`, `data:` o `vbscript:`.
 */
export function sanitizeExternalUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === "https:" ||
      parsed.protocol === "http:" ||
      parsed.protocol === "mailto:"
    ) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

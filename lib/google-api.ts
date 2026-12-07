/**
 * Cliente ligero REST para Google Calendar v3 y Gmail v1 (solo servidor).
 */
import "server-only";
import type {
  CalendarEventInput,
  CalendarEventItem,
  EmailMessageItem,
  MailFilter,
  SendEmailInput,
} from "./types";

const CALENDAR_BASE = "https://www.googleapis.com/calendar/v3";
const GMAIL_BASE = "https://gmail.googleapis.com/gmail/v1";

export const GOOGLE_COLOR_MAP: Record<string, string> = {
  "1": "#5e5ce6", // Lavanda -> sys-indigo
  "2": "#30d158", // Salvia -> sys-green
  "3": "#bf5af2", // Uva -> sys-purple
  "4": "#ff375f", // Flamenco -> sys-pink
  "5": "#ffd60a", // Plátano -> sys-yellow
  "6": "#ff9f0a", // Mandarina -> sys-orange
  "7": "#40c8e0", // Pavo real -> sys-teal
  "8": "#8e8e93", // Grafito
  "9": "#0a84ff", // Arándano -> accent
  "10": "#30d158", // Albahaca -> sys-green
  "11": "#ff453a", // Tomate -> sys-red
};

interface GoogleCalendarRawEvent {
  id?: string;
  summary?: string;
  description?: string;
  location?: string;
  colorId?: string;
  status?: string;
  htmlLink?: string;
  hangoutLink?: string;
  conferenceData?: {
    entryPoints?: Array<{ entryPointType?: string; uri?: string }>;
  };
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
}

function extractMeetLink(ev: GoogleCalendarRawEvent): string | undefined {
  if (ev.hangoutLink) return ev.hangoutLink;
  const videoEntry = ev.conferenceData?.entryPoints?.find(
    (e) => e.entryPointType === "video" && e.uri,
  );
  if (videoEntry?.uri) return videoEntry.uri;

  const combined = `${ev.location ?? ""} ${ev.description ?? ""}`;
  const match = combined.match(
    /https:\/\/(?:meet\.google\.com\/[a-z-]+|[\w.-]*zoom\.us\/j\/\d+[^\s]*|teams\.microsoft\.com\/l\/meetup-join\/[^\s]+)/i,
  );
  return match?.[0];
}

function mapRawCalendarEvent(ev: GoogleCalendarRawEvent): CalendarEventItem {
  const allDay = Boolean(ev.start?.date && !ev.start?.dateTime);
  const start = ev.start?.dateTime ?? ev.start?.date ?? new Date().toISOString();
  const end = ev.end?.dateTime ?? ev.end?.date ?? start;
  const color = (ev.colorId && GOOGLE_COLOR_MAP[ev.colorId]) || "#0a84ff";

  return {
    id: ev.id || Math.random().toString(36).slice(2),
    title: ev.summary?.trim() || "(Sin título)",
    description: ev.description?.trim() || "",
    location: ev.location?.trim() || "",
    start,
    end,
    allDay,
    color,
    colorId: ev.colorId,
    meetLink: extractMeetLink(ev),
    htmlLink: ev.htmlLink,
    status: ev.status,
  };
}

export async function listCalendarEvents(
  accessToken: string,
  opts: { timeMin: string; timeMax: string; maxResults?: number },
): Promise<CalendarEventItem[]> {
  const url = new URL(`${CALENDAR_BASE}/calendars/primary/events`);
  url.searchParams.set("singleEvents", "true");
  url.searchParams.set("orderBy", "startTime");
  url.searchParams.set("timeMin", opts.timeMin);
  url.searchParams.set("timeMax", opts.timeMax);
  url.searchParams.set("maxResults", String(opts.maxResults ?? 100));

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Calendar API (${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await res.json()) as { items?: GoogleCalendarRawEvent[] };
  return (data.items ?? []).filter((i) => i.status !== "cancelled").map(mapRawCalendarEvent);
}

function addMinutesToTime(dateStr: string, timeStr: string, minutesToAdd: number): string {
  const [h, m] = timeStr.split(":").map(Number);
  const base = new Date(`${dateStr}T${String(h || 0).padStart(2, "0")}:${String(m || 0).padStart(2, "0")}:00`);
  base.setMinutes(base.getMinutes() + minutesToAdd);
  const y = base.getFullYear();
  const mo = String(base.getMonth() + 1).padStart(2, "0");
  const d = String(base.getDate()).padStart(2, "0");
  const hh = String(base.getHours()).padStart(2, "0");
  const mm = String(base.getMinutes()).padStart(2, "0");
  return `${y}-${mo}-${d}T${hh}:${mm}:00`;
}

function nextDayString(dateStr: string): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export async function createCalendarEvent(
  accessToken: string,
  input: CalendarEventInput,
  timeZone = "Europe/Madrid",
): Promise<CalendarEventItem> {
  const payload: Record<string, unknown> = {
    summary: input.title.trim(),
    location: input.location?.trim() || undefined,
    description: input.description?.trim() || undefined,
    colorId: input.colorId || undefined,
  };

  if (input.allDay) {
    payload.start = { date: input.date };
    payload.end = { date: nextDayString(input.date) };
  } else {
    const startTime = input.startTime || "09:00";
    const startLocal = `${input.date}T${startTime}:00`;
    const endLocal =
      input.endTime && input.endTime > startTime
        ? `${input.date}T${input.endTime}:00`
        : addMinutesToTime(input.date, startTime, 60);
    payload.start = { dateTime: startLocal, timeZone };
    payload.end = { dateTime: endLocal, timeZone };
  }

  const res = await fetch(`${CALENDAR_BASE}/calendars/primary/events`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`No se pudo crear el evento (${res.status}): ${errText.slice(0, 200)}`);
  }

  const raw = (await res.json()) as GoogleCalendarRawEvent;
  return mapRawCalendarEvent(raw);
}

export async function updateCalendarEvent(
  accessToken: string,
  eventId: string,
  patch: Partial<CalendarEventInput>,
  timeZone = "Europe/Madrid",
): Promise<CalendarEventItem> {
  const payload: Record<string, unknown> = {};
  if (patch.title !== undefined) payload.summary = patch.title.trim();
  if (patch.location !== undefined) payload.location = patch.location.trim();
  if (patch.description !== undefined) payload.description = patch.description.trim();
  if (patch.colorId !== undefined) payload.colorId = patch.colorId;

  if (patch.date) {
    if (patch.allDay) {
      payload.start = { date: patch.date };
      payload.end = { date: nextDayString(patch.date) };
    } else {
      const startTime = patch.startTime || "09:00";
      const startLocal = `${patch.date}T${startTime}:00`;
      const endLocal =
        patch.endTime && patch.endTime > startTime
          ? `${patch.date}T${patch.endTime}:00`
          : addMinutesToTime(patch.date, startTime, 60);
      payload.start = { dateTime: startLocal, timeZone };
      payload.end = { dateTime: endLocal, timeZone };
    }
  }

  const res = await fetch(
    `${CALENDAR_BASE}/calendars/primary/events/${encodeURIComponent(eventId)}`,
    {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    },
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`No se pudo actualizar el evento (${res.status}): ${errText.slice(0, 200)}`);
  }

  const raw = (await res.json()) as GoogleCalendarRawEvent;
  return mapRawCalendarEvent(raw);
}

export async function deleteCalendarEvent(accessToken: string, eventId: string): Promise<void> {
  const res = await fetch(
    `${CALENDAR_BASE}/calendars/primary/events/${encodeURIComponent(eventId)}`,
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );
  if (!res.ok && res.status !== 204 && res.status !== 410) {
    throw new Error(`No se pudo eliminar el evento (${res.status}).`);
  }
}

// -----------------------------------------------------------------------------
// Gmail API v1
// -----------------------------------------------------------------------------

export async function getGmailProfile(accessToken: string): Promise<string | null> {
  const res = await fetch(`${GMAIL_BASE}/users/me/profile`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { emailAddress?: string };
  return data.emailAddress ?? null;
}

export async function getGmailUnreadCount(accessToken: string): Promise<number> {
  const res = await fetch(`${GMAIL_BASE}/users/me/labels/INBOX`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });
  if (!res.ok) return 0;
  const data = (await res.json()) as { messagesUnread?: number };
  return typeof data.messagesUnread === "number" ? data.messagesUnread : 0;
}

interface GmailMessagePart {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailMessagePart[];
}

interface GmailRawMessage {
  id?: string;
  threadId?: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: GmailMessagePart & {
    headers?: Array<{ name?: string; value?: string }>;
  };
}

function decodeBase64Url(input: string): string {
  try {
    const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
    return Buffer.from(normalized, "base64").toString("utf8");
  } catch {
    return "";
  }
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function htmlToCleanText(html: string): string {
  const stripped = html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<head[\s\S]*?<\/head>/gi, " ")
    .replace(/<(?:br|\/p|\/div|\/li|\/tr|\/h[1-6])\b[^>]*>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, " ");

  return decodeHtmlEntities(stripped)
    .replace(/\r/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function extractBodyText(payload?: GmailMessagePart): string {
  if (!payload) return "";

  const plainChunks: string[] = [];
  const htmlChunks: string[] = [];

  const walk = (part: GmailMessagePart) => {
    const mime = (part.mimeType || "").toLowerCase();
    if (part.body?.data) {
      const decoded = decodeBase64Url(part.body.data);
      if (mime === "text/plain") plainChunks.push(decoded);
      else if (mime === "text/html") htmlChunks.push(decoded);
    }
    if (Array.isArray(part.parts)) {
      for (const child of part.parts) walk(child);
    }
  };

  walk(payload);

  if (plainChunks.length > 0) {
    return plainChunks
      .join("\n")
      .replace(/\r/g, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
      .slice(0, 12_000);
  }
  if (htmlChunks.length > 0) {
    return htmlToCleanText(htmlChunks.join("\n")).slice(0, 12_000);
  }
  return "";
}

function parseFromHeader(fromRaw: string): { fromName: string; fromEmail: string } {
  const match = fromRaw.match(/^\s*"?([^"<]+?)"?\s*<([^>]+)>\s*$/);
  if (match) {
    return { fromName: match[1].trim(), fromEmail: match[2].trim() };
  }
  const emailOnly = fromRaw.replace(/[<>]/g, "").trim();
  return { fromName: emailOnly || "Remitente desconocido", fromEmail: emailOnly };
}

function mapRawGmailMessage(raw: GmailRawMessage): EmailMessageItem {
  const headers = raw.payload?.headers ?? [];
  const getHeader = (name: string) =>
    headers.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? "";

  const { fromName, fromEmail } = parseFromHeader(getHeader("From"));
  const subject = getHeader("Subject").trim() || "(Sin asunto)";
  const to = getHeader("To").trim();
  const labels = raw.labelIds ?? [];
  const internalMs = raw.internalDate ? Number(raw.internalDate) : Date.now();
  const date = Number.isFinite(internalMs) ? new Date(internalMs).toISOString() : new Date().toISOString();
  const snippet = decodeHtmlEntities(raw.snippet ?? "").trim();
  const bodyText = extractBodyText(raw.payload) || snippet;
  const id = raw.id || "";
  const threadId = raw.threadId || id;

  return {
    id,
    threadId,
    fromName,
    fromEmail,
    to,
    subject,
    snippet,
    bodyText,
    date,
    unread: labels.includes("UNREAD"),
    important: labels.includes("IMPORTANT") || labels.includes("CATEGORY_PERSONAL"),
    starred: labels.includes("STARRED"),
    labels,
    gmailUrl: `https://mail.google.com/mail/u/0/#inbox/${encodeURIComponent(threadId)}`,
  };
}

export async function listGmailMessages(
  accessToken: string,
  opts: { filter: MailFilter; query?: string; maxResults?: number },
): Promise<EmailMessageItem[]> {
  const qParts = ["in:inbox"];
  if (opts.filter === "unread") {
    qParts.push("is:unread");
  } else if (opts.filter === "priority") {
    qParts.push("(is:important OR is:starred OR category:primary)");
  }
  if (opts.query?.trim()) {
    qParts.push(opts.query.trim());
  }

  const listUrl = new URL(`${GMAIL_BASE}/users/me/messages`);
  listUrl.searchParams.set("q", qParts.join(" "));
  listUrl.searchParams.set("maxResults", String(opts.maxResults ?? 20));

  const listRes = await fetch(listUrl.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });

  if (!listRes.ok) {
    const errText = await listRes.text().catch(() => "");
    throw new Error(`Gmail API (${listRes.status}): ${errText.slice(0, 200)}`);
  }

  const listJson = (await listRes.json()) as { messages?: Array<{ id?: string }> };
  const ids = (listJson.messages ?? []).map((m) => m.id).filter((id): id is string => Boolean(id));
  if (ids.length === 0) return [];

  const settled = await Promise.allSettled(
    ids.map(async (id) => {
      const msgRes = await fetch(
        `${GMAIL_BASE}/users/me/messages/${encodeURIComponent(id)}?format=full`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
          cache: "no-store",
        },
      );
      if (!msgRes.ok) throw new Error(`Msg ${id}: ${msgRes.status}`);
      return (await msgRes.json()) as GmailRawMessage;
    }),
  );

  return settled
    .filter((r): r is PromiseFulfilledResult<GmailRawMessage> => r.status === "fulfilled")
    .map((r) => mapRawGmailMessage(r.value));
}

export async function modifyGmailMessage(
  accessToken: string,
  messageId: string,
  action: "mark_read" | "mark_unread" | "archive",
): Promise<void> {
  const body =
    action === "mark_read"
      ? { removeLabelIds: ["UNREAD"] }
      : action === "mark_unread"
        ? { addLabelIds: ["UNREAD"] }
        : { removeLabelIds: ["INBOX"] };

  const res = await fetch(
    `${GMAIL_BASE}/users/me/messages/${encodeURIComponent(messageId)}/modify`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    },
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`No se pudo actualizar el correo (${res.status}): ${errText.slice(0, 160)}`);
  }
}

export async function trashGmailMessage(accessToken: string, messageId: string): Promise<void> {
  const res = await fetch(
    `${GMAIL_BASE}/users/me/messages/${encodeURIComponent(messageId)}/trash`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`No se pudo eliminar el correo (${res.status}): ${errText.slice(0, 160)}`);
  }
}

function encodeRfc2047(text: string): string {
  const clean = text.replace(/[\r\n]+/g, " ").trim();
  if (/^[\x20-\x7e]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, "utf8").toString("base64")}?=`;
}

export async function sendGmailMessage(
  accessToken: string,
  input: SendEmailInput,
): Promise<{ id: string; threadId?: string }> {
  const safeTo = input.to.replace(/[\r\n]+/g, " ").trim();
  const safeSubject = encodeRfc2047(input.subject || "(Sin asunto)");
  const bodyB64 = Buffer.from(input.body.replace(/\r?\n/g, "\r\n"), "utf8").toString("base64");

  const headers = [
    `To: ${safeTo}`,
    `Subject: ${safeSubject}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
  ];
  const rawMessage = `${headers.join("\r\n")}\r\n\r\n${bodyB64}`;
  const raw = Buffer.from(rawMessage, "utf8").toString("base64url");

  const payload: { raw: string; threadId?: string } = { raw };
  if (input.threadId?.trim()) {
    payload.threadId = input.threadId.trim();
  }

  const res = await fetch(`${GMAIL_BASE}/users/me/messages/send`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`No se pudo enviar el correo (${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await res.json()) as { id?: string; threadId?: string };
  return { id: data.id || "", threadId: data.threadId };
}

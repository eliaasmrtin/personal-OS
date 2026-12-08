/**
 * Cliente ligero REST para Google Calendar v3 y Gmail v1 (solo servidor).
 */
import "server-only";
import type {
  CalendarEventInput,
  CalendarEventItem,
  ChatAttachmentKind,
  DriveFilterMode,
  EmailMessageItem,
  GoogleDriveItem,
  GoogleDriveListResponse,
  MailFilter,
  SendEmailInput,
} from "./types";

const CALENDAR_BASE = "https://www.googleapis.com/calendar/v3";
const GMAIL_BASE = "https://gmail.googleapis.com/gmail/v1";
const DRIVE_BASE = "https://www.googleapis.com/drive/v3";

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

// -----------------------------------------------------------------------------
// Google Drive API v3
// -----------------------------------------------------------------------------

const DRIVE_FOLDER_MIME = "application/vnd.google-apps.folder";
const DRIVE_SHORTCUT_MIME = "application/vnd.google-apps.shortcut";
const DRIVE_DOC_MIME = "application/vnd.google-apps.document";
const DRIVE_SHEET_MIME = "application/vnd.google-apps.spreadsheet";
const DRIVE_SLIDES_MIME = "application/vnd.google-apps.presentation";
const DRIVE_DRAWING_MIME = "application/vnd.google-apps.drawing";
const DRIVE_MAX_BYTES = 25 * 1024 * 1024;

export type GoogleDriveErrorCode =
  | "auth_required"
  | "insufficient_scope"
  | "api_disabled"
  | "not_found"
  | "too_large"
  | "unsupported"
  | "api_error";

export class GoogleDriveApiError extends Error {
  status: number;
  code: GoogleDriveErrorCode;

  constructor(message: string, status: number, code: GoogleDriveErrorCode) {
    super(message);
    this.name = "GoogleDriveApiError";
    this.status = status;
    this.code = code;
  }
}

export function isValidDriveFileId(fileId: string): boolean {
  return /^[a-zA-Z0-9_-]{1,128}$/.test(fileId);
}

interface GoogleDriveRawFile {
  id?: string;
  name?: string;
  mimeType?: string;
  size?: string;
  modifiedTime?: string;
  iconLink?: string;
  thumbnailLink?: string;
  webViewLink?: string;
  shortcutDetails?: {
    targetId?: string;
    targetMimeType?: string;
  };
}

const DRIVE_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
  "image/heic",
  "image/heif",
  "image/bmp",
  "image/avif",
]);

const DRIVE_TEXT_MIMES = new Set([
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/msword",
  "application/rtf",
  "text/rtf",
  "text/plain",
  "text/markdown",
  "text/csv",
  "text/tab-separated-values",
  "text/html",
  "text/xml",
  "application/json",
  "application/xml",
  "application/x-yaml",
  "text/yaml",
]);

const DRIVE_IMAGE_EXTS: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".bmp": "image/bmp",
  ".avif": "image/avif",
};

const DRIVE_TEXT_EXTS: Record<string, string> = {
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".doc": "application/msword",
  ".rtf": "application/rtf",
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".csv": "text/csv",
  ".tsv": "text/tab-separated-values",
  ".json": "application/json",
  ".html": "text/html",
  ".htm": "text/html",
  ".xml": "text/xml",
  ".yaml": "text/yaml",
  ".yml": "text/yaml",
  ".log": "text/plain",
  ".sql": "text/plain",
  ".py": "text/plain",
  ".js": "text/plain",
  ".ts": "text/plain",
  ".tsx": "text/plain",
  ".jsx": "text/plain",
  ".css": "text/plain",
  ".tex": "text/plain",
};

function getExtLower(name: string): string {
  const match = name.toLowerCase().match(/(\.[a-z0-9]{1,10})$/);
  return match ? match[1] : "";
}

function classifyDriveMime(
  name: string,
  mimeType: string,
): {
  isFolder: boolean;
  isGoogleDoc: boolean;
  supported: boolean;
  attachmentKind: ChatAttachmentKind | null;
  normalizedMime: string;
} {
  const mime = (mimeType || "").toLowerCase();
  const ext = getExtLower(name);

  if (mime === DRIVE_FOLDER_MIME) {
    return {
      isFolder: true,
      isGoogleDoc: false,
      supported: false,
      attachmentKind: null,
      normalizedMime: mime,
    };
  }

  if (
    mime === DRIVE_DOC_MIME ||
    mime === DRIVE_SHEET_MIME ||
    mime === DRIVE_SLIDES_MIME ||
    mime === DRIVE_DRAWING_MIME
  ) {
    const attachmentKind: ChatAttachmentKind =
      mime === DRIVE_SLIDES_MIME
        ? "pdf"
        : mime === DRIVE_DRAWING_MIME
          ? "image"
          : "text";
    return {
      isFolder: false,
      isGoogleDoc: true,
      supported: true,
      attachmentKind,
      normalizedMime: mime,
    };
  }

  if (mime.startsWith("application/vnd.google-apps.")) {
    return {
      isFolder: false,
      isGoogleDoc: true,
      supported: false,
      attachmentKind: null,
      normalizedMime: mime,
    };
  }

  if (DRIVE_IMAGE_MIMES.has(mime)) {
    return {
      isFolder: false,
      isGoogleDoc: false,
      supported: true,
      attachmentKind: "image",
      normalizedMime: mime === "image/jpg" ? "image/jpeg" : mime,
    };
  }
  if (DRIVE_IMAGE_EXTS[ext] && (!mime || mime === "application/octet-stream")) {
    return {
      isFolder: false,
      isGoogleDoc: false,
      supported: true,
      attachmentKind: "image",
      normalizedMime: DRIVE_IMAGE_EXTS[ext],
    };
  }

  if (mime === "application/pdf" || (ext === ".pdf" && (!mime || mime === "application/octet-stream"))) {
    return {
      isFolder: false,
      isGoogleDoc: false,
      supported: true,
      attachmentKind: "pdf",
      normalizedMime: "application/pdf",
    };
  }

  if (mime.startsWith("text/") || DRIVE_TEXT_MIMES.has(mime)) {
    return {
      isFolder: false,
      isGoogleDoc: false,
      supported: true,
      attachmentKind: "text",
      normalizedMime: mime,
    };
  }
  if (DRIVE_TEXT_EXTS[ext]) {
    return {
      isFolder: false,
      isGoogleDoc: false,
      supported: true,
      attachmentKind: "text",
      normalizedMime: DRIVE_TEXT_EXTS[ext],
    };
  }

  return {
    isFolder: false,
    isGoogleDoc: false,
    supported: false,
    attachmentKind: null,
    normalizedMime: mime || "application/octet-stream",
  };
}

async function parseDriveError(res: Response): Promise<GoogleDriveApiError> {
  const rawText = await res.text().catch(() => "");
  let reason = "";
  let message = rawText.slice(0, 240);
  try {
    const parsed = JSON.parse(rawText) as {
      error?: {
        message?: string;
        errors?: Array<{ reason?: string; message?: string }>;
      };
    };
    if (parsed.error?.message) message = parsed.error.message;
    if (parsed.error?.errors?.[0]?.reason) reason = parsed.error.errors[0].reason;
  } catch {
    // keep raw message slice
  }

  if (res.status === 401) {
    return new GoogleDriveApiError(
      "Tu sesión de Google expiró. Vuelve a conectarla para usar Drive.",
      401,
      "auth_required",
    );
  }
  if (res.status === 403) {
    if (
      reason === "insufficientPermissions" ||
      reason === "ACCESS_TOKEN_SCOPE_INSUFFICIENT" ||
      /insufficient|scope/i.test(message)
    ) {
      return new GoogleDriveApiError(
        "Faltan permisos de Google Drive en tu sesión. Reautoriza tu cuenta de Google.",
        403,
        "insufficient_scope",
      );
    }
    if (
      reason === "accessNotConfigured" ||
      /has not been used in project|is disabled/i.test(message)
    ) {
      return new GoogleDriveApiError(
        "Google Drive API no está habilitada en tu proyecto de Google Cloud Console.",
        403,
        "api_disabled",
      );
    }
  }
  if (res.status === 404) {
    return new GoogleDriveApiError("No se encontró el archivo en Google Drive.", 404, "not_found");
  }

  return new GoogleDriveApiError(
    `Google Drive API (${res.status}): ${message || res.statusText}`,
    res.status >= 400 ? res.status : 500,
    "api_error",
  );
}

function mapRawDriveItem(raw: GoogleDriveRawFile): GoogleDriveItem {
  const name = raw.name?.trim() || "(Sin nombre)";
  const rawMime = raw.mimeType || "application/octet-stream";
  const isShortcut = rawMime === DRIVE_SHORTCUT_MIME && Boolean(raw.shortcutDetails?.targetId);
  const effectiveMime = isShortcut
    ? raw.shortcutDetails?.targetMimeType || rawMime
    : rawMime;

  const classified = classifyDriveMime(name, effectiveMime);
  const parsedSize = raw.size ? Number(raw.size) : null;

  return {
    id: raw.id || "",
    name,
    mimeType: effectiveMime,
    isFolder: classified.isFolder,
    isGoogleDoc: classified.isGoogleDoc,
    supported: classified.supported,
    attachmentKind: classified.attachmentKind,
    size: parsedSize !== null && Number.isFinite(parsedSize) ? parsedSize : null,
    modifiedTime: raw.modifiedTime ?? null,
    hasThumbnail: Boolean(raw.thumbnailLink),
    iconLink: raw.iconLink,
    webViewLink: raw.webViewLink,
    targetId: isShortcut ? raw.shortcutDetails?.targetId : undefined,
    targetMimeType: isShortcut ? raw.shortcutDetails?.targetMimeType : undefined,
  };
}

function escapeDriveQueryLiteral(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

const DRIVE_DOCS_QUERY_FILTER =
  "(mimeType = 'application/pdf' or mimeType = 'application/vnd.google-apps.document' or mimeType = 'application/vnd.google-apps.spreadsheet' or mimeType = 'application/vnd.google-apps.presentation' or mimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' or mimeType = 'application/msword' or mimeType = 'application/rtf' or mimeType contains 'text/' or mimeType = 'application/json')";

export async function listGoogleDriveFiles(
  accessToken: string,
  opts: {
    mode: DriveFilterMode;
    folderId?: string;
    query?: string;
    pageToken?: string;
    pageSize?: number;
  },
): Promise<GoogleDriveListResponse> {
  const qParts = ["trashed = false"];
  const search = opts.query?.trim() || "";
  let orderBy = "modifiedTime desc";

  if (search) {
    qParts.push(`name contains '${escapeDriveQueryLiteral(search)}'`);
    if (opts.mode === "photos") {
      qParts.push("mimeType contains 'image/'");
    } else if (opts.mode === "docs") {
      qParts.push(DRIVE_DOCS_QUERY_FILTER);
    }
  } else if (opts.mode === "photos") {
    qParts.push("mimeType contains 'image/'");
  } else if (opts.mode === "docs") {
    qParts.push(DRIVE_DOCS_QUERY_FILTER);
  } else if (opts.mode === "recent") {
    qParts.push(`mimeType != '${DRIVE_FOLDER_MIME}'`);
  } else if (opts.mode === "shared") {
    if (opts.folderId && opts.folderId !== "root") {
      if (!isValidDriveFileId(opts.folderId)) {
        throw new GoogleDriveApiError("ID de carpeta inválido.", 400, "api_error");
      }
      qParts.push(`'${escapeDriveQueryLiteral(opts.folderId)}' in parents`);
    } else {
      qParts.push("sharedWithMe = true");
    }
    orderBy = "folder,modifiedTime desc";
  } else {
    const parentId = opts.folderId?.trim() || "root";
    if (!isValidDriveFileId(parentId)) {
      throw new GoogleDriveApiError("ID de carpeta inválido.", 400, "api_error");
    }
    qParts.push(`'${escapeDriveQueryLiteral(parentId)}' in parents`);
    orderBy = "folder,modifiedTime desc";
  }

  const url = new URL(`${DRIVE_BASE}/files`);
  url.searchParams.set("q", qParts.join(" and "));
  url.searchParams.set(
    "fields",
    "nextPageToken,files(id,name,mimeType,size,modifiedTime,iconLink,thumbnailLink,webViewLink,shortcutDetails(targetId,targetMimeType))",
  );
  url.searchParams.set("orderBy", orderBy);
  url.searchParams.set("pageSize", String(Math.min(60, Math.max(10, opts.pageSize ?? 40))));
  url.searchParams.set("supportsAllDrives", "true");
  url.searchParams.set("includeItemsFromAllDrives", "true");
  if (opts.pageToken?.trim()) {
    url.searchParams.set("pageToken", opts.pageToken.trim());
  }

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });

  if (!res.ok) {
    throw await parseDriveError(res);
  }

  const data = (await res.json()) as {
    files?: GoogleDriveRawFile[];
    nextPageToken?: string;
  };

  return {
    items: (data.files ?? []).filter((f) => Boolean(f.id)).map(mapRawDriveItem),
    nextPageToken: data.nextPageToken ?? null,
  };
}

async function fetchRawDriveMetadata(
  accessToken: string,
  fileId: string,
  hops = 0,
): Promise<GoogleDriveRawFile> {
  if (!isValidDriveFileId(fileId)) {
    throw new GoogleDriveApiError("Identificador de archivo de Drive inválido.", 400, "api_error");
  }

  const url = new URL(`${DRIVE_BASE}/files/${encodeURIComponent(fileId)}`);
  url.searchParams.set(
    "fields",
    "id,name,mimeType,size,modifiedTime,iconLink,thumbnailLink,webViewLink,shortcutDetails(targetId,targetMimeType)",
  );
  url.searchParams.set("supportsAllDrives", "true");

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });

  if (!res.ok) {
    throw await parseDriveError(res);
  }

  const raw = (await res.json()) as GoogleDriveRawFile;
  if (
    raw.mimeType === DRIVE_SHORTCUT_MIME &&
    raw.shortcutDetails?.targetId &&
    hops < 1
  ) {
    const target = await fetchRawDriveMetadata(accessToken, raw.shortcutDetails.targetId, hops + 1);
    return {
      ...target,
      name: target.name || raw.name,
      webViewLink: target.webViewLink || raw.webViewLink,
    };
  }

  return raw;
}

export async function getGoogleDriveFileMeta(
  accessToken: string,
  fileId: string,
): Promise<GoogleDriveItem> {
  const raw = await fetchRawDriveMetadata(accessToken, fileId);
  return mapRawDriveItem(raw);
}

async function readResponseWithByteLimit(res: Response, maxBytes: number): Promise<Buffer> {
  const contentLenHeader = res.headers.get("content-length");
  if (contentLenHeader) {
    const declared = Number(contentLenHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new GoogleDriveApiError(
        `El archivo supera el límite máximo permitido (${Math.round(maxBytes / (1024 * 1024))} MB).`,
        413,
        "too_large",
      );
    }
  }

  if (!res.body) {
    const ab = await res.arrayBuffer();
    if (ab.byteLength > maxBytes) {
      throw new GoogleDriveApiError(
        `El archivo supera el límite máximo permitido (${Math.round(maxBytes / (1024 * 1024))} MB).`,
        413,
        "too_large",
      );
    }
    return Buffer.from(ab);
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new GoogleDriveApiError(
            `El archivo supera el límite máximo permitido (${Math.round(maxBytes / (1024 * 1024))} MB).`,
            413,
            "too_large",
          );
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks, total);
}

function ensureFileExtension(name: string, ext: string): string {
  const clean = name.trim() || "archivo";
  if (clean.toLowerCase().endsWith(ext.toLowerCase())) return clean;
  return `${clean}${ext}`;
}

export async function downloadOrExportDriveFile(
  accessToken: string,
  fileId: string,
  opts?: {
    maxBytes?: number;
    preferPlainTextForGoogleDoc?: boolean;
  },
): Promise<{
  resolvedId: string;
  name: string;
  mimeType: string;
  kind: ChatAttachmentKind;
  size: number;
  buffer: Buffer;
  webViewLink?: string;
}> {
  const maxBytes = Math.min(DRIVE_MAX_BYTES, Math.max(1024, opts?.maxBytes ?? DRIVE_MAX_BYTES));
  const raw = await fetchRawDriveMetadata(accessToken, fileId);
  const resolvedId = raw.id || fileId;
  const rawName = raw.name?.trim() || "archivo";
  const rawMime = raw.mimeType || "application/octet-stream";
  const classified = classifyDriveMime(rawName, rawMime);

  if (classified.isFolder || !classified.supported || !classified.attachmentKind) {
    throw new GoogleDriveApiError(
      `El archivo "${rawName}" no es un formato compatible para adjuntar al chat.`,
      400,
      "unsupported",
    );
  }

  const declaredSize = raw.size ? Number(raw.size) : null;
  if (declaredSize !== null && Number.isFinite(declaredSize) && declaredSize > maxBytes) {
    throw new GoogleDriveApiError(
      `"${rawName}" supera el límite de ${Math.round(maxBytes / (1024 * 1024))} MB.`,
      413,
      "too_large",
    );
  }

  if (classified.isGoogleDoc) {
    const exportTargets: Array<{ mime: string; ext: string; kind: ChatAttachmentKind }> =
      rawMime === DRIVE_DOC_MIME
        ? opts?.preferPlainTextForGoogleDoc
          ? [
              { mime: "text/markdown", ext: ".md", kind: "text" },
              { mime: "text/plain", ext: ".txt", kind: "text" },
            ]
          : [
              { mime: "text/markdown", ext: ".md", kind: "text" },
              {
                mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                ext: ".docx",
                kind: "text",
              },
              { mime: "text/plain", ext: ".txt", kind: "text" },
            ]
        : rawMime === DRIVE_SHEET_MIME
          ? [
              { mime: "text/csv", ext: ".csv", kind: "text" },
              { mime: "application/pdf", ext: ".pdf", kind: "pdf" },
            ]
          : rawMime === DRIVE_SLIDES_MIME
            ? [
                { mime: "application/pdf", ext: ".pdf", kind: "pdf" },
                { mime: "text/plain", ext: ".txt", kind: "text" },
              ]
            : [{ mime: "image/png", ext: ".png", kind: "image" }];

    let lastErr: GoogleDriveApiError | null = null;
    for (const target of exportTargets) {
      const exportUrl = new URL(`${DRIVE_BASE}/files/${encodeURIComponent(resolvedId)}/export`);
      exportUrl.searchParams.set("mimeType", target.mime);
      const res = await fetch(exportUrl.toString(), {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: "no-store",
      });
      if (res.ok) {
        const buffer = await readResponseWithByteLimit(res, maxBytes);
        return {
          resolvedId,
          name: ensureFileExtension(rawName, target.ext),
          mimeType: target.mime,
          kind: target.kind,
          size: buffer.byteLength,
          buffer,
          webViewLink: raw.webViewLink,
        };
      }
      lastErr = await parseDriveError(res);
      if (lastErr.code === "auth_required" || lastErr.code === "insufficient_scope" || lastErr.code === "api_disabled") {
        throw lastErr;
      }
    }
    throw lastErr ?? new GoogleDriveApiError("No se pudo exportar el documento de Drive.", 400, "api_error");
  }

  const mediaUrl = new URL(`${DRIVE_BASE}/files/${encodeURIComponent(resolvedId)}`);
  mediaUrl.searchParams.set("alt", "media");
  mediaUrl.searchParams.set("supportsAllDrives", "true");

  const res = await fetch(mediaUrl.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });

  if (!res.ok) {
    throw await parseDriveError(res);
  }

  const buffer = await readResponseWithByteLimit(res, maxBytes);
  return {
    resolvedId,
    name: rawName,
    mimeType: classified.normalizedMime,
    kind: classified.attachmentKind,
    size: buffer.byteLength,
    buffer,
    webViewLink: raw.webViewLink,
  };
}

function isAllowedGoogleThumbnailUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host.endsWith(".googleusercontent.com") ||
      host === "googleusercontent.com" ||
      host.endsWith(".google.com")
    );
  } catch {
    return false;
  }
}

export async function fetchGoogleDriveThumbnail(
  accessToken: string,
  fileId: string,
  size = 400,
): Promise<{ buffer: Buffer; contentType: string } | null> {
  const raw = await fetchRawDriveMetadata(accessToken, fileId);
  const thumbUrl = raw.thumbnailLink;
  if (!thumbUrl || !isAllowedGoogleThumbnailUrl(thumbUrl)) {
    return null;
  }

  const clamped = Math.min(1600, Math.max(120, Math.round(size)));
  const resized = thumbUrl.replace(/=s\d+(?=$|[?&])/i, `=s${clamped}`);
  const candidates = resized !== thumbUrl ? [resized, thumbUrl] : [thumbUrl];

  for (const url of candidates) {
    for (const withAuth of [true, false]) {
      try {
        const res = await fetch(url, {
          headers: withAuth ? { Authorization: `Bearer ${accessToken}` } : undefined,
          signal: AbortSignal.timeout(6_000),
          cache: "no-store",
        });
        if (!res.ok) continue;
        const contentType = res.headers.get("content-type") || "image/jpeg";
        if (!contentType.startsWith("image/")) continue;
        const buffer = await readResponseWithByteLimit(res, 2 * 1024 * 1024);
        return { buffer, contentType };
      } catch {
        // try next strategy
      }
    }
  }

  return null;
}

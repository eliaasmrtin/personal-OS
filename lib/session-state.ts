import type {
  CalendarViewMode,
  ChatMessage,
  FlashcardPriority,
  MailFilter,
  StudySubTab,
} from "./types";

export const LAST_ROUTE_KEY = "pos:last-route";
export const APP_SESSION_ACTIVE_KEY = "pos:app-session-active";
export const STUDY_STATE_KEY = "pos:study-state";
export const REVIEW_SESSION_KEY = "pos:review-session";
export const AGENDA_STATE_KEY = "pos:agenda-state";
export const CALENDAR_STATE_KEY = "pos:calendar-state";
export const BRIEFING_STATE_KEY = "pos:briefing-state";
export const FINANCE_STATE_KEY = "pos:finance-state";
export const FLASHCARDS_FILTERS_KEY = "pos:flashcards-filters";
export const EXAMS_VIEW_KEY = "pos:exams-view";
export const ACTIVE_CHAT_PREFIX = "pos:active-chat:";
export const CHAT_DRAFT_PREFIX = "pos:chat-draft:";
export const NOTE_DRAFT_PREFIX = "pos:note-draft:";
export const NOTE_SCROLL_PREFIX = "pos:note-scroll:";
export const PDF_VIEW_PREFIX = "pos:pdf-view:";

const ONE_SHOT_QUERY_PARAMS = ["autostart", "google_connected", "google_error", "q"] as const;

export function readStoredState<T>(key: string): T | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function writeStoredState<T>(key: string, value: T): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

export function removeStoredState(key: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

export function sanitizeInternalRoute(rawPath: string): string | null {
  if (typeof rawPath !== "string") return null;
  const trimmed = rawPath.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.startsWith("/\\")) {
    return null;
  }
  try {
    const parsed = new URL(trimmed, "https://local.invalid");
    if (parsed.pathname === "/login" || parsed.pathname.startsWith("/login/")) {
      return null;
    }
    for (const key of ONE_SHOT_QUERY_PARAMS) {
      parsed.searchParams.delete(key);
    }
    const qs = parsed.searchParams.toString();
    return qs ? `${parsed.pathname}?${qs}` : parsed.pathname;
  } catch {
    return null;
  }
}

interface SavedRouteRecord {
  path: string;
  updatedAt: number;
}

export function saveLastRoute(rawPath: string): void {
  const clean = sanitizeInternalRoute(rawPath);
  if (!clean) return;
  writeStoredState<SavedRouteRecord>(LAST_ROUTE_KEY, {
    path: clean,
    updatedAt: Date.now(),
  });
}

export function readLastRoute(): string | null {
  const rec = readStoredState<SavedRouteRecord>(LAST_ROUTE_KEY);
  if (!rec || typeof rec.path !== "string") return null;
  return sanitizeInternalRoute(rec.path);
}

export interface PersistedStudyState {
  subTab?: StudySubTab;
  subjectId?: string | null;
  noteId?: string | null;
  pdfId?: string | null;
  aiPdfId?: string | null;
  leftOpen?: boolean;
  rightOpen?: boolean;
}

export interface PersistedReviewSession {
  source: "study" | "flashcards" | "exams";
  deckTitle: string;
  cardIds: string[];
  completedCount: number;
  totalGoal: number;
  revealed: boolean;
  scratchpadText: string;
  elapsedSec: number;
  sessionStats: {
    reviewed: number;
    again: number;
    hard: number;
    good: number;
    easy: number;
  };
  tutorThreads: Record<string, ChatMessage[]>;
  updatedAt: number;
}

export interface PersistedNoteDraft {
  title: string;
  content: string;
  updatedAt: number;
}

export function resolveInitialNoteDraft(note: {
  id: string;
  title: string;
  content: string;
  updatedAt: string;
}): { title: string; content: string; dirty: boolean } {
  const draft = readStoredState<PersistedNoteDraft>(`${NOTE_DRAFT_PREFIX}${note.id}`);
  const noteUpdatedMs = Date.parse(note.updatedAt || "0") || 0;
  if (
    draft &&
    draft.updatedAt > noteUpdatedMs &&
    (draft.title !== note.title || draft.content !== note.content)
  ) {
    return { title: draft.title, content: draft.content, dirty: true };
  }
  return { title: note.title, content: note.content, dirty: false };
}

export function saveNoteDraft(noteId: string, title: string, content: string): void {
  writeStoredState<PersistedNoteDraft>(`${NOTE_DRAFT_PREFIX}${noteId}`, {
    title,
    content,
    updatedAt: Date.now(),
  });
}

export interface PersistedPdfView {
  page: number;
  scale?: number;
}

export interface PersistedAgendaState {
  section?: "calendar" | "mail";
  mailFilter?: MailFilter;
  mailQuery?: string;
  selectedEmailId?: string | null;
  rightOpen?: boolean;
}

export interface PersistedCalendarState {
  view?: CalendarViewMode;
  selectedDayKey?: string;
}

export interface PersistedBriefingState {
  selectedNewsId?: string | null;
  rightOpen?: boolean;
}

export interface PersistedFinanceState {
  inspectedSymbol?: string;
  rightOpen?: boolean;
}

export interface PersistedFlashcardsFilters {
  subjectFilter?: string;
  stateFilter?: "all" | "due" | "weak" | "new" | "learning" | "review";
  priorityFilter?: "all" | FlashcardPriority;
  tagFilter?: string;
  search?: string;
}

export interface PersistedActiveChat {
  conversationId: string;
  contextId?: string | null;
}

export function readChatDraft(key: string): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(`${CHAT_DRAFT_PREFIX}${key}`) ?? "";
  } catch {
    return "";
  }
}

export function writeChatDraft(key: string, text: string): void {
  if (typeof window === "undefined") return;
  try {
    const fullKey = `${CHAT_DRAFT_PREFIX}${key}`;
    if (!text) {
      window.localStorage.removeItem(fullKey);
    } else {
      window.localStorage.setItem(fullKey, text);
    }
  } catch {
    // ignore
  }
}

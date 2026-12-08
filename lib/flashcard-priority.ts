/**
 * Sistema de prioridades para flashcards por apunte y por tarjeta:
 *   - "exam"        → Modo Examen (95 % retención FSRS, intervalos cortos, máxima urgencia)
 *   - "active"      → Modo Activo (90 % retención FSRS estándar, temario actual)
 *   - "maintenance" → Mantenimiento PAU (82 % retención FSRS, intervalos largos para exámenes pasados)
 *   - "none"        → Sin prioridad (90 % retención FSRS, orden estándar al final)
 */
import { useCallback, useSyncExternalStore } from "react";
import type { Flashcard, FlashcardPriority } from "./types";

export interface FlashcardPriorityMeta {
  id: FlashcardPriority;
  label: string;
  shortLabel: string;
  description: string;
  desiredRetention: number;
  sortWeight: number;
  badgeClass: string;
  dotColor: string;
  activeBtnClass: string;
}

export const FLASHCARD_PRIORITIES: FlashcardPriority[] = [
  "exam",
  "active",
  "maintenance",
  "none",
];

export const FLASHCARD_PRIORITY_META: Record<FlashcardPriority, FlashcardPriorityMeta> = {
  exam: {
    id: "exam",
    label: "Modo Examen",
    shortLabel: "Examen",
    description:
      "Máxima prioridad e intervalos más cortos (95% retención) para exámenes próximos.",
    desiredRetention: 0.95,
    sortWeight: 3,
    badgeClass: "bg-sys-orange/15 border-sys-orange/35 text-sys-orange",
    dotColor: "#ff9f0a",
    activeBtnClass: "bg-sys-orange/18 border-sys-orange/45 text-sys-orange",
  },
  active: {
    id: "active",
    label: "Modo Activo",
    shortLabel: "Activo",
    description: "Temario que estás dando ahora en clase (90% retención FSRS estándar).",
    desiredRetention: 0.9,
    sortWeight: 2,
    badgeClass: "bg-accent/15 border-accent/35 text-accent",
    dotColor: "#0a84ff",
    activeBtnClass: "bg-accent/18 border-accent/45 text-accent",
  },
  maintenance: {
    id: "maintenance",
    label: "Mantenimiento PAU",
    shortLabel: "PAU",
    description:
      "Temas de exámenes ya pasados; intervalos largos (82% retención) para no olvidarlos antes de la PAU.",
    desiredRetention: 0.82,
    sortWeight: 1,
    badgeClass: "bg-sys-purple/15 border-sys-purple/35 text-sys-purple",
    dotColor: "#bf5af2",
    activeBtnClass: "bg-sys-purple/18 border-sys-purple/45 text-sys-purple",
  },
  none: {
    id: "none",
    label: "Sin prioridad",
    shortLabel: "Sin prioridad",
    description: "Prioridad neutra; se repasa después de Examen, Activo y Mantenimiento PAU.",
    desiredRetention: 0.9,
    sortWeight: 0,
    badgeClass: "bg-white/[0.05] border-white/[0.08] text-label-3",
    dotColor: "rgba(235,235,245,0.35)",
    activeBtnClass: "bg-elevated-2 border-white/[0.16] text-label",
  },
};

export const NOTE_PRIORITIES_KEY = "pos:note-flashcard-priorities";
export const CARD_PRIORITIES_KEY = "pos:card-flashcard-priorities";
export const PRIORITIES_EVENT = "pos:flashcard-priorities-change";

const EMPTY_PRIORITY_MAP: Record<string, FlashcardPriority> = {};

function isValidPriority(value: unknown): value is FlashcardPriority {
  return value === "none" || value === "maintenance" || value === "active" || value === "exam";
}

function parsePriorityRecord(raw: string | null): Record<string, FlashcardPriority> {
  if (!raw) return EMPTY_PRIORITY_MAP;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return EMPTY_PRIORITY_MAP;
    const out: Record<string, FlashcardPriority> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (isValidPriority(v)) out[k] = v;
    }
    return out;
  } catch {
    return EMPTY_PRIORITY_MAP;
  }
}

export function loadNotePriorities(): Record<string, FlashcardPriority> {
  if (typeof window === "undefined") return EMPTY_PRIORITY_MAP;
  try {
    return parsePriorityRecord(window.localStorage.getItem(NOTE_PRIORITIES_KEY));
  } catch {
    return EMPTY_PRIORITY_MAP;
  }
}

export function saveNotePriorities(map: Record<string, FlashcardPriority>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(NOTE_PRIORITIES_KEY, JSON.stringify(map));
    window.dispatchEvent(new Event(PRIORITIES_EVENT));
    window.localStorage.setItem("pos:setting-ts:flashcard_priorities", String(Date.now()));
    window.dispatchEvent(
      new CustomEvent("pos:user-setting-dirty", { detail: { key: "flashcard_priorities" } }),
    );
  } catch {
    // ignore storage errors
  }
}

export function loadCardPriorities(): Record<string, FlashcardPriority> {
  if (typeof window === "undefined") return EMPTY_PRIORITY_MAP;
  try {
    return parsePriorityRecord(window.localStorage.getItem(CARD_PRIORITIES_KEY));
  } catch {
    return EMPTY_PRIORITY_MAP;
  }
}

export function saveCardPriorities(map: Record<string, FlashcardPriority>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CARD_PRIORITIES_KEY, JSON.stringify(map));
    window.dispatchEvent(new Event(PRIORITIES_EVENT));
    window.localStorage.setItem("pos:setting-ts:flashcard_priorities", String(Date.now()));
    window.dispatchEvent(
      new CustomEvent("pos:user-setting-dirty", { detail: { key: "flashcard_priorities" } }),
    );
  } catch {
    // ignore storage errors
  }
}

// Caché referencial para useSyncExternalStore
let cachedNoteRaw: string | null | undefined;
let cachedNoteMap: Record<string, FlashcardPriority> = EMPTY_PRIORITY_MAP;
let cachedCardRaw: string | null | undefined;
let cachedCardMap: Record<string, FlashcardPriority> = EMPTY_PRIORITY_MAP;

function subscribePriorities(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(PRIORITIES_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(PRIORITIES_EVENT, cb);
  };
}

function getNotePrioritiesSnapshot(): Record<string, FlashcardPriority> {
  try {
    const raw = window.localStorage.getItem(NOTE_PRIORITIES_KEY);
    if (raw !== cachedNoteRaw) {
      cachedNoteRaw = raw;
      cachedNoteMap = parsePriorityRecord(raw);
    }
    return cachedNoteMap;
  } catch {
    return EMPTY_PRIORITY_MAP;
  }
}

function getCardPrioritiesSnapshot(): Record<string, FlashcardPriority> {
  try {
    const raw = window.localStorage.getItem(CARD_PRIORITIES_KEY);
    if (raw !== cachedCardRaw) {
      cachedCardRaw = raw;
      cachedCardMap = parsePriorityRecord(raw);
    }
    return cachedCardMap;
  } catch {
    return EMPTY_PRIORITY_MAP;
  }
}

function getServerSnapshot(): Record<string, FlashcardPriority> {
  return EMPTY_PRIORITY_MAP;
}

export function useFlashcardPriorities() {
  const notePriorities = useSyncExternalStore(
    subscribePriorities,
    getNotePrioritiesSnapshot,
    getServerSnapshot,
  );
  const cardPriorities = useSyncExternalStore(
    subscribePriorities,
    getCardPrioritiesSnapshot,
    getServerSnapshot,
  );

  const setNotePriority = useCallback((noteId: string, priority: FlashcardPriority) => {
    const current = loadNotePriorities();
    const next = { ...current };
    if (priority === "none") {
      delete next[noteId];
    } else {
      next[noteId] = priority;
    }
    saveNotePriorities(next);
  }, []);

  const removeNotePriority = useCallback((noteId: string) => {
    const current = loadNotePriorities();
    if (!(noteId in current)) return;
    const next = { ...current };
    delete next[noteId];
    saveNotePriorities(next);
  }, []);

  const setCardPriority = useCallback((cardId: string, priority: FlashcardPriority) => {
    const current = loadCardPriorities();
    const next = { ...current, [cardId]: priority };
    saveCardPriorities(next);
  }, []);

  const removeCardPriority = useCallback((cardId: string) => {
    const current = loadCardPriorities();
    if (!(cardId in current)) return;
    const next = { ...current };
    delete next[cardId];
    saveCardPriorities(next);
  }, []);

  return {
    notePriorities,
    cardPriorities,
    setNotePriority,
    removeNotePriority,
    setCardPriority,
    removeCardPriority,
  };
}

export function getEffectiveCardPriority(
  card: Pick<Flashcard, "id" | "noteId" | "priority">,
  notePriorities?: Record<string, FlashcardPriority>,
  cardPriorities?: Record<string, FlashcardPriority>,
): FlashcardPriority {
  if (cardPriorities && card.id in cardPriorities) {
    return cardPriorities[card.id];
  }
  if (card.noteId && notePriorities && card.noteId in notePriorities) {
    return notePriorities[card.noteId];
  }
  if (card.priority && isValidPriority(card.priority)) {
    return card.priority;
  }
  return "none";
}

export function getRetentionForPriority(priority: FlashcardPriority): number {
  return FLASHCARD_PRIORITY_META[priority].desiredRetention;
}

export function sortCardsByPriority(
  cards: Flashcard[],
  notePriorities?: Record<string, FlashcardPriority>,
  cardPriorities?: Record<string, FlashcardPriority>,
): Flashcard[] {
  return [...cards].sort((a, b) => {
    const pa = getEffectiveCardPriority(a, notePriorities, cardPriorities);
    const pb = getEffectiveCardPriority(b, notePriorities, cardPriorities);
    const wa = FLASHCARD_PRIORITY_META[pa].sortWeight;
    const wb = FLASHCARD_PRIORITY_META[pb].sortWeight;
    if (wa !== wb) return wb - wa;

    const aIsNew = a.state === "new" ? 1 : 0;
    const bIsNew = b.state === "new" ? 1 : 0;
    if (aIsNew !== bIsNew) return aIsNew - bIsNew;

    return a.dueAt.localeCompare(b.dueAt);
  });
}

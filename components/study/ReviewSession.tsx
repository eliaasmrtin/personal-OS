"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  Clock,
  ExternalLink,
  Flame,
  Pencil,
  PenLine,
  RotateCcw,
  Sparkles,
  Tag,
  Undo2,
} from "lucide-react";
import {
  FLASHCARD_PRIORITY_META,
  getEffectiveCardPriority,
  getRetentionForPriority,
} from "@/lib/flashcard-priority";
import { previewFSRSRatings } from "@/lib/fsrs";
import { flashcardTypeLabel } from "@/lib/remnote-parser";
import {
  REVIEW_SESSION_KEY,
  removeStoredState,
  writeStoredState,
  type PersistedReviewSession,
} from "@/lib/session-state";
import type { Repository } from "@/lib/storage";
import type {
  ChatMessage,
  Flashcard,
  FlashcardPatch,
  FlashcardPriority,
  FlashcardRating,
  StudyStats,
  Subject,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { FlashcardContent } from "./FlashcardContent";
import { FlashcardModal } from "./FlashcardModal";
import { FlashcardTutor } from "./FlashcardTutor";
import { ImageOcclusionView } from "./ImageOcclusionView";
import { SubjectIcon } from "./subject-catalog";

interface ReviewSessionProps {
  repo: Repository;
  initialQueue: Flashcard[];
  subjects: Subject[];
  deckTitle: string;
  stats: StudyStats;
  notePriorities?: Record<string, FlashcardPriority>;
  cardPriorities?: Record<string, FlashcardPriority>;
  onRate: (
    cardId: string,
    rating: FlashcardRating,
  ) => Promise<{ card: Flashcard; stats: StudyStats }>;
  onUpdateCard: (id: string, patch: FlashcardPatch) => Promise<Flashcard>;
  onOpenNote: (subjectId: string, noteId: string) => void;
  onExit: () => void;
  reviewSource?: "study" | "flashcards" | "exams";
  restoredReview?: PersistedReviewSession | null;
}

const RATING_BUTTONS: {
  rating: FlashcardRating;
  label: string;
  keyHint: string;
  cls: string;
}[] = [
  {
    rating: 1,
    label: "Otra vez",
    keyHint: "1",
    cls: "border-sys-red/30 bg-sys-red/10 hover:bg-sys-red/18 text-sys-red",
  },
  {
    rating: 2,
    label: "Difícil",
    keyHint: "2",
    cls: "border-sys-orange/30 bg-sys-orange/10 hover:bg-sys-orange/18 text-sys-orange",
  },
  {
    rating: 3,
    label: "Bien",
    keyHint: "3",
    cls: "border-sys-green/30 bg-sys-green/10 hover:bg-sys-green/18 text-sys-green",
  },
  {
    rating: 4,
    label: "Fácil",
    keyHint: "4",
    cls: "border-accent/35 bg-accent/12 hover:bg-accent/20 text-accent",
  },
];

interface UndoEntry {
  prevCard: Flashcard;
  prevQueue: Flashcard[];
  prevCompletedCount: number;
  prevSessionStats: {
    reviewed: number;
    again: number;
    hard: number;
    good: number;
    easy: number;
  };
}

const ERROR_TAGS = [
  { tag: "error-concepto", label: "#error-concepto" },
  { tag: "error-calculo", label: "#error-calculo" },
  { tag: "error-memoria", label: "#error-memoria" },
  { tag: "trampa-pau", label: "#trampa-pau" },
] as const;

const SCRATCHPAD_KEY = "pos:review-scratchpad";
const SCRATCHPAD_EVENT = "pos:review-scratchpad-change";

function subscribeScratchpad(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(SCRATCHPAD_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(SCRATCHPAD_EVENT, cb);
  };
}

function getScratchpadSnapshot(): boolean {
  try {
    return window.localStorage.getItem(SCRATCHPAD_KEY) === "1";
  } catch {
    return false;
  }
}

function formatDurationCompact(totalSec: number): string {
  const s = Math.max(0, Math.round(totalSec));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem === 0 ? `${m}m` : `${m}m ${rem}s`;
}

export function ReviewSession({
  repo,
  initialQueue,
  subjects,
  deckTitle,
  stats,
  notePriorities,
  cardPriorities,
  onRate,
  onUpdateCard,
  onOpenNote,
  onExit,
  reviewSource,
  restoredReview,
}: ReviewSessionProps) {
  const [queue, setQueue] = useState<Flashcard[]>(initialQueue);
  const [completedCount, setCompletedCount] = useState(() => restoredReview?.completedCount ?? 0);
  const [totalGoal] = useState(() => restoredReview?.totalGoal ?? initialQueue.length);
  const [revealed, setRevealed] = useState(() => restoredReview?.revealed ?? false);
  const [submitting, setSubmitting] = useState(false);
  const [editingCard, setEditingCard] = useState<Flashcard | null>(null);
  const [scratchpadText, setScratchpadText] = useState(() => restoredReview?.scratchpadText ?? "");
  const scratchpadEnabled = useSyncExternalStore(
    subscribeScratchpad,
    getScratchpadSnapshot,
    () => false,
  );
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);
  const [elapsedSec, setElapsedSec] = useState(() => restoredReview?.elapsedSec ?? 0);
  const initialElapsedRef = useRef(restoredReview?.elapsedSec ?? 0);
  const startedAtRef = useRef<number | null>(null);
  const [sessionStats, setSessionStats] = useState(
    () =>
      restoredReview?.sessionStats ?? {
        reviewed: 0,
        again: 0,
        hard: 0,
        good: 0,
        easy: 0,
      },
  );
  const [liveStats, setLiveStats] = useState<StudyStats>(stats);
  const [tutorThreads, setTutorThreads] = useState<Record<string, ChatMessage[]>>(
    () => restoredReview?.tutorThreads ?? {},
  );
  const [tutorFocusSignal, setTutorFocusSignal] = useState(0);

  const handleExit = useCallback(() => {
    removeStoredState(REVIEW_SESSION_KEY);
    onExit();
  }, [onExit]);

  const handleTutorMessagesChange = useCallback(
    (cardId: string, updater: (prev: ChatMessage[]) => ChatMessage[]) => {
      setTutorThreads((prev) => ({
        ...prev,
        [cardId]: updater(prev[cardId] ?? []),
      }));
    },
    [],
  );

  const currentCard = queue[0] ?? null;

  useEffect(() => {
    if (startedAtRef.current === null) {
      startedAtRef.current = Date.now() - initialElapsedRef.current * 1000;
    }
    if (!currentCard) return;
    const id = window.setInterval(() => {
      if (startedAtRef.current !== null) {
        setElapsedSec(Math.floor((Date.now() - startedAtRef.current) / 1000));
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [currentCard]);

  const buildPersistSnapshot = useCallback((): PersistedReviewSession | null => {
    if (!reviewSource || queue.length === 0) return null;
    const currentElapsed =
      startedAtRef.current !== null
        ? Math.floor((Date.now() - startedAtRef.current) / 1000)
        : elapsedSec;
    return {
      source: reviewSource,
      deckTitle,
      cardIds: queue.map((c) => c.id),
      completedCount,
      totalGoal,
      revealed,
      scratchpadText,
      elapsedSec: currentElapsed,
      sessionStats,
      tutorThreads,
      updatedAt: Date.now(),
    };
  }, [
    reviewSource,
    queue,
    deckTitle,
    completedCount,
    totalGoal,
    revealed,
    scratchpadText,
    elapsedSec,
    sessionStats,
    tutorThreads,
  ]);

  useEffect(() => {
    if (!reviewSource) return;
    if (queue.length === 0) {
      removeStoredState(REVIEW_SESSION_KEY);
      return;
    }
    const snap = buildPersistSnapshot();
    if (snap) writeStoredState(REVIEW_SESSION_KEY, snap);
  }, [reviewSource, queue.length, buildPersistSnapshot]);

  useEffect(() => {
    if (!reviewSource) return;
    const flushReview = () => {
      const snap = buildPersistSnapshot();
      if (snap) writeStoredState(REVIEW_SESSION_KEY, snap);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushReview();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flushReview);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flushReview);
    };
  }, [reviewSource, buildPersistSnapshot]);
  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);
  const currentSubject = currentCard ? subjectMap.get(currentCard.subjectId) ?? null : null;

  const currentPriority = currentCard
    ? getEffectiveCardPriority(currentCard, notePriorities, cardPriorities)
    : "none";
  const currentRetention = getRetentionForPriority(currentPriority);

  const toggleScratchpad = useCallback(() => {
    try {
      const next = !getScratchpadSnapshot();
      window.localStorage.setItem(SCRATCHPAD_KEY, next ? "1" : "0");
      window.dispatchEvent(new Event(SCRATCHPAD_EVENT));
    } catch {
      // ignore
    }
  }, []);

  const handleToggleErrorTag = useCallback(
    async (tag: string) => {
      if (!currentCard || submitting) return;
      const exists = currentCard.tags.includes(tag);
      const nextTags = exists
        ? currentCard.tags.filter((t) => t !== tag)
        : [...currentCard.tags, tag];
      const updated = await onUpdateCard(currentCard.id, { tags: nextTags });
      setQueue((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
    },
    [currentCard, submitting, onUpdateCard],
  );

  const ratingPreviews = useMemo(
    () => (currentCard ? previewFSRSRatings(currentCard, new Date(), currentRetention) : null),
    [currentCard, currentRetention],
  );

  const handleRate = useCallback(
    async (rating: FlashcardRating) => {
      if (!currentCard || submitting || !revealed) return;
      setSubmitting(true);
      const snapshot: UndoEntry = {
        prevCard: currentCard,
        prevQueue: queue,
        prevCompletedCount: completedCount,
        prevSessionStats: sessionStats,
      };
      try {
        const res = await onRate(currentCard.id, rating);
        setLiveStats(res.stats);
        setUndoStack((prev) => [...prev.slice(-19), snapshot]);
        setSessionStats((prev) => ({
          reviewed: prev.reviewed + 1,
          again: prev.again + (rating === 1 ? 1 : 0),
          hard: prev.hard + (rating === 2 ? 1 : 0),
          good: prev.good + (rating === 3 ? 1 : 0),
          easy: prev.easy + (rating === 4 ? 1 : 0),
        }));

        setQueue((prev) => {
          const rest = prev.slice(1);
          // Si falló ("Otra vez"), la reencolamos más adelante en la misma sesión para reforzarla
          if (rating === 1) {
            const insertAt = Math.min(rest.length, 3);
            const nextQueue = [...rest];
            nextQueue.splice(insertAt, 0, res.card);
            return nextQueue;
          }
          return rest;
        });

        if (rating !== 1) {
          setCompletedCount((c) => Math.min(totalGoal, c + 1));
        }
        setScratchpadText("");
        setRevealed(false);
      } finally {
        setSubmitting(false);
      }
    },
    [currentCard, submitting, revealed, onRate, totalGoal, queue, completedCount, sessionStats],
  );

  const handlePostpone = useCallback(async () => {
    if (!currentCard || submitting) return;
    setSubmitting(true);
    const snapshot: UndoEntry = {
      prevCard: currentCard,
      prevQueue: queue,
      prevCompletedCount: completedCount,
      prevSessionStats: sessionStats,
    };
    try {
      const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      await onUpdateCard(currentCard.id, { dueAt: tomorrow });
      setUndoStack((prev) => [...prev.slice(-19), snapshot]);
      setQueue((prev) => prev.slice(1));
      setCompletedCount((c) => Math.min(totalGoal, c + 1));
      setScratchpadText("");
      setRevealed(false);
    } finally {
      setSubmitting(false);
    }
  }, [currentCard, submitting, onUpdateCard, queue, completedCount, sessionStats, totalGoal]);

  const handleUndo = useCallback(async () => {
    const last = undoStack.at(-1);
    if (!last || submitting) return;
    setSubmitting(true);
    try {
      await onUpdateCard(last.prevCard.id, {
        dueAt: last.prevCard.dueAt,
        stability: last.prevCard.stability,
        difficulty: last.prevCard.difficulty,
        reps: last.prevCard.reps,
        lapses: last.prevCard.lapses,
        state: last.prevCard.state,
        lastReview: last.prevCard.lastReview,
      });
      setUndoStack((prev) => prev.slice(0, -1));
      setQueue(last.prevQueue);
      setCompletedCount(last.prevCompletedCount);
      setSessionStats(last.prevSessionStats);
      setScratchpadText("");
      setRevealed(false);
    } finally {
      setSubmitting(false);
    }
  }, [undoStack, submitting, onUpdateCard]);

  // Atajos de teclado estilo RemNote / Anki
  useEffect(() => {
    if (editingCard) return;

    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      if ((e.key.toLowerCase() === "z" && (e.metaKey || e.ctrlKey || !e.shiftKey)) && undoStack.length > 0) {
        e.preventDefault();
        void handleUndo();
        return;
      }

      if (!currentCard) return;

      if (e.key === "Escape") {
        e.preventDefault();
        handleExit();
        return;
      }

      if (e.key.toLowerCase() === "s" && !submitting) {
        e.preventDefault();
        void handlePostpone();
        return;
      }

      if (e.key.toLowerCase() === "b" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        toggleScratchpad();
        return;
      }

      if (e.key.toLowerCase() === "t" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setTutorFocusSignal((n) => n + 1);
        return;
      }

      if (!revealed && (e.key === " " || e.key === "Enter")) {
        e.preventDefault();
        setRevealed(true);
        return;
      }

      if (revealed && !submitting) {
        if (e.key === "1") {
          e.preventDefault();
          void handleRate(1);
        } else if (e.key === "2") {
          e.preventDefault();
          void handleRate(2);
        } else if (e.key === "3" || e.key === " " || e.key === "Enter") {
          e.preventDefault();
          void handleRate(3);
        } else if (e.key === "4") {
          e.preventDefault();
          void handleRate(4);
        }
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    editingCard,
    currentCard,
    revealed,
    submitting,
    handleRate,
    handlePostpone,
    handleUndo,
    toggleScratchpad,
    undoStack.length,
    handleExit,
  ]);

  const progressPct = totalGoal > 0 ? Math.min(100, (completedCount / totalGoal) * 100) : 100;

  // Pantalla de sesión completada
  if (!currentCard) {
    const retentionPct =
      sessionStats.reviewed > 0
        ? Math.round(((sessionStats.reviewed - sessionStats.again) / sessionStats.reviewed) * 100)
        : 100;
    const secPerCard =
      sessionStats.reviewed > 0 ? Math.max(1, Math.round(elapsedSec / sessionStats.reviewed)) : 0;

    return (
      <div className="flex-1 min-h-0 flex flex-col items-center justify-center p-6 bg-base animate-fade-in">
        <div className="max-w-md w-full rounded-2xl bg-surface border border-white/[0.08] p-7 text-center space-y-6">
          <div className="w-12 h-12 rounded-2xl bg-sys-green/15 text-sys-green flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-xl font-semibold tracking-tight text-label">
              Sesión completada
            </h2>
            <p className="text-[13.5px] text-label-2">
              Has terminado todas las tarjetas pendientes de{" "}
              <span className="text-label font-medium">{deckTitle}</span>.
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="rounded-xl bg-elevated border border-white/[0.07] p-3">
              <div className="text-lg font-semibold text-label tabular-nums">
                {sessionStats.reviewed}
              </div>
              <div className="text-[11px] text-label-3 mt-0.5">Repasos</div>
            </div>
            <div className="rounded-xl bg-elevated border border-white/[0.07] p-3">
              <div className="text-lg font-semibold text-sys-green tabular-nums">
                {retentionPct}%
              </div>
              <div className="text-[11px] text-label-3 mt-0.5">Retención</div>
            </div>
            <div className="rounded-xl bg-elevated border border-white/[0.07] p-3">
              <div className="text-lg font-semibold text-accent tabular-nums">
                {formatDurationCompact(elapsedSec)}
              </div>
              <div className="text-[11px] text-label-3 mt-0.5">
                {secPerCard > 0 ? `${secPerCard}s / tarjeta` : "Tiempo"}
              </div>
            </div>
            <div className="rounded-xl bg-elevated border border-white/[0.07] p-3">
              <div className="text-lg font-semibold text-sys-orange tabular-nums inline-flex items-center gap-1">
                <Flame className="w-4 h-4" />
                {liveStats.currentStreak}
              </div>
              <div className="text-[11px] text-label-3 mt-0.5">Días racha</div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {undoStack.length > 0 && (
              <button
                type="button"
                onClick={() => void handleUndo()}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-elevated hover:bg-elevated-2 border border-white/[0.09] px-3.5 py-2.5 text-[13px] font-medium text-label-2 hover:text-label transition-colors"
              >
                <Undo2 className="w-3.5 h-3.5" />
                <span>Deshacer</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleExit}
              className="flex-1 rounded-xl bg-accent hover:bg-accent-hover px-4 py-2.5 text-[13.5px] font-medium text-white transition-colors"
            >
              Volver a Flashcards
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-base">
      {/* Cabecera minimalista de enfoque */}
      <header className="shrink-0 border-b border-white/[0.06] bg-canvas/85">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-13 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={handleExit}
              className="inline-flex items-center gap-1.5 rounded-lg bg-surface border border-white/[0.08] px-2.5 py-1.5 text-[12px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06] transition-colors shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Salir</span>
            </button>

            {currentSubject && (
              <span
                className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] font-medium shrink-0"
                style={{
                  backgroundColor: `${currentSubject.color}1e`,
                  color: currentSubject.color,
                }}
              >
                <SubjectIcon icon={currentSubject.icon} className="w-3.5 h-3.5" />
                <span className="truncate max-w-[140px]">{currentSubject.name}</span>
              </span>
            )}

            {currentCard.parentContext && (
              <span className="hidden md:inline text-[12px] text-label-3 truncate">
                {currentCard.parentContext}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden sm:inline-flex items-center gap-1 text-[11.5px] font-mono text-label-3 tabular-nums">
              <Clock className="w-3 h-3" />
              <span>{formatDurationCompact(elapsedSec)}</span>
            </span>

            <span className="text-[12.5px] font-medium text-label-2 tabular-nums">
              {Math.min(completedCount + 1, totalGoal)} / {totalGoal}
            </span>

            {undoStack.length > 0 && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleUndo()}
                title="Deshacer último repaso (Z)"
                className="inline-flex items-center gap-1 rounded-lg bg-surface border border-white/[0.08] px-2.5 py-1.5 text-[12px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06] disabled:opacity-40 transition-colors"
              >
                <Undo2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Deshacer</span>
              </button>
            )}

            <button
              type="button"
              onClick={toggleScratchpad}
              title="Borrador en blanco antes de revelar (B)"
              className={cn(
                "inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[12px] font-medium transition-colors",
                scratchpadEnabled
                  ? "bg-accent/15 border-accent/35 text-accent"
                  : "bg-surface border-white/[0.08] text-label-2 hover:text-label hover:bg-white/[0.06]",
              )}
            >
              <PenLine className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Borrador</span>
            </button>

            <button
              type="button"
              disabled={submitting}
              onClick={() => void handlePostpone()}
              title="Posponer 1 día (S)"
              className="inline-flex items-center gap-1 rounded-lg bg-surface border border-white/[0.08] px-2.5 py-1.5 text-[12px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06] disabled:opacity-40 transition-colors"
            >
              <CalendarClock className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Posponer 1d</span>
            </button>

            {currentCard.noteId && (
              <button
                type="button"
                onClick={() => {
                  removeStoredState(REVIEW_SESSION_KEY);
                  onOpenNote(currentCard.subjectId, currentCard.noteId!);
                }}
                title="Abrir apunte original"
                className="inline-flex items-center gap-1 rounded-lg bg-surface border border-white/[0.08] px-2.5 py-1.5 text-[12px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06] transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Apunte</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setEditingCard(currentCard)}
              title="Editar tarjeta"
              className="inline-flex items-center gap-1 rounded-lg bg-surface border border-white/[0.08] px-2.5 py-1.5 text-[12px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06] transition-colors"
            >
              <Pencil className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Editar</span>
            </button>
          </div>
        </div>

        {/* Barra de progreso fina estilo Apple */}
        <div className="h-[2px] w-full bg-white/[0.05]">
          <div
            className="h-full bg-accent transition-all duration-300 ease-out"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </header>

      {/* Lienzo central de la tarjeta */}
      <main className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-6 sm:py-10 flex flex-col items-center">
        <div className="w-full max-w-2xl my-auto space-y-5">
          {/* Contexto en móvil */}
          {currentCard.parentContext && (
            <div className="md:hidden text-center text-[12px] text-label-3">
              {currentCard.parentContext}
            </div>
          )}

          {/* Tarjeta principal */}
          <div className="rounded-2xl bg-surface border border-white/[0.08] shadow-2xl shadow-black/40 overflow-hidden animate-scale-in">
            {/* Barra meta superior de la tarjeta */}
            <div className="flex items-center justify-between gap-2 px-5 sm:px-7 py-3 border-b border-white/[0.06] bg-canvas/50">
              <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-label-3">
                <Sparkles className="w-3 h-3 text-accent/80" />
                <span>{flashcardTypeLabel(currentCard.cardType)}</span>
              </span>
              <div className="flex items-center gap-2 text-[11px] text-label-3">
                {currentPriority !== "none" && (
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-medium",
                      FLASHCARD_PRIORITY_META[currentPriority].badgeClass,
                    )}
                  >
                    <span
                      className="w-1.5 h-1.5 rounded-full"
                      style={{ backgroundColor: FLASHCARD_PRIORITY_META[currentPriority].dotColor }}
                    />
                    <span>{FLASHCARD_PRIORITY_META[currentPriority].label}</span>
                  </span>
                )}
                {currentCard.tags.slice(0, 3).map((tag) => (
                  <span
                    key={tag}
                    className="rounded-md bg-white/[0.05] px-2 py-0.5 text-label-2"
                  >
                    #{tag}
                  </span>
                ))}
                <span className="capitalize">
                  {currentCard.state === "new"
                    ? "Nueva"
                    : currentCard.state === "learning"
                      ? "Aprendiendo"
                      : currentCard.state === "relearning"
                        ? "Reaprendiendo"
                        : `Repaso · ${currentCard.reps}×`}
                </span>
              </div>
            </div>

            {/* Anverso / Oclusión de imagen */}
            {currentCard.imageOcclusion ? (
              <div className="px-5 sm:px-8 py-6 sm:py-7 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[11px] uppercase tracking-wider text-label-3">
                    {revealed ? "Zona revelada" : "Identifica la zona oculta"}
                  </div>
                  <span className="text-[11px] font-mono text-label-3">
                    Caja #{currentCard.imageOcclusion.targetGroup}
                  </span>
                </div>
                <ImageOcclusionView
                  repo={repo}
                  data={currentCard.imageOcclusion}
                  revealed={revealed}
                />
                {currentCard.imageOcclusion.caption && (
                  <p className="text-[13px] text-label-2 text-center">
                    {currentCard.imageOcclusion.caption}
                  </p>
                )}
              </div>
            ) : (
              <>
                <div className="px-6 sm:px-9 py-7 sm:py-9">
                  <div className="text-[11px] uppercase tracking-wider text-label-3 mb-3">
                    Pregunta
                  </div>
                  <FlashcardContent
                    content={currentCard.front}
                    className="text-[1.06rem] sm:text-[1.14rem] leading-relaxed"
                  />
                </div>

                {/* Reverso (cuando se revela) */}
                {revealed && (
                  <div className="px-6 sm:px-9 py-7 sm:py-8 border-t border-white/[0.08] bg-elevated/45 animate-fade-in space-y-5">
                    {scratchpadText.trim() && (
                      <div className="rounded-xl bg-canvas/70 border border-white/[0.07] px-4 py-3 space-y-1">
                        <div className="text-[10.5px] font-mono uppercase tracking-wider text-label-3">
                          Tu intento en blanco
                        </div>
                        <p className="text-[13px] text-label-2 whitespace-pre-wrap leading-relaxed">
                          {scratchpadText}
                        </p>
                      </div>
                    )}

                    <div>
                      <div className="text-[11px] uppercase tracking-wider text-accent/90 mb-3">
                        Respuesta
                      </div>
                      <FlashcardContent
                        content={currentCard.back}
                        className="text-[1.02rem] sm:text-[1.08rem] leading-relaxed"
                      />
                    </div>
                  </div>
                )}
              </>
            )}

            {/* Borrador en blanco opcional antes de revelar */}
            {scratchpadEnabled && !revealed && (
              <div className="px-6 sm:px-9 pb-6 pt-1">
                <textarea
                  value={scratchpadText}
                  onChange={(e) => setScratchpadText(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                      e.preventDefault();
                      setRevealed(true);
                    }
                  }}
                  rows={3}
                  placeholder="Escribe tu respuesta, pasos o esquema en blanco antes de revelar… (⌘/Ctrl+Enter para revelar)"
                  className="w-full rounded-xl bg-canvas/80 border border-white/[0.08] px-3.5 py-2.5 text-[13px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent/50 resize-y leading-relaxed"
                />
              </div>
            )}

            {/* Etiquetado rápido de fallo tras revelar */}
            {revealed && (
              <div className="px-5 sm:px-7 py-2.5 border-t border-white/[0.06] bg-canvas/45 flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] text-label-3">
                  <Tag className="w-3 h-3" />
                  <span>Registrar causa si fallaste:</span>
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {ERROR_TAGS.map(({ tag, label }) => {
                    const active = currentCard.tags.includes(tag);
                    return (
                      <button
                        key={tag}
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleToggleErrorTag(tag)}
                        className={cn(
                          "rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors",
                          active
                            ? "bg-sys-red/15 border-sys-red/35 text-sys-red"
                            : "bg-surface border-white/[0.08] text-label-3 hover:text-label-2",
                        )}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Controles inferiores */}
          <div className="pt-1">
            {!revealed ? (
              <button
                type="button"
                onClick={() => setRevealed(true)}
                className="w-full rounded-2xl bg-accent hover:bg-accent-hover px-6 py-4 sm:py-3.5 text-[14.5px] font-semibold text-white shadow-lg shadow-accent/20 transition-all flex items-center justify-center gap-2.5"
              >
                <span>Mostrar respuesta</span>
                <kbd className="hidden sm:inline-flex items-center rounded-md bg-white/15 px-2 py-0.5 text-[11px] font-mono font-normal text-white/90">
                  Espacio
                </kbd>
              </button>
            ) : (
              <div className="space-y-2.5">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {RATING_BUTTONS.map(({ rating, label, keyHint, cls }) => {
                    const nextLabel = ratingPreviews?.[rating].intervalLabel ?? "";
                    return (
                      <button
                        key={rating}
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleRate(rating)}
                        className={cn(
                          "rounded-2xl border px-3 py-3.5 sm:py-3 text-center transition-all disabled:opacity-50 flex flex-col items-center justify-center gap-0.5",
                          cls,
                        )}
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="text-[13.5px] font-semibold">{label}</span>
                          <kbd className="hidden sm:inline-flex items-center rounded bg-black/25 px-1.5 py-0.5 text-[10px] font-mono opacity-75">
                            {keyHint}
                          </kbd>
                        </div>
                        <span className="text-[11.5px] opacity-80 font-medium tabular-nums">
                          {nextLabel}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <div className="text-center text-[11.5px] text-label-3 hidden sm:flex items-center justify-center gap-3">
                  <span>Atajos: 1–4 valorar · Espacio Bien · B Borrador · T Tutor · Z Deshacer · S Posponer 1d</span>
                  <button
                    type="button"
                    onClick={() => setRevealed(false)}
                    className="inline-flex items-center gap-1 text-label-3 hover:text-label-2 transition-colors"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Ocultar</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Tutor IA integrado estilo RemNote */}
      <FlashcardTutor
        repo={repo}
        card={currentCard}
        subjectName={currentSubject?.name}
        revealed={revealed}
        scratchpadText={scratchpadText}
        messages={tutorThreads[currentCard.id] ?? []}
        onMessagesChange={handleTutorMessagesChange}
        focusSignal={tutorFocusSignal}
      />

      {/* Modal de edición sobre la marcha */}
      <FlashcardModal
        open={editingCard !== null}
        subjects={subjects}
        defaultSubjectId={editingCard?.subjectId ?? null}
        editing={editingCard}
        initialPriority={
          editingCard ? getEffectiveCardPriority(editingCard, notePriorities, cardPriorities) : undefined
        }
        onClose={() => setEditingCard(null)}
        onCreate={async () => {}}
        onUpdate={async (id, patch) => {
          const updated = await onUpdateCard(id, patch);
          setQueue((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
        }}
      />
    </div>
  );
}

"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bell,
  BellRing,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Flame,
  ImagePlus,
  Layers,
  Pencil,
  Play,
  Plus,
  Search,
  Shuffle,
  Sparkles,
  Tag,
  Trash2,
} from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import {
  FLASHCARD_PRIORITIES,
  FLASHCARD_PRIORITY_META,
  getEffectiveCardPriority,
  sortCardsByPriority,
} from "@/lib/flashcard-priority";
import { isCardDue } from "@/lib/fsrs";
import { flashcardTypeLabel } from "@/lib/remnote-parser";
import {
  STUDY_ENERGY_META,
  STUDY_ENERGY_MODES,
  useStudyRhythm,
} from "@/lib/study-rhythm";
import {
  FLASHCARDS_FILTERS_KEY,
  REVIEW_SESSION_KEY,
  readStoredState,
  removeStoredState,
  writeStoredState,
  type PersistedFlashcardsFilters,
  type PersistedReviewSession,
} from "@/lib/session-state";
import type { Repository } from "@/lib/storage";
import type {
  Flashcard,
  FlashcardInput,
  FlashcardPatch,
  FlashcardPriority,
  FlashcardRating,
  StudyStats,
  Subject,
} from "@/lib/types";
import { cn, downloadText, formatRelative } from "@/lib/utils";
import { FlashcardContent } from "./FlashcardContent";
import { FlashcardModal } from "./FlashcardModal";
import { FlashcardRemindersModal } from "./FlashcardRemindersModal";
import { ImageOcclusionModal } from "./ImageOcclusionModal";
import {
  detectDeviceInfo,
  getCurrentPushSubscription,
  loadLocalNotificationPreferences,
  REMINDER_PREFS_EVENT,
} from "@/lib/push-client";
import { ImageOcclusionView } from "./ImageOcclusionView";
import { ReviewSession } from "./ReviewSession";
import { SubjectIcon } from "./subject-catalog";

interface FlashcardsWorkspaceProps {
  repo: Repository;
  subjects: Subject[];
  activeSubjectId: string | null;
  flashcards: Flashcard[];
  stats: StudyStats;
  notePriorities?: Record<string, FlashcardPriority>;
  cardPriorities?: Record<string, FlashcardPriority>;
  onChangeCardPriority?: (cardId: string, priority: FlashcardPriority) => void;
  autoStartDue?: boolean;
  onAutoStartConsumed?: () => void;
  onCreateFlashcard: (input: FlashcardInput) => Promise<void>;
  onCreateManyFlashcards: (inputs: FlashcardInput[]) => Promise<void>;
  onUpdateFlashcard: (id: string, patch: FlashcardPatch) => Promise<Flashcard>;
  onDeleteFlashcard: (id: string) => Promise<void>;
  onRateFlashcard: (
    id: string,
    rating: FlashcardRating,
  ) => Promise<{ card: Flashcard; stats: StudyStats }>;
  onOpenNote: (subjectId: string, noteId: string) => void;
  onReviewModeChange: (active: boolean) => void;
}

type StateFilter = "all" | "due" | "weak" | "new" | "learning" | "review";

function isErrorOrWeakCard(card: Flashcard): boolean {
  return (
    card.lapses > 0 ||
    card.difficulty >= 6.5 ||
    card.state === "relearning" ||
    card.tags.some((t) => t.startsWith("error-") || t === "trampa-pau")
  );
}

export function FlashcardsWorkspace({
  repo,
  subjects,
  activeSubjectId,
  flashcards,
  stats,
  notePriorities,
  cardPriorities,
  onChangeCardPriority,
  autoStartDue = false,
  onAutoStartConsumed,
  onCreateFlashcard,
  onCreateManyFlashcards,
  onUpdateFlashcard,
  onDeleteFlashcard,
  onRateFlashcard,
  onOpenNote,
  onReviewModeChange,
}: FlashcardsWorkspaceProps) {
  const [reviewQueue, setReviewQueue] = useState<{
    cards: Flashcard[];
    title: string;
    restored?: PersistedReviewSession | null;
  } | null>(null);

  const [subjectFilter, setSubjectFilter] = useState<string>("all");
  const [stateFilter, setStateFilter] = useState<StateFilter>("all");
  const [priorityFilter, setPriorityFilter] = useState<"all" | FlashcardPriority>("all");
  const [tagFilter, setTagFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [modalState, setModalState] = useState<{ open: boolean; editing: Flashcard | null }>({
    open: false,
    editing: null,
  });
  const [occlusionOpen, setOcclusionOpen] = useState(false);
  const [remindersOpen, setRemindersOpen] = useState(false);
  const [remindersActive, setRemindersActive] = useState(false);
  const [deletingCard, setDeletingCard] = useState<Flashcard | null>(null);
  const autoStartedRef = useRef(false);
  const restoredFiltersRef = useRef(false);
  const restoredReviewRef = useRef(false);
  const { energyMode, setEnergyMode } = useStudyRhythm();

  useEffect(() => {
    if (restoredFiltersRef.current) return;
    restoredFiltersRef.current = true;
    const saved = readStoredState<PersistedFlashcardsFilters>(FLASHCARDS_FILTERS_KEY);
    if (!saved) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      if (saved.subjectFilter) setSubjectFilter(saved.subjectFilter);
      if (saved.stateFilter) setStateFilter(saved.stateFilter);
      if (saved.priorityFilter) setPriorityFilter(saved.priorityFilter);
      if (saved.tagFilter) setTagFilter(saved.tagFilter);
      if (typeof saved.search === "string") setSearch(saved.search);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!restoredFiltersRef.current) return;
    writeStoredState<PersistedFlashcardsFilters>(FLASHCARDS_FILTERS_KEY, {
      subjectFilter,
      stateFilter,
      priorityFilter,
      tagFilter,
      search,
    });
  }, [subjectFilter, stateFilter, priorityFilter, tagFilter, search]);

  useEffect(() => {
    let cancelled = false;
    async function checkRemindersState() {
      if (typeof window === "undefined" || !("Notification" in window)) return;
      const prefs = loadLocalNotificationPreferences();
      if (!prefs.enabled || Notification.permission !== "granted") {
        if (!cancelled) setRemindersActive(false);
        return;
      }
      const sub = await getCurrentPushSubscription();
      const info = detectDeviceInfo();
      if (!cancelled) {
        setRemindersActive(info.supportsPush ? Boolean(sub) : Notification.permission === "granted");
      }
    }
    void checkRemindersState();

    const onRefresh = () => {
      if (document.visibilityState === "visible") {
        void checkRemindersState();
      }
    };
    const onPrefsChange = () => {
      void checkRemindersState();
    };

    window.addEventListener("focus", onRefresh);
    document.addEventListener("visibilitychange", onRefresh);
    window.addEventListener(REMINDER_PREFS_EVENT, onPrefsChange);

    return () => {
      cancelled = true;
      window.removeEventListener("focus", onRefresh);
      document.removeEventListener("visibilitychange", onRefresh);
      window.removeEventListener(REMINDER_PREFS_EVENT, onPrefsChange);
    };
  }, []);

  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);

  const summary = useMemo(() => {
    const now = new Date();
    let due = 0;
    let fresh = 0;
    let learned = 0;
    let weak = 0;
    for (const c of flashcards) {
      if (isCardDue(c, now)) due += 1;
      if (c.state === "new") fresh += 1;
      if (c.state === "review") learned += 1;
      if (isErrorOrWeakCard(c)) weak += 1;
    }
    return { total: flashcards.length, due, fresh, learned, weak };
  }, [flashcards]);

  const deckStats = useMemo(() => {
    const now = new Date();
    return subjects.map((subject) => {
      const cards = flashcards.filter((c) => c.subjectId === subject.id);
      const dueCards = cards.filter((c) => isCardDue(c, now));
      const newCount = cards.filter((c) => c.state === "new").length;
      const learnedCount = cards.filter((c) => c.state === "review").length;
      return {
        subject,
        cards,
        total: cards.length,
        due: dueCards.length,
        newCount,
        learnedCount,
        dueCards,
      };
    });
  }, [subjects, flashcards]);

  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of flashcards) {
      for (const t of c.tags) {
        const clean = t.trim();
        if (!clean) continue;
        counts.set(clean, (counts.get(clean) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "es"))
      .slice(0, 16);
  }, [flashcards]);

  const prioritySummary = useMemo(() => {
    const now = new Date();
    const map: Record<
      FlashcardPriority,
      { total: number; due: number; cards: Flashcard[]; dueCards: Flashcard[] }
    > = {
      exam: { total: 0, due: 0, cards: [], dueCards: [] },
      active: { total: 0, due: 0, cards: [], dueCards: [] },
      maintenance: { total: 0, due: 0, cards: [], dueCards: [] },
      none: { total: 0, due: 0, cards: [], dueCards: [] },
    };
    for (const c of flashcards) {
      const p = getEffectiveCardPriority(c, notePriorities, cardPriorities);
      const bucket = map[p];
      bucket.total += 1;
      bucket.cards.push(c);
      if (isCardDue(c, now)) {
        bucket.due += 1;
        bucket.dueCards.push(c);
      }
    }
    return map;
  }, [flashcards, notePriorities, cardPriorities]);

  const filteredCards = useMemo(() => {
    const now = new Date();
    const q = search.trim().toLowerCase();
    return flashcards.filter((c) => {
      if (subjectFilter !== "all" && c.subjectId !== subjectFilter) return false;
      if (priorityFilter !== "all") {
        const eff = getEffectiveCardPriority(c, notePriorities, cardPriorities);
        if (eff !== priorityFilter) return false;
      }
      if (tagFilter !== "all" && !c.tags.includes(tagFilter)) return false;
      if (stateFilter === "due" && !isCardDue(c, now)) return false;
      if (stateFilter === "weak" && !isErrorOrWeakCard(c)) return false;
      if (stateFilter === "new" && c.state !== "new") return false;
      if (
        stateFilter === "learning" &&
        c.state !== "learning" &&
        c.state !== "relearning"
      ) {
        return false;
      }
      if (stateFilter === "review" && c.state !== "review") return false;
      if (q) {
        const hay = `${c.front} ${c.back} ${c.parentContext} ${c.tags.join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    flashcards,
    subjectFilter,
    priorityFilter,
    notePriorities,
    cardPriorities,
    tagFilter,
    stateFilter,
    search,
  ]);

  function handleExportTsv() {
    if (filteredCards.length === 0) return;
    const escapeCell = (s: string) => s.replace(/\t/g, " ").replace(/\r?\n/g, "<br>");
    const lines = filteredCards.map((c) => {
      const tags = [
        subjectMap.get(c.subjectId)?.name.replace(/\s+/g, "_"),
        ...c.tags.map((t) => t.replace(/\s+/g, "_")),
      ]
        .filter(Boolean)
        .join(" ");
      return `${escapeCell(c.front)}\t${escapeCell(c.back)}\t${tags}`;
    });
    downloadText(lines.join("\n"), "flashcards-personal-os.tsv", "text/tab-separated-values;charset=utf-8");
  }

  function startReview(cards: Flashcard[], title: string) {
    if (cards.length === 0) return;
    // Priorizar por modo (Examen → Activo → Mantenimiento PAU → Sin prioridad) y vencimiento
    const sorted = sortCardsByPriority(cards, notePriorities, cardPriorities);
    setReviewQueue({ cards: sorted, title, restored: null });
    onReviewModeChange(true);
  }

  function exitReview() {
    removeStoredState(REVIEW_SESSION_KEY);
    setReviewQueue(null);
    onReviewModeChange(false);
  }

  useEffect(() => {
    if (autoStartDue || restoredReviewRef.current || flashcards.length === 0) return;
    const saved = readStoredState<PersistedReviewSession>(REVIEW_SESSION_KEY);
    if (!saved || saved.source !== "flashcards" || !saved.cardIds.length) {
      restoredReviewRef.current = true;
      return;
    }
    const cardMap = new Map(flashcards.map((c) => [c.id, c]));
    const cards = saved.cardIds
      .map((id) => cardMap.get(id))
      .filter((c): c is Flashcard => Boolean(c));
    restoredReviewRef.current = true;
    if (cards.length === 0) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setReviewQueue({ cards, title: saved.deckTitle, restored: saved });
      onReviewModeChange(true);
    });
    return () => {
      cancelled = true;
    };
  }, [autoStartDue, flashcards, onReviewModeChange]);

  useEffect(() => {
    if (!autoStartDue || autoStartedRef.current) return;
    const due = flashcards.filter((c) => isCardDue(c));
    autoStartedRef.current = true;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      onAutoStartConsumed?.();
      if (due.length > 0) {
        const sorted = sortCardsByPriority(due, notePriorities, cardPriorities);
        setReviewQueue({ cards: sorted, title: "Todo pendiente hoy" });
        onReviewModeChange(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    autoStartDue,
    flashcards,
    notePriorities,
    cardPriorities,
    onAutoStartConsumed,
    onReviewModeChange,
  ]);

  // Pantalla de repaso en Modo Enfoque total
  if (reviewQueue) {
    return (
      <ReviewSession
        repo={repo}
        initialQueue={reviewQueue.cards}
        subjects={subjects}
        deckTitle={reviewQueue.title}
        stats={stats}
        notePriorities={notePriorities}
        cardPriorities={cardPriorities}
        onRate={onRateFlashcard}
        onUpdateCard={onUpdateFlashcard}
        onOpenNote={(subjId, noteId) => {
          exitReview();
          onOpenNote(subjId, noteId);
        }}
        onExit={exitReview}
        reviewSource="flashcards"
        restoredReview={reviewQueue.restored}
      />
    );
  }

  const allDueCards = flashcards.filter((c) => isCardDue(c));
  const sortedDueCards = sortCardsByPriority(allDueCards, notePriorities, cardPriorities);
  const lightCappedDue =
    energyMode === "light" && sortedDueCards.length > STUDY_ENERGY_META.light.maxQueue
      ? [...sortedDueCards]
          .sort((a, b) => {
            const pa = getEffectiveCardPriority(a, notePriorities, cardPriorities);
            const pb = getEffectiveCardPriority(b, notePriorities, cardPriorities);
            if (pa === "exam" && pb !== "exam") return -1;
            if (pb === "exam" && pa !== "exam") return 1;
            const wa = isErrorOrWeakCard(a) ? 0 : 1;
            const wb = isErrorOrWeakCard(b) ? 0 : 1;
            if (wa !== wb) return wa - wb;
            return 0;
          })
          .slice(0, STUDY_ENERGY_META.light.maxQueue)
      : sortedDueCards;
  const recommendedDueCards = energyMode === "light" ? lightCappedDue : sortedDueCards;

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-base">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-7 animate-fade-in">
        {/* Cabecera + CTA principal */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-label">
              Repetición Espaciada
            </h1>
            <p className="text-[13px] text-label-2 mt-0.5">
              Sincronizado con tus apuntes en sintaxis RemNote · Algoritmo FSRS-5
              {energyMode === "light" && allDueCards.length > STUDY_ENERGY_META.light.maxQueue && (
                <span className="text-sys-teal">
                  {" "}
                  · Modo Ligero ({recommendedDueCards.length} prioritarias de {allDueCards.length})
                </span>
              )}
            </p>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            <div
              role="group"
              aria-label="Energía del día"
              className="inline-flex items-center rounded-xl bg-surface p-0.5 border border-white/[0.08]"
            >
              {STUDY_ENERGY_MODES.map((m) => {
                const meta = STUDY_ENERGY_META[m];
                const active = energyMode === m;
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setEnergyMode(m)}
                    title={meta.subtitle}
                    className={cn(
                      "rounded-[10px] px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                      active
                        ? "bg-elevated-2 text-label"
                        : "text-label-3 hover:text-label-2",
                    )}
                  >
                    {meta.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setRemindersOpen(true)}
              title="Configurar recordatorios en móvil y ordenador"
              className="relative inline-flex items-center gap-1.5 rounded-xl bg-surface hover:bg-elevated border border-white/[0.09] px-3.5 py-2 text-[13px] font-medium text-label transition-colors"
            >
              {remindersActive ? (
                <BellRing className="w-4 h-4 text-sys-green" />
              ) : (
                <Bell className="w-4 h-4 text-label-2" />
              )}
              <span>Recordatorios</span>
              {remindersActive && (
                <span
                  className="w-1.5 h-1.5 rounded-full bg-sys-green"
                  aria-hidden="true"
                />
              )}
            </button>

            <button
              type="button"
              onClick={() => setOcclusionOpen(true)}
              disabled={subjects.length === 0}
              className="inline-flex items-center gap-1.5 rounded-xl bg-surface hover:bg-elevated border border-white/[0.09] disabled:opacity-40 px-3.5 py-2 text-[13px] font-medium text-label transition-colors"
            >
              <ImagePlus className="w-4 h-4 text-sys-purple" />
              <span>Tarjeta de imagen</span>
            </button>

            <button
              type="button"
              onClick={() => setModalState({ open: true, editing: null })}
              disabled={subjects.length === 0}
              className="inline-flex items-center gap-1.5 rounded-xl bg-surface hover:bg-elevated border border-white/[0.09] disabled:opacity-40 px-3.5 py-2 text-[13px] font-medium text-label transition-colors"
            >
              <Plus className="w-4 h-4 text-accent" />
              <span>Nueva flashcard</span>
            </button>

            <button
              type="button"
              disabled={recommendedDueCards.length === 0}
              onClick={() =>
                startReview(
                  recommendedDueCards,
                  energyMode === "light" && allDueCards.length > STUDY_ENERGY_META.light.maxQueue
                    ? "Repaso Ligero (prioritarias)"
                    : "Todo pendiente hoy",
                )
              }
              className="inline-flex items-center gap-2 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-40 px-4 py-2 text-[13px] font-semibold text-white shadow-lg shadow-accent/20 transition-colors"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>
                {recommendedDueCards.length > 0
                  ? energyMode === "light" && allDueCards.length > STUDY_ENERGY_META.light.maxQueue
                    ? `Estudiar ${recommendedDueCards.length} prioritarias`
                    : `Estudiar todo pendiente (${recommendedDueCards.length})`
                  : "Al día por hoy"}
              </span>
            </button>
          </div>
        </div>

        {/* Tarjetas de métricas */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-2xl bg-surface border border-white/[0.07] p-4">
            <div className="flex items-center justify-between text-[12px] text-label-2">
              <span>Pendientes hoy</span>
              <Clock className="w-4 h-4 text-accent" />
            </div>
            <div className="text-2xl font-semibold text-label mt-1.5 tabular-nums">
              {summary.due}
            </div>
            <div className="text-[11.5px] text-label-3 mt-0.5">
              de {summary.total} tarjetas totales
            </div>
          </div>

          <div className="rounded-2xl bg-surface border border-white/[0.07] p-4">
            <div className="flex items-center justify-between text-[12px] text-label-2">
              <span>Nuevas</span>
              <Sparkles className="w-4 h-4 text-sys-teal" />
            </div>
            <div className="text-2xl font-semibold text-label mt-1.5 tabular-nums">
              {summary.fresh}
            </div>
            <div className="text-[11.5px] text-label-3 mt-0.5">sin primer repaso</div>
          </div>

          <div className="rounded-2xl bg-surface border border-white/[0.07] p-4">
            <div className="flex items-center justify-between text-[12px] text-label-2">
              <span>Aprendidas</span>
              <CheckCircle2 className="w-4 h-4 text-sys-green" />
            </div>
            <div className="text-2xl font-semibold text-label mt-1.5 tabular-nums">
              {summary.learned}
            </div>
            <div className="text-[11.5px] text-label-3 mt-0.5">en memoria a largo plazo</div>
          </div>

          <div className="rounded-2xl bg-surface border border-white/[0.07] p-4">
            <div className="flex items-center justify-between text-[12px] text-label-2">
              <span>Racha</span>
              <Flame className="w-4 h-4 text-sys-orange" />
            </div>
            <div className="text-2xl font-semibold text-label mt-1.5 tabular-nums">
              {stats.currentStreak}{" "}
              <span className="text-[13px] font-normal text-label-2">
                {stats.currentStreak === 1 ? "día" : "días"}
              </span>
            </div>
            <div className="text-[11.5px] text-label-3 mt-0.5">
              {stats.todayReviews} repasos hoy · récord {stats.longestStreak} d
            </div>
          </div>
        </div>

        {/* Mazos por asignatura */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-[14px] font-semibold text-label">Mazos por asignatura</h2>
            <span className="text-[12px] text-label-3">
              Elige un mazo para repasar solo esa asignatura
            </span>
          </div>

          {deckStats.length === 0 ? (
            <div className="rounded-2xl bg-surface border border-white/[0.07] p-6 text-center text-[13px] text-label-2">
              Crea una asignatura en <strong>Apuntes y PDFs</strong> para empezar a organizar tus
              mazos.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {deckStats.map(({ subject, cards, total, due, newCount, learnedCount, dueCards }) => (
                <div
                  key={subject.id}
                  className="rounded-2xl bg-surface border border-white/[0.07] hover:border-white/[0.13] p-4 flex flex-col justify-between gap-4 transition-colors"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                        style={{
                          backgroundColor: `${subject.color}22`,
                          color: subject.color,
                        }}
                      >
                        <SubjectIcon icon={subject.icon} className="w-4 h-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="text-[14px] font-semibold text-label truncate">
                          {subject.name}
                        </div>
                        <div className="text-[11.5px] text-label-3">
                          {total} {total === 1 ? "tarjeta" : "tarjetas"} · {learnedCount} aprendidas
                        </div>
                      </div>
                    </div>

                    {due > 0 ? (
                      <span className="rounded-full bg-accent/15 border border-accent/30 px-2.5 py-0.5 text-[11.5px] font-semibold text-accent tabular-nums shrink-0">
                        {due} hoy
                      </span>
                    ) : (
                      <span className="rounded-full bg-sys-green/12 px-2.5 py-0.5 text-[11px] font-medium text-sys-green shrink-0">
                        Al día
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/[0.06]">
                    <span className="text-[11.5px] text-label-3">
                      {newCount} nuevas
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSubjectFilter(subject.id)}
                        className="rounded-lg px-2 py-1 text-[11.5px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06] transition-colors"
                      >
                        Explorar
                      </button>
                      {total > 0 && (
                        <button
                          type="button"
                          onClick={() => startReview(cards, `Práctica libre · ${subject.name}`)}
                          title="Practicar todas las tarjetas de este mazo (sin esperar vencimiento)"
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06] transition-colors"
                        >
                          <Shuffle className="w-3 h-3 text-label-3" />
                          <span>Practicar</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={due === 0}
                        onClick={() => startReview(dueCards, subject.name)}
                        className="inline-flex items-center gap-1 rounded-lg bg-elevated hover:bg-elevated-2 border border-white/[0.09] disabled:opacity-35 px-2.5 py-1 text-[12px] font-medium text-label transition-colors"
                      >
                        <Play className="w-3 h-3 fill-current text-accent" />
                        <span>Repasar</span>
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Explorador de Flashcards */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-[14px] font-semibold text-label">
              Explorador de tarjetas ({filteredCards.length})
            </h2>

            <div className="flex flex-wrap items-center gap-2">
              {/* Buscador */}
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-label-3 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar pregunta, fórmula o etiqueta…"
                  className="w-56 sm:w-64 rounded-xl bg-surface border border-white/[0.08] pl-8 pr-3 py-1.5 text-[12.5px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent/60"
                />
              </div>

              {/* Filtro por asignatura */}
              <select
                value={subjectFilter}
                onChange={(e) => setSubjectFilter(e.target.value)}
                className="rounded-xl bg-surface border border-white/[0.08] px-3 py-1.5 text-[12.5px] text-label focus:outline-none focus:border-accent/60"
              >
                <option value="all" className="bg-elevated">
                  Todas las asignaturas
                </option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id} className="bg-elevated">
                    {s.name}
                  </option>
                ))}
              </select>

              {/* Filtro por estado */}
              <div className="inline-flex items-center rounded-xl bg-surface p-0.5 border border-white/[0.07]">
                {(
                  [
                    { id: "all", label: "Todas" },
                    { id: "due", label: "Pendientes" },
                    { id: "weak", label: `Fallos / Débiles (${summary.weak})` },
                    { id: "new", label: "Nuevas" },
                    { id: "review", label: "Aprendidas" },
                  ] as const
                ).map(({ id, label }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setStateFilter(id)}
                    className={cn(
                      "rounded-lg px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                      stateFilter === id
                        ? id === "weak"
                          ? "bg-sys-red/18 text-sys-red"
                          : "bg-elevated-2 text-label"
                        : "text-label-2 hover:text-label",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {filteredCards.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      startReview(
                        filteredCards,
                        subjectFilter === "all"
                          ? "Selección filtrada"
                          : subjectMap.get(subjectFilter)?.name ?? "Mazo filtrado",
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl bg-accent/15 hover:bg-accent/22 border border-accent/30 px-3 py-1.5 text-[12px] font-medium text-accent transition-colors"
                  >
                    <Play className="w-3 h-3 fill-current" />
                    <span>Repasar estas ({filteredCards.length})</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleExportTsv}
                    title="Exportar tarjetas filtradas a TSV (compatible con Anki)"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-surface hover:bg-elevated border border-white/[0.08] px-2.5 py-1.5 text-[12px] font-medium text-label-2 hover:text-label transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">.tsv</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Modos de prioridad (Examen · Activo · Mantenimiento PAU · Sin prioridad) */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-surface/70 border border-white/[0.07] p-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPriorityFilter("all")}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[12px] font-medium border transition-colors",
                  priorityFilter === "all"
                    ? "bg-elevated-2 border-white/[0.15] text-label"
                    : "bg-canvas/50 border-white/[0.06] text-label-2 hover:text-label",
                )}
              >
                <span>Todas</span>
                <span className="text-[11px] font-mono text-label-3 tabular-nums">
                  {flashcards.length}
                </span>
              </button>

              {FLASHCARD_PRIORITIES.map((pid) => {
                const meta = FLASHCARD_PRIORITY_META[pid];
                const bucket = prioritySummary[pid];
                const active = priorityFilter === pid;
                return (
                  <button
                    key={pid}
                    type="button"
                    onClick={() => setPriorityFilter((curr) => (curr === pid ? "all" : pid))}
                    title={meta.description}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[12px] font-medium border transition-colors",
                      active
                        ? meta.activeBtnClass
                        : "bg-canvas/50 border-white/[0.06] text-label-2 hover:text-label",
                    )}
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: meta.dotColor }}
                    />
                    <span>{meta.label}</span>
                    <span className="text-[11px] font-mono opacity-75 tabular-nums">
                      {bucket.total}
                    </span>
                    {bucket.due > 0 && (
                      <span className="rounded-full bg-white/[0.1] px-1.5 py-0 text-[10px] font-mono tabular-nums">
                        {bucket.due} hoy
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {priorityFilter !== "all" && prioritySummary[priorityFilter].total > 0 && (
              <button
                type="button"
                onClick={() => {
                  const bucket = prioritySummary[priorityFilter];
                  const queue = bucket.dueCards.length > 0 ? bucket.dueCards : bucket.cards;
                  startReview(queue, FLASHCARD_PRIORITY_META[priorityFilter].label);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-accent hover:bg-accent-hover px-3 py-1.5 text-[12px] font-medium text-white transition-colors"
              >
                <Play className="w-3 h-3 fill-current" />
                <span>
                  Repasar {FLASHCARD_PRIORITY_META[priorityFilter].shortLabel} (
                  {prioritySummary[priorityFilter].due > 0
                    ? prioritySummary[priorityFilter].due
                    : prioritySummary[priorityFilter].total}
                  )
                </span>
              </button>
            )}
          </div>

          {/* Chips rápidos de etiquetas */}
          {allTags.length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="inline-flex items-center gap-1 text-[11px] text-label-3 mr-1">
                <Tag className="w-3 h-3" />
                <span>Etiquetas:</span>
              </span>
              <button
                type="button"
                onClick={() => setTagFilter("all")}
                className={cn(
                  "rounded-lg px-2 py-0.5 text-[11px] font-medium border transition-colors",
                  tagFilter === "all"
                    ? "bg-elevated-2 border-white/[0.15] text-label"
                    : "bg-surface border-white/[0.06] text-label-3 hover:text-label-2",
                )}
              >
                Todas
              </button>
              {allTags.map(([tag, count]) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setTagFilter((prev) => (prev === tag ? "all" : tag))}
                  className={cn(
                    "rounded-lg px-2 py-0.5 text-[11px] font-medium border transition-colors",
                    tagFilter === tag
                      ? "bg-accent/18 border-accent/40 text-accent"
                      : "bg-surface border-white/[0.06] text-label-2 hover:text-label",
                  )}
                >
                  #{tag} <span className="opacity-60">{count}</span>
                </button>
              ))}
            </div>
          )}

          {filteredCards.length === 0 ? (
            <div className="rounded-2xl bg-surface border border-white/[0.07] p-10 text-center space-y-3">
              <div className="w-11 h-11 rounded-2xl bg-elevated border border-white/[0.08] flex items-center justify-center text-accent mx-auto">
                <Layers className="w-5 h-5" />
              </div>
              <div className="space-y-1 max-w-md mx-auto">
                <div className="text-[14.5px] font-semibold text-label">
                  {flashcards.length === 0
                    ? "Todavía no tienes flashcards"
                    : "Ninguna tarjeta coincide con este filtro"}
                </div>
                <p className="text-[13px] text-label-2">
                  {flashcards.length === 0
                    ? "Escribe con sintaxis RemNote (>>, <>, ::, ;;, >>>, {{hueco}}) en tus apuntes o genera tarjetas con IA."
                    : "Prueba a cambiar la búsqueda o el filtro de asignatura."}
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              {filteredCards.map((card) => {
                const subj = subjectMap.get(card.subjectId);
                const due = isCardDue(card);
                const effPriority = getEffectiveCardPriority(card, notePriorities, cardPriorities);
                const effMeta = FLASHCARD_PRIORITY_META[effPriority];
                return (
                  <div
                    key={card.id}
                    className="rounded-2xl bg-surface border border-white/[0.07] hover:border-white/[0.12] p-4 transition-colors space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0 flex-wrap">
                        {subj && (
                          <span
                            className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium"
                            style={{
                              backgroundColor: `${subj.color}20`,
                              color: subj.color,
                            }}
                          >
                            <SubjectIcon icon={subj.icon} className="w-3 h-3" />
                            <span>{subj.name}</span>
                          </span>
                        )}
                        <span className="text-[11px] text-label-3">
                          {flashcardTypeLabel(card.cardType)}
                        </span>
                        {card.parentContext && (
                          <span className="text-[11px] text-label-3 truncate max-w-xs">
                            · {card.parentContext}
                          </span>
                        )}
                        {card.tags.map((t) => (
                          <span
                            key={t}
                            className="rounded bg-white/[0.05] px-1.5 py-0.5 text-[10.5px] text-label-2"
                          >
                            #{t}
                          </span>
                        ))}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {onChangeCardPriority ? (
                          <select
                            value={effPriority}
                            onChange={(e) =>
                              onChangeCardPriority(card.id, e.target.value as FlashcardPriority)
                            }
                            aria-label="Cambiar prioridad de la flashcard"
                            title={effMeta.description}
                            className={cn(
                              "rounded-md border px-2 py-0.5 text-[11px] font-medium focus:outline-none cursor-pointer",
                              effMeta.badgeClass,
                            )}
                          >
                            {(["none", "maintenance", "active", "exam"] as const).map((pid) => (
                              <option key={pid} value={pid} className="bg-elevated text-label">
                                {FLASHCARD_PRIORITY_META[pid].label}
                              </option>
                            ))}
                          </select>
                        ) : (
                          effPriority !== "none" && (
                            <span
                              className={cn(
                                "rounded-md border px-2 py-0.5 text-[11px] font-medium",
                                effMeta.badgeClass,
                              )}
                            >
                              {effMeta.shortLabel}
                            </span>
                          )
                        )}

                        <span
                          className={cn(
                            "rounded-md px-2 py-0.5 text-[11px] font-medium",
                            due
                              ? "bg-accent/15 text-accent"
                              : "bg-white/[0.05] text-label-3",
                          )}
                        >
                          {due ? "Pendiente" : `Próximo ${formatRelative(card.dueAt)}`}
                        </span>

                        {card.noteId && (
                          <button
                            type="button"
                            onClick={() => onOpenNote(card.subjectId, card.noteId!)}
                            title="Ir al apunte original"
                            className="p-1.5 rounded-lg text-label-3 hover:text-label hover:bg-white/[0.06] transition-colors"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setModalState({ open: true, editing: card })}
                          title="Editar flashcard"
                          className="p-1.5 rounded-lg text-label-3 hover:text-label hover:bg-white/[0.06] transition-colors"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeletingCard(card)}
                          title="Eliminar flashcard"
                          className="p-1.5 rounded-lg text-label-3 hover:text-sys-red hover:bg-sys-red/10 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {card.imageOcclusion ? (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-center">
                        <ImageOcclusionView
                          repo={repo}
                          data={card.imageOcclusion}
                          revealed={false}
                          compact
                        />
                        <div className="rounded-xl bg-canvas/70 border border-white/[0.05] px-3.5 py-2.5 space-y-1">
                          <div className="text-[10px] uppercase tracking-wider text-label-3">
                            Oclusión · Grupo #{card.imageOcclusion.targetGroup}
                          </div>
                          <div className="text-[13px] text-label">{card.front}</div>
                          <div className="text-[11.5px] text-label-3">
                            {card.imageOcclusion.boxes.length}{" "}
                            {card.imageOcclusion.boxes.length === 1 ? "caja" : "cajas"} ·{" "}
                            {card.imageOcclusion.mode === "hide_all_guess_one"
                              ? "Ocultar todas, preguntar una"
                              : "Ocultar solo objetivo"}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div className="rounded-xl bg-canvas/70 border border-white/[0.05] px-3.5 py-2.5">
                          <div className="text-[10px] uppercase tracking-wider text-label-3 mb-1">
                            Anverso
                          </div>
                          <FlashcardContent content={card.front} compact />
                        </div>
                        <div className="rounded-xl bg-canvas/70 border border-white/[0.05] px-3.5 py-2.5">
                          <div className="text-[10px] uppercase tracking-wider text-label-3 mb-1">
                            Reverso
                          </div>
                          <FlashcardContent content={card.back} compact />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Modal crear/editar flashcard manual */}
      <FlashcardModal
        open={modalState.open}
        subjects={subjects}
        defaultSubjectId={
          subjectFilter !== "all" ? subjectFilter : activeSubjectId ?? subjects[0]?.id ?? null
        }
        editing={modalState.editing}
        initialPriority={
          modalState.editing
            ? getEffectiveCardPriority(modalState.editing, notePriorities, cardPriorities)
            : priorityFilter !== "all"
              ? priorityFilter
              : "none"
        }
        onClose={() => setModalState({ open: false, editing: null })}
        onCreate={onCreateFlashcard}
        onUpdate={async (id, patch) => {
          await onUpdateFlashcard(id, patch);
        }}
      />

      {/* Modal crear flashcards por Oclusión de Imagen */}
      <ImageOcclusionModal
        open={occlusionOpen}
        repo={repo}
        subjects={subjects}
        defaultSubjectId={
          subjectFilter !== "all" ? subjectFilter : activeSubjectId ?? subjects[0]?.id ?? null
        }
        onClose={() => setOcclusionOpen(false)}
        onCreateCards={onCreateManyFlashcards}
      />

      {/* Modal recordatorios push */}
      <FlashcardRemindersModal
        open={remindersOpen}
        onClose={() => setRemindersOpen(false)}
        dueCount={summary.due}
        currentStreak={stats.currentStreak}
        todayReviews={stats.todayReviews}
        onStatusChange={setRemindersActive}
      />

      {/* Confirmación de borrado */}
      <Modal
        open={deletingCard !== null}
        onClose={() => setDeletingCard(null)}
        title="Eliminar flashcard"
        subtitle="Esta acción no se puede deshacer."
        maxWidthClass="max-w-sm"
      >
        <div className="space-y-4">
          <p className="text-[13px] text-label-2">
            ¿Seguro que quieres eliminar esta tarjeta de tu mazo?
          </p>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setDeletingCard(null)}
              className="rounded-xl px-3.5 py-2 text-[13px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06]"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={async () => {
                if (!deletingCard) return;
                const id = deletingCard.id;
                setDeletingCard(null);
                await onDeleteFlashcard(id);
              }}
              className="rounded-xl bg-sys-red hover:bg-sys-red/90 px-4 py-2 text-[13px] font-medium text-white"
            >
              Eliminar
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

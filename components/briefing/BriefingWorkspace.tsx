"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  ArrowUpRight,
  BookmarkCheck,
  BookmarkPlus,
  CalendarDays,
  Cloud,
  ExternalLink,
  GraduationCap,
  HardDrive,
  Info,
  LoaderCircle,
  PanelRight,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Wallet,
  X,
} from "lucide-react";
import { AGENDA_DEMO_KEY } from "@/components/agenda/AgendaWorkspace";
import { Money, usePrivacyMode } from "@/components/finance/PrivacyValue";
import { ResizableAside } from "@/components/ui/ResizablePanel";
import { BRIEFING_CATEGORY_MAP, DEFAULT_BRIEFING_PREFERENCES } from "@/lib/briefing-catalog";
import { formatExamCountdown, getDaysUntilExam } from "@/lib/exam-scheduler";
import { formatPct } from "@/lib/finance-catalog";
import { ensureFinanceSeed } from "@/lib/finance-seed";
import { isCardDue } from "@/lib/fsrs";
import { createDemoEmails, createDemoEvents } from "@/lib/google-demo";
import { ensureSeed } from "@/lib/seed";
import { pullUserSettingsFromCloud } from "@/lib/user-settings-sync";
import { dispatchOpenStorageModal } from "@/lib/shell-events";
import {
  BRIEFING_STATE_KEY,
  readStoredState,
  writeStoredState,
  type PersistedBriefingState,
} from "@/lib/session-state";
import { getRepository, isSupabaseConfigured, type Repository } from "@/lib/storage";
import { LocalRepository } from "@/lib/storage-local";
import { useStudyRhythm } from "@/lib/study-rhythm";
import { getSupabase } from "@/lib/supabase-client";
import type {
  Account,
  BriefingNewsItem,
  BriefingPreferences,
  BriefingPreferencesInput,
  DailyBriefing,
  DailyBriefingInput,
  Exam,
  Flashcard,
  GoogleSummaryResponse,
  Note,
  PortfolioPosition,
  QuotesResponse,
  Subject,
} from "@/lib/types";
import { cn, formatRelative, getLocalDateKey, sanitizeExternalUrl } from "@/lib/utils";
import { BriefingAIPanel } from "./BriefingAIPanel";
import { BriefingSettingsModal } from "./BriefingSettingsModal";
import { SaveToStudyModal } from "./SaveToStudyModal";

const KEY_INDICATORS = [
  { symbol: "^NDX", label: "Nasdaq 100" },
  { symbol: "^IBEX", label: "IBEX 35" },
  { symbol: "GC=F", label: "Oro" },
] as const;

function subscribeClock(cb: () => void) {
  const id = window.setInterval(cb, 60_000);
  return () => window.clearInterval(id);
}

function getHeaderTimeSnapshot(): string {
  const now = new Date();
  const hour = now.getHours();
  const greeting =
    hour >= 5 && hour < 13
      ? "Buenos días"
      : hour >= 13 && hour < 21
        ? "Buenas tardes"
        : "Buenas noches";
  const rawDate = new Intl.DateTimeFormat("es-ES", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(now);
  const dateLabel = rawDate.charAt(0).toUpperCase() + rawDate.slice(1);
  return `${greeting}::${dateLabel}::${getLocalDateKey(now)}`;
}

export function BriefingWorkspace() {
  const [privacy] = usePrivacyMode();
  const timeSnapshot = useSyncExternalStore(
    subscribeClock,
    getHeaderTimeSnapshot,
    () => "Buenos días::Hoy::",
  );
  const [greeting, formattedDate, clientDateKey] = timeSnapshot.split("::");
  const todayKey = clientDateKey || getLocalDateKey();

  const [repo, setRepo] = useState<Repository | null>(null);
  const [needsAuth, setNeedsAuth] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Pulso económico
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [positions, setPositions] = useState<PortfolioPosition[]>([]);
  const [quotesData, setQuotesData] = useState<QuotesResponse | null>(null);

  // Pulso de estudio
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [latestNote, setLatestNote] = useState<Note | null>(null);
  const [flashcards, setFlashcards] = useState<Flashcard[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);

  // Pulso Agenda y Correo (Fase 4)
  const [googleSummary, setGoogleSummary] = useState<GoogleSummaryResponse | null>(null);
  const [agendaDemoOn, setAgendaDemoOn] = useState(true);

  // Briefing y preferencias
  const [preferences, setPreferences] = useState<BriefingPreferences>(
    DEFAULT_BRIEFING_PREFERENCES,
  );
  const [briefing, setBriefing] = useState<DailyBriefing | null>(null);
  const [regenerating, setRegenerating] = useState(false);

  // Interacción: Panel IA + Modales
  const [rightOpen, setRightOpen] = useState(false);
  const [aiExpanded, setAiExpanded] = useState(false);
  const [mobileAiOpen, setMobileAiOpen] = useState(false);
  const [selectedNews, setSelectedNews] = useState<BriefingNewsItem | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { examShield, toggleExamShield } = useStudyRhythm();
  const [revealDuringShield, setRevealDuringShield] = useState(false);
  const [saveModal, setSaveModal] = useState<{
    open: boolean;
    item: BriefingNewsItem | null;
    customMarkdown?: string | null;
  }>({ open: false, item: null, customMarkdown: null });
  const [savedStudyLinks, setSavedStudyLinks] = useState<
    Record<string, { subjectId: string; noteId: string; subjectName: string }>
  >({});
  const bootstrappedUserRef = useRef<string | null | undefined>(undefined);

  const fetchAndPersistBriefing = useCallback(
    async (
      activeRepo: Repository,
      date: string,
      prefs: BriefingPreferencesInput,
      force: boolean,
    ) => {
      setRegenerating(true);
      setErrorBanner(null);
      try {
        const res = await fetch("/api/briefing/news", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ date, force, preferences: prefs }),
        });
        if (!res.ok) {
          throw new Error("No se pudo generar el briefing de hoy.");
        }
        const payload = (await res.json()) as DailyBriefingInput;
        const saved = await activeRepo.saveDailyBriefing(payload);
        setBriefing(saved);
        setSelectedNews((prev) => {
          if (prev && saved.items.some((i) => i.id === prev.id)) return prev;
          return saved.items[0] ?? null;
        });
      } catch (err) {
        setErrorBanner(
          err instanceof Error ? err.message : "Error al actualizar el briefing.",
        );
      } finally {
        setRegenerating(false);
      }
    },
    [],
  );

  const bootstrap = useCallback(
    async (activeRepo: Repository) => {
      setLoading(true);
      setErrorBanner(null);
      const dateKey = getLocalDateKey();

      try {
        await Promise.all([ensureSeed(activeRepo), ensureFinanceSeed(activeRepo)]);
        void pullUserSettingsFromCloud(activeRepo);

        const [accList, posList, subjList, lastNote, prefs, cachedBriefing, cardList, examList] =
          await Promise.all([
            activeRepo.listAccounts(),
            activeRepo.listPositions(),
            activeRepo.listSubjects(),
            activeRepo.getLatestNote(),
            activeRepo.getBriefingPreferences(),
            activeRepo.getDailyBriefing(dateKey),
            activeRepo.listFlashcards().catch(() => [] as Flashcard[]),
            activeRepo.listExams().catch(() => [] as Exam[]),
          ]);

        setAccounts(accList);
        setPositions(posList);
        setSubjects(subjList);
        setLatestNote(lastNote);
        setPreferences(prefs);
        setFlashcards(cardList);
        setExams(examList);

        // Cotizaciones en segundo plano para el Pulso Económico
        const tickers = posList.map((p) => p.ticker);
        const qs = tickers.length ? `?symbols=${encodeURIComponent(tickers.join(","))}` : "";
        fetch(`/api/finance/quotes${qs}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((data: QuotesResponse | null) => {
            if (data) setQuotesData(data);
          })
          .catch(() => undefined);

        // Pulso Agenda y Correo en segundo plano
        try {
          const demoFlag = window.localStorage.getItem(AGENDA_DEMO_KEY);
          setAgendaDemoOn(demoFlag !== "0");
        } catch {
          // keep default
        }
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Madrid";
        fetch(`/api/google/summary?tz=${encodeURIComponent(tz)}`, { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : null))
          .then((data: GoogleSummaryResponse | null) => {
            if (data) setGoogleSummary(data);
          })
          .catch(() => undefined);

        const savedBriefing = readStoredState<PersistedBriefingState>(BRIEFING_STATE_KEY);
        if (typeof savedBriefing?.rightOpen === "boolean") {
          setRightOpen(savedBriefing.rightOpen);
        }

        if (cachedBriefing && cachedBriefing.items.length > 0) {
          setBriefing(cachedBriefing);
          const restoredNews =
            (savedBriefing?.selectedNewsId
              ? cachedBriefing.items.find((i) => i.id === savedBriefing.selectedNewsId)
              : null) ??
            cachedBriefing.items[0] ??
            null;
          setSelectedNews(restoredNews);
        } else {
          await fetchAndPersistBriefing(activeRepo, dateKey, prefs, false);
        }
      } catch (err) {
        setErrorBanner(
          err instanceof Error ? err.message : "No se pudieron cargar los datos del inicio.",
        );
      } finally {
        setLoading(false);
      }
    },
    [fetchAndPersistBriefing],
  );

  useEffect(() => {
    let active = true;

    async function init() {
      let currentUserId: string | null = "local";
      if (isSupabaseConfigured()) {
        const sb = getSupabase();
        const { data } = (await sb?.auth.getSession()) ?? { data: { session: null } };
        if (!data.session) {
          bootstrappedUserRef.current = null;
          if (active) {
            setNeedsAuth(true);
            setLoading(false);
          }
          return;
        }
        currentUserId = data.session.user.id;
      }
      bootstrappedUserRef.current = currentUserId;
      const r = await getRepository();
      if (!active) return;
      setRepo(r);
      await bootstrap(r);
    }

    void init();

    const sb = isSupabaseConfigured() ? getSupabase() : null;
    const sub = sb?.auth.onAuthStateChange(async (event, session) => {
      if (!active) return;
      if (event === "SIGNED_OUT") {
        bootstrappedUserRef.current = null;
        setNeedsAuth(true);
        return;
      }
      if (session) {
        if (bootstrappedUserRef.current === session.user.id) return;
        bootstrappedUserRef.current = session.user.id;
        setNeedsAuth(false);
        const r = await getRepository();
        if (!active) return;
        setRepo(r);
        await bootstrap(r);
      }
    });

    return () => {
      active = false;
      sub?.data.subscription.unsubscribe();
    };
  }, [bootstrap]);

  useEffect(() => {
    if (loading || needsAuth) return;
    writeStoredState<PersistedBriefingState>(BRIEFING_STATE_KEY, {
      selectedNewsId: selectedNews?.id ?? null,
      rightOpen,
    });
  }, [loading, needsAuth, selectedNews?.id, rightOpen]);

  async function useLocalFallback() {
    bootstrappedUserRef.current = "local";
    const local = new LocalRepository();
    setNeedsAuth(false);
    setRepo(local);
    await bootstrap(local);
  }

  const netWorthEur = useMemo(() => {
    const liquidity = accounts.reduce((sum, a) => sum + a.balance, 0);
    const quotes = quotesData?.quotes ?? {};
    const portfolio = positions.reduce((sum, pos) => {
      const unitEur = quotes[pos.ticker]?.priceEur ?? pos.avgBuyPriceEur;
      return sum + pos.shares * unitEur;
    }, 0);
    return liquidity + portfolio;
  }, [accounts, positions, quotesData]);

  const latestSubject = useMemo(
    () => (latestNote ? subjects.find((s) => s.id === latestNote.subjectId) ?? null : null),
    [latestNote, subjects],
  );

  const dueFlashcardsCount = useMemo(
    () => flashcards.filter((c) => isCardDue(c)).length,
    [flashcards],
  );

  const nextExam = useMemo(() => {
    const upcoming = exams
      .map((exam) => ({ exam, days: getDaysUntilExam(exam.examDate) }))
      .filter((item) => item.days >= 0)
      .sort((a, b) => a.days - b.days);
    return upcoming[0] ?? null;
  }, [exams]);

  function handleDeepenNews(item: BriefingNewsItem) {
    setSelectedNews(item);
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      setMobileAiOpen(true);
    } else {
      setRightOpen(true);
    }
  }

  async function handleSavePreferences(
    nextInput: BriefingPreferencesInput,
    regenerate: boolean,
  ) {
    if (!repo) return;
    const saved = await repo.saveBriefingPreferences(nextInput);
    setPreferences(saved);
    if (regenerate) {
      await fetchAndPersistBriefing(repo, todayKey, saved, true);
    }
  }

  if (needsAuth) {
    return (
      <div className="flex-1 flex items-center justify-center p-6 bg-base">
        <div className="max-w-md w-full rounded-xl bg-surface border border-white/[0.08] p-6 space-y-4 text-center">
          <div className="w-10 h-10 rounded-lg bg-elevated border border-white/[0.08] text-label-2 flex items-center justify-center mx-auto">
            <Cloud className="w-5 h-5" />
          </div>
          <h1 className="text-lg font-semibold text-label">Conecta tu cuenta de Supabase</h1>
          <p className="text-[13.5px] text-label-2 leading-relaxed">
            Inicia sesión para sincronizar tu briefing entre dispositivos, o continúa con
            almacenamiento local.
          </p>
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => dispatchOpenStorageModal()}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-accent hover:bg-accent-hover px-4 py-2 text-[13.5px] font-medium text-white transition-colors"
            >
              <Cloud className="w-4 h-4" />
              <span>Iniciar sesión en Supabase</span>
            </button>
            <button
              type="button"
              onClick={useLocalFallback}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-elevated hover:bg-elevated-2 border border-white/[0.09] px-4 py-2 text-[13.5px] font-medium text-label transition-colors"
            >
              <HardDrive className="w-4 h-4 text-label-2" />
              <span>Usar almacenamiento local ahora</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (loading || !repo) {
    return (
      <div className="flex-1 flex items-center justify-center bg-base text-label-2 gap-2.5 text-[13.5px]">
        <LoaderCircle className="w-4 h-4 animate-spin text-accent" />
        <span>Preparando tu briefing matinal…</span>
      </div>
    );
  }

  const quotes = quotesData?.quotes ?? {};
  const items = briefing?.items ?? [];
  const showDistractions = !examShield || revealDuringShield;
  const examSoon = Boolean(nextExam && nextExam.days <= 5);

  return (
    <div className="flex flex-col h-full min-h-0 bg-base">
      {/* Barra superior compacta */}
      <header className="h-11 shrink-0 flex items-center justify-between gap-2 px-4 border-b border-white/[0.06] bg-canvas/80">
        <div className="flex items-center gap-2.5 min-w-0">
          <h1 className="text-[13.5px] font-semibold text-label truncate">Morning Briefing</h1>
          {briefing && showDistractions && (
            <span className="hidden sm:inline text-[11px] font-mono text-label-3 truncate">
              {briefing.sourcesUsed} fuentes ·{" "}
              {briefing.aiGenerated ? "Curación IA" : "Edición RSS"}
            </span>
          )}
          {errorBanner && (
            <span className="text-[12px] text-sys-red truncate max-w-xs">{errorBanner}</span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (examShield) setRevealDuringShield(false);
              toggleExamShield();
            }}
            title={
              examShield
                ? "Modo Blindaje activo: silencia noticias y mercados en épocas de examen"
                : "Activar Modo Blindaje de Exámenes para centrar el inicio en estudio y agenda"
            }
            className={cn(
              "relative inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors",
              examShield
                ? "bg-sys-purple/18 border-sys-purple/40 text-sys-purple"
                : "bg-surface border-white/[0.07] text-label-2 hover:text-label",
            )}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Blindaje Examen</span>
            {!examShield && examSoon && (
              <span
                className="w-1.5 h-1.5 rounded-full bg-sys-orange"
                aria-hidden="true"
              />
            )}
          </button>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            title="Configurar temas y fuentes RSS"
            className="inline-flex items-center gap-1.5 rounded-lg bg-surface border border-white/[0.07] px-2.5 py-1 text-[12px] font-medium text-label-2 hover:text-label transition-colors"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Fuentes</span>
          </button>

          <button
            type="button"
            disabled={regenerating}
            onClick={() => void fetchAndPersistBriefing(repo, todayKey, preferences, true)}
            title="Regenerar briefing ahora"
            className="inline-flex items-center gap-1.5 rounded-lg bg-surface border border-white/[0.07] px-2.5 py-1 text-[12px] font-medium text-label-2 hover:text-label disabled:opacity-50 transition-colors"
          >
            <RefreshCw className={cn("w-3.5 h-3.5", regenerating && "animate-spin text-accent")} />
            <span className="hidden sm:inline">
              {regenerating ? "Actualizando…" : "Regenerar briefing"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setRightOpen((v) => !v)}
            className={cn(
              "hidden md:inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12px] font-medium border transition-colors",
              rightOpen
                ? "bg-white/[0.08] border-white/[0.12] text-label"
                : "bg-surface border-white/[0.07] text-label-2 hover:text-label",
            )}
          >
            <PanelRight className="w-3.5 h-3.5 text-label-2" />
            <span>Profundizar</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileAiOpen(true)}
            className="md:hidden inline-flex items-center gap-1.5 rounded-lg bg-surface border border-white/[0.07] px-2.5 py-1 text-[12px] font-medium text-label"
          >
            <PanelRight className="w-3.5 h-3.5 text-label-2" />
            <span>IA</span>
          </button>
        </div>
      </header>

      {/* Cuerpo editorial + panel lateral IA */}
      <div className="flex-1 min-h-0 flex relative overflow-hidden">
        <div className="flex-1 min-w-0 h-full overflow-y-auto">
          <div className="max-w-4xl mx-auto px-5 sm:px-8 py-7 sm:py-10 space-y-9">
            {/* 1. Cabecera editorial */}
            <section className="space-y-5 animate-fade-in">
              <header className="space-y-1.5">
                <p className="text-[12px] font-mono text-label-3 tracking-wide">
                  {formattedDate}
                </p>
                <h2 className="font-display text-3xl sm:text-[34px] font-semibold tracking-tight text-label leading-tight">
                  {greeting}.
                </h2>
              </header>

              {/* Franja compacta de Pulso Diario */}
              <div
                className={cn(
                  "grid grid-cols-1 gap-3",
                  showDistractions ? "md:grid-cols-3" : "md:grid-cols-2",
                )}
              >
                {/* Tarjeta 1: Pulso Económico (oculta bajo Blindaje salvo que el usuario lo muestre) */}
                {showDistractions && (
                  <Link
                    href="/economia"
                    className="group rounded-xl bg-surface hover:bg-elevated border border-white/[0.07] hover:border-white/[0.14] p-4 transition-colors flex flex-col justify-between gap-3"
                  >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-[0.1em] text-label-3">
                      <Wallet className="w-3.5 h-3.5 text-accent" />
                      <span>Pulso económico</span>
                    </span>
                    <ArrowUpRight className="w-3.5 h-3.5 text-label-3 group-hover:text-label transition-colors" />
                  </div>

                  <div>
                    <div className="text-[20px] font-semibold tracking-tight text-label">
                      <Money value={netWorthEur} hidden={privacy} />
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                      {KEY_INDICATORS.map((ind) => {
                        const q = quotes[ind.symbol];
                        const pct = q?.changePercent;
                        const up = (pct ?? 0) >= 0;
                        return (
                          <span
                            key={ind.symbol}
                            className="inline-flex items-center gap-1 text-[11px] font-mono tabular-nums"
                          >
                            <span className="text-label-3">{ind.label}</span>
                            <span
                              className={cn(
                                pct === undefined
                                  ? "text-label-3"
                                  : up
                                    ? "text-sys-green"
                                    : "text-sys-red",
                              )}
                            >
                              {pct !== undefined ? formatPct(pct, { signed: true }) : "—"}
                            </span>
                          </span>
                        );
                      })}
                    </div>
                  </div>
                </Link>
                )}

                {/* Tarjeta 2: Estudio (Repaso diario + Próximo examen) */}
                <div className="group rounded-xl bg-surface hover:bg-elevated border border-white/[0.07] hover:border-white/[0.14] p-4 transition-colors flex flex-col justify-between gap-3">
                  <div className="flex items-center justify-between gap-2">
                    <Link
                      href={
                        dueFlashcardsCount > 0
                          ? "/flashcards?autostart=1"
                          : nextExam
                            ? "/estudio?tab=exams"
                            : latestNote
                              ? `/estudio?subject=${encodeURIComponent(latestNote.subjectId)}&note=${encodeURIComponent(latestNote.id)}`
                              : "/estudio"
                      }
                      className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-[0.1em] text-label-3 hover:text-label transition-colors"
                    >
                      <GraduationCap className="w-3.5 h-3.5 text-sys-purple" />
                      <span>Estudio hoy</span>
                    </Link>

                    <Link
                      href={
                        dueFlashcardsCount > 0
                          ? "/flashcards?autostart=1"
                          : "/flashcards"
                      }
                      aria-label="Abrir sesión de estudio"
                    >
                      <ArrowUpRight className="w-3.5 h-3.5 text-label-3 group-hover:text-label transition-colors" />
                    </Link>
                  </div>

                  <div className="min-w-0 space-y-2">
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="text-[14.5px] font-semibold text-label tabular-nums">
                        {dueFlashcardsCount > 0
                          ? `${dueFlashcardsCount} ${dueFlashcardsCount === 1 ? "tarjeta pendiente" : "tarjetas pendientes"}`
                          : "Repasos al día"}
                      </div>
                      {flashcards.length > 0 && (
                        <span className="text-[11px] font-mono text-label-3 shrink-0">
                          {flashcards.length} total
                        </span>
                      )}
                    </div>

                    {nextExam ? (
                      <Link
                        href="/estudio?tab=exams"
                        className="flex items-center justify-between gap-2 rounded-lg bg-canvas/70 border border-white/[0.06] px-2.5 py-1.5 hover:border-white/[0.12] transition-colors"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          {nextExam.exam.modality === "pau" && (
                            <span className="rounded px-1.5 py-0.2 bg-sys-purple/20 text-sys-purple text-[10px] font-semibold shrink-0">
                              PAU
                            </span>
                          )}
                          <span className="text-[12px] text-label truncate">
                            {nextExam.exam.title}
                          </span>
                        </div>
                        <span className="text-[11px] font-mono text-sys-orange shrink-0">
                          {formatExamCountdown(nextExam.days)}
                        </span>
                      </Link>
                    ) : latestNote ? (
                      <div className="flex items-center gap-1.5 text-[11.5px] text-label-3 truncate">
                        {latestSubject && (
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: latestSubject.color }}
                          />
                        )}
                        <span className="truncate">
                          {latestNote.title || "Sin título"} · {formatRelative(latestNote.updatedAt)}
                        </span>
                      </div>
                    ) : (
                      <div className="text-[12px] text-label-3">
                        Crea apuntes o flashcards para empezar
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-0.5 text-[11.5px]">
                      <Link
                        href={
                          dueFlashcardsCount > 0
                            ? "/flashcards?autostart=1"
                            : "/flashcards"
                        }
                        className="text-accent hover:text-accent-hover font-medium transition-colors"
                      >
                        {dueFlashcardsCount > 0 ? "Empezar sesión de hoy →" : "Ir a Flashcards →"}
                      </Link>
                      {latestNote && (
                        <Link
                          href={`/estudio?subject=${encodeURIComponent(latestNote.subjectId)}&note=${encodeURIComponent(latestNote.id)}`}
                          className="text-label-3 hover:text-label-2 transition-colors truncate"
                        >
                          Apunte
                        </Link>
                      )}
                    </div>
                  </div>
                </div>

                {/* Tarjeta 3: Agenda y Correo (en tiempo real o demo) */}
                <Link
                  href="/agenda"
                  className="group rounded-xl bg-surface hover:bg-elevated border border-white/[0.07] hover:border-white/[0.14] p-4 transition-colors flex flex-col justify-between gap-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-[0.1em] text-label-3">
                      <CalendarDays className="w-3.5 h-3.5 text-sys-teal" />
                      <span>Agenda y correo</span>
                    </span>
                    <ArrowUpRight className="w-3.5 h-3.5 text-label-3 group-hover:text-label transition-colors" />
                  </div>

                  {(() => {
                    const isConnected = Boolean(googleSummary?.connected);
                    const showPreview = isConnected || agendaDemoOn;
                    if (!showPreview) {
                      return (
                        <div>
                          <div className="text-[13.5px] font-medium text-label leading-snug">
                            Conectar Google Calendar y Gmail
                          </div>
                          <div className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] font-mono text-label-3">
                            <span className="w-1.5 h-1.5 rounded-full bg-label-4" />
                            <span>OAuth pendiente</span>
                          </div>
                        </div>
                      );
                    }

                    const rawToday = isConnected
                      ? googleSummary?.todayEvents ?? []
                      : createDemoEvents().filter(
                          (ev) => ev.start.slice(0, 10) === todayKey,
                        );
                    const unread = isConnected
                      ? googleSummary?.unreadCount ?? 0
                      : createDemoEmails().filter((m) => m.unread).length;
                    const upcomingToday = rawToday.slice(0, 2);

                    return (
                      <div className="space-y-2 min-w-0">
                        {upcomingToday.length > 0 ? (
                          <div className="space-y-1">
                            {upcomingToday.map((ev) => (
                              <div
                                key={ev.id}
                                className="flex items-center gap-2 text-[12.5px] min-w-0"
                              >
                                <span
                                  className="w-1.5 h-1.5 rounded-full shrink-0"
                                  style={{ backgroundColor: ev.color }}
                                />
                                <span className="font-mono text-[11px] text-label-3 tabular-nums shrink-0">
                                  {ev.allDay
                                    ? "Día"
                                    : new Date(ev.start).toLocaleTimeString("es-ES", {
                                        hour: "2-digit",
                                        minute: "2-digit",
                                        hour12: false,
                                      })}
                                </span>
                                <span className="text-label font-medium truncate">
                                  {ev.title}
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="text-[13px] font-medium text-label">
                            Sin más eventos hoy
                          </div>
                        )}

                        <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-label-3">
                          <span className="inline-flex items-center gap-1.5">
                            <span
                              className={cn(
                                "w-1.5 h-1.5 rounded-full",
                                isConnected ? "bg-sys-green" : "bg-sys-teal/70",
                              )}
                            />
                            <span>
                              {unread === 0
                                ? "Bandeja al día"
                                : `${unread} ${unread === 1 ? "correo sin leer" : "correos sin leer"}`}
                            </span>
                          </span>
                          {!isConnected && <span>Demo</span>}
                        </div>
                      </div>
                    );
                  })()}
                </Link>
              </div>
            </section>

            {!showDistractions ? (
              <section className="rounded-xl bg-surface border border-sys-purple/25 p-6 sm:p-7 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1.5">
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-[0.12em] text-sys-purple">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>Modo Blindaje de Exámenes activo</span>
                    </div>
                    <h3 className="text-[17px] font-semibold text-label">
                      Noticias y mercados silenciados para proteger tu foco.
                    </h3>
                    <p className="text-[13px] text-label-2 leading-relaxed">
                      {nextExam
                        ? `Próximo hito: ${nextExam.exam.title} (${formatExamCountdown(nextExam.days)}). `
                        : ""}
                      {dueFlashcardsCount > 0
                        ? `Tienes ${dueFlashcardsCount} ${dueFlashcardsCount === 1 ? "tarjeta pendiente" : "tarjetas pendientes"} para consolidar hoy.`
                        : "Tus repasos están al día; aprovecha para un simulacro PAU o avanzar temario."}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <Link
                    href={dueFlashcardsCount > 0 ? "/flashcards?autostart=1" : "/estudio?tab=exams"}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-accent hover:bg-accent-hover px-4 py-2 text-[13px] font-semibold text-white transition-colors"
                  >
                    <span>
                      {dueFlashcardsCount > 0 ? "Empezar repaso de hoy" : "Ir a Exámenes y PAU"}
                    </span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </Link>

                  <button
                    type="button"
                    onClick={() => setRevealDuringShield(true)}
                    className="text-[12px] text-label-3 hover:text-label-2 transition-colors"
                  >
                    Mostrar noticias y mercados igualmente
                  </button>
                </div>
              </section>
            ) : (
              <>
                {examShield && revealDuringShield && (
                  <div className="flex items-center justify-end">
                    <button
                      type="button"
                      onClick={() => setRevealDuringShield(false)}
                      className="text-[11.5px] font-mono text-sys-purple hover:opacity-80 transition-opacity"
                    >
                      Volver a ocultar noticias y mercados
                    </button>
                  </div>
                )}

                {/* 2. Síntesis ejecutiva del día */}
                <section className="rounded-xl bg-surface border border-white/[0.07] p-5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-[0.12em] text-label-3">
                  <Sparkles className="w-3.5 h-3.5 text-accent" />
                  <span>Pulso de la jornada</span>
                </div>
                {briefing && (
                  <span className="text-[11px] font-mono text-label-3">
                    {briefing.date} · {briefing.aiGenerated ? `IA (${briefing.model})` : "RSS"}
                  </span>
                )}
              </div>

              {regenerating && !briefing ? (
                <div className="flex items-center gap-2 text-[13.5px] text-label-2 py-2">
                  <LoaderCircle className="w-4 h-4 animate-spin text-accent" />
                  <span>Recopilando feeds abiertos y redactando la síntesis del día…</span>
                </div>
              ) : (
                <p className="text-[14.5px] text-label/90 leading-relaxed">
                  {briefing?.executiveSummary ||
                    "Pulsa en Regenerar briefing para recopilar las cinco piezas clave de hoy."}
                </p>
              )}

              {briefing && !briefing.aiGenerated && briefing.notice && (
                <div className="pt-1 flex items-start gap-2 text-[12px] text-label-3">
                  <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-label-3" />
                  <span>{briefing.notice}</span>
                </div>
              )}
            </section>

            {/* 3. Las 5 Noticias Más Importantes del Día */}
            <section className="space-y-4 pb-8">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[11px] font-mono uppercase tracking-[0.12em] text-label-3">
                  Las 5 piezas del día
                </h2>
                <span className="text-[11px] font-mono text-label-3">
                  {items.length} seleccionadas
                </span>
              </div>

              {items.length === 0 ? (
                <div className="rounded-xl bg-surface border border-white/[0.07] p-8 text-center space-y-3">
                  <p className="text-[13.5px] text-label-2">
                    No hay noticias cargadas todavía para las fuentes activas.
                  </p>
                  <button
                    type="button"
                    onClick={() => void fetchAndPersistBriefing(repo, todayKey, preferences, true)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-accent hover:bg-accent-hover px-3.5 py-1.5 text-[12.5px] font-medium text-white transition-colors"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Cargar edición de hoy</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  {items.map((item, idx) => {
                    const catMeta = BRIEFING_CATEGORY_MAP[item.categoria];
                    const savedInfo = savedStudyLinks[item.id];
                    const isFocused = rightOpen && selectedNews?.id === item.id;

                    return (
                      <article
                        key={item.id}
                        className={cn(
                          "rounded-xl bg-surface border p-5 sm:p-6 space-y-3.5 transition-colors animate-rise",
                          isFocused
                            ? "border-accent/40 bg-elevated/60"
                            : "border-white/[0.07] hover:border-white/[0.12]",
                        )}
                      >
                        {/* Meta superior */}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11px] font-mono tabular-nums text-label-3">
                              0{idx + 1}
                            </span>
                            <span
                              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium border border-white/[0.08] bg-white/[0.03] text-label-2"
                            >
                              <span
                                className="w-1.5 h-1.5 rounded-full"
                                style={{ backgroundColor: catMeta?.color ?? "#0A84FF" }}
                              />
                              <span>{item.categoria}</span>
                            </span>
                            <span className="text-[12px] text-label-3">
                              {item.fuente}
                            </span>
                          </div>

                          <span className="text-[11px] font-mono text-label-3">
                            {formatRelative(item.fechaPublicacion)}
                          </span>
                        </div>

                        {/* Titular y resumen */}
                        <div className="space-y-2">
                          <h3 className="font-display text-[17.5px] sm:text-[19px] font-semibold tracking-tight text-label leading-snug">
                            {item.titulo}
                          </h3>
                          <p className="text-[14px] text-label-2 leading-relaxed">
                            {item.resumen}
                          </p>
                        </div>

                        {/* Idea clave */}
                        <div className="rounded-lg bg-canvas/80 border border-white/[0.06] px-3.5 py-2.5 text-[13px] text-label/90 leading-relaxed">
                          <span className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-label-3 mr-2">
                            Idea clave
                          </span>
                          <span>{item.ideaClave}</span>
                        </div>

                        {/* Barra de acciones */}
                        <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleDeepenNews(item)}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-elevated hover:bg-elevated-2 border border-white/[0.09] px-3 py-1.5 text-[12px] font-medium text-label transition-colors"
                            >
                              <Sparkles className="w-3.5 h-3.5 text-accent" />
                              <span>Profundizar con IA</span>
                            </button>

                            {savedInfo ? (
                              <Link
                                href={`/estudio?subject=${encodeURIComponent(savedInfo.subjectId)}&note=${encodeURIComponent(savedInfo.noteId)}`}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-sys-green/10 border border-sys-green/25 px-3 py-1.5 text-[12px] font-medium text-sys-green hover:bg-sys-green/15 transition-colors"
                              >
                                <BookmarkCheck className="w-3.5 h-3.5" />
                                <span>Guardado en {savedInfo.subjectName} →</span>
                              </Link>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  setSaveModal({ open: true, item, customMarkdown: null })
                                }
                                className="inline-flex items-center gap-1.5 rounded-lg bg-surface hover:bg-elevated border border-white/[0.07] px-3 py-1.5 text-[12px] font-medium text-label-2 hover:text-label transition-colors"
                              >
                                <BookmarkPlus className="w-3.5 h-3.5" />
                                <span>Guardar en Estudio</span>
                              </button>
                            )}
                          </div>

                          {(() => {
                            const safeOriginalUrl = sanitizeExternalUrl(item.urlOriginal);
                            return safeOriginalUrl ? (
                              <a
                                href={safeOriginalUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[12px] text-label-3 hover:text-label transition-colors"
                              >
                                <span>Fuente original</span>
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                            ) : null;
                          })()}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
              </>
            )}
          </div>
        </div>

        {/* Panel lateral IA (escritorio) */}
        {rightOpen && (
          <ResizableAside
            side="right"
            storageKey="pos:width:briefing-ai"
            defaultWidth={360}
            minWidth={280}
            maxWidth={680}
            expanded={aiExpanded}
            ariaLabel="Redimensionar panel de IA"
          >
            <BriefingAIPanel
              selectedNews={selectedNews}
              allItems={items}
              executiveSummary={briefing?.executiveSummary ?? ""}
              onSelectNews={setSelectedNews}
              onSaveAnswerToStudy={(item, md) =>
                setSaveModal({ open: true, item, customMarkdown: md })
              }
              expanded={aiExpanded}
              onToggleExpand={() => setAiExpanded((v) => !v)}
              onClose={() => {
                setAiExpanded(false);
                setRightOpen(false);
              }}
            />
          </ResizableAside>
        )}

        {/* Drawer IA (móvil) */}
        {mobileAiOpen && (
          <div className="md:hidden fixed inset-0 z-50 flex">
            {!aiExpanded && (
              <div
                className="flex-1 bg-black/60 backdrop-blur-sm"
                onClick={() => setMobileAiOpen(false)}
              />
            )}
            <div
              className={cn(
                "h-full bg-canvas shadow-2xl relative flex flex-col pt-safe pb-safe",
                aiExpanded
                  ? "w-full max-w-none"
                  : "w-[90%] max-w-sm border-l border-white/[0.1]",
              )}
            >
              <button
                type="button"
                onClick={() => setMobileAiOpen(false)}
                aria-label="Cerrar panel de IA"
                className="sr-only"
              >
                <X className="w-4 h-4" />
              </button>
              <BriefingAIPanel
                selectedNews={selectedNews}
                allItems={items}
                executiveSummary={briefing?.executiveSummary ?? ""}
                onSelectNews={setSelectedNews}
                onSaveAnswerToStudy={(item, md) =>
                  setSaveModal({ open: true, item, customMarkdown: md })
                }
                expanded={aiExpanded}
                onToggleExpand={() => setAiExpanded((v) => !v)}
                onClose={() => {
                  setAiExpanded(false);
                  setMobileAiOpen(false);
                }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Modal Ajustes de Fuentes y Temas */}
      <BriefingSettingsModal
        open={settingsOpen}
        initial={preferences}
        onClose={() => setSettingsOpen(false)}
        onSave={handleSavePreferences}
      />

      {/* Modal Guardar en Estudio */}
      <SaveToStudyModal
        open={saveModal.open}
        repo={repo}
        newsItem={saveModal.item}
        briefingDate={todayKey}
        subjects={subjects}
        customMarkdown={saveModal.customMarkdown}
        onClose={() => setSaveModal({ open: false, item: null, customMarkdown: null })}
        onSubjectCreated={(created) => setSubjects((prev) => [...prev, created])}
        onSaved={({ note, subject }) => {
          setLatestNote(note);
          if (saveModal.item) {
            const itemId = saveModal.item.id;
            setSavedStudyLinks((prev) => ({
              ...prev,
              [itemId]: {
                subjectId: subject.id,
                noteId: note.id,
                subjectName: subject.name,
              },
            }));
          }
        }}
      />
    </div>
  );
}

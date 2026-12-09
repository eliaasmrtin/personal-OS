"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Award,
  CalendarDays,
  Clock,
  ExternalLink,
  GraduationCap,
  Layers,
  Mail,
  MapPin,
  RefreshCw,
  Search,
  Sparkles,
  Star,
  Sunrise,
  Video,
  Wallet,
} from "lucide-react";
import { AGENDA_DEMO_KEY } from "@/components/agenda/AgendaWorkspace";
import { Modal } from "@/components/ui/Modal";
import { formatExamCountdown, getDaysUntilExam } from "@/lib/exam-scheduler";
import { dispatchOpenFileSearch } from "@/lib/file-search";
import { isCardDue } from "@/lib/fsrs";
import { calculatePauProjection, useAcademicGrades } from "@/lib/grades";
import { createDemoEmails, createDemoEvents } from "@/lib/google-demo";
import { getRepository, isSupabaseConfigured } from "@/lib/storage";
import { getSupabase } from "@/lib/supabase-client";
import type {
  CalendarEventItem,
  EmailMessageItem,
  Exam,
  Flashcard,
  GoogleSummaryResponse,
  PortfolioPosition,
  Subject,
} from "@/lib/types";
import { cn, formatRelative, getLocalDateKey, sanitizeExternalUrl } from "@/lib/utils";

function subscribeClock(cb: () => void) {
  const id = window.setInterval(cb, 60_000);
  return () => window.clearInterval(id);
}

function subscribeDemoMode(cb: () => void) {
  window.addEventListener("storage", cb);
  return () => window.removeEventListener("storage", cb);
}

function getDemoModeSnapshot(): boolean {
  try {
    return window.localStorage.getItem(AGENDA_DEMO_KEY) !== "0";
  } catch {
    return true;
  }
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
  }).format(now);
  const dateLabel = rawDate.charAt(0).toUpperCase() + rawDate.slice(1);
  const clockLabel = now.toLocaleTimeString("es-ES", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return `${greeting}::${dateLabel}::${clockLabel}::${getLocalDateKey(now)}`;
}

function formatEventTimeRange(ev: CalendarEventItem): string {
  if (ev.allDay) return "Todo el día";
  const start = new Date(ev.start);
  const end = new Date(ev.end);
  if (Number.isNaN(start.getTime())) return "Hoy";
  const startStr = start.toLocaleTimeString("es-ES", {
    hour: "2-digit",
    minute: "2-digit",
  });
  if (Number.isNaN(end.getTime())) return startStr;
  const endStr = end.toLocaleTimeString("es-ES", {
    hour: "2-digit",
    minute: "2-digit",
  });
  return `${startStr} – ${endStr}`;
}

function formatEmailFullDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("es-ES", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function sortHighlightedEmails(emails: EmailMessageItem[]): EmailMessageItem[] {
  return [...emails]
    .sort((a, b) => {
      if (a.starred !== b.starred) return a.starred ? -1 : 1;
      if (a.unread !== b.unread) return a.unread ? -1 : 1;
      return new Date(b.date).getTime() - new Date(a.date).getTime();
    })
    .slice(0, 6);
}

interface WorkspaceCounts {
  loaded: boolean;
  subjectsCount: number;
  dueCardsCount: number;
  nextExamLabel: string | null;
  positionsCount: number;
}

const INITIAL_COUNTS: WorkspaceCounts = {
  loaded: false,
  subjectsCount: 0,
  dueCardsCount: 0,
  nextExamLabel: null,
  positionsCount: 0,
};

export function HomeWorkspace() {
  const router = useRouter();
  const timeSnapshot = useSyncExternalStore(
    subscribeClock,
    getHeaderTimeSnapshot,
    () => "Hola::Hoy::::",
  );
  const [greeting, formattedDate, clockLabel, clientDateKey] = timeSnapshot.split("::");
  const todayKey = clientDateKey || getLocalDateKey();
  const nowMs = useMemo(() => {
    if (!clientDateKey || !clockLabel) return 0;
    const parsed = new Date(`${clientDateKey}T${clockLabel}:00`).getTime();
    return Number.isNaN(parsed) ? 0 : parsed;
  }, [clientDateKey, clockLabel]);

  const [intentInput, setIntentInput] = useState("");
  const [googleSummary, setGoogleSummary] = useState<GoogleSummaryResponse | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const demoMode = useSyncExternalStore(subscribeDemoMode, getDemoModeSnapshot, () => true);
  const [counts, setCounts] = useState<WorkspaceCounts>(INITIAL_COUNTS);
  const [selectedEmail, setSelectedEmail] = useState<EmailMessageItem | null>(null);
  const [gradesState] = useAcademicGrades();
  const pauProjection = useMemo(() => calculatePauProjection(gradesState), [gradesState]);

  const fetchSummary = useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true);
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Madrid";
      const res = await fetch(`/api/google/summary?tz=${encodeURIComponent(tz)}`, {
        cache: "no-store",
      });
      if (res.ok) {
        const data = (await res.json()) as GoogleSummaryResponse;
        setGoogleSummary(data);
      }
    } catch {
      // keep previous summary state
    } finally {
      setSummaryLoading(false);
      if (isManual) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    let active = true;

    async function loadAll() {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Madrid";
      const summaryPromise = fetch(`/api/google/summary?tz=${encodeURIComponent(tz)}`, {
        cache: "no-store",
      })
        .then((res) => (res.ok ? (res.json() as Promise<GoogleSummaryResponse>) : null))
        .catch(() => null);

      const repoCountsPromise = (async (): Promise<WorkspaceCounts> => {
        try {
          if (isSupabaseConfigured()) {
            const sb = getSupabase();
            const { data } = (await sb?.auth.getSession()) ?? { data: { session: null } };
            if (!data.session) {
              return { ...INITIAL_COUNTS, loaded: false };
            }
          }
          const repo = await getRepository();
          const [subjects, cards, exams, positions] = await Promise.all([
            repo.listSubjects().catch(() => [] as Subject[]),
            repo.listFlashcards().catch(() => [] as Flashcard[]),
            repo.listExams().catch(() => [] as Exam[]),
            repo.listPositions().catch(() => [] as PortfolioPosition[]),
          ]);

          const now = new Date();
          const dueCardsCount = cards.filter((c) => !c.archived && isCardDue(c, now)).length;

          const upcomingExams = exams
            .map((exam) => ({ exam, days: getDaysUntilExam(exam.examDate, now) }))
            .filter((entry) => entry.days >= 0)
            .sort((a, b) => a.days - b.days);

          const nextExam = upcomingExams[0] ?? null;
          const nextExamLabel = nextExam
            ? `${nextExam.exam.title} · ${formatExamCountdown(nextExam.days)}`
            : null;

          return {
            loaded: true,
            subjectsCount: subjects.length,
            dueCardsCount,
            nextExamLabel,
            positionsCount: positions.length,
          };
        } catch {
          return { ...INITIAL_COUNTS, loaded: false };
        }
      })();

      const [summary, repoCounts] = await Promise.all([summaryPromise, repoCountsPromise]);
      if (!active) return;

      if (summary) setGoogleSummary(summary);
      setSummaryLoading(false);
      setCounts(repoCounts);
    }

    void loadAll();

    return () => {
      active = false;
    };
  }, []);

  const isConnected = Boolean(googleSummary?.connected);
  const usingDemo = !isConnected && demoMode;

  const todayEvents = useMemo<CalendarEventItem[]>(() => {
    const raw = isConnected
      ? googleSummary?.todayEvents ?? []
      : usingDemo
        ? createDemoEvents().filter((ev) => getLocalDateKey(new Date(ev.start)) === todayKey)
        : [];
    return [...raw].sort((a, b) => {
      if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
      return new Date(a.start).getTime() - new Date(b.start).getTime();
    });
  }, [googleSummary?.todayEvents, isConnected, todayKey, usingDemo]);

  const highlightedEmails = useMemo<EmailMessageItem[]>(() => {
    if (isConnected) {
      return sortHighlightedEmails(googleSummary?.highlightedEmails ?? []);
    }
    if (usingDemo) {
      const demo = createDemoEmails().filter(
        (m) => m.starred || (m.important && m.unread) || m.important,
      );
      return sortHighlightedEmails(demo);
    }
    return [];
  }, [googleSummary?.highlightedEmails, isConnected, usingDemo]);

  const unreadCount = useMemo(() => {
    if (isConnected) return googleSummary?.unreadCount ?? 0;
    if (usingDemo) {
      return createDemoEmails().filter((m) => m.unread).length;
    }
    return 0;
  }, [googleSummary?.unreadCount, isConnected, usingDemo]);

  // Identificar qué evento está ocurriendo ahora o cuál es el siguiente
  const { activeEventId, nextEventId } = useMemo(() => {
    if (!nowMs || todayEvents.length === 0) {
      return { activeEventId: null as string | null, nextEventId: null as string | null };
    }
    let activeId: string | null = null;
    let nextId: string | null = null;
    for (const ev of todayEvents) {
      if (ev.allDay) continue;
      const startMs = new Date(ev.start).getTime();
      const endMs = new Date(ev.end).getTime();
      if (Number.isNaN(startMs) || Number.isNaN(endMs)) continue;
      if (nowMs >= startMs && nowMs <= endMs && !activeId) {
        activeId = ev.id;
      } else if (startMs > nowMs && !nextId) {
        nextId = ev.id;
      }
    }
    return { activeEventId: activeId, nextEventId: nextId };
  }, [nowMs, todayEvents]);

  function handleIntentSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = intentInput.trim();
    if (!trimmed) {
      router.push("/chat");
      return;
    }
    router.push(`/chat?q=${encodeURIComponent(trimmed)}`);
  }

  function launchChatPrompt(prompt: string) {
    router.push(`/chat?q=${encodeURIComponent(prompt)}`);
  }

  const launchers = [
    {
      href: "/estudio",
      title: "Estudio",
      Icon: GraduationCap,
      accentClass: "text-sys-purple",
      bgClass: "bg-sys-purple/10 border-sys-purple/20",
      subtitle: counts.loaded
        ? counts.nextExamLabel ??
          `${counts.subjectsCount} ${counts.subjectsCount === 1 ? "asignatura" : "asignaturas"}`
        : "Apuntes en Markdown, LaTeX y PDFs",
    },
    {
      href: "/flashcards",
      title: "Flashcards",
      Icon: Layers,
      accentClass: "text-sys-orange",
      bgClass: "bg-sys-orange/10 border-sys-orange/20",
      subtitle: counts.loaded
        ? counts.dueCardsCount > 0
          ? `${counts.dueCardsCount} ${counts.dueCardsCount === 1 ? "tarjeta pendiente hoy" : "tarjetas pendientes hoy"}`
          : "Repasos al día"
        : "Repetición espaciada FSRS y exámenes",
    },
    {
      href: "/agenda",
      title: "Agenda y Correo",
      Icon: CalendarDays,
      accentClass: "text-accent",
      bgClass: "bg-accent/10 border-accent/20",
      subtitle: `${todayEvents.length} ${todayEvents.length === 1 ? "evento hoy" : "eventos hoy"} · ${unreadCount} sin leer`,
    },
    {
      href: "/briefing",
      title: "Briefing",
      Icon: Sunrise,
      accentClass: "text-sys-yellow",
      bgClass: "bg-sys-yellow/10 border-sys-yellow/20",
      subtitle: "Noticias, mercados y pulso diario",
    },
    {
      href: "/economia",
      title: "Economía",
      Icon: Wallet,
      accentClass: "text-sys-green",
      bgClass: "bg-sys-green/10 border-sys-green/20",
      subtitle:
        counts.loaded && counts.positionsCount > 0
          ? `${counts.positionsCount} ${counts.positionsCount === 1 ? "posición en cartera" : "posiciones en cartera"}`
          : "Cartera y finanzas personales",
    },
    {
      href: "/chat",
      title: "Chat Global",
      Icon: Sparkles,
      accentClass: "text-sys-teal",
      bgClass: "bg-sys-teal/10 border-sys-teal/20",
      subtitle: "Asistente IA con todo tu contexto",
    },
  ] as const;

  const selectedEmailGmailUrl = selectedEmail
    ? sanitizeExternalUrl(selectedEmail.gmailUrl)
    : null;

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-base">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-9 pb-14 space-y-7 animate-fade-in">
        {/* Cabecera: saludo dinámico, fecha, hora y refresco */}
        <header className="space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-label-2">
                <span>{formattedDate}</span>
                {clockLabel && (
                  <>
                    <span className="text-label-4">·</span>
                    <span className="font-mono tabular-nums text-label-3">{clockLabel}</span>
                  </>
                )}
                {isConnected && googleSummary?.email && (
                  <>
                    <span className="text-label-4">·</span>
                    <span className="inline-flex items-center gap-1 text-[11.5px] text-sys-green">
                      <span className="w-1.5 h-1.5 rounded-full bg-sys-green" />
                      {googleSummary.email}
                    </span>
                  </>
                )}
              </div>

              <h1 className="font-display text-[28px] sm:text-[34px] font-semibold tracking-tight text-label leading-[1.15]">
                {greeting}, Elías
              </h1>
              <p className="text-[16px] sm:text-[18px] text-label-2 tracking-tight">
                ¿Qué quieres hacer hoy?
              </p>
            </div>

            <button
              type="button"
              onClick={() => void fetchSummary(true)}
              disabled={refreshing}
              title="Actualizar calendario y correos"
              aria-label="Actualizar calendario y correos"
              className="shrink-0 inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-surface hover:bg-elevated px-2.5 py-1.5 text-[12px] text-label-2 hover:text-label transition-colors disabled:opacity-50"
            >
              <RefreshCw className={cn("w-3.5 h-3.5", refreshing && "animate-spin")} />
              <span className="hidden sm:inline">Actualizar</span>
            </button>
          </div>

          {/* Barra rápida de intención */}
          <div className="space-y-2.5">
            <form
              onSubmit={handleIntentSubmit}
              className="flex items-center gap-2 rounded-xl bg-surface border border-white/[0.09] focus-within:border-accent/60 focus-within:bg-elevated/80 px-3.5 py-2 transition-colors shadow-lg shadow-black/30"
            >
              <Sparkles className="w-4 h-4 text-accent shrink-0" />
              <input
                type="text"
                value={intentInput}
                onChange={(e) => setIntentInput(e.target.value)}
                placeholder="Escribe qué quieres hacer hoy o pregúntale a la IA..."
                aria-label="¿Qué quieres hacer hoy?"
                className="flex-1 min-w-0 bg-transparent text-[14px] text-label placeholder:text-label-3 focus:outline-none py-1"
              />
              <button
                type="submit"
                className="shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-accent hover:bg-accent-hover text-white text-[12.5px] font-medium px-3 py-1.5 transition-colors"
              >
                <span>Ir</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </form>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  launchChatPrompt(
                    "Ayúdame a planificar mi día teniendo en cuenta mis eventos y prioridades de hoy.",
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.07] bg-surface/80 hover:bg-elevated hover:border-white/[0.14] px-2.5 py-1 text-[12px] text-label-2 hover:text-label transition-colors"
              >
                <Clock className="w-3.5 h-3.5 text-accent" />
                <span>Planificar mi día</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  launchChatPrompt(
                    "Resume mis correos destacados y dime qué requiere respuesta urgente hoy.",
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.07] bg-surface/80 hover:bg-elevated hover:border-white/[0.14] px-2.5 py-1 text-[12px] text-label-2 hover:text-label transition-colors"
              >
                <Mail className="w-3.5 h-3.5 text-sys-yellow" />
                <span>Resumir mis correos</span>
              </button>

              <button
                type="button"
                onClick={() => dispatchOpenFileSearch()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.07] bg-surface/80 hover:bg-elevated hover:border-white/[0.14] px-2.5 py-1 text-[12px] text-label-2 hover:text-label transition-colors"
              >
                <Search className="w-3.5 h-3.5 text-label-3" />
                <span>Buscar archivos</span>
                <kbd className="text-[10px] font-mono text-label-3 bg-white/[0.05] border border-white/[0.08] rounded px-1 py-0.5">
                  ⌘K
                </kbd>
              </button>

              <Link
                href="/notas"
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.07] bg-surface/80 hover:bg-elevated hover:border-white/[0.14] px-2.5 py-1 text-[12px] text-label-2 hover:text-label transition-colors"
              >
                <Award className="w-3.5 h-3.5 text-sys-purple" />
                <span>
                  {pauProjection.projectedTotal !== null
                    ? `PAU: ${pauProjection.projectedTotal.toFixed(2)} / ${pauProjection.targetScore.toFixed(2)}`
                    : `Notas PAU · Meta ${pauProjection.targetScore.toFixed(2)}`}
                </span>
              </Link>
            </div>
          </div>
        </header>

        {/* Vista de hoy: Calendario + Correos destacados */}
        <section
          aria-label="Resumen del día"
          className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5"
        >
          {/* Tarjeta 1: Calendario de hoy */}
          <div className="rounded-xl bg-surface border border-white/[0.08] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-white/[0.06]">
              <div className="flex items-center gap-2 min-w-0">
                <CalendarDays className="w-4 h-4 text-accent shrink-0" />
                <h2 className="text-[14px] font-semibold tracking-tight text-label truncate">
                  Calendario de hoy
                </h2>
                <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[11px] font-mono tabular-nums text-label-2">
                  {todayEvents.length}
                </span>
                {usingDemo && (
                  <span className="rounded-md bg-white/[0.06] border border-white/[0.08] px-1.5 py-0.5 text-[10px] font-medium text-label-3">
                    Demo
                  </span>
                )}
              </div>

              <Link
                href="/agenda"
                className="shrink-0 inline-flex items-center gap-1 text-[12px] font-medium text-accent hover:text-accent-hover transition-colors"
              >
                <span>Ver agenda</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </Link>
            </div>

            <div className="p-3 sm:p-4 flex-1">
              {summaryLoading ? (
                <div className="space-y-2.5">
                  {[0, 1, 2].map((i) => (
                    <div
                      key={i}
                      className="h-14 rounded-lg bg-elevated/70 animate-pulse border border-white/[0.04]"
                    />
                  ))}
                </div>
              ) : todayEvents.length === 0 ? (
                <div className="h-full min-h-[180px] flex flex-col items-center justify-center text-center px-4 py-6 gap-2.5">
                  <CalendarDays className="w-6 h-6 text-label-3" />
                  <div className="space-y-1">
                    <p className="text-[13.5px] font-medium text-label-2">
                      {!isConnected && !usingDemo
                        ? "Google Calendar no está conectado"
                        : "Sin eventos programados para hoy"}
                    </p>
                    <p className="text-[12px] text-label-3">
                      {!isConnected && !usingDemo
                        ? "Conecta tu cuenta de Google o activa el modo demo en Agenda."
                        : "Día despejado para avanzar en estudio o proyectos."}
                    </p>
                  </div>
                  {!isConnected && !usingDemo ? (
                    <a
                      href="/api/google/auth"
                      className="mt-1 inline-flex items-center gap-1.5 rounded-lg bg-accent hover:bg-accent-hover text-white text-[12px] font-medium px-3 py-1.5 transition-colors"
                    >
                      Conectar Google
                    </a>
                  ) : (
                    <Link
                      href="/agenda"
                      className="mt-1 inline-flex items-center gap-1 text-[12px] text-accent hover:text-accent-hover"
                    >
                      Abrir calendario
                    </Link>
                  )}
                </div>
              ) : (
                <ul className="space-y-2">
                  {todayEvents.map((ev) => {
                    const meetUrl = sanitizeExternalUrl(ev.meetLink);
                    const isNow = ev.id === activeEventId;
                    const isNext = ev.id === nextEventId;
                    return (
                      <li
                        key={ev.id}
                        className={cn(
                          "group flex items-stretch gap-3 rounded-lg border p-3 transition-colors",
                          isNow
                            ? "bg-accent/[0.08] border-accent/30"
                            : "bg-elevated/60 hover:bg-elevated border-white/[0.06]",
                        )}
                      >
                        <span
                          className="w-1 rounded-full shrink-0"
                          style={{ backgroundColor: ev.color || "#0a84ff" }}
                          aria-hidden="true"
                        />
                        <div className="flex-1 min-w-0 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11.5px] font-mono tabular-nums text-label-2">
                              {formatEventTimeRange(ev)}
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {isNow && (
                                <span className="rounded-full bg-accent/20 text-accent px-2 py-0.5 text-[10px] font-medium">
                                  Ahora
                                </span>
                              )}
                              {!isNow && isNext && (
                                <span className="rounded-full bg-white/[0.07] text-label-2 px-2 py-0.5 text-[10px] font-medium">
                                  Siguiente
                                </span>
                              )}
                              {meetUrl && (
                                <a
                                  href={meetUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 rounded-md bg-accent/15 hover:bg-accent/25 text-accent px-2 py-0.5 text-[11px] font-medium transition-colors"
                                >
                                  <Video className="w-3 h-3" />
                                  <span>Unirse</span>
                                </a>
                              )}
                            </div>
                          </div>

                          <p className="text-[13.5px] font-medium text-label truncate">
                            {ev.title}
                          </p>

                          {ev.location && (
                            <p className="flex items-center gap-1 text-[11.5px] text-label-3 truncate">
                              <MapPin className="w-3 h-3 shrink-0" />
                              <span className="truncate">{ev.location}</span>
                            </p>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>

          {/* Tarjeta 2: Correos destacados */}
          <div className="rounded-xl bg-surface border border-white/[0.08] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-white/[0.06]">
              <div className="flex items-center gap-2 min-w-0">
                <Mail className="w-4 h-4 text-sys-yellow shrink-0" />
                <h2 className="text-[14px] font-semibold tracking-tight text-label truncate">
                  Correos destacados
                </h2>
                {unreadCount > 0 && (
                  <span className="rounded-full bg-accent/15 text-accent px-2 py-0.5 text-[11px] font-medium tabular-nums">
                    {unreadCount} sin leer
                  </span>
                )}
                {usingDemo && (
                  <span className="rounded-md bg-white/[0.06] border border-white/[0.08] px-1.5 py-0.5 text-[10px] font-medium text-label-3">
                    Demo
                  </span>
                )}
              </div>

              <Link
                href="/agenda?tab=mail"
                className="shrink-0 inline-flex items-center gap-1 text-[12px] font-medium text-accent hover:text-accent-hover transition-colors"
              >
                <span>Ver correo</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </Link>
            </div>

            <div className="p-3 sm:p-4 flex-1">
              {summaryLoading ? (
                <div className="space-y-2.5">
                  {[0, 1, 2].map((i) => (
                    <div
                      key={i}
                      className="h-16 rounded-lg bg-elevated/70 animate-pulse border border-white/[0.04]"
                    />
                  ))}
                </div>
              ) : highlightedEmails.length === 0 ? (
                <div className="h-full min-h-[180px] flex flex-col items-center justify-center text-center px-4 py-6 gap-2.5">
                  <Mail className="w-6 h-6 text-label-3" />
                  <div className="space-y-1">
                    <p className="text-[13.5px] font-medium text-label-2">
                      {!isConnected && !usingDemo
                        ? "Gmail no está conectado"
                        : "Sin correos destacados"}
                    </p>
                    <p className="text-[12px] text-label-3">
                      {!isConnected && !usingDemo
                        ? "Conecta tu cuenta de Google para ver tus mensajes prioritarios."
                        : "Tu bandeja prioritaria está despejada."}
                    </p>
                  </div>
                  {!isConnected && !usingDemo && (
                    <a
                      href="/api/google/auth"
                      className="mt-1 inline-flex items-center gap-1.5 rounded-lg bg-accent hover:bg-accent-hover text-white text-[12px] font-medium px-3 py-1.5 transition-colors"
                    >
                      Conectar Google
                    </a>
                  )}
                </div>
              ) : (
                <ul className="space-y-2">
                  {highlightedEmails.map((email) => (
                    <li key={email.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedEmail(email)}
                        className="w-full text-left rounded-lg border border-white/[0.06] bg-elevated/60 hover:bg-elevated hover:border-white/[0.12] p-3 transition-colors space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {email.unread && (
                              <span
                                className="w-1.5 h-1.5 rounded-full bg-accent shrink-0"
                                aria-label="No leído"
                              />
                            )}
                            {email.starred && (
                              <Star
                                className="w-3.5 h-3.5 text-sys-yellow fill-sys-yellow shrink-0"
                                aria-label="Destacado"
                              />
                            )}
                            <span
                              className={cn(
                                "text-[12.5px] truncate",
                                email.unread
                                  ? "font-semibold text-label"
                                  : "font-medium text-label-2",
                              )}
                            >
                              {email.fromName}
                            </span>
                          </div>
                          <span className="shrink-0 text-[11px] text-label-3 tabular-nums">
                            {formatRelative(email.date)}
                          </span>
                        </div>

                        <p
                          className={cn(
                            "text-[13px] truncate",
                            email.unread ? "font-medium text-label" : "text-label-2",
                          )}
                        >
                          {email.subject}
                        </p>

                        {email.snippet && (
                          <p className="text-[12px] text-label-3 truncate">{email.snippet}</p>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </section>

        {/* Lanzador de espacios de trabajo */}
        <section aria-label="Elige qué quieres hacer" className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[13px] font-medium uppercase tracking-wider text-label-3">
              Elige qué quieres hacer
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {launchers.map(({ href, title, subtitle, Icon, accentClass, bgClass }) => (
              <Link
                key={href}
                href={href}
                className="group rounded-xl bg-surface hover:bg-elevated border border-white/[0.08] hover:border-white/[0.15] p-4 flex items-center gap-3.5 transition-colors"
              >
                <div
                  className={cn(
                    "w-10 h-10 rounded-lg border flex items-center justify-center shrink-0",
                    bgClass,
                  )}
                >
                  <Icon className={cn("w-5 h-5", accentClass)} strokeWidth={1.85} />
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-[14px] font-semibold tracking-tight text-label truncate">
                      {title}
                    </h3>
                    <ArrowRight className="w-3.5 h-3.5 text-label-3 group-hover:text-label group-hover:translate-x-0.5 transition-all shrink-0" />
                  </div>
                  <p className="mt-0.5 text-[12px] text-label-2 truncate">{subtitle}</p>
                </div>
              </Link>
            ))}
          </div>
        </section>
      </div>

      {/* Modal de detalle rápido de correo */}
      <Modal
        open={Boolean(selectedEmail)}
        onClose={() => setSelectedEmail(null)}
        title={selectedEmail?.subject || "Correo"}
        subtitle={
          selectedEmail
            ? `${selectedEmail.fromName}${selectedEmail.fromEmail ? ` <${selectedEmail.fromEmail}>` : ""} · ${formatEmailFullDate(selectedEmail.date)}`
            : undefined
        }
        maxWidthClass="max-w-xl"
      >
        {selectedEmail && (
          <div className="space-y-4">
            <div className="rounded-lg bg-surface border border-white/[0.06] p-3.5 text-[13px] leading-relaxed text-label-2 whitespace-pre-wrap max-h-[45vh] overflow-y-auto">
              {selectedEmail.bodyText || selectedEmail.snippet || "(Sin contenido)"}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href="/agenda?tab=mail"
                  onClick={() => setSelectedEmail(null)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.08] px-3 py-1.5 text-[12.5px] font-medium text-label transition-colors"
                >
                  <Mail className="w-3.5 h-3.5" />
                  <span>Abrir en Agenda</span>
                </Link>

                <button
                  type="button"
                  onClick={() => {
                    const target = selectedEmail;
                    setSelectedEmail(null);
                    launchChatPrompt(
                      `Ayúdame con este correo de ${target.fromName} ("${target.subject}"):\n\n${target.snippet || target.bodyText.slice(0, 400)}`,
                    );
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-accent hover:bg-accent-hover px-3 py-1.5 text-[12.5px] font-medium text-white transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Preguntar a la IA</span>
                </button>
              </div>

              {isConnected && selectedEmailGmailUrl && (
                <a
                  href={selectedEmailGmailUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[12px] text-label-2 hover:text-label transition-colors"
                >
                  <span>Abrir en Gmail</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Award,
  BookOpen,
  Calendar,
  CalendarCheck2,
  CalendarPlus,
  CheckCircle2,
  Flame,
  GraduationCap,
  Layers,
  LoaderCircle,
  Pencil,
  Play,
  Plus,
  Shuffle,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import {
  analyzeExam,
  analyzePauCenter,
  formatExamCountdown,
  formatExamDateLabel,
} from "@/lib/exam-scheduler";
import {
  STUDY_ENERGY_META,
  STUDY_ENERGY_MODES,
  useStudyRhythm,
} from "@/lib/study-rhythm";
import {
  EXAMS_VIEW_KEY,
  REVIEW_SESSION_KEY,
  readStoredState,
  removeStoredState,
  writeStoredState,
  type PersistedReviewSession,
} from "@/lib/session-state";
import type { Repository } from "@/lib/storage";
import type {
  Exam,
  ExamInput,
  ExamPatch,
  Flashcard,
  FlashcardPatch,
  FlashcardRating,
  Note,
  StudyStats,
  Subject,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { ExamModal } from "./ExamModal";
import { ReviewSession } from "./ReviewSession";
import { SubjectIcon } from "./subject-catalog";

interface ExamsWorkspaceProps {
  repo: Repository;
  subjects: Subject[];
  activeSubjectId: string | null;
  allNotes: Note[];
  flashcards: Flashcard[];
  exams: Exam[];
  stats: StudyStats;
  onCreateExam: (input: ExamInput) => Promise<Exam>;
  onUpdateExam: (id: string, patch: ExamPatch) => Promise<Exam>;
  onDeleteExam: (id: string) => Promise<void>;
  onRateFlashcard: (
    id: string,
    rating: FlashcardRating,
  ) => Promise<{ card: Flashcard; stats: StudyStats }>;
  onUpdateFlashcard: (id: string, patch: FlashcardPatch) => Promise<Flashcard>;
  onOpenNote: (subjectId: string, noteId: string) => void;
  onReviewModeChange: (active: boolean) => void;
}

type ExamsSubView = "all" | "pau";

function addTwoHours(timeStr: string): string {
  const [hRaw, mRaw] = timeStr.split(":").map(Number);
  const h = Number.isFinite(hRaw) ? hRaw : 9;
  const m = Number.isFinite(mRaw) ? mRaw : 0;
  const nextH = (h + 2) % 24;
  return `${String(nextH).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function readinessColor(pct: number): string {
  if (pct >= 80) return "bg-sys-green";
  if (pct >= 50) return "bg-accent";
  if (pct >= 25) return "bg-sys-orange";
  return "bg-sys-red";
}

function readinessTextColor(pct: number): string {
  if (pct >= 80) return "text-sys-green";
  if (pct >= 50) return "text-accent";
  if (pct >= 25) return "text-sys-orange";
  return "text-sys-red";
}

export function ExamsWorkspace({
  repo,
  subjects,
  activeSubjectId,
  allNotes,
  flashcards,
  exams,
  stats,
  onCreateExam,
  onUpdateExam,
  onDeleteExam,
  onRateFlashcard,
  onUpdateFlashcard,
  onOpenNote,
  onReviewModeChange,
}: ExamsWorkspaceProps) {
  const [view, setView] = useState<ExamsSubView>("all");
  const [reviewQueue, setReviewQueue] = useState<{
    cards: Flashcard[];
    title: string;
    restored?: PersistedReviewSession | null;
  } | null>(null);
  const restoredViewRef = useRef(false);
  const restoredReviewRef = useRef(false);

  useEffect(() => {
    if (restoredViewRef.current) return;
    restoredViewRef.current = true;
    const saved = readStoredState<{ view?: ExamsSubView }>(EXAMS_VIEW_KEY);
    if (!saved?.view || saved.view === "all") return;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) setView(saved.view!);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!restoredViewRef.current) return;
    writeStoredState(EXAMS_VIEW_KEY, { view });
  }, [view]);

  useEffect(() => {
    if (restoredReviewRef.current || flashcards.length === 0) return;
    const saved = readStoredState<PersistedReviewSession>(REVIEW_SESSION_KEY);
    if (!saved || saved.source !== "exams" || !saved.cardIds.length) {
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
  }, [flashcards, onReviewModeChange]);

  const [modalState, setModalState] = useState<{ open: boolean; editing: Exam | null }>({
    open: false,
    editing: null,
  });
  const [deletingExam, setDeletingExam] = useState<Exam | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const { energyMode, setEnergyMode } = useStudyRhythm();
  const [calendarNotice, setCalendarNotice] = useState<{
    examId: string;
    kind: "ok" | "auth" | "err";
    text: string;
  } | null>(null);

  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);

  const plans = useMemo(
    () => exams.map((exam) => analyzeExam(exam, flashcards, undefined, energyMode)),
    [exams, flashcards, energyMode],
  );

  const pauSummary = useMemo(
    () => analyzePauCenter(exams, subjects, flashcards),
    [exams, subjects, flashcards],
  );

  function startReview(cards: Flashcard[], title: string) {
    if (cards.length === 0) return;
    setReviewQueue({ cards, title, restored: null });
    onReviewModeChange(true);
  }

  function exitReview() {
    removeStoredState(REVIEW_SESSION_KEY);
    setReviewQueue(null);
    onReviewModeChange(false);
  }

  async function handleSaveExam(input: ExamInput, editingId?: string) {
    if (editingId) {
      await onUpdateExam(editingId, input);
    } else {
      await onCreateExam(input);
    }
  }

  async function handleSyncGoogleCalendar(exam: Exam) {
    setSyncingId(exam.id);
    setCalendarNotice(null);

    const startTime = exam.examTime || "09:00";
    const endTime = addTwoHours(startTime);
    const subjNames = exam.subjectIds
      .map((id) => subjectMap.get(id)?.name)
      .filter(Boolean)
      .join(", ");

    const descriptionParts = [
      exam.modality === "pau" ? "Modalidad: PAU / Selectividad" : "Examen de Curso",
      subjNames ? `Asignaturas: ${subjNames}` : "",
      exam.notes ? `Notas: ${exam.notes}` : "",
    ].filter(Boolean);

    try {
      const timeZone =
        typeof Intl !== "undefined"
          ? Intl.DateTimeFormat().resolvedOptions().timeZone
          : "Europe/Madrid";

      const res = await fetch("/api/google/calendar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: exam.modality === "pau" ? `[PAU] ${exam.title}` : `Examen: ${exam.title}`,
          date: exam.examDate,
          startTime,
          endTime,
          allDay: !exam.examTime,
          description: descriptionParts.join("\n"),
          timeZone,
        }),
      });

      const data = (await res.json()) as {
        event?: { id: string };
        error?: string;
        needsAuth?: boolean;
      };

      if (res.status === 401 || data.needsAuth) {
        setCalendarNotice({
          examId: exam.id,
          kind: "auth",
          text: "Conecta Google OAuth en Agenda para sincronizar automáticamente.",
        });
        return;
      }

      if (!res.ok || !data.event?.id) {
        throw new Error(data.error || "No se pudo crear el evento en Google Calendar.");
      }

      await onUpdateExam(exam.id, { calendarEventId: data.event.id });
      setCalendarNotice({
        examId: exam.id,
        kind: "ok",
        text: "Sincronizado con Google Calendar.",
      });
    } catch (err) {
      setCalendarNotice({
        examId: exam.id,
        kind: "err",
        text: err instanceof Error ? err.message : "Error al sincronizar con Google Calendar.",
      });
    } finally {
      setSyncingId(null);
    }
  }

  if (reviewQueue) {
    return (
      <ReviewSession
        repo={repo}
        initialQueue={reviewQueue.cards}
        subjects={subjects}
        deckTitle={reviewQueue.title}
        stats={stats}
        onRate={onRateFlashcard}
        onUpdateCard={onUpdateFlashcard}
        onOpenNote={(subjId, noteId) => {
          exitReview();
          onOpenNote(subjId, noteId);
        }}
        onExit={exitReview}
        reviewSource="exams"
        restoredReview={reviewQueue.restored}
      />
    );
  }

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-base">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6 animate-fade-in">
        {/* Cabecera + Sub-selector Exámenes / Centro PAU */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-label">
              Exámenes y Planificador PAU
            </h1>
            <p className="text-[13px] text-label-2 mt-0.5">
              Plan de estudio diario adaptado a tu fecha límite con proyección de retención FSRS
            </p>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            <div
              role="tablist"
              aria-label="Vista de exámenes"
              className="inline-flex items-center rounded-xl bg-surface p-0.5 border border-white/[0.08]"
            >
              <button
                type="button"
                role="tab"
                aria-selected={view === "all"}
                onClick={() => setView("all")}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-[12.5px] font-medium transition-colors",
                  view === "all" ? "bg-elevated-2 text-label" : "text-label-2 hover:text-label",
                )}
              >
                <BookOpen className="w-3.5 h-3.5 text-accent" />
                <span>Todos ({exams.length})</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={view === "pau"}
                onClick={() => setView("pau")}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-[12.5px] font-medium transition-colors",
                  view === "pau"
                    ? "bg-sys-purple/22 text-sys-purple"
                    : "text-label-2 hover:text-label",
                )}
              >
                <GraduationCap className="w-3.5 h-3.5" />
                <span>Centro PAU ({pauSummary.pauExams.length})</span>
              </button>
            </div>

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
                      "rounded-[10px] px-2.5 py-1.5 text-[11.5px] font-medium transition-colors",
                      active ? "bg-elevated-2 text-label" : "text-label-3 hover:text-label-2",
                    )}
                  >
                    {meta.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setModalState({ open: true, editing: null })}
              className="inline-flex items-center gap-1.5 rounded-xl bg-accent hover:bg-accent-hover px-3.5 py-2 text-[13px] font-semibold text-white shadow-lg shadow-accent/20 transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Nuevo examen</span>
            </button>
          </div>
        </div>

        {/* Vista Centro PAU */}
        {view === "pau" ? (
          pauSummary.pauExams.length === 0 ? (
            <div className="rounded-2xl bg-surface border border-white/[0.07] p-10 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-sys-purple/15 text-sys-purple flex items-center justify-center mx-auto">
                <Award className="w-6 h-6" />
              </div>
              <div className="space-y-1 max-w-md mx-auto">
                <h2 className="text-[16px] font-semibold text-label">
                  Configura tu Centro PAU
                </h2>
                <p className="text-[13px] text-label-2 leading-relaxed">
                  Crea tus exámenes con modalidad <strong>PAU</strong> para ver tu preparación
                  global equilibrada por materia y lanzar simulacros mixtos.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalState({ open: true, editing: null })}
                className="inline-flex items-center gap-1.5 rounded-xl bg-accent hover:bg-accent-hover px-4 py-2 text-[13px] font-medium text-white transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>Añadir examen PAU</span>
              </button>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Tarjeta Hero del Centro PAU */}
              <div className="rounded-2xl bg-surface border border-white/[0.08] p-5 sm:p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-2 text-[11.5px] font-medium text-sys-purple">
                      <Award className="w-4 h-4" />
                      <span>CENTRO PAU / SELECTIVIDAD</span>
                      {pauSummary.earliestDaysRemaining !== null && (
                        <span className="rounded-full bg-sys-purple/15 border border-sys-purple/30 px-2 py-0.5 text-[11px]">
                          {formatExamCountdown(pauSummary.earliestDaysRemaining)}
                        </span>
                      )}
                    </div>
                    <h2 className="text-lg sm:text-xl font-semibold text-label">
                      Preparación Global PAU · {pauSummary.globalReadinessPct}%
                    </h2>
                    <p className="text-[12.5px] text-label-2">
                      {pauSummary.pauExams.length}{" "}
                      {pauSummary.pauExams.length === 1 ? "examen PAU" : "exámenes PAU"} ·{" "}
                      {pauSummary.totalCards} tarjetas totales · {pauSummary.totalDueToday}{" "}
                      pendientes hoy
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={pauSummary.mixedSimulacroQueue.length === 0}
                    onClick={() =>
                      startReview(pauSummary.mixedSimulacroQueue, "Simulacro PAU Mixto")
                    }
                    className="inline-flex items-center gap-2 rounded-xl bg-sys-purple hover:bg-sys-purple/90 disabled:opacity-40 px-4 py-2.5 text-[13px] font-semibold text-white shadow-lg shadow-sys-purple/20 transition-colors"
                  >
                    <Shuffle className="w-4 h-4" />
                    <span>
                      Simulacro PAU Mixto ({pauSummary.mixedSimulacroQueue.length})
                    </span>
                  </button>
                </div>

                {/* Barra global */}
                <div className="space-y-1.5">
                  <div className="h-2.5 w-full rounded-full bg-white/[0.07] overflow-hidden">
                    <div
                      className={cn(
                        "h-full rounded-full transition-all duration-500",
                        readinessColor(pauSummary.globalReadinessPct),
                      )}
                      style={{ width: `${pauSummary.globalReadinessPct}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11.5px] text-label-3">
                    <span>Equilibrio multi-materia</span>
                    <span>
                      {pauSummary.earliestExam
                        ? `Primer examen: ${pauSummary.earliestExam.title} (${formatExamDateLabel(pauSummary.earliestExam.examDate)})`
                        : ""}
                    </span>
                  </div>
                </div>
              </div>

              {/* Desglose equilibrado por materia PAU */}
              <div className="space-y-3">
                <h3 className="text-[14px] font-semibold text-label">
                  Desglose equilibrado por materia
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {pauSummary.subjectBreakdown.map((item) => (
                    <div
                      key={item.subject.id}
                      className="rounded-2xl bg-surface border border-white/[0.07] p-4 flex flex-col justify-between gap-4"
                    >
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
                              style={{
                                backgroundColor: `${item.subject.color}22`,
                                color: item.subject.color,
                              }}
                            >
                              <SubjectIcon icon={item.subject.icon} className="w-4 h-4" />
                            </span>
                            <div className="min-w-0">
                              <div className="text-[13.5px] font-semibold text-label truncate">
                                {item.subject.name}
                              </div>
                              <div className="text-[11px] text-label-3">
                                {item.totalCards} tarjetas
                              </div>
                            </div>
                          </div>
                          <span
                            className={cn(
                              "text-[15px] font-semibold tabular-nums",
                              readinessTextColor(item.readinessPct),
                            )}
                          >
                            {item.readinessPct}%
                          </span>
                        </div>

                        <div className="h-1.5 w-full rounded-full bg-white/[0.07] overflow-hidden">
                          <div
                            className={cn(
                              "h-full rounded-full transition-all",
                              readinessColor(item.readinessPct),
                            )}
                            style={{ width: `${item.readinessPct}%` }}
                          />
                        </div>

                        <div className="flex items-center justify-between text-[11.5px] text-label-2">
                          <span>{item.newCards} nuevas</span>
                          <span>{item.weakCards} débiles</span>
                          <span>{item.dueNowCards} hoy</span>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={item.priorityQueue.length === 0}
                        onClick={() =>
                          startReview(
                            item.priorityQueue.slice(0, 25),
                            `PAU · ${item.subject.name}`,
                          )
                        }
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-elevated hover:bg-elevated-2 border border-white/[0.08] disabled:opacity-35 px-3 py-1.5 text-[12px] font-medium text-label transition-colors"
                      >
                        <Play className="w-3 h-3 fill-current text-accent" />
                        <span>Reforzar {item.subject.name}</span>
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )
        ) : plans.length === 0 ? (
          /* Empty state Todos los exámenes */
          <div className="rounded-2xl bg-surface border border-white/[0.07] p-10 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-elevated border border-white/[0.08] flex items-center justify-center text-accent mx-auto">
              <Calendar className="w-5 h-5" />
            </div>
            <div className="space-y-1 max-w-md mx-auto">
              <h2 className="text-[16px] font-semibold text-label">
                Aún no has programado ningún examen
              </h2>
              <p className="text-[13px] text-label-2 leading-relaxed">
                Añade tu próximo parcial, final o examen PAU. El planificador calculará cuántas
                tarjetas nuevas y de repaso necesitas estudiar cada día para llegar al 100%.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setModalState({ open: true, editing: null })}
              className="inline-flex items-center gap-1.5 rounded-xl bg-accent hover:bg-accent-hover px-4 py-2 text-[13px] font-medium text-white transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Programar primer examen</span>
            </button>
          </div>
        ) : (
          /* Lista de exámenes con diagnóstico y plan diario */
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {plans.map((plan) => {
              const { exam } = plan;
              const isPast = plan.daysRemaining < 0;
              const isUrgent = plan.daysRemaining >= 0 && plan.daysRemaining <= 5;
              const notice = calendarNotice?.examId === exam.id ? calendarNotice : null;

              return (
                <div
                  key={exam.id}
                  className="rounded-2xl bg-surface border border-white/[0.08] p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-4">
                    {/* Cabecera de la tarjeta de examen */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className={cn(
                              "rounded-full px-2.5 py-0.5 text-[11px] font-semibold",
                              exam.modality === "pau"
                                ? "bg-sys-purple/18 text-sys-purple border border-sys-purple/30"
                                : "bg-accent/15 text-accent border border-accent/25",
                            )}
                          >
                            {exam.modality === "pau" ? "PAU" : "Clase"}
                          </span>

                          <span
                            className={cn(
                              "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold",
                              isPast
                                ? "bg-white/[0.06] text-label-3"
                                : isUrgent
                                  ? "bg-sys-orange/15 text-sys-orange border border-sys-orange/30"
                                  : "bg-white/[0.06] text-label-2",
                            )}
                          >
                            <Flame className="w-3 h-3" />
                            <span>{formatExamCountdown(plan.daysRemaining)}</span>
                          </span>

                          <span className="text-[11.5px] text-label-3">
                            {formatExamDateLabel(exam.examDate)}
                            {exam.examTime ? ` · ${exam.examTime}` : ""}
                          </span>
                        </div>

                        <h2 className="text-[16.5px] font-semibold text-label truncate">
                          {exam.title}
                        </h2>

                        {/* Chips de asignaturas */}
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {exam.subjectIds.map((sid) => {
                            const subj = subjectMap.get(sid);
                            if (!subj) return null;
                            return (
                              <span
                                key={sid}
                                className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium"
                                style={{
                                  backgroundColor: `${subj.color}1e`,
                                  color: subj.color,
                                }}
                              >
                                <SubjectIcon icon={subj.icon} className="w-3 h-3" />
                                <span>{subj.name}</span>
                              </span>
                            );
                          })}
                          {exam.tags.map((t) => (
                            <span
                              key={t}
                              className="rounded-md bg-white/[0.05] px-2 py-0.5 text-[10.5px] text-label-2"
                            >
                              #{t}
                            </span>
                          ))}
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => setModalState({ open: true, editing: exam })}
                          title="Editar examen"
                          className="p-1.5 rounded-lg text-label-3 hover:text-label hover:bg-white/[0.06] transition-colors"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeletingExam(exam)}
                          title="Eliminar examen"
                          className="p-1.5 rounded-lg text-label-3 hover:text-sys-red hover:bg-sys-red/10 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Barra de % de preparación */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[12px]">
                        <span className="text-label-2">Preparación proyectada el día D</span>
                        <span
                          className={cn(
                            "font-semibold tabular-nums",
                            readinessTextColor(plan.readinessPct),
                          )}
                        >
                          {plan.readinessPct}%
                        </span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-white/[0.07] overflow-hidden">
                        <div
                          className={cn(
                            "h-full rounded-full transition-all duration-500",
                            readinessColor(plan.readinessPct),
                          )}
                          style={{ width: `${plan.readinessPct}%` }}
                        />
                      </div>
                    </div>

                    {/* Diagnóstico en tiempo real */}
                    <div className="grid grid-cols-4 gap-2 text-center">
                      <div className="rounded-xl bg-canvas/70 border border-white/[0.05] p-2.5">
                        <div className="text-[15px] font-semibold text-label tabular-nums">
                          {plan.totalCards}
                        </div>
                        <div className="text-[10.5px] text-label-3">Totales</div>
                      </div>
                      <div className="rounded-xl bg-canvas/70 border border-white/[0.05] p-2.5">
                        <div className="text-[15px] font-semibold text-sys-teal tabular-nums">
                          {plan.newCards}
                        </div>
                        <div className="text-[10.5px] text-label-3">Nuevas</div>
                      </div>
                      <div className="rounded-xl bg-canvas/70 border border-white/[0.05] p-2.5">
                        <div
                          className={cn(
                            "text-[15px] font-semibold tabular-nums",
                            plan.dueAfterExamCards > 0 ? "text-sys-orange" : "text-label",
                          )}
                        >
                          {plan.dueAfterExamCards}
                        </div>
                        <div className="text-[10.5px] text-label-3">Tras examen</div>
                      </div>
                      <div className="rounded-xl bg-canvas/70 border border-white/[0.05] p-2.5">
                        <div
                          className={cn(
                            "text-[15px] font-semibold tabular-nums",
                            plan.weakCards > 0 ? "text-sys-red" : "text-sys-green",
                          )}
                        >
                          {plan.weakCards}
                        </div>
                        <div className="text-[10.5px] text-label-3">Débiles</div>
                      </div>
                    </div>

                    {/* Meta diaria exacta */}
                    <div className="rounded-xl bg-elevated/55 border border-white/[0.07] px-3.5 py-2.5 text-[12.5px] text-label-2 flex items-start gap-2.5">
                      {plan.totalCards === 0 ? (
                        <>
                          <Layers className="w-4 h-4 text-label-3 shrink-0 mt-0.5" />
                          <span>
                            Añade flashcards a las asignaturas/apuntes vinculados para calcular tu
                            plan diario.
                          </span>
                        </>
                      ) : plan.dueAfterExamCards > 0 || plan.newCards > 0 || plan.weakCards > 0 ? (
                        <>
                          <Sparkles className="w-4 h-4 text-accent shrink-0 mt-0.5" />
                          <span>
                            <strong className="text-label">
                              Hoy: {plan.dailyNewTarget} nuevas + {plan.dailyReviewTarget} de repaso
                            </strong>{" "}
                            para llegar al 100% el {formatExamDateLabel(exam.examDate)}
                            {plan.dueAfterExamCards > 0 && (
                              <span className="text-sys-orange">
                                {" "}
                                ({plan.dueAfterExamCards} vencían después del examen y se adelantarán)
                              </span>
                            )}
                            .
                          </span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-4 h-4 text-sys-green shrink-0 mt-0.5" />
                          <span>
                            Todas las tarjetas están consolidadas para el{" "}
                            {formatExamDateLabel(exam.examDate)}.
                          </span>
                        </>
                      )}
                    </div>

                    {notice && (
                      <div
                        className={cn(
                          "rounded-xl px-3 py-2 text-[12px] flex items-center justify-between gap-2 border",
                          notice.kind === "ok"
                            ? "bg-sys-green/10 border-sys-green/25 text-sys-green"
                            : notice.kind === "auth"
                              ? "bg-sys-orange/10 border-sys-orange/25 text-sys-orange"
                              : "bg-sys-red/10 border-sys-red/25 text-sys-red",
                        )}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>{notice.text}</span>
                        </span>
                        {notice.kind === "auth" && (
                          <Link
                            href="/agenda"
                            className="underline font-medium shrink-0 hover:opacity-80"
                          >
                            Ir a Agenda →
                          </Link>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Botones de acción */}
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/[0.06]">
                    <button
                      type="button"
                      disabled={plan.todayQueue.length === 0}
                      onClick={() =>
                        startReview(plan.todayQueue, `Examen: ${exam.title}`)
                      }
                      className="flex-1 min-w-[180px] inline-flex items-center justify-center gap-2 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-40 px-4 py-2 text-[12.5px] font-semibold text-white transition-colors"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>
                        {plan.todayQueue.length > 0
                          ? `Cola de hoy (${plan.todayQueue.length})`
                          : "Cola de hoy completada"}
                      </span>
                    </button>

                    {plan.weakCards > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          const weakQueue = [...plan.cards]
                            .filter(
                              (c) =>
                                c.state !== "new" &&
                                (c.state === "learning" ||
                                  c.state === "relearning" ||
                                  c.lapses > 0 ||
                                  c.difficulty >= 6.5 ||
                                  c.stability < Math.max(2, plan.daysRemaining * 0.6)),
                            )
                            .sort((a, b) => a.stability - b.stability || b.difficulty - a.difficulty);
                          if (weakQueue.length > 0) {
                            startReview(weakQueue, `Débiles · ${exam.title}`);
                          }
                        }}
                        title="Atacar tarjetas débiles o con fallos recientes"
                        className="inline-flex items-center gap-1.5 rounded-xl bg-sys-red/12 hover:bg-sys-red/20 border border-sys-red/30 px-3 py-2 text-[12px] font-medium text-sys-red transition-colors"
                      >
                        <Flame className="w-3.5 h-3.5" />
                        <span>Débiles ({plan.weakCards})</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={syncingId === exam.id}
                      onClick={() => void handleSyncGoogleCalendar(exam)}
                      title="Sincronizar examen con Google Calendar"
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-[12px] font-medium transition-colors",
                        exam.calendarEventId
                          ? "bg-sys-green/10 border-sys-green/30 text-sys-green hover:bg-sys-green/15"
                          : "bg-elevated hover:bg-elevated-2 border-white/[0.09] text-label-2 hover:text-label",
                      )}
                    >
                      {syncingId === exam.id ? (
                        <LoaderCircle className="w-3.5 h-3.5 animate-spin" />
                      ) : exam.calendarEventId ? (
                        <CalendarCheck2 className="w-3.5 h-3.5" />
                      ) : (
                        <CalendarPlus className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {exam.calendarEventId ? "En Calendar" : "Sincronizar Calendar"}
                      </span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal crear / editar examen */}
      <ExamModal
        open={modalState.open}
        subjects={subjects}
        allNotes={allNotes}
        flashcards={flashcards}
        defaultSubjectId={activeSubjectId}
        editing={modalState.editing}
        onClose={() => setModalState({ open: false, editing: null })}
        onSave={handleSaveExam}
      />

      {/* Modal confirmar borrado */}
      <Modal
        open={deletingExam !== null}
        onClose={() => setDeletingExam(null)}
        title="Eliminar examen"
        subtitle="Solo se borra el plan del examen; tus flashcards y apuntes no se eliminan."
        maxWidthClass="max-w-sm"
      >
        <div className="space-y-4">
          <p className="text-[13px] text-label-2">
            ¿Seguro que quieres eliminar{" "}
            <strong className="text-label">{deletingExam?.title}</strong>?
          </p>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setDeletingExam(null)}
              className="rounded-xl px-3.5 py-2 text-[13px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06]"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={async () => {
                if (!deletingExam) return;
                const id = deletingExam.id;
                setDeletingExam(null);
                await onDeleteExam(id);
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

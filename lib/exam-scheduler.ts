/**
 * Planificador Automático de Exámenes (Clases y PAU / Selectividad) sobre FSRS-5.
 *
 * Calcula en tiempo real:
 *   - Alcance de tarjetas por asignaturas, apuntes o etiquetas.
 *   - Diagnóstico FSRS hasta la fecha del examen (nuevas, vencidas, vencen tras el examen, baja estabilidad).
 *   - Porcentaje de preparación proyectado para el día del examen usando la curva de olvido FSRS.
 *   - Meta diaria exacta y cola priorizada de repaso para hoy.
 *   - Centro PAU unificado con equilibrio multi-materia y Simulacro PAU Mixto.
 */

import { forgettingCurve, isCardDue } from "./fsrs";
import { STUDY_ENERGY_META, type StudyEnergyMode } from "./study-rhythm";
import type { Exam, Flashcard, Subject } from "./types";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface ExamPlan {
  exam: Exam;
  daysRemaining: number;
  effectiveStudyDays: number;
  cards: Flashcard[];
  totalCards: number;
  newCards: number;
  dueNowCards: number;
  dueAfterExamCards: number;
  weakCards: number;
  masteredCards: number;
  readinessPct: number;
  dailyNewTarget: number;
  dailyReviewTarget: number;
  todayQueue: Flashcard[];
}

export interface PauSubjectBreakdown {
  subject: Subject;
  cards: Flashcard[];
  totalCards: number;
  newCards: number;
  weakCards: number;
  dueNowCards: number;
  readinessPct: number;
  priorityQueue: Flashcard[];
}

export interface PauCenterSummary {
  pauExams: Exam[];
  earliestExam: Exam | null;
  earliestDaysRemaining: number | null;
  totalCards: number;
  totalDueToday: number;
  globalReadinessPct: number;
  subjectBreakdown: PauSubjectBreakdown[];
  mixedSimulacroQueue: Flashcard[];
}

function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function parseExamDateLocal(examDate: string): Date {
  const [y, m, d] = examDate.split("-").map((n) => Number(n));
  if (!y || !m || !d) return new Date(examDate);
  return new Date(y, m - 1, d);
}

/** Días calendario desde hoy hasta la fecha del examen (0 = hoy, negativo = pasado). */
export function getDaysUntilExam(examDate: string, now = new Date()): number {
  const today = startOfLocalDay(now).getTime();
  const target = startOfLocalDay(parseExamDateLocal(examDate)).getTime();
  return Math.round((target - today) / MS_PER_DAY);
}

/** Etiqueta legible de cuenta atrás en español. */
export function formatExamCountdown(days: number): string {
  if (days === 0) return "¡Hoy!";
  if (days === 1) return "Mañana";
  if (days > 1) return `Faltan ${days} días`;
  const ago = Math.abs(days);
  return ago === 1 ? "Fue ayer" : `Hace ${ago} días`;
}

/** Formatea una fecha `YYYY-MM-DD` en formato español compacto (ej. "12 de junio"). */
export function formatExamDateLabel(examDate: string): string {
  const d = parseExamDateLocal(examDate);
  return d.toLocaleDateString("es-ES", { day: "numeric", month: "long" });
}

/** Devuelve las tarjetas activas pertenecientes al alcance de un examen. */
export function getExamFlashcards(exam: Exam, allCards: Flashcard[]): Flashcard[] {
  const subjectSet = new Set(exam.subjectIds);
  const noteSet = new Set(exam.noteIds);
  const tagSet = new Set(exam.tags.map((t) => t.trim().toLowerCase()).filter(Boolean));

  if (subjectSet.size === 0 && noteSet.size === 0 && tagSet.size === 0) {
    return [];
  }

  return allCards.filter((card) => {
    if (card.archived) return false;
    if (subjectSet.has(card.subjectId)) return true;
    if (card.noteId && noteSet.has(card.noteId)) return true;
    if (tagSet.size > 0 && card.tags.some((t) => tagSet.has(t.toLowerCase()))) return true;
    return false;
  });
}

function isCardWeak(card: Flashcard, daysRemaining: number): boolean {
  if (card.state === "new") return false;
  const stabilityThreshold = Math.max(2, Math.min(14, Math.max(1, daysRemaining) * 0.6));
  return (
    card.state === "learning" ||
    card.state === "relearning" ||
    card.lapses > 0 ||
    card.difficulty >= 6.5 ||
    card.stability < stabilityThreshold
  );
}

/** Calcula la retención proyectada (0..1) el día del examen según FSRS. */
function projectedExamRetention(card: Flashcard, examEndMs: number, nowMs: number): number {
  if (card.state === "new" || card.reps === 0 || card.stability <= 0) return 0;
  const lastMs = card.lastReview ? new Date(card.lastReview).getTime() : nowMs;
  const elapsedToExamDays = Math.max(0, (examEndMs - lastMs) / MS_PER_DAY);
  return forgettingCurve(elapsedToExamDays, card.stability);
}

function cardUrgencyScore(card: Flashcard, now: Date): number {
  const dueBonus = isCardDue(card, now) ? -100 : 0;
  const statePenalty =
    card.state === "relearning" ? -40 : card.state === "learning" ? -25 : card.state === "new" ? -10 : 0;
  const stabilityPart = card.stability || 0;
  const difficultyPart = -(card.difficulty || 0) * 0.5;
  return dueBonus + statePenalty + stabilityPart + difficultyPart;
}

/** Analiza un examen y genera su diagnóstico, metas diarias y cola priorizada de hoy. */
export function analyzeExam(
  exam: Exam,
  allCards: Flashcard[],
  now = new Date(),
  energyMode: StudyEnergyMode = "normal",
): ExamPlan {
  const energyMeta = STUDY_ENERGY_META[energyMode];
  const daysRemaining = getDaysUntilExam(exam.examDate, now);
  // Margen final de 1–2 días para repaso general antes del examen
  const safetyBuffer = daysRemaining > 10 ? 2 : daysRemaining > 3 ? 1 : 0;
  const effectiveStudyDays = Math.max(1, daysRemaining - safetyBuffer);

  const examEnd = startOfLocalDay(parseExamDateLocal(exam.examDate));
  examEnd.setHours(23, 59, 59, 999);
  const examEndMs = examEnd.getTime();
  const nowMs = now.getTime();

  const cards = getExamFlashcards(exam, allCards);
  let newCards = 0;
  let dueNowCards = 0;
  let dueAfterExamCards = 0;
  let weakCards = 0;
  let masteredCards = 0;
  let retentionSum = 0;

  const dueExistingList: Flashcard[] = [];
  const newList: Flashcard[] = [];
  const reinforceList: Flashcard[] = [];

  for (const card of cards) {
    const dueNow = isCardDue(card, now);
    const weak = isCardWeak(card, Math.max(1, daysRemaining));
    const ret = projectedExamRetention(card, examEndMs, nowMs);
    retentionSum += ret;

    if (card.state === "new") {
      newCards += 1;
      dueNowCards += 1;
      newList.push(card);
    } else {
      if (dueNow) {
        dueNowCards += 1;
        dueExistingList.push(card);
      }
      const dueMs = new Date(card.dueAt).getTime();
      const dueAfterExam = dueMs > examEndMs;
      if (dueAfterExam) dueAfterExamCards += 1;
      if (weak) weakCards += 1;
      if (card.state === "review" && ret >= 0.85) masteredCards += 1;

      if (!dueNow && (weak || dueAfterExam)) {
        reinforceList.push(card);
      }
    }
  }

  const totalCards = cards.length;
  const readinessPct = totalCards > 0 ? Math.round((retentionSum / totalCards) * 100) : 0;

  const baseDailyNew = newCards > 0 ? Math.ceil(newCards / effectiveStudyDays) : 0;
  const dailyNewTarget =
    baseDailyNew === 0
      ? 0
      : energyMode === "light"
        ? Math.floor(baseDailyNew * energyMeta.newMultiplier)
        : Math.min(newCards, Math.max(1, Math.ceil(baseDailyNew * energyMeta.newMultiplier)));

  // Repasos diarios: al menos las vencidas de hoy + prorrateo de débiles/adelantadas antes del examen
  const proactivePool = reinforceList.length;
  const rawDailyReviewTarget =
    totalCards === 0
      ? 0
      : Math.max(
          dueExistingList.length,
          Math.ceil((dueExistingList.length + proactivePool) / effectiveStudyDays),
        );
  const dailyReviewTarget =
    energyMode === "light"
      ? Math.min(rawDailyReviewTarget, energyMeta.maxQueue)
      : rawDailyReviewTarget;

  // Construimos cola priorizada de hoy sin duplicados
  dueExistingList.sort((a, b) => cardUrgencyScore(a, now) - cardUrgencyScore(b, now));
  reinforceList.sort((a, b) => cardUrgencyScore(a, now) - cardUrgencyScore(b, now));

  const seen = new Set<string>();
  const todayQueue: Flashcard[] = [];

  for (const c of dueExistingList) {
    if (!seen.has(c.id)) {
      seen.add(c.id);
      todayQueue.push(c);
    }
  }

  for (const c of newList.slice(0, dailyNewTarget)) {
    if (!seen.has(c.id)) {
      seen.add(c.id);
      todayQueue.push(c);
    }
  }

  const extraNeeded = Math.max(0, dailyReviewTarget - dueExistingList.length);
  const reinforceQuota = energyMeta.includeExtraWeak
    ? Math.max(extraNeeded, Math.min(reinforceList.length, 15))
    : extraNeeded > 0
      ? extraNeeded
      : reinforceList.length;
  for (const c of reinforceList.slice(0, reinforceQuota)) {
    if (
      !energyMeta.includeExtraWeak &&
      todayQueue.length >= dailyNewTarget + dailyReviewTarget &&
      dueExistingList.length > 0
    ) {
      break;
    }
    if (todayQueue.length >= energyMeta.maxQueue) {
      break;
    }
    if (!seen.has(c.id)) {
      seen.add(c.id);
      todayQueue.push(c);
    }
  }

  // Si aún quedan tarjetas del examen y la cola quedó vacía (p.ej. examen mañana con todo en "review"),
  // ofrecemos repaso rápido de las de menor estabilidad
  if (todayQueue.length === 0 && cards.length > 0 && daysRemaining >= 0 && daysRemaining <= 3) {
    const fallback = [...cards]
      .sort((a, b) => a.stability - b.stability || b.difficulty - a.difficulty)
      .slice(0, Math.min(20, cards.length));
    todayQueue.push(...fallback);
  }

  if (todayQueue.length > energyMeta.maxQueue) {
    todayQueue.length = energyMeta.maxQueue;
  }

  return {
    exam,
    daysRemaining,
    effectiveStudyDays,
    cards,
    totalCards,
    newCards,
    dueNowCards,
    dueAfterExamCards,
    weakCards,
    masteredCards,
    readinessPct,
    dailyNewTarget,
    dailyReviewTarget,
    todayQueue,
  };
}

/** Construye el análisis unificado del Centro PAU y la cola equilibrada del Simulacro PAU Mixto. */
export function analyzePauCenter(
  exams: Exam[],
  subjects: Subject[],
  allCards: Flashcard[],
  now = new Date(),
  simulacroLimit = 30,
): PauCenterSummary {
  const allPau = exams.filter((e) => e.modality === "pau");
  const upcomingPau = allPau.filter((e) => getDaysUntilExam(e.examDate, now) >= 0);
  const activePau = upcomingPau.length > 0 ? upcomingPau : allPau;

  const sortedPau = [...activePau].sort((a, b) => a.examDate.localeCompare(b.examDate));
  const earliestExam = sortedPau[0] ?? null;
  const earliestDaysRemaining = earliestExam ? getDaysUntilExam(earliestExam.examDate, now) : null;

  const subjectMap = new Map(subjects.map((s) => [s.id, s]));
  const pauCardIds = new Set<string>();
  const cardExamDateMap = new Map<string, string>();

  for (const exam of sortedPau) {
    for (const card of getExamFlashcards(exam, allCards)) {
      pauCardIds.add(card.id);
      const prevDate = cardExamDateMap.get(card.id);
      if (!prevDate || exam.examDate < prevDate) {
        cardExamDateMap.set(card.id, exam.examDate);
      }
    }
  }

  const pauCards = allCards.filter((c) => pauCardIds.has(c.id));
  const nowMs = now.getTime();

  // Agrupación equilibrada por asignatura
  const bySubject = new Map<string, Flashcard[]>();
  for (const exam of sortedPau) {
    for (const sid of exam.subjectIds) {
      if (!bySubject.has(sid)) bySubject.set(sid, []);
    }
  }
  for (const card of pauCards) {
    const arr = bySubject.get(card.subjectId) ?? [];
    arr.push(card);
    bySubject.set(card.subjectId, arr);
  }

  const subjectBreakdown: PauSubjectBreakdown[] = [];
  let globalRetentionSum = 0;
  let totalDueToday = 0;

  for (const [sid, cards] of bySubject.entries()) {
    const subject = subjectMap.get(sid);
    if (!subject) continue;

    let newCards = 0;
    let weakCards = 0;
    let dueNowCards = 0;
    let retentionSum = 0;

    for (const c of cards) {
      const targetDate = cardExamDateMap.get(c.id) ?? earliestExam?.examDate;
      const examEndMs = targetDate
        ? (() => {
            const d = startOfLocalDay(parseExamDateLocal(targetDate));
            d.setHours(23, 59, 59, 999);
            return d.getTime();
          })()
        : nowMs;

      const ret = projectedExamRetention(c, examEndMs, nowMs);
      retentionSum += ret;
      globalRetentionSum += ret;

      if (c.state === "new") newCards += 1;
      if (isCardDue(c, now)) {
        dueNowCards += 1;
        totalDueToday += 1;
      }
      const days = targetDate ? Math.max(1, getDaysUntilExam(targetDate, now)) : 14;
      if (isCardWeak(c, days)) weakCards += 1;
    }

    const priorityQueue = [...cards].sort(
      (a, b) => cardUrgencyScore(a, now) - cardUrgencyScore(b, now),
    );

    subjectBreakdown.push({
      subject,
      cards,
      totalCards: cards.length,
      newCards,
      weakCards,
      dueNowCards,
      readinessPct: cards.length > 0 ? Math.round((retentionSum / cards.length) * 100) : 0,
      priorityQueue,
    });
  }

  // Ordenar materias de menor a mayor preparación para visibilidad inmediata
  subjectBreakdown.sort((a, b) => a.readinessPct - b.readinessPct || b.totalCards - a.totalCards);

  // Simulacro PAU Mixto: round-robin por materia priorizando las menos dominadas
  const mixedSimulacroQueue: Flashcard[] = [];
  const cursors = subjectBreakdown.map(() => 0);
  const seen = new Set<string>();

  while (mixedSimulacroQueue.length < simulacroLimit) {
    let addedInRound = false;
    for (let i = 0; i < subjectBreakdown.length; i++) {
      const list = subjectBreakdown[i].priorityQueue;
      while (cursors[i] < list.length && seen.has(list[cursors[i]].id)) {
        cursors[i] += 1;
      }
      if (cursors[i] < list.length) {
        const card = list[cursors[i]];
        cursors[i] += 1;
        seen.add(card.id);
        mixedSimulacroQueue.push(card);
        addedInRound = true;
        if (mixedSimulacroQueue.length >= simulacroLimit) break;
      }
    }
    if (!addedInRound) break;
  }

  const globalReadinessPct =
    pauCards.length > 0 ? Math.round((globalRetentionSum / pauCards.length) * 100) : 0;

  return {
    pauExams: sortedPau,
    earliestExam,
    earliestDaysRemaining,
    totalCards: pauCards.length,
    totalDueToday,
    globalReadinessPct,
    subjectBreakdown,
    mixedSimulacroQueue,
  };
}

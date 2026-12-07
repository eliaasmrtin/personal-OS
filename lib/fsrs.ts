/**
 * Motor FSRS-5 (Free Spaced Repetition Scheduler v5) en TypeScript puro.
 *
 * Referencia del modelo:
 *   - 4 estados: new, learning, review, relearning
 *   - 4 valoraciones: 1 (Otra vez), 2 (Difícil), 3 (Bien), 4 (Fácil)
 *   - Curva de olvido: R(t, S) = (1 + F * t / S)^C, con F = 19/81, C = -0.5
 *   - Parámetros por defecto oficiales de FSRS-5 (w[0..18]).
 */

import type { Flashcard, FlashcardRating, FlashcardState } from "./types";

/** Parámetros por defecto FSRS-5 */
const W = [
  0.40255, 1.18385, 3.173, 15.69105, // w0..w3: estabilidad inicial por rating (1..4)
  7.1949, 0.5345, 1.4604, 0.0046,    // w4..w7: dificultad inicial y actualización
  1.54575, 0.1192, 1.01925,          // w8..w10: incremento de estabilidad tras acierto
  1.9395, 0.11, 0.29605, 2.2698,     // w11..w14: estabilidad tras olvido (lapse)
  0.2315, 2.9898,                    // w15: hard penalty, w16: easy bonus
  0.51655, 0.6621,                   // w17..w18: estabilidad mismo día (short-term)
] as const;

const DECAY = -0.5;
const FACTOR = 19 / 81; // (0.9^(1/DECAY) - 1) = 19/81
const DESIRED_RETENTION = 0.9;
const MAX_INTERVAL_DAYS = 36500; // 100 años

const MS_PER_MINUTE = 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface FSRSCardSnapshot {
  dueAt: string;
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  state: FlashcardState;
  lastReview: string | null;
}

export interface FSRSScheduleResult {
  card: FSRSCardSnapshot;
  /** Intervalo en días (puede ser fraccionario para minutos, p.ej. 10 min ≈ 0.0069 d). */
  intervalDays: number;
  /** Etiqueta legible en español del próximo intervalo (ej. "10 min", "4 días", "2 meses"). */
  intervalLabel: string;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function round4(v: number): number {
  return Math.round(v * 10000) / 10000;
}

/** Probabilidad de recuerdo R(t, S) tras `elapsedDays` días. */
export function forgettingCurve(elapsedDays: number, stability: number): number {
  if (!Number.isFinite(elapsedDays) || !Number.isFinite(stability) || stability <= 0) return 0;
  return Math.pow(1 + (FACTOR * Math.max(0, elapsedDays)) / stability, DECAY);
}

/** Intervalo óptimo en días para una retención objetivo (90 % por defecto). */
function nextIntervalDays(stability: number, desiredRetention = DESIRED_RETENTION): number {
  const raw = (stability / FACTOR) * (Math.pow(desiredRetention, 1 / DECAY) - 1);
  return clamp(Math.round(raw), 1, MAX_INTERVAL_DAYS);
}

function initStability(rating: FlashcardRating): number {
  return Math.max(0.1, W[rating - 1]);
}

function initDifficulty(rating: FlashcardRating): number {
  return clamp(W[4] - Math.exp(W[5] * (rating - 1)) + 1, 1, 10);
}

function nextDifficulty(d: number, rating: FlashcardRating): number {
  const deltaD = -W[6] * (rating - 3);
  const damped = d + deltaD * ((10 - d) / 9);
  const d0Easy = initDifficulty(4);
  const meanReverted = W[7] * d0Easy + (1 - W[7]) * damped;
  return clamp(meanReverted, 1, 10);
}

function shortTermStability(s: number, rating: FlashcardRating): number {
  return Math.max(0.1, s * Math.exp(W[17] * (rating - 3 + W[18])));
}

function nextRecallStability(d: number, s: number, r: number, rating: FlashcardRating): number {
  const hardPenalty = rating === 2 ? W[15] : 1;
  const easyBonus = rating === 4 ? W[16] : 1;
  const factor =
    Math.exp(W[8]) *
    (11 - d) *
    Math.pow(s, -W[9]) *
    (Math.exp((1 - r) * W[10]) - 1) *
    hardPenalty *
    easyBonus;
  return Math.max(0.1, s * (1 + factor));
}

function nextForgetStability(d: number, s: number, r: number): number {
  const next =
    W[11] *
    Math.pow(d, -W[12]) *
    (Math.pow(s + 1, W[13]) - 1) *
    Math.exp((1 - r) * W[14]);
  return Math.max(0.1, Math.min(next, s));
}

/** Formatea un intervalo (en minutos) en español compacto para los botones de repaso. */
export function formatIntervalMinutes(minutes: number): string {
  if (minutes < 1) return "< 1 min";
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const hours = minutes / 60;
  if (hours < 24) {
    const h = Math.round(hours);
    return h === 1 ? "1 hora" : `${h} horas`;
  }
  const days = minutes / (60 * 24);
  if (days < 30) {
    const d = Math.max(1, Math.round(days));
    return d === 1 ? "1 día" : `${d} días`;
  }
  if (days < 365) {
    const months = days / 30;
    const m = Math.round(months * 10) / 10;
    return m === 1 ? "1 mes" : `${m % 1 === 0 ? m.toFixed(0) : m.toFixed(1)} meses`;
  }
  const years = days / 365;
  const y = Math.round(years * 10) / 10;
  return y === 1 ? "1 año" : `${y % 1 === 0 ? y.toFixed(0) : y.toFixed(1)} años`;
}

/** Crea el estado FSRS inicial de una tarjeta nueva. */
export function createInitialFSRS(now = new Date()): FSRSCardSnapshot {
  return {
    dueAt: now.toISOString(),
    stability: 0,
    difficulty: 0,
    reps: 0,
    lapses: 0,
    state: "new",
    lastReview: null,
  };
}

/** Calcula el próximo estado FSRS de una tarjeta dada una valoración (1..4). */
export function scheduleFSRS(
  card: Pick<
    Flashcard,
    "dueAt" | "stability" | "difficulty" | "reps" | "lapses" | "state" | "lastReview"
  >,
  rating: FlashcardRating,
  now = new Date(),
  desiredRetention = DESIRED_RETENTION,
): FSRSScheduleResult {
  const rawNowMs = now.getTime();
  const nowMs = Number.isFinite(rawNowMs) ? rawNowMs : Date.now();
  const lastRevMs = card.lastReview ? new Date(card.lastReview).getTime() : Number.NaN;
  const elapsedDays = Number.isFinite(lastRevMs)
    ? Math.max(0, (nowMs - lastRevMs) / MS_PER_DAY)
    : 0;

  let stability = Number.isFinite(card.stability) && card.stability > 0 ? card.stability : 0;
  let difficulty = Number.isFinite(card.difficulty) && card.difficulty > 0 ? card.difficulty : 0;
  const prevReps = Number.isFinite(card.reps) && card.reps >= 0 ? card.reps : 0;
  const reps = prevReps + 1;
  let lapses = Number.isFinite(card.lapses) && card.lapses >= 0 ? card.lapses : 0;
  let state: FlashcardState = card.state;
  let dueMs = nowMs;
  let intervalMinutes = 10;

  if (card.state === "new" || prevReps === 0) {
    stability = initStability(rating);
    difficulty = initDifficulty(rating);

    if (rating === 1) {
      state = "learning";
      intervalMinutes = 1;
      dueMs = nowMs + 1 * MS_PER_MINUTE;
    } else if (rating === 2) {
      state = "learning";
      intervalMinutes = 6;
      dueMs = nowMs + 6 * MS_PER_MINUTE;
    } else if (rating === 3) {
      state = "learning";
      intervalMinutes = 10;
      dueMs = nowMs + 10 * MS_PER_MINUTE;
    } else {
      state = "review";
      const days = Math.max(1, nextIntervalDays(stability, desiredRetention));
      intervalMinutes = days * 24 * 60;
      dueMs = nowMs + days * MS_PER_DAY;
    }
  } else if (card.state === "learning" || card.state === "relearning") {
    const sPrev = Math.max(0.1, stability || initStability(3));
    const dPrev = difficulty || initDifficulty(3);
    difficulty = nextDifficulty(dPrev, rating);
    stability = shortTermStability(sPrev, rating);

    if (rating === 1) {
      state = card.state;
      intervalMinutes = 5;
      dueMs = nowMs + 5 * MS_PER_MINUTE;
    } else if (rating === 2) {
      state = card.state;
      intervalMinutes = 10;
      dueMs = nowMs + 10 * MS_PER_MINUTE;
    } else if (rating === 3) {
      state = "review";
      const days = Math.max(1, nextIntervalDays(stability, desiredRetention));
      intervalMinutes = days * 24 * 60;
      dueMs = nowMs + days * MS_PER_DAY;
    } else {
      state = "review";
      const goodDays = nextIntervalDays(stability, desiredRetention);
      const easyDays = Math.max(
        goodDays + 1,
        nextIntervalDays(stability * W[16], desiredRetention),
      );
      intervalMinutes = easyDays * 24 * 60;
      dueMs = nowMs + easyDays * MS_PER_DAY;
    }
  } else {
    // state === "review"
    const sPrev = Math.max(0.1, stability || initStability(3));
    const dPrev = difficulty || initDifficulty(3);
    const retrievability = forgettingCurve(elapsedDays, sPrev);
    difficulty = nextDifficulty(dPrev, rating);

    if (rating === 1) {
      lapses += 1;
      state = "relearning";
      stability = nextForgetStability(difficulty, sPrev, retrievability);
      intervalMinutes = 10;
      dueMs = nowMs + 10 * MS_PER_MINUTE;
    } else {
      state = "review";
      if (elapsedDays < 1) {
        stability = shortTermStability(sPrev, rating);
      } else {
        stability = nextRecallStability(difficulty, sPrev, retrievability, rating);
      }

      const goodDays = nextIntervalDays(stability, desiredRetention);
      let days = goodDays;
      if (rating === 2) {
        // Hard: ligeramente menor o igual que Good, mínimo 1 día
        days = Math.max(1, Math.min(goodDays, Math.round(goodDays * 0.85) || 1));
      } else if (rating === 4) {
        days = clamp(
          Math.max(goodDays + 1, nextIntervalDays(stability, desiredRetention)),
          1,
          MAX_INTERVAL_DAYS,
        );
      }
      intervalMinutes = days * 24 * 60;
      dueMs = nowMs + days * MS_PER_DAY;
    }
  }

  return {
    card: {
      dueAt: new Date(dueMs).toISOString(),
      stability: round4(stability),
      difficulty: round4(difficulty),
      reps,
      lapses,
      state,
      lastReview: now.toISOString(),
    },
    intervalDays: round4(intervalMinutes / (24 * 60)),
    intervalLabel: formatIntervalMinutes(intervalMinutes),
  };
}

/** Previsualiza las 4 opciones (Otra vez / Difícil / Bien / Fácil) para los botones de repaso. */
export function previewFSRSRatings(
  card: Pick<
    Flashcard,
    "dueAt" | "stability" | "difficulty" | "reps" | "lapses" | "state" | "lastReview"
  >,
  now = new Date(),
  desiredRetention = DESIRED_RETENTION,
): Record<FlashcardRating, FSRSScheduleResult> {
  return {
    1: scheduleFSRS(card, 1, now, desiredRetention),
    2: scheduleFSRS(card, 2, now, desiredRetention),
    3: scheduleFSRS(card, 3, now, desiredRetention),
    4: scheduleFSRS(card, 4, now, desiredRetention),
  };
}

/** Comprueba si una tarjeta toca repasarla ahora (o es nueva). */
export function isCardDue(card: Pick<Flashcard, "dueAt" | "state" | "archived">, now = new Date()): boolean {
  if (card.archived) return false;
  if (card.state === "new") return true;
  const dueMs = new Date(card.dueAt).getTime();
  if (!Number.isFinite(dueMs)) return true;
  return dueMs <= now.getTime();
}

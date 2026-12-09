/**
 * Registro de Notas Académicas + Simulador y Calculadora de Nota PAU / Selectividad (España).
 *
 * Fórmula oficial de Nota de Admisión (hasta 14 puntos):
 *   Nota de Acceso (0..10)   = 0.60 * NMB + 0.40 * Fase de Acceso (4 exámenes, o 5 con cooficial)
 *   Nota de Admisión (0..14) = Nota de Acceso + a * M1 + b * M2
 *   (donde M1, M2 >= 5.00 son las 2 mejores materias ponderadas con a, b in {0.1, 0.2}).
 *
 * Persistencia local inmediata en localStorage con useSyncExternalStore
 * y sincronización automática con Supabase (`user_settings` -> `academic_grades`).
 */
import { useCallback, useSyncExternalStore } from "react";
import type {
  AcademicGradesState,
  ClientAIAction,
  GradeEntry,
  GradeStage,
  GradeSubject,
  GradeTerm,
  PauConfig,
  PauSpecificWeight,
  Subject,
} from "./types";
import { getLocalDateKey, nowIso, uid } from "./utils";

export const GRADES_STORAGE_KEY = "pos:academic-grades-v1";
export const GRADES_EVENT = "pos:academic-grades-change";

export const GRADE_TERM_META: Record<
  GradeTerm,
  { id: GradeTerm; label: string; shortLabel: string; badgeClass: string }
> = {
  "1ev": {
    id: "1ev",
    label: "1.ª Evaluación",
    shortLabel: "1.ª Ev",
    badgeClass: "bg-accent/15 border-accent/30 text-accent",
  },
  "2ev": {
    id: "2ev",
    label: "2.ª Evaluación",
    shortLabel: "2.ª Ev",
    badgeClass: "bg-sys-teal/15 border-sys-teal/30 text-sys-teal",
  },
  "3ev": {
    id: "3ev",
    label: "3.ª Evaluación",
    shortLabel: "3.ª Ev",
    badgeClass: "bg-sys-orange/15 border-sys-orange/30 text-sys-orange",
  },
  final: {
    id: "final",
    label: "Nota Final",
    shortLabel: "Final",
    badgeClass: "bg-sys-green/15 border-sys-green/30 text-sys-green",
  },
  pau_sim: {
    id: "pau_sim",
    label: "Simulacro PAU",
    shortLabel: "Sim. PAU",
    badgeClass: "bg-sys-purple/15 border-sys-purple/30 text-sys-purple",
  },
};

export const GRADE_TERMS: GradeTerm[] = ["1ev", "2ev", "3ev", "final", "pau_sim"];
export const COURSE_TERMS: GradeTerm[] = ["1ev", "2ev", "3ev"];

export const DEFAULT_PAU_CONFIG: PauConfig = {
  targetScore: 13,
  bach1Mode: "direct",
  bach1Average: null,
  bach1SubjectCount: 10,
  hasCoOfficialLanguage: false,
  targetDegree: "",
};

export const DEFAULT_GRADES_STATE: AcademicGradesState = {
  subjects: [],
  entries: [],
  pau: DEFAULT_PAU_CONFIG,
  updatedAt: "",
};

let cachedRaw: string | null | undefined;
let cachedState: AcademicGradesState = DEFAULT_GRADES_STATE;

export function parseDecimalInput(raw: string | number): number {
  if (typeof raw === "number") return raw;
  const cleaned = raw.trim().replace(",", ".");
  if (!cleaned) return Number.NaN;
  return Number(cleaned);
}

export function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(Math.min(10, Math.max(0, value)) * 1000) / 1000;
}

export function clampPauTarget(value: number): number {
  if (!Number.isFinite(value)) return 13;
  return Math.round(Math.min(14, Math.max(5, value)) * 100) / 100;
}

function isValidTerm(value: unknown): value is GradeTerm {
  return (
    value === "1ev" ||
    value === "2ev" ||
    value === "3ev" ||
    value === "final" ||
    value === "pau_sim"
  );
}

function isValidStage(value: unknown): value is GradeStage {
  return value === "1bach" || value === "2bach";
}

function normalizePauWeight(value: unknown): PauSpecificWeight {
  const num = typeof value === "number" ? value : Number(value);
  if (Math.abs(num - 0.2) < 0.01) return 0.2;
  if (Math.abs(num - 0.1) < 0.01) return 0.1;
  return 0;
}

export function sanitizeGradesState(raw: unknown): AcademicGradesState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return DEFAULT_GRADES_STATE;
  }

  const obj = raw as Partial<AcademicGradesState>;
  const rawSubjects = Array.isArray(obj.subjects) ? obj.subjects : [];
  const rawEntries = Array.isArray(obj.entries) ? obj.entries : [];
  const rawPau = obj.pau && typeof obj.pau === "object" ? (obj.pau as Partial<PauConfig>) : {};

  const subjects: GradeSubject[] = [];
  const seenSubjectIds = new Set<string>();

  rawSubjects.forEach((item, idx) => {
    if (!item || typeof item !== "object") return;
    const s = item as Partial<GradeSubject>;
    const id = typeof s.id === "string" && s.id.trim() ? s.id.trim() : `gsub_${idx}`;
    if (seenSubjectIds.has(id)) return;
    const name = typeof s.name === "string" ? s.name.trim().slice(0, 120) : "";
    if (!name) return;
    seenSubjectIds.add(id);

    const sim =
      typeof s.pauSimulatedScore === "number" && Number.isFinite(s.pauSimulatedScore)
        ? clampScore(s.pauSimulatedScore)
        : null;

    subjects.push({
      id,
      name,
      color: typeof s.color === "string" && s.color.trim() ? s.color.trim() : "#0A84FF",
      stage: isValidStage(s.stage) ? s.stage : "2bach",
      inPauAcceso: Boolean(s.inPauAcceso),
      pauWeight: normalizePauWeight(s.pauWeight),
      includeInAverage: typeof s.includeInAverage === "boolean" ? s.includeInAverage : true,
      pauSimulatedScore: sim,
      linkedSubjectId: typeof s.linkedSubjectId === "string" ? s.linkedSubjectId : null,
      position:
        typeof s.position === "number" && Number.isFinite(s.position) ? s.position : idx,
    });
  });

  subjects.sort((a, b) => a.position - b.position);

  const entries: GradeEntry[] = [];
  const seenEntryIds = new Set<string>();

  rawEntries.forEach((item, idx) => {
    if (!item || typeof item !== "object") return;
    const e = item as Partial<GradeEntry>;
    const subjectId = typeof e.subjectId === "string" ? e.subjectId.trim() : "";
    if (!subjectId || !seenSubjectIds.has(subjectId)) return;
    const id = typeof e.id === "string" && e.id.trim() ? e.id.trim() : `gent_${idx}`;
    if (seenEntryIds.has(id)) return;
    const score = typeof e.score === "number" ? e.score : Number(e.score);
    if (!Number.isFinite(score)) return;
    seenEntryIds.add(id);

    const rawWeight = typeof e.weight === "number" ? e.weight : Number(e.weight);
    const weight = Number.isFinite(rawWeight) && rawWeight > 0 ? Math.min(1000, rawWeight) : 1;
    const date =
      typeof e.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(e.date)
        ? e.date
        : getLocalDateKey();

    entries.push({
      id,
      subjectId,
      title:
        typeof e.title === "string" && e.title.trim()
          ? e.title.trim().slice(0, 140)
          : "Evaluación",
      score: clampScore(score),
      weight,
      term: isValidTerm(e.term) ? e.term : "1ev",
      date,
      notes: typeof e.notes === "string" ? e.notes.trim().slice(0, 500) : undefined,
      createdAt: typeof e.createdAt === "string" && e.createdAt ? e.createdAt : nowIso(),
      updatedAt: typeof e.updatedAt === "string" && e.updatedAt ? e.updatedAt : nowIso(),
    });
  });

  const targetScoreRaw =
    typeof rawPau.targetScore === "number" ? rawPau.targetScore : Number(rawPau.targetScore);
  const bach1Raw =
    rawPau.bach1Average === null || rawPau.bach1Average === undefined
      ? null
      : typeof rawPau.bach1Average === "number"
        ? rawPau.bach1Average
        : Number(rawPau.bach1Average);
  const bach1CountRaw =
    typeof rawPau.bach1SubjectCount === "number"
      ? rawPau.bach1SubjectCount
      : Number(rawPau.bach1SubjectCount);

  const pau: PauConfig = {
    targetScore: Number.isFinite(targetScoreRaw)
      ? clampPauTarget(targetScoreRaw)
      : DEFAULT_PAU_CONFIG.targetScore,
    bach1Mode: rawPau.bach1Mode === "subjects" ? "subjects" : "direct",
    bach1Average:
      bach1Raw !== null && Number.isFinite(bach1Raw) ? clampScore(bach1Raw) : null,
    bach1SubjectCount:
      Number.isFinite(bach1CountRaw) && bach1CountRaw >= 1
        ? Math.min(20, Math.max(1, Math.round(bach1CountRaw)))
        : DEFAULT_PAU_CONFIG.bach1SubjectCount,
    hasCoOfficialLanguage: Boolean(rawPau.hasCoOfficialLanguage),
    targetDegree:
      typeof rawPau.targetDegree === "string" ? rawPau.targetDegree.trim().slice(0, 140) : "",
  };

  return {
    subjects,
    entries,
    pau,
    updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : "",
  };
}

export function loadGradesState(): AcademicGradesState {
  if (typeof window === "undefined") return DEFAULT_GRADES_STATE;
  try {
    const raw = window.localStorage.getItem(GRADES_STORAGE_KEY);
    if (!raw) return DEFAULT_GRADES_STATE;
    return sanitizeGradesState(JSON.parse(raw));
  } catch {
    return DEFAULT_GRADES_STATE;
  }
}

export function saveGradesState(state: AcademicGradesState): AcademicGradesState {
  const normalized: AcademicGradesState = {
    ...sanitizeGradesState(state),
    updatedAt: nowIso(),
  };
  if (typeof window === "undefined") return normalized;
  try {
    const serialized = JSON.stringify(normalized);
    cachedRaw = serialized;
    cachedState = normalized;
    window.localStorage.setItem(GRADES_STORAGE_KEY, serialized);
    window.dispatchEvent(new Event(GRADES_EVENT));
    window.localStorage.setItem("pos:setting-ts:academic_grades", String(Date.now()));
    window.dispatchEvent(
      new CustomEvent("pos:user-setting-dirty", { detail: { key: "academic_grades" } }),
    );
  } catch {
    // ignore storage quota errors
  }
  return normalized;
}

function subscribeGrades(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(GRADES_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(GRADES_EVENT, cb);
  };
}

function getGradesSnapshot(): AcademicGradesState {
  if (typeof window === "undefined") return DEFAULT_GRADES_STATE;
  try {
    const raw = window.localStorage.getItem(GRADES_STORAGE_KEY);
    if (raw !== cachedRaw) {
      cachedRaw = raw;
      cachedState = raw ? sanitizeGradesState(JSON.parse(raw)) : DEFAULT_GRADES_STATE;
    }
    return cachedState;
  } catch {
    return DEFAULT_GRADES_STATE;
  }
}

function getGradesServerSnapshot(): AcademicGradesState {
  return DEFAULT_GRADES_STATE;
}

export function useAcademicGrades(): [
  AcademicGradesState,
  (updater: AcademicGradesState | ((prev: AcademicGradesState) => AcademicGradesState)) => void,
] {
  const state = useSyncExternalStore(
    subscribeGrades,
    getGradesSnapshot,
    getGradesServerSnapshot,
  );
  const updateState = useCallback(
    (updater: AcademicGradesState | ((prev: AcademicGradesState) => AcademicGradesState)) => {
      const current = getGradesSnapshot();
      const next = typeof updater === "function" ? updater(current) : updater;
      saveGradesState(next);
    },
    [],
  );
  return [state, updateState];
}

// -----------------------------------------------------------------------------
// Plantillas y emparejamiento inteligente de asignaturas (Bachillerato / PAU)
// -----------------------------------------------------------------------------

const SUBJECT_PALETTE = [
  "#0A84FF",
  "#BF5AF2",
  "#30D158",
  "#FF9F0A",
  "#40C8E0",
  "#FF375F",
  "#5E5CE6",
  "#FFD60A",
] as const;

export function guessPauMetaForSubjectName(name: string): {
  inPauAcceso: boolean;
  pauWeight: PauSpecificWeight;
  color: string;
} {
  const low = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

  if (/matematic|calculo|algebra/.test(low)) {
    return { inPauAcceso: true, pauWeight: 0.2, color: "#0A84FF" };
  }
  if (/fisica/.test(low)) {
    return { inPauAcceso: false, pauWeight: 0.2, color: "#BF5AF2" };
  }
  if (/tecnologia|ingenieria|dibujo|quimica|biologia/.test(low)) {
    return { inPauAcceso: false, pauWeight: 0.2, color: "#40C8E0" };
  }
  if (/tic|informatica|economia|empresa|geografia/.test(low)) {
    return { inPauAcceso: false, pauWeight: 0.1, color: "#5E5CE6" };
  }
  if (/lengua|castellana|literatura/.test(low)) {
    return { inPauAcceso: true, pauWeight: 0, color: "#FF9F0A" };
  }
  if (/historia de espana/.test(low)) {
    return { inPauAcceso: true, pauWeight: 0, color: "#FF375F" };
  }
  if (/filosofia/.test(low)) {
    return { inPauAcceso: false, pauWeight: 0, color: "#FFD60A" };
  }
  if (/ingles|english|frances|aleman/.test(low)) {
    return { inPauAcceso: true, pauWeight: 0, color: "#30D158" };
  }
  return { inPauAcceso: false, pauWeight: 0, color: "#0A84FF" };
}

export const SCIENCE_BACH2_PRESET: ReadonlyArray<{
  name: string;
  color: string;
  inPauAcceso: boolean;
  pauWeight: PauSpecificWeight;
}> = [
  { name: "Matemáticas II", color: "#0A84FF", inPauAcceso: true, pauWeight: 0.2 },
  { name: "Física", color: "#BF5AF2", inPauAcceso: false, pauWeight: 0.2 },
  { name: "Lengua Castellana y Literatura II", color: "#FF9F0A", inPauAcceso: true, pauWeight: 0 },
  { name: "Historia de España", color: "#FF375F", inPauAcceso: true, pauWeight: 0 },
  { name: "Inglés II", color: "#30D158", inPauAcceso: true, pauWeight: 0 },
  { name: "Tecnología e Ingeniería II", color: "#40C8E0", inPauAcceso: false, pauWeight: 0.2 },
  { name: "Historia de la Filosofía", color: "#FFD60A", inPauAcceso: false, pauWeight: 0 },
  { name: "TIC II", color: "#5E5CE6", inPauAcceso: false, pauWeight: 0.1 },
];

export function applyScienceBach2Preset(state: AcademicGradesState): AcademicGradesState {
  const existingNames = new Set(
    state.subjects.map((s) =>
      s.name
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase(),
    ),
  );
  const nextSubjects = [...state.subjects];
  let pos = nextSubjects.length;

  for (const item of SCIENCE_BACH2_PRESET) {
    const key = item.name
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
    if (existingNames.has(key)) continue;
    nextSubjects.push({
      id: uid(),
      name: item.name,
      color: item.color,
      stage: "2bach",
      inPauAcceso: item.inPauAcceso,
      pauWeight: item.pauWeight,
      includeInAverage: true,
      pauSimulatedScore: null,
      linkedSubjectId: null,
      position: pos++,
    });
    existingNames.add(key);
  }

  return {
    ...state,
    subjects: nextSubjects,
  };
}

export function mergeStudySubjectsIntoGrades(
  state: AcademicGradesState,
  studySubjects: Subject[],
): AcademicGradesState {
  const existingLinked = new Set(
    state.subjects.map((s) => s.linkedSubjectId).filter((id): id is string => Boolean(id)),
  );
  const existingNames = new Set(
    state.subjects.map((s) =>
      s.name
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase(),
    ),
  );

  const nextSubjects = [...state.subjects];
  let pos = nextSubjects.length;

  for (const subj of studySubjects) {
    const normName = subj.name
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
    if (existingLinked.has(subj.id) || existingNames.has(normName)) continue;

    const guessed = guessPauMetaForSubjectName(subj.name);
    nextSubjects.push({
      id: uid(),
      name: subj.name,
      color: subj.color || SUBJECT_PALETTE[pos % SUBJECT_PALETTE.length],
      stage: "2bach",
      inPauAcceso: guessed.inPauAcceso,
      pauWeight: guessed.pauWeight,
      includeInAverage: true,
      pauSimulatedScore: null,
      linkedSubjectId: subj.id,
      position: pos++,
    });
    existingNames.add(normName);
  }

  return {
    ...state,
    subjects: nextSubjects,
  };
}

// -----------------------------------------------------------------------------
// Cálculos académicos y proyección PAU (sobre 14)
// -----------------------------------------------------------------------------

export interface GradeSubjectSummary {
  subject: GradeSubject;
  entries: GradeEntry[];
  courseEntriesCount: number;
  pauSimEntriesCount: number;
  termAverages: Record<GradeTerm, number | null>;
  courseAverage: number | null;
  pauSimAverage: number | null;
  effectivePauScore: number | null;
  effectivePauSource: "manual" | "simulacro" | "curso" | "none";
}

export interface PauSpecificCandidate {
  subject: GradeSubject;
  score: number;
  weight: PauSpecificWeight;
  contribution: number;
  qualifies: boolean;
  selected: boolean;
  source: "manual" | "simulacro" | "curso" | "none";
}

export type PauGoalStatus = "exceeded" | "on_track" | "close" | "needs_push" | "incomplete";

export interface PauProjection {
  targetScore: number;
  subjectSummaries: GradeSubjectSummary[];
  bach1Average: number | null;
  bach1Source: "direct" | "subjects" | "missing";
  bach2Average: number | null;
  bach2GradedCount: number;
  bach2TotalCount: number;
  nmbProjected: number | null;
  nmbEstimatedWithoutBach1: boolean;
  nmbEstimatedWithoutBach2: boolean;
  bachContribution: number;
  accesoSubjects: Array<{
    subject: GradeSubject;
    score: number | null;
    source: "manual" | "simulacro" | "curso" | "none";
  }>;
  expectedAccesoCount: number;
  accesoGradedCount: number;
  accesoAverage: number | null;
  accesoContribution: number;
  accesoPass: boolean;
  notaAcceso: number | null;
  notaAccesoPass: boolean;
  specificCandidates: PauSpecificCandidate[];
  bestSpecifics: PauSpecificCandidate[];
  specificContribution: number;
  projectedTotal: number | null;
  deltaToTarget: number | null;
  status: PauGoalStatus;
  statusLabel: string;
  statusDetail: string;
  maxReachableWithCurrentNmb: number | null;
  requiredPauAvgWithCurrentNmb: number | null;
  requiredNmbIfPerfectPau: number | null;
  requiredNmbIfPau9: number | null;
  paceGradePerSubject: number;
  leverageBySubject: Record<string, { pauImpactPerPoint: number; bach2ImpactPerPoint: number }>;
  hasAnyManualSimulation: boolean;
}

function weightedAverage(entries: GradeEntry[]): number | null {
  if (entries.length === 0) return null;
  let sumWeighted = 0;
  let sumWeights = 0;
  for (const e of entries) {
    const w = Number.isFinite(e.weight) && e.weight > 0 ? e.weight : 1;
    sumWeighted += e.score * w;
    sumWeights += w;
  }
  if (sumWeights <= 0) return null;
  return sumWeighted / sumWeights;
}

export function computeSubjectSummary(
  subject: GradeSubject,
  allEntries: GradeEntry[],
): GradeSubjectSummary {
  const entries = allEntries
    .filter((e) => e.subjectId === subject.id)
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));

  const byTerm: Record<GradeTerm, GradeEntry[]> = {
    "1ev": [],
    "2ev": [],
    "3ev": [],
    final: [],
    pau_sim: [],
  };

  for (const e of entries) {
    byTerm[e.term].push(e);
  }

  const termAverages: Record<GradeTerm, number | null> = {
    "1ev": weightedAverage(byTerm["1ev"]),
    "2ev": weightedAverage(byTerm["2ev"]),
    "3ev": weightedAverage(byTerm["3ev"]),
    final: weightedAverage(byTerm.final),
    pau_sim: weightedAverage(byTerm.pau_sim),
  };

  let courseAverage: number | null = null;
  if (termAverages.final !== null) {
    courseAverage = termAverages.final;
  } else {
    const activeTerms = COURSE_TERMS.map((t) => termAverages[t]).filter(
      (val): val is number => val !== null,
    );
    if (activeTerms.length > 0) {
      courseAverage = activeTerms.reduce((acc, v) => acc + v, 0) / activeTerms.length;
    }
  }

  const pauSimAverage = termAverages.pau_sim;

  let effectivePauScore: number | null = null;
  let effectivePauSource: "manual" | "simulacro" | "curso" | "none" = "none";

  if (subject.pauSimulatedScore !== null && Number.isFinite(subject.pauSimulatedScore)) {
    effectivePauScore = clampScore(subject.pauSimulatedScore);
    effectivePauSource = "manual";
  } else if (pauSimAverage !== null) {
    effectivePauScore = pauSimAverage;
    effectivePauSource = "simulacro";
  } else if (courseAverage !== null) {
    effectivePauScore = courseAverage;
    effectivePauSource = "curso";
  }

  return {
    subject,
    entries,
    courseEntriesCount: entries.length - byTerm.pau_sim.length,
    pauSimEntriesCount: byTerm.pau_sim.length,
    termAverages,
    courseAverage,
    pauSimAverage,
    effectivePauScore,
    effectivePauSource,
  };
}

export function calculatePauProjection(state: AcademicGradesState): PauProjection {
  const { subjects, entries, pau } = state;
  const targetScore = clampPauTarget(pau.targetScore);
  const subjectSummaries = subjects.map((s) => computeSubjectSummary(s, entries));

  // 1.º Bachillerato
  const bach1Subjects = subjectSummaries.filter(
    (s) => s.subject.stage === "1bach" && s.subject.includeInAverage && s.courseAverage !== null,
  );
  const bach1SubjectsAvg =
    bach1Subjects.length > 0
      ? bach1Subjects.reduce((acc, s) => acc + (s.courseAverage ?? 0), 0) / bach1Subjects.length
      : null;

  let bach1Average: number | null = null;
  let bach1Source: "direct" | "subjects" | "missing" = "missing";
  if (pau.bach1Mode === "subjects" && bach1SubjectsAvg !== null) {
    bach1Average = bach1SubjectsAvg;
    bach1Source = "subjects";
  } else if (pau.bach1Average !== null && Number.isFinite(pau.bach1Average)) {
    bach1Average = clampScore(pau.bach1Average);
    bach1Source = "direct";
  } else if (bach1SubjectsAvg !== null) {
    bach1Average = bach1SubjectsAvg;
    bach1Source = "subjects";
  }

  // 2.º Bachillerato
  const bach2All = subjectSummaries.filter(
    (s) => s.subject.stage === "2bach" && s.subject.includeInAverage,
  );
  const bach2Graded = bach2All.filter((s) => s.courseAverage !== null);
  const bach2Average =
    bach2Graded.length > 0
      ? bach2Graded.reduce((acc, s) => acc + (s.courseAverage ?? 0), 0) / bach2Graded.length
      : null;

  // NMB
  let nmbProjected: number | null = null;
  let nmbEstimatedWithoutBach1 = false;
  let nmbEstimatedWithoutBach2 = false;

  if (bach1Average !== null && bach2Average !== null) {
    nmbProjected = (bach1Average + bach2Average) / 2;
  } else if (bach2Average !== null) {
    nmbProjected = bach2Average;
    nmbEstimatedWithoutBach1 = true;
  } else if (bach1Average !== null) {
    nmbProjected = bach1Average;
    nmbEstimatedWithoutBach2 = true;
  }

  const bachContribution = nmbProjected !== null ? 0.6 * nmbProjected : 0;

  // Fase de Acceso (4 exámenes o 5 con lengua cooficial)
  const expectedAccesoCount = pau.hasCoOfficialLanguage ? 5 : 4;
  const accesoSummaries = subjectSummaries.filter((s) => s.subject.inPauAcceso);
  const accesoSubjects = accesoSummaries.map((s) => ({
    subject: s.subject,
    score: s.effectivePauScore,
    source: s.effectivePauSource,
  }));
  const accesoWithScore = accesoSubjects.filter((s) => s.score !== null);
  const accesoGradedCount = accesoWithScore.length;
  const accesoAverage =
    accesoGradedCount > 0
      ? accesoWithScore.reduce((acc, s) => acc + (s.score ?? 0), 0) / accesoGradedCount
      : null;
  const accesoContribution = accesoAverage !== null ? 0.4 * accesoAverage : 0;
  const accesoPass = accesoAverage === null || accesoAverage >= 4;

  const notaAcceso =
    nmbProjected !== null && accesoAverage !== null
      ? 0.6 * nmbProjected + 0.4 * accesoAverage
      : null;
  const notaAccesoPass =
    notaAcceso === null || (accesoPass && notaAcceso >= 5);

  // Fase Específica (top 2 materias con ponderación > 0 y nota >= 5.0)
  const rawSpecifics = subjectSummaries
    .filter((s) => s.subject.pauWeight > 0 && s.effectivePauScore !== null)
    .map((s) => {
      const score = s.effectivePauScore ?? 0;
      const qualifies = score >= 5;
      const contribution = qualifies ? score * s.subject.pauWeight : 0;
      return {
        subject: s.subject,
        score,
        weight: s.subject.pauWeight,
        contribution,
        qualifies,
        selected: false,
        source: s.effectivePauSource,
      };
    });

  const qualifyingSorted = rawSpecifics
    .filter((c) => c.qualifies)
    .sort((a, b) => b.contribution - a.contribution || b.weight - a.weight);

  const selectedIds = new Set(qualifyingSorted.slice(0, 2).map((c) => c.subject.id));
  const specificCandidates = rawSpecifics.map((c) => ({
    ...c,
    selected: selectedIds.has(c.subject.id),
  }));
  const bestSpecifics = specificCandidates
    .filter((c) => c.selected)
    .sort((a, b) => b.contribution - a.contribution);

  const specificContribution = bestSpecifics.reduce((acc, c) => acc + c.contribution, 0);

  // Nota total proyectada (sobre 14)
  const projectedTotal =
    nmbProjected !== null && accesoAverage !== null
      ? Math.min(14, 0.6 * nmbProjected + 0.4 * accesoAverage + specificContribution)
      : null;

  const deltaToTarget = projectedTotal !== null ? projectedTotal - targetScore : null;

  // Ponderación máxima disponible de las 2 mejores específicas configuradas en asignaturas
  const topTwoConfiguredWeights = subjects
    .filter((s) => s.pauWeight > 0)
    .map((s) => s.pauWeight)
    .sort((a, b) => b - a)
    .slice(0, 2);
  const configuredSpecificWeightSum = topTwoConfiguredWeights.reduce<number>(
    (acc, w) => acc + w,
    0,
  );
  const effectivePauSlope = 0.4 + configuredSpecificWeightSum; // p.ej. 0.4 + 0.2 + 0.2 = 0.8

  const maxReachableWithCurrentNmb =
    nmbProjected !== null
      ? Math.min(14, 0.6 * nmbProjected + effectivePauSlope * 10)
      : null;

  const requiredPauAvgWithCurrentNmb =
    nmbProjected !== null && effectivePauSlope > 0
      ? Math.max(0, (targetScore - 0.6 * nmbProjected) / effectivePauSlope)
      : null;

  const requiredNmbIfPerfectPau = Math.max(
    0,
    (targetScore - effectivePauSlope * 10) / 0.6,
  );
  const requiredNmbIfPau9 = Math.max(
    0,
    (targetScore - effectivePauSlope * 9) / 0.6,
  );

  // Nota de ritmo uniforme g across 2.º Bach + PAU para alcanzar targetScore
  const paceGradePerSubject =
    bach1Average !== null
      ? clampScore((targetScore - 0.3 * bach1Average) / (0.3 + effectivePauSlope))
      : clampScore(targetScore / (0.6 + effectivePauSlope));

  // Diagnóstico en lenguaje natural
  let status: PauGoalStatus = "incomplete";
  let statusLabel = "Faltan datos para calcular";
  let statusDetail =
    "Añade asignaturas y notas (al menos en Fase de Acceso) para calcular tu proyección hacia el objetivo.";

  if (projectedTotal !== null && deltaToTarget !== null) {
    if (!accesoPass) {
      status = "needs_push";
      statusLabel = "Fase de Acceso por debajo de 4,00";
      statusDetail =
        "En España necesitas al menos un 4,00 de media en la Fase de Acceso para poder promediar con Bachillerato.";
    } else if (!notaAccesoPass) {
      status = "needs_push";
      statusLabel = "Nota de Acceso por debajo de 5,00";
      statusDetail =
        "Necesitas al menos 5,00 en la Nota de Acceso (0,6·NMB + 0,4·Fase Acceso) para superar la PAU.";
    } else if (deltaToTarget >= 0.25) {
      status = "exceeded";
      statusLabel = "Por encima del objetivo";
      statusDetail = `Proyección ${projectedTotal.toFixed(2)} / 14 (+${deltaToTarget.toFixed(2)} sobre tu meta de ${targetScore.toFixed(2)}). Manteniendo este ritmo llegarías con margen.`;
    } else if (deltaToTarget >= 0) {
      status = "on_track";
      statusLabel = "En objetivo";
      statusDetail = `Proyección ${projectedTotal.toFixed(2)} / 14 (+${deltaToTarget.toFixed(2)} sobre ${targetScore.toFixed(2)}). Margen ajustado: consolida las específicas de 0,2 y no bajes la media de curso.`;
    } else if (deltaToTarget >= -0.6) {
      status = "close";
      statusLabel = "Muy cerca del objetivo";
      const reqStr =
        requiredPauAvgWithCurrentNmb !== null && requiredPauAvgWithCurrentNmb <= 10
          ? ` Necesitas promediar ${requiredPauAvgWithCurrentNmb.toFixed(2)} en la PAU con tu NMB actual.`
          : maxReachableWithCurrentNmb !== null && maxReachableWithCurrentNmb < targetScore
            ? ` Con tu NMB actual el techo es ${maxReachableWithCurrentNmb.toFixed(2)}; sube la media de 2.º Bachillerato.`
            : "";
      statusDetail = `Te faltan ${Math.abs(deltaToTarget).toFixed(2)} puntos para el ${targetScore.toFixed(2)}.${reqStr}`;
    } else {
      status = "needs_push";
      statusLabel = "Requiere empuje";
      if (maxReachableWithCurrentNmb !== null && maxReachableWithCurrentNmb < targetScore) {
        statusDetail = `Con tu NMB actual (${nmbProjected?.toFixed(2)}), incluso con 10 en PAU llegarías a ${maxReachableWithCurrentNmb.toFixed(2)}. Necesitas subir NMB al menos a ${requiredNmbIfPerfectPau.toFixed(2)}.`;
      } else {
        const reqStr =
          requiredPauAvgWithCurrentNmb !== null
            ? ` Necesitas una media de ${requiredPauAvgWithCurrentNmb.toFixed(2)} en tus exámenes PAU.`
            : "";
        statusDetail = `Estás a ${Math.abs(deltaToTarget).toFixed(2)} puntos de tu meta (${targetScore.toFixed(2)}).${reqStr}`;
      }
    }
  }

  // Palanca marginal por asignatura (+1 punto en PAU o en 2.º Bach)
  const leverageBySubject: Record<string, { pauImpactPerPoint: number; bach2ImpactPerPoint: number }> =
    {};
  const accesoDivisor = Math.max(1, accesoSummaries.length || expectedAccesoCount);
  const bach2Divisor = Math.max(1, bach2All.length);
  const bach2ShareInNmb = bach1Average !== null ? 0.5 : 1;

  for (const s of subjects) {
    const pauAccesoPart = s.inPauAcceso ? 0.4 / accesoDivisor : 0;
    const isSelectedSpec = selectedIds.has(s.id);
    const specPart = isSelectedSpec ? s.pauWeight : 0;
    const bach2Part =
      s.stage === "2bach" && s.includeInAverage ? (0.6 * bach2ShareInNmb) / bach2Divisor : 0;

    leverageBySubject[s.id] = {
      pauImpactPerPoint: Math.round((pauAccesoPart + specPart) * 1000) / 1000,
      bach2ImpactPerPoint: Math.round(bach2Part * 1000) / 1000,
    };
  }

  const hasAnyManualSimulation = subjects.some((s) => s.pauSimulatedScore !== null);

  return {
    targetScore,
    subjectSummaries,
    bach1Average,
    bach1Source,
    bach2Average,
    bach2GradedCount: bach2Graded.length,
    bach2TotalCount: bach2All.length,
    nmbProjected,
    nmbEstimatedWithoutBach1,
    nmbEstimatedWithoutBach2,
    bachContribution,
    accesoSubjects,
    expectedAccesoCount,
    accesoGradedCount,
    accesoAverage,
    accesoContribution,
    accesoPass,
    notaAcceso,
    notaAccesoPass,
    specificCandidates,
    bestSpecifics,
    specificContribution,
    projectedTotal,
    deltaToTarget,
    status,
    statusLabel,
    statusDetail,
    maxReachableWithCurrentNmb,
    requiredPauAvgWithCurrentNmb,
    requiredNmbIfPerfectPau,
    requiredNmbIfPau9,
    paceGradePerSubject,
    leverageBySubject,
    hasAnyManualSimulation,
  };
}

export interface GradeTrendPoint {
  id: string;
  date: string;
  label: string;
  title: string;
  score: number;
  runningAvg: number;
  term: GradeTerm;
  subjectId: string;
}

export function computeGradeTrend(
  entries: GradeEntry[],
  subjectFilterId?: string | null,
): GradeTrendPoint[] {
  const filtered = entries
    .filter((e) => !subjectFilterId || e.subjectId === subjectFilterId)
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));

  let sum = 0;
  return filtered.map((e, idx) => {
    sum += e.score;
    const [, m, d] = e.date.split("-");
    return {
      id: e.id,
      date: e.date,
      label: m && d ? `${d}/${m}` : e.date,
      title: e.title,
      score: Math.round(e.score * 100) / 100,
      runningAvg: Math.round((sum / (idx + 1)) * 100) / 100,
      term: e.term,
      subjectId: e.subjectId,
    };
  });
}

export function formatGradesSummaryForAI(state: AcademicGradesState): string {
  const proj = calculatePauProjection(state);
  const lines: string[] = [
    `### Notas Académicas y Objetivo PAU (Meta: ${proj.targetScore.toFixed(2)} / 14${state.pau.targetDegree ? ` · ${state.pau.targetDegree}` : ""})`,
  ];

  if (proj.projectedTotal !== null) {
    const deltaSign = (proj.deltaToTarget ?? 0) >= 0 ? "+" : "";
    lines.push(
      `Proyección PAU actual: ${proj.projectedTotal.toFixed(2)} / 14 (${deltaSign}${(proj.deltaToTarget ?? 0).toFixed(2)} respecto a ${proj.targetScore.toFixed(2)}) · Estado: ${proj.statusLabel}`,
    );
  } else {
    lines.push(
      `Proyección PAU: pendiente de más notas (${proj.statusDetail})`,
    );
  }

  lines.push(
    `Desglose: 1.º Bach=${proj.bach1Average !== null ? proj.bach1Average.toFixed(2) : "sin dato"} · 2.º Bach=${proj.bach2Average !== null ? proj.bach2Average.toFixed(2) : "sin dato"} · NMB=${proj.nmbProjected !== null ? proj.nmbProjected.toFixed(2) : "sin dato"} (60% -> ${proj.bachContribution.toFixed(2)} pts) · Fase Acceso=${proj.accesoAverage !== null ? proj.accesoAverage.toFixed(2) : "sin dato"} (40% -> ${proj.accesoContribution.toFixed(2)} pts) · Fase Específica=${proj.specificContribution.toFixed(2)} pts`,
  );

  if (proj.bestSpecifics.length > 0) {
    lines.push(
      `Específicas activas: ${proj.bestSpecifics
        .map((c) => `${c.subject.name} (${c.score.toFixed(2)} × ${c.weight} = +${c.contribution.toFixed(2)})`)
        .join(", ")}`,
    );
  }

  if (proj.requiredPauAvgWithCurrentNmb !== null) {
    lines.push(
      `Diagnóstico meta ${proj.targetScore.toFixed(2)}: nota ritmo recomendada por materia=${proj.paceGradePerSubject.toFixed(2)} · media PAU necesaria con NMB actual=${proj.requiredPauAvgWithCurrentNmb.toFixed(2)} (máx. alcanzable con NMB actual=${proj.maxReachableWithCurrentNmb?.toFixed(2) ?? "N/D"})`,
    );
  }

  if (proj.subjectSummaries.length > 0) {
    lines.push("Asignaturas registradas:");
    for (const s of proj.subjectSummaries) {
      const tags = [
        s.subject.stage === "1bach" ? "1.º Bach" : "2.º Bach",
        s.subject.inPauAcceso ? "PAU Acceso" : "",
        s.subject.pauWeight > 0 ? `×${s.subject.pauWeight}` : "",
      ]
        .filter(Boolean)
        .join(" · ");
      const avgStr = s.courseAverage !== null ? s.courseAverage.toFixed(2) : "sin notas";
      const simStr =
        s.subject.pauSimulatedScore !== null
          ? ` | sim. PAU=${s.subject.pauSimulatedScore.toFixed(2)}`
          : s.pauSimAverage !== null
            ? ` | simulacro PAU=${s.pauSimAverage.toFixed(2)}`
            : "";
      lines.push(`- ${s.subject.name} [${tags}]: media=${avgStr}${simStr} (${s.entries.length} registros)`);
    }
  } else {
    lines.push("Sin asignaturas ni calificaciones registradas todavía.");
  }

  return lines.join("\n");
}

export function applyGradeAIAction(
  action: Extract<
    ClientAIAction,
    { kind: "study.record_grade" | "study.update_pau_goal" }
  >,
): { detail: string; undo: () => Promise<void> } {
  const prevSnapshot = loadGradesState();

  if (action.kind === "study.record_grade") {
    const p = action.payload;
    const normNeedle = p.subjectName
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();

    let targetSubject =
      prevSnapshot.subjects.find(
        (s) =>
          s.name
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .toLowerCase() === normNeedle,
      ) ??
      prevSnapshot.subjects.find((s) =>
        s.name
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .toLowerCase()
          .includes(normNeedle),
      );

    const nextSubjects = [...prevSnapshot.subjects];
    if (!targetSubject) {
      const guessed = guessPauMetaForSubjectName(p.subjectName);
      targetSubject = {
        id: uid(),
        name: p.subjectName.trim(),
        color: guessed.color,
        stage: "2bach",
        inPauAcceso: guessed.inPauAcceso,
        pauWeight: guessed.pauWeight,
        includeInAverage: true,
        pauSimulatedScore: null,
        linkedSubjectId: null,
        position: nextSubjects.length,
      };
      nextSubjects.push(targetSubject);
    }

    const now = nowIso();
    const entry: GradeEntry = {
      id: uid(),
      subjectId: targetSubject.id,
      title: p.title.trim() || GRADE_TERM_META[p.term ?? "1ev"].label,
      score: clampScore(p.score),
      weight: p.weight && p.weight > 0 ? Math.min(1000, p.weight) : 1,
      term: p.term ?? "1ev",
      date: p.date && /^\d{4}-\d{2}-\d{2}$/.test(p.date) ? p.date : getLocalDateKey(),
      notes: p.notes?.trim() || undefined,
      createdAt: now,
      updatedAt: now,
    };

    saveGradesState({
      ...prevSnapshot,
      subjects: nextSubjects,
      entries: [entry, ...prevSnapshot.entries],
    });

    return {
      detail: `Nota ${entry.score.toFixed(2)} registrada en ${targetSubject.name} (${entry.title})`,
      undo: async () => {
        saveGradesState(prevSnapshot);
      },
    };
  }

  const p = action.payload;
  const nextPau: PauConfig = {
    ...prevSnapshot.pau,
    ...(typeof p.targetScore === "number" && Number.isFinite(p.targetScore)
      ? { targetScore: clampPauTarget(p.targetScore) }
      : {}),
    ...(p.bach1Average !== undefined
      ? {
          bach1Mode: "direct" as const,
          bach1Average:
            p.bach1Average === null || !Number.isFinite(p.bach1Average)
              ? null
              : clampScore(p.bach1Average),
        }
      : {}),
    ...(typeof p.targetDegree === "string" ? { targetDegree: p.targetDegree.trim() } : {}),
  };

  saveGradesState({
    ...prevSnapshot,
    pau: nextPau,
  });

  return {
    detail: `Objetivo PAU actualizado (${nextPau.targetScore.toFixed(2)} / 14)`,
    undo: async () => {
      saveGradesState(prevSnapshot);
    },
  };
}

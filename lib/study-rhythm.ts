/**
 * Ritmo diario de energía (días de entrenamiento/partido vs días intensos)
 * y Modo Blindaje de Exámenes para proteger el foco en época PAU/parciales.
 *
 * Persistencia en localStorage con useSyncExternalStore (compatible con SSR y React 19).
 */
import { useCallback, useSyncExternalStore } from "react";

export type StudyEnergyMode = "light" | "normal" | "deep";

export interface StudyEnergyMeta {
  id: StudyEnergyMode;
  label: string;
  subtitle: string;
  newMultiplier: number;
  maxQueue: number;
  includeExtraWeak: boolean;
}

export const STUDY_ENERGY_MODES: StudyEnergyMode[] = ["light", "normal", "deep"];

export const STUDY_ENERGY_META: Record<StudyEnergyMode, StudyEnergyMeta> = {
  light: {
    id: "light",
    label: "Ligero",
    subtitle: "Día de partido / poca energía",
    newMultiplier: 0.5,
    maxQueue: 15,
    includeExtraWeak: false,
  },
  normal: {
    id: "normal",
    label: "Normal",
    subtitle: "Ritmo estándar diario",
    newMultiplier: 1,
    maxQueue: 40,
    includeExtraWeak: false,
  },
  deep: {
    id: "deep",
    label: "Intenso",
    subtitle: "Empujón pre-examen",
    newMultiplier: 1.35,
    maxQueue: 65,
    includeExtraWeak: true,
  },
};

export const STUDY_ENERGY_KEY = "pos:study-energy-mode";
export const EXAM_SHIELD_KEY = "pos:exam-shield";
export const STUDY_RHYTHM_EVENT = "pos:study-rhythm-change";

function isValidEnergyMode(value: unknown): value is StudyEnergyMode {
  return value === "light" || value === "normal" || value === "deep";
}

export function getStudyEnergyMode(): StudyEnergyMode {
  if (typeof window === "undefined") return "normal";
  try {
    const raw = window.localStorage.getItem(STUDY_ENERGY_KEY);
    return isValidEnergyMode(raw) ? raw : "normal";
  } catch {
    return "normal";
  }
}

export function setStudyEnergyMode(mode: StudyEnergyMode): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STUDY_ENERGY_KEY, mode);
    window.dispatchEvent(new Event(STUDY_RHYTHM_EVENT));
    window.localStorage.setItem("pos:setting-ts:study_rhythm", String(Date.now()));
    window.dispatchEvent(
      new CustomEvent("pos:user-setting-dirty", { detail: { key: "study_rhythm" } }),
    );
  } catch {
    // ignore storage errors
  }
}

export function getExamShield(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(EXAM_SHIELD_KEY) === "1";
  } catch {
    return false;
  }
}

export function setExamShield(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(EXAM_SHIELD_KEY, enabled ? "1" : "0");
    window.dispatchEvent(new Event(STUDY_RHYTHM_EVENT));
    window.localStorage.setItem("pos:setting-ts:study_rhythm", String(Date.now()));
    window.dispatchEvent(
      new CustomEvent("pos:user-setting-dirty", { detail: { key: "study_rhythm" } }),
    );
  } catch {
    // ignore storage errors
  }
}

export function toggleExamShield(): boolean {
  const next = !getExamShield();
  setExamShield(next);
  return next;
}

function subscribeRhythm(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(STUDY_RHYTHM_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(STUDY_RHYTHM_EVENT, cb);
  };
}

function getEnergySnapshot(): StudyEnergyMode {
  return getStudyEnergyMode();
}

function getShieldSnapshot(): boolean {
  return getExamShield();
}

export function useStudyRhythm() {
  const energyMode = useSyncExternalStore(
    subscribeRhythm,
    getEnergySnapshot,
    () => "normal" as StudyEnergyMode,
  );
  const examShield = useSyncExternalStore(
    subscribeRhythm,
    getShieldSnapshot,
    () => false,
  );

  const setEnergyMode = useCallback((mode: StudyEnergyMode) => {
    setStudyEnergyMode(mode);
  }, []);

  const setShield = useCallback((enabled: boolean) => {
    setExamShield(enabled);
  }, []);

  const toggleShield = useCallback(() => {
    toggleExamShield();
  }, []);

  return {
    energyMode,
    setEnergyMode,
    examShield,
    setExamShield: setShield,
    toggleExamShield: toggleShield,
  };
}

/**
 * Sincronización bidireccional de preferencias entre dispositivos (DCA, prioridades de estudio y ritmo/blindaje):
 *   - Guarda inmediatamente en localStorage para UI instantánea + funcionamiento offline.
 *   - Empuja cambios a Supabase (`user_settings`) con debounce cuando hay sesión activa.
 *   - Hidrata localStorage desde Supabase al abrir los espacios de trabajo sin sobrescribir cambios locales más recientes.
 */
import {
  CARD_PRIORITIES_KEY,
  loadCardPriorities,
  loadNotePriorities,
  NOTE_PRIORITIES_KEY,
  PRIORITIES_EVENT,
} from "./flashcard-priority";
import {
  DCA_PLAN_EVENT,
  DCA_PLAN_STORAGE_KEY,
  loadDcaPlan,
  sanitizeDcaPlanValue,
  type DcaPlan,
} from "./portfolio-dca";
import {
  GRADES_EVENT,
  GRADES_STORAGE_KEY,
  loadGradesState,
  sanitizeGradesState,
} from "./grades";
import { getRepository, isSupabaseConfigured, type Repository } from "./storage";
import {
  EXAM_SHIELD_KEY,
  getExamShield,
  getStudyEnergyMode,
  STUDY_ENERGY_KEY,
  STUDY_RHYTHM_EVENT,
  type StudyEnergyMode,
} from "./study-rhythm";
import { getSupabase } from "./supabase-client";
import type { FlashcardPriority, UserSettingKey } from "./types";

export const USER_SETTING_DIRTY_EVENT = "pos:user-setting-dirty";
const SETTING_TS_PREFIX = "pos:setting-ts:";

function getLocalSettingTs(key: UserSettingKey): number {
  if (typeof window === "undefined") return 0;
  try {
    const raw = window.localStorage.getItem(`${SETTING_TS_PREFIX}${key}`);
    const n = raw ? Number(raw) : 0;
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

function setLocalSettingTs(key: UserSettingKey, tsMs: number): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(`${SETTING_TS_PREFIX}${key}`, String(tsMs));
  } catch {
    // ignore
  }
}

export function markUserSettingDirty(key: UserSettingKey): void {
  if (typeof window === "undefined") return;
  setLocalSettingTs(key, Date.now());
  window.dispatchEvent(new CustomEvent<{ key: UserSettingKey }>(USER_SETTING_DIRTY_EVENT, { detail: { key } }));
}

function readLocalSettingValue(key: UserSettingKey): unknown {
  if (key === "dca_plan") {
    return loadDcaPlan();
  }
  if (key === "academic_grades") {
    return loadGradesState();
  }
  if (key === "flashcard_priorities") {
    return {
      notePriorities: loadNotePriorities(),
      cardPriorities: loadCardPriorities(),
    };
  }
  return {
    energyMode: getStudyEnergyMode(),
    examShield: getExamShield(),
  };
}

function applyRemoteSettingToLocal(key: UserSettingKey, value: unknown, updatedAtIso: string): void {
  if (typeof window === "undefined" || !value || typeof value !== "object") return;
  const remoteMs = Date.parse(updatedAtIso || "0") || Date.now();

  if (key === "dca_plan") {
    const clean: DcaPlan = sanitizeDcaPlanValue(value);
    try {
      window.localStorage.setItem(DCA_PLAN_STORAGE_KEY, JSON.stringify(clean));
      setLocalSettingTs(key, remoteMs);
      window.dispatchEvent(new Event(DCA_PLAN_EVENT));
    } catch {
      // ignore
    }
    return;
  }

  if (key === "flashcard_priorities") {
    const obj = value as {
      notePriorities?: Record<string, FlashcardPriority>;
      cardPriorities?: Record<string, FlashcardPriority>;
    };
    try {
      if (obj.notePriorities && typeof obj.notePriorities === "object") {
        window.localStorage.setItem(NOTE_PRIORITIES_KEY, JSON.stringify(obj.notePriorities));
      }
      if (obj.cardPriorities && typeof obj.cardPriorities === "object") {
        window.localStorage.setItem(CARD_PRIORITIES_KEY, JSON.stringify(obj.cardPriorities));
      }
      setLocalSettingTs(key, remoteMs);
      window.dispatchEvent(new Event(PRIORITIES_EVENT));
    } catch {
      // ignore
    }
    return;
  }

  if (key === "academic_grades") {
    const clean = sanitizeGradesState(value);
    try {
      window.localStorage.setItem(GRADES_STORAGE_KEY, JSON.stringify(clean));
      setLocalSettingTs(key, remoteMs);
      window.dispatchEvent(new Event(GRADES_EVENT));
    } catch {
      // ignore
    }
    return;
  }

  if (key === "study_rhythm") {
    const obj = value as { energyMode?: StudyEnergyMode; examShield?: boolean };
    try {
      if (
        obj.energyMode === "light" ||
        obj.energyMode === "normal" ||
        obj.energyMode === "deep"
      ) {
        window.localStorage.setItem(STUDY_ENERGY_KEY, obj.energyMode);
      }
      if (typeof obj.examShield === "boolean") {
        window.localStorage.setItem(EXAM_SHIELD_KEY, obj.examShield ? "1" : "0");
      }
      setLocalSettingTs(key, remoteMs);
      window.dispatchEvent(new Event(STUDY_RHYTHM_EVENT));
    } catch {
      // ignore
    }
  }
}

function hasMeaningfulLocalValue(key: UserSettingKey): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (key === "dca_plan") {
      return window.localStorage.getItem(DCA_PLAN_STORAGE_KEY) !== null;
    }
    if (key === "academic_grades") {
      return window.localStorage.getItem(GRADES_STORAGE_KEY) !== null;
    }
    if (key === "flashcard_priorities") {
      return (
        window.localStorage.getItem(NOTE_PRIORITIES_KEY) !== null ||
        window.localStorage.getItem(CARD_PRIORITIES_KEY) !== null
      );
    }
    return (
      window.localStorage.getItem(STUDY_ENERGY_KEY) !== null ||
      window.localStorage.getItem(EXAM_SHIELD_KEY) !== null
    );
  } catch {
    return false;
  }
}

export async function pullUserSettingsFromCloud(repo: Repository): Promise<void> {
  if (typeof window === "undefined" || repo.kind !== "supabase") return;
  try {
    const records = await repo.listUserSettings();
    const byKey = new Map(records.map((r) => [r.key, r]));
    const keys: UserSettingKey[] = [
      "dca_plan",
      "flashcard_priorities",
      "study_rhythm",
      "academic_grades",
    ];

    for (const key of keys) {
      const remote = byKey.get(key);
      const localTs = getLocalSettingTs(key);
      const remoteTs = remote ? Date.parse(remote.updatedAt || "0") || 0 : 0;

      if (remote && (localTs === 0 || remoteTs > localTs)) {
        applyRemoteSettingToLocal(key, remote.value, remote.updatedAt);
      } else if ((!remote && hasMeaningfulLocalValue(key)) || (remote && localTs > remoteTs)) {
        await repo.setUserSetting(key, readLocalSettingValue(key)).catch(() => undefined);
      }
    }
  } catch {
    // ignore sync errors when offline or table not yet migrated
  }
}

export function attachUserSettingsAutoPush(): () => void {
  if (typeof window === "undefined") return () => undefined;

  const timers = new Map<UserSettingKey, number>();

  const flushKey = async (key: UserSettingKey) => {
    try {
      if (isSupabaseConfigured()) {
        const sb = getSupabase();
        const { data } = (await sb?.auth.getSession()) ?? { data: { session: null } };
        if (!data.session) return;
      }
      const repo = await getRepository();
      await repo.setUserSetting(key, readLocalSettingValue(key));
    } catch {
      // handled silently (offline queue handles network drops when wrapped)
    }
  };

  const onDirty = (ev: Event) => {
    const key = (ev as CustomEvent<{ key?: UserSettingKey }>).detail?.key;
    if (!key) return;
    const prevTimer = timers.get(key);
    if (prevTimer) window.clearTimeout(prevTimer);
    const id = window.setTimeout(() => {
      timers.delete(key);
      void flushKey(key);
    }, 450);
    timers.set(key, id);
  };

  window.addEventListener(USER_SETTING_DIRTY_EVENT, onDirty);
  return () => {
    window.removeEventListener(USER_SETTING_DIRTY_EVENT, onDirty);
    for (const id of timers.values()) {
      window.clearTimeout(id);
    }
    timers.clear();
  };
}

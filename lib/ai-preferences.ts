"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  AIModelCatalogItem,
  AIReasoningMode,
  AIStatusResponse,
  AIThinkingLevel,
} from "./types";

export const AI_MODEL_STORAGE_KEY = "pos:ai-model-id";
export const AI_THINKING_STORAGE_KEY = "pos:ai-thinking-level";
export const AI_PREFERENCES_EVENT = "pos:ai-preferences-changed";

export interface StoredAIPreferences {
  modelId: string;
  thinkingLevel: AIThinkingLevel;
}

export function normalizeThinkingLevel(raw: unknown): AIThinkingLevel {
  if (raw === "low" || raw === "medium" || raw === "high") return raw;
  return "medium";
}

export function thinkingToReasoning(level: AIThinkingLevel): AIReasoningMode {
  return level === "high" ? "deep" : "fast";
}

export function getStoredAIPreferences(): StoredAIPreferences {
  if (typeof window === "undefined") {
    return { modelId: "", thinkingLevel: "medium" };
  }
  try {
    const modelId = window.localStorage.getItem(AI_MODEL_STORAGE_KEY) ?? "";
    const thinkingLevel = normalizeThinkingLevel(
      window.localStorage.getItem(AI_THINKING_STORAGE_KEY),
    );
    return { modelId, thinkingLevel };
  } catch {
    return { modelId: "", thinkingLevel: "medium" };
  }
}

export function setStoredAIPreferences(patch: Partial<StoredAIPreferences>): StoredAIPreferences {
  const current = getStoredAIPreferences();
  const next: StoredAIPreferences = {
    modelId: patch.modelId !== undefined ? patch.modelId : current.modelId,
    thinkingLevel:
      patch.thinkingLevel !== undefined
        ? normalizeThinkingLevel(patch.thinkingLevel)
        : current.thinkingLevel,
  };

  if (typeof window !== "undefined") {
    try {
      if (next.modelId) {
        window.localStorage.setItem(AI_MODEL_STORAGE_KEY, next.modelId);
      } else {
        window.localStorage.removeItem(AI_MODEL_STORAGE_KEY);
      }
      window.localStorage.setItem(AI_THINKING_STORAGE_KEY, next.thinkingLevel);
      window.dispatchEvent(new CustomEvent(AI_PREFERENCES_EVENT, { detail: next }));
    } catch {
      // ignore storage errors
    }
  }

  return next;
}

let cachedStatus: AIStatusResponse | null = null;
let inflightStatus: Promise<AIStatusResponse> | null = null;

async function fetchStatusOnce(force = false): Promise<AIStatusResponse> {
  if (!force && cachedStatus) return cachedStatus;
  if (!force && inflightStatus) return inflightStatus;

  inflightStatus = fetch("/api/ai/status", { cache: "no-store" })
    .then((r) => r.json() as Promise<AIStatusResponse>)
    .then((data) => {
      cachedStatus = data;
      return data;
    })
    .finally(() => {
      inflightStatus = null;
    });

  return inflightStatus;
}

export function useAIPreferences() {
  const [status, setStatus] = useState<AIStatusResponse | null>(cachedStatus);
  const [prefs, setPrefs] = useState<StoredAIPreferences>(() => getStoredAIPreferences());

  const refreshStatus = useCallback(async () => {
    try {
      const data = await fetchStatusOnce(true);
      setStatus(data);
    } catch {
      // keep existing state
    }
  }, []);

  useEffect(() => {
    let active = true;

    async function init() {
      setPrefs(getStoredAIPreferences());
      try {
        const data = await fetchStatusOnce(false);
        if (active) setStatus(data);
      } catch {
        if (active) {
          setStatus((prev) =>
            prev ?? {
              configured: false,
              providers: [],
              models: [],
              lastUsed: null,
            },
          );
        }
      }
    }

    void init();

    const onChange = (e: Event) => {
      const detail = (e as CustomEvent<StoredAIPreferences>).detail;
      if (detail) {
        setPrefs(detail);
      } else {
        setPrefs(getStoredAIPreferences());
      }
    };

    const onStorage = (e: StorageEvent) => {
      if (e.key === AI_MODEL_STORAGE_KEY || e.key === AI_THINKING_STORAGE_KEY) {
        setPrefs(getStoredAIPreferences());
      }
    };

    window.addEventListener(AI_PREFERENCES_EVENT, onChange);
    window.addEventListener("storage", onStorage);
    return () => {
      active = false;
      window.removeEventListener(AI_PREFERENCES_EVENT, onChange);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const models: AIModelCatalogItem[] = useMemo(() => status?.models ?? [], [status]);

  const effectiveModelId = useMemo(() => {
    if (prefs.modelId) {
      const exact = models.find((m) => m.id === prefs.modelId);
      if (exact && (exact.configured || models.length === 0)) {
        return exact.id;
      }
    }
    if (status?.defaultModelId) return status.defaultModelId;
    const firstConfigured = models.find((m) => m.configured);
    return firstConfigured?.id ?? prefs.modelId ?? "gemini-4-neon";
  }, [prefs.modelId, models, status]);

  const selectedModel = useMemo(
    () => models.find((m) => m.id === effectiveModelId) ?? null,
    [models, effectiveModelId],
  );

  const setModelId = useCallback((modelId: string) => {
    const next = setStoredAIPreferences({ modelId });
    setPrefs(next);
  }, []);

  const setThinkingLevel = useCallback((thinkingLevel: AIThinkingLevel) => {
    const next = setStoredAIPreferences({ thinkingLevel });
    setPrefs(next);
  }, []);

  return {
    status,
    models,
    modelId: effectiveModelId,
    selectedModel,
    thinkingLevel: prefs.thinkingLevel,
    reasoning: thinkingToReasoning(prefs.thinkingLevel),
    setModelId,
    setThinkingLevel,
    refreshStatus,
  };
}

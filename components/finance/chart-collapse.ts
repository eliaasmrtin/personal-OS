"use client";

import { useCallback, useSyncExternalStore } from "react";

const STORAGE_PREFIX = "pos:chart-collapsed:";
const COLLAPSE_EVENT = "pos:chart-collapse-change";

function subscribeCollapse(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(COLLAPSE_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(COLLAPSE_EVENT, cb);
  };
}

function getCollapsedSnapshot(chartId: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(`${STORAGE_PREFIX}${chartId}`) === "1";
  } catch {
    return false;
  }
}

export function useChartCollapsed(chartId: string): [boolean, () => void] {
  const collapsed = useSyncExternalStore(
    subscribeCollapse,
    () => getCollapsedSnapshot(chartId),
    () => false,
  );

  const toggle = useCallback(() => {
    if (typeof window === "undefined") return;
    try {
      const next = !getCollapsedSnapshot(chartId);
      window.localStorage.setItem(`${STORAGE_PREFIX}${chartId}`, next ? "1" : "0");
      window.dispatchEvent(new Event(COLLAPSE_EVENT));
    } catch {
      // ignore storage errors
    }
  }, [chartId]);

  return [collapsed, toggle];
}

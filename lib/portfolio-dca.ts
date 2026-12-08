/**
 * Plan de aportaciones periódicas (DCA) para la cartera de inversión.
 * Persiste en localStorage con useSyncExternalStore (compatible con SSR y React 19).
 */
import { useCallback, useSyncExternalStore } from "react";
import type { MarketQuote, PortfolioPosition } from "./types";

export interface DcaExecutionItem {
  positionId: string;
  ticker: string;
  amountEur: number;
  priceEur: number;
  sharesAdded: number;
}

export interface DcaExecutionRecord {
  id: string;
  month: string;
  date: string;
  totalEur: number;
  items: DcaExecutionItem[];
}

export interface DcaPlan {
  /** Formato YYYY-MM-DD (ej. 2026-01-01) */
  startDate: string;
  monthlyAmountEur: number;
  dayOfMonth: number;
  autoRemind: boolean;
  /** Reparto porcentual por positionId (0..100) */
  allocations: Record<string, number>;
  accountId: string;
  recordTransaction: boolean;
  /** Último mes ejecutado en formato YYYY-MM */
  lastExecutedMonth: string | null;
  history: DcaExecutionRecord[];
}

export const DCA_PLAN_STORAGE_KEY = "pos:portfolio-dca-plan";
export const DCA_PLAN_EVENT = "pos:portfolio-dca-change";

export const DEFAULT_DCA_PLAN: DcaPlan = {
  startDate: "2026-01-01",
  monthlyAmountEur: 100,
  dayOfMonth: 1,
  autoRemind: true,
  allocations: {},
  accountId: "",
  recordTransaction: true,
  lastExecutedMonth: null,
  history: [],
};

let cachedRaw: string | null | undefined;
let cachedPlan: DcaPlan = DEFAULT_DCA_PLAN;

export function sanitizeDcaPlanValue(raw: unknown): DcaPlan {
  if (!raw || typeof raw !== "object") return DEFAULT_DCA_PLAN;
  try {
    const parsed = raw as Partial<DcaPlan>;

    const startDate =
      typeof parsed.startDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(parsed.startDate)
        ? parsed.startDate
        : DEFAULT_DCA_PLAN.startDate;
    const monthlyAmountEur =
      typeof parsed.monthlyAmountEur === "number" &&
      Number.isFinite(parsed.monthlyAmountEur) &&
      parsed.monthlyAmountEur > 0
        ? parsed.monthlyAmountEur
        : DEFAULT_DCA_PLAN.monthlyAmountEur;
    const dayOfMonth =
      typeof parsed.dayOfMonth === "number" && Number.isFinite(parsed.dayOfMonth)
        ? Math.max(1, Math.min(28, Math.round(parsed.dayOfMonth)))
        : DEFAULT_DCA_PLAN.dayOfMonth;
    const autoRemind =
      typeof parsed.autoRemind === "boolean" ? parsed.autoRemind : DEFAULT_DCA_PLAN.autoRemind;

    const allocations: Record<string, number> = {};
    if (parsed.allocations && typeof parsed.allocations === "object") {
      for (const [k, v] of Object.entries(parsed.allocations)) {
        if (typeof v === "number" && Number.isFinite(v) && v >= 0) {
          allocations[k] = v;
        }
      }
    }

    const accountId = typeof parsed.accountId === "string" ? parsed.accountId : "";
    const recordTransaction =
      typeof parsed.recordTransaction === "boolean"
        ? parsed.recordTransaction
        : DEFAULT_DCA_PLAN.recordTransaction;
    const lastExecutedMonth =
      typeof parsed.lastExecutedMonth === "string" && /^\d{4}-\d{2}$/.test(parsed.lastExecutedMonth)
        ? parsed.lastExecutedMonth
        : null;
    const history = Array.isArray(parsed.history) ? parsed.history.slice(0, 24) : [];

    return {
      startDate,
      monthlyAmountEur,
      dayOfMonth,
      autoRemind,
      allocations,
      accountId,
      recordTransaction,
      lastExecutedMonth,
      history,
    };
  } catch {
    return DEFAULT_DCA_PLAN;
  }
}

function sanitizeDcaPlan(raw: string | null): DcaPlan {
  if (!raw) return DEFAULT_DCA_PLAN;
  try {
    return sanitizeDcaPlanValue(JSON.parse(raw));
  } catch {
    return DEFAULT_DCA_PLAN;
  }
}

export function loadDcaPlan(): DcaPlan {
  if (typeof window === "undefined") return DEFAULT_DCA_PLAN;
  try {
    return sanitizeDcaPlan(window.localStorage.getItem(DCA_PLAN_STORAGE_KEY));
  } catch {
    return DEFAULT_DCA_PLAN;
  }
}

export function saveDcaPlan(plan: DcaPlan): void {
  if (typeof window === "undefined") return;
  try {
    const serialized = JSON.stringify(plan);
    cachedRaw = serialized;
    cachedPlan = plan;
    window.localStorage.setItem(DCA_PLAN_STORAGE_KEY, serialized);
    window.dispatchEvent(new Event(DCA_PLAN_EVENT));
    window.localStorage.setItem("pos:setting-ts:dca_plan", String(Date.now()));
    window.dispatchEvent(
      new CustomEvent("pos:user-setting-dirty", { detail: { key: "dca_plan" } }),
    );
  } catch {
    // ignore storage errors
  }
}

function subscribeDcaPlan(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(DCA_PLAN_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(DCA_PLAN_EVENT, cb);
  };
}

function getDcaPlanSnapshot(): DcaPlan {
  if (typeof window === "undefined") return DEFAULT_DCA_PLAN;
  try {
    const raw = window.localStorage.getItem(DCA_PLAN_STORAGE_KEY);
    if (raw !== cachedRaw) {
      cachedRaw = raw;
      cachedPlan = sanitizeDcaPlan(raw);
    }
    return cachedPlan;
  } catch {
    return DEFAULT_DCA_PLAN;
  }
}

function getDcaServerSnapshot(): DcaPlan {
  return DEFAULT_DCA_PLAN;
}

export function useDcaPlan(): [DcaPlan, (next: DcaPlan) => void] {
  const plan = useSyncExternalStore(subscribeDcaPlan, getDcaPlanSnapshot, getDcaServerSnapshot);
  const updatePlan = useCallback((next: DcaPlan) => {
    saveDcaPlan(next);
  }, []);
  return [plan, updatePlan];
}

/** Calcula porcentajes de reparto por defecto según el peso actual en cartera (suman 100%). */
export function computeDefaultAllocations(
  positions: PortfolioPosition[],
  quotes: Record<string, MarketQuote>,
): Record<string, number> {
  if (positions.length === 0) return {};
  const values = positions.map((p) => {
    const unitEur = quotes[p.ticker]?.priceEur ?? p.avgBuyPriceEur;
    return Math.max(0, p.shares * unitEur);
  });
  const total = values.reduce((a, b) => a + b, 0);

  const out: Record<string, number> = {};
  if (total <= 0) {
    const base = Math.floor((100 / positions.length) * 10) / 10;
    let acc = 0;
    positions.forEach((p, idx) => {
      if (idx === positions.length - 1) {
        out[p.id] = Number(Math.max(0, 100 - acc).toFixed(1));
      } else {
        out[p.id] = base;
        acc += base;
      }
    });
    return out;
  }

  let acc = 0;
  positions.forEach((p, idx) => {
    if (idx === positions.length - 1) {
      out[p.id] = Number(Math.max(0, 100 - acc).toFixed(1));
    } else {
      const pct = Number(((values[idx] / total) * 100).toFixed(1));
      out[p.id] = pct;
      acc += pct;
    }
  });
  return out;
}

/** Devuelve las fechas mensuales YYYY-MM-DD de aportación entre startDate y endDate. */
export function getMonthlyContributionDates(
  startDate: string,
  endDate: string,
  dayOfMonth: number,
): string[] {
  const [sy, sm] = startDate.split("-").map(Number);
  const [ey, em] = endDate.split("-").map(Number);
  if (!sy || !sm || !ey || !em || startDate > endDate) {
    return [startDate];
  }

  const dates: string[] = [];
  let y = sy;
  let m = sm;

  while (y < ey || (y === ey && m <= em)) {
    const daysInMonth = new Date(y, m, 0).getDate();
    const clampedDay = Math.min(Math.max(1, dayOfMonth), daysInMonth);
    let candidate = `${y}-${String(m).padStart(2, "0")}-${String(clampedDay).padStart(2, "0")}`;
    if (y === sy && m === sm && candidate < startDate) {
      candidate = startDate;
    }
    if (candidate <= endDate) {
      dates.push(candidate);
    }
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }

  return dates.length > 0 ? dates : [startDate];
}

export function isDcaDueThisMonth(plan: DcaPlan, now = new Date()): boolean {
  if (!plan.autoRemind || plan.monthlyAmountEur <= 0) return false;
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  const monthKey = `${yyyy}-${mm}`;
  const todayKey = `${monthKey}-${dd}`;
  if (todayKey < plan.startDate) return false;
  return now.getDate() >= plan.dayOfMonth && plan.lastExecutedMonth !== monthKey;
}

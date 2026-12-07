"use client";

import { useEffect, useId, useMemo, useState } from "react";
import {
  CalendarClock,
  ChevronDown,
  ChevronUp,
  LoaderCircle,
  Pencil,
  Plus,
  Repeat,
  Trash2,
} from "lucide-react";
import {
  Area,
  AreaChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ASSET_CATEGORY_MAP,
  formatEur,
  formatNativePrice,
  formatPct,
} from "@/lib/finance-catalog";
import {
  computeDefaultAllocations,
  getMonthlyContributionDates,
  isDcaDueThisMonth,
  useDcaPlan,
} from "@/lib/portfolio-dca";
import type {
  Account,
  AssetDetail,
  ChartRange,
  MarketQuote,
  PortfolioPosition,
} from "@/lib/types";
import { cn, getLocalDateKey } from "@/lib/utils";
import { useChartCollapsed } from "./chart-collapse";
import { DcaModal, type DcaBuyPayload } from "./DcaModal";
import { Money } from "./PrivacyValue";

interface PortfolioSectionProps {
  positions: PortfolioPosition[];
  quotes: Record<string, MarketQuote>;
  accounts: Account[];
  privacy: boolean;
  onInspectSymbol?: (symbol: string) => void;
  onAdd: () => void;
  onEdit: (pos: PortfolioPosition) => void;
  onDelete: (pos: PortfolioPosition) => void;
  onExecuteDcaBuy: (payload: DcaBuyPayload) => Promise<void>;
}

const PORTFOLIO_RANGES: { id: ChartRange; label: string }[] = [
  { id: "1D", label: "1D" },
  { id: "1S", label: "1S" },
  { id: "1M", label: "1M" },
  { id: "3M", label: "3M" },
  { id: "6M", label: "6M" },
  { id: "1A", label: "1A" },
  { id: "3A", label: "3A" },
  { id: "MAX", label: "Máx" },
];

interface PortfolioCurvePoint {
  bucketKey: string;
  label: string;
  valueEur: number;
  investedEur: number;
  gainEur: number;
  pct: number;
}

function getBucketKey(timestamp: number, range: ChartRange): string {
  const ms = timestamp < 1e12 ? timestamp * 1000 : timestamp;
  if (range === "1D") {
    return String(Math.floor(ms / (5 * 60 * 1000))).padStart(12, "0");
  }
  if (range === "1S") {
    return String(Math.floor(ms / (60 * 60 * 1000))).padStart(12, "0");
  }
  return new Date(ms).toISOString().slice(0, 10);
}

function shiftDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + days));
  return dt.toISOString().slice(0, 10);
}

function resolveWindowStart(range: ChartRange, startDate: string, todayKey: string): string {
  if (range === "1M") {
    const w = shiftDays(todayKey, -31);
    return w > startDate ? w : startDate;
  }
  if (range === "3M") {
    const w = shiftDays(todayKey, -92);
    return w > startDate ? w : startDate;
  }
  if (range === "6M") {
    const w = shiftDays(todayKey, -183);
    return w > startDate ? w : startDate;
  }
  if (range === "1A") {
    const w = shiftDays(todayKey, -366);
    return w > startDate ? w : startDate;
  }
  if (range === "3A") {
    const w = shiftDays(todayKey, -365 * 3);
    return w > startDate ? w : startDate;
  }
  return startDate;
}

function resolveFetchRange(range: ChartRange, startDate: string, todayKey: string): ChartRange {
  if (range === "1D" || range === "1S") return range;
  const startMs = new Date(`${startDate}T00:00:00Z`).getTime();
  const todayMs = new Date(`${todayKey}T00:00:00Z`).getTime();
  const daysSinceStart = Math.max(1, Math.round((todayMs - startMs) / (24 * 60 * 60 * 1000)));
  if (daysSinceStart <= 366) return "1A";
  if (daysSinceStart <= 365 * 3) return "3A";
  return "MAX";
}

function formatStartMonthBadge(startDate: string): string {
  const [y, m] = startDate.split("-").map(Number);
  if (!y || !m) return startDate;
  const d = new Date(y, m - 1, 1);
  return d.toLocaleDateString("es-ES", { month: "short", year: "numeric" });
}

export function PortfolioSection({
  positions,
  quotes,
  accounts,
  privacy,
  onInspectSymbol,
  onAdd,
  onEdit,
  onDelete,
  onExecuteDcaBuy,
}: PortfolioSectionProps) {
  const gradId = useId();
  const [chartCollapsed, toggleChartCollapsed] = useChartCollapsed("portfolio");
  const [range, setRange] = useState<ChartRange>("1A");
  const [dcaModalOpen, setDcaModalOpen] = useState(false);
  const [dcaPlan, saveDcaPlan] = useDcaPlan();
  const [chartState, setChartState] = useState<{
    key: string;
    seriesByTicker: Record<string, AssetDetail>;
  } | null>(null);

  const enriched = useMemo(
    () =>
      positions.map((pos) => {
        const q = quotes[pos.ticker];
        const unitPriceEur = q?.priceEur ?? pos.avgBuyPriceEur;
        const currentValue = pos.shares * unitPriceEur;
        const costBasis = pos.shares * pos.avgBuyPriceEur;
        const pnl = currentValue - costBasis;
        const pnlPct = costBasis > 0 ? (pnl / costBasis) * 100 : 0;
        const dayPct = q?.changePercent ?? 0;

        return { pos, q, unitPriceEur, currentValue, costBasis, pnl, pnlPct, dayPct };
      }),
    [positions, quotes],
  );

  const totalValue = enriched.reduce((sum, r) => sum + r.currentValue, 0);
  const totalCost = enriched.reduce((sum, r) => sum + r.costBasis, 0);

  const totalPnl = totalValue - totalCost;
  const totalPnlPct = totalCost > 0 ? (totalPnl / totalCost) * 100 : 0;

  const todayKey = getLocalDateKey();
  const dcaDueNow = positions.length > 0 && isDcaDueThisMonth(dcaPlan);
  const fetchRange = resolveFetchRange(range, dcaPlan.startDate, todayKey);

  const uniqueTickers = useMemo(
    () => Array.from(new Set(positions.map((p) => p.ticker))),
    [positions],
  );
  const chartKey = `${uniqueTickers.join(",")}:${fetchRange}`;
  const isFetchingChart =
    !chartCollapsed && uniqueTickers.length > 0 && chartState?.key !== chartKey;

  useEffect(() => {
    if (chartCollapsed || uniqueTickers.length === 0) return;

    let active = true;
    const controller = new AbortController();

    Promise.allSettled(
      uniqueTickers.map(async (ticker) => {
        const res = await fetch(
          `/api/finance/chart?symbol=${encodeURIComponent(ticker)}&range=${fetchRange}`,
          { signal: controller.signal },
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const detail = (await res.json()) as AssetDetail;
        return { ticker, detail };
      }),
    )
      .then((results) => {
        if (!active) return;
        const map: Record<string, AssetDetail> = {};
        for (const res of results) {
          if (res.status === "fulfilled" && res.value.detail.points.length >= 2) {
            map[res.value.ticker] = res.value.detail;
          }
        }
        setChartState({ key: chartKey, seriesByTicker: map });
      })
      .catch(() => {
        // abort or transient failure
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [chartCollapsed, uniqueTickers, fetchRange, chartKey]);

  const portfolioCurve = useMemo(() => {
    const activeSeries = chartState?.seriesByTicker ?? {};
    const bucketLabels = new Map<string, string>();
    const perTickerBuckets = new Map<string, Map<string, number>>();
    const firstPriceByTicker = new Map<string, number>();

    const isIntraday = range === "1D" || range === "1S";
    const priceRange = isIntraday ? range : fetchRange;

    for (const ticker of uniqueTickers) {
      const detail = activeSeries[ticker];
      if (!detail || detail.points.length < 2) continue;

      const eurFactor =
        detail.price > 0 && detail.priceEur > 0 ? detail.priceEur / detail.price : 1;

      const bucketMap = new Map<string, number>();
      let firstEur: number | null = null;

      for (const pt of detail.points) {
        const priceEur = pt.price * eurFactor;
        if (!Number.isFinite(priceEur) || priceEur <= 0) continue;
        const bKey = getBucketKey(pt.timestamp, priceRange);
        if (!isIntraday && bKey < dcaPlan.startDate) continue;
        if (firstEur === null) firstEur = priceEur;
        bucketMap.set(bKey, priceEur);
        if (!bucketLabels.has(bKey)) {
          bucketLabels.set(bKey, pt.label);
        }
      }

      if (bucketMap.size >= 2 && firstEur !== null) {
        perTickerBuckets.set(ticker, bucketMap);
        firstPriceByTicker.set(ticker, firstEur);
      }
    }

    const sortedBuckets = Array.from(bucketLabels.keys()).sort();
    if (sortedBuckets.length < 2 || perTickerBuckets.size === 0) {
      return {
        points: [] as PortfolioCurvePoint[],
        periodGainEur: 0,
        periodGainPct: 0,
        lowEur: null as number | null,
        highEur: null as number | null,
        maxDrawdownPct: null as number | null,
        startEur: null as number | null,
        clampedToStart: false,
      };
    }

    const lastKnownPrice = new Map<string, number>(firstPriceByTicker);

    // En rangos intradía (1D/1S) usamos participaciones actuales; en históricos simulamos DCA mensual
    if (isIntraday) {
      const rawPoints = sortedBuckets.map((bKey) => {
        for (const [ticker, bMap] of perTickerBuckets.entries()) {
          const v = bMap.get(bKey);
          if (v !== undefined) lastKnownPrice.set(ticker, v);
        }
        let valueEur = 0;
        for (const item of enriched) {
          const unitEur = lastKnownPrice.get(item.pos.ticker) ?? item.unitPriceEur;
          valueEur += item.pos.shares * unitEur;
        }
        return {
          bucketKey: bKey,
          label: bucketLabels.get(bKey) ?? bKey,
          valueEur: Number(valueEur.toFixed(2)),
        };
      });

      const firstVal = rawPoints[0].valueEur;
      const lastVal = rawPoints[rawPoints.length - 1].valueEur;
      let lowEur = firstVal;
      let highEur = firstVal;
      let peakEur = firstVal;
      let maxDd = 0;

      const points: PortfolioCurvePoint[] = rawPoints.map((pt) => {
        if (pt.valueEur < lowEur) lowEur = pt.valueEur;
        if (pt.valueEur > highEur) highEur = pt.valueEur;
        if (pt.valueEur > peakEur) peakEur = pt.valueEur;
        const dd = peakEur > 0 ? ((pt.valueEur - peakEur) / peakEur) * 100 : 0;
        if (dd < maxDd) maxDd = dd;
        const gainEur = pt.valueEur - firstVal;
        const pct = firstVal > 0 ? (gainEur / firstVal) * 100 : 0;
        return {
          bucketKey: pt.bucketKey,
          label: pt.label,
          valueEur: pt.valueEur,
          investedEur: firstVal,
          gainEur: Number(gainEur.toFixed(2)),
          pct: Number(pct.toFixed(2)),
        };
      });

      const periodGainEur = lastVal - firstVal;
      const periodGainPct = firstVal > 0 ? (periodGainEur / firstVal) * 100 : 0;

      return {
        points,
        periodGainEur,
        periodGainPct,
        lowEur,
        highEur,
        maxDrawdownPct: maxDd,
        startEur: firstVal,
        clampedToStart: false,
      };
    }

    // Simulación DCA mes a mes desde startDate hasta hoy
    const contribDates = getMonthlyContributionDates(
      dcaPlan.startDate,
      todayKey,
      dcaPlan.dayOfMonth,
    );
    const hasAlloc = positions.some((p) => (dcaPlan.allocations[p.id] ?? 0) > 0);
    const allocMap = hasAlloc ? dcaPlan.allocations : computeDefaultAllocations(positions, quotes);

    // Precalcular participaciones acumuladas por posición en cada bucket
    const simPrices = new Map<string, number>(firstPriceByTicker);
    const cumSimShares = new Map<string, number>();
    for (const pos of positions) cumSimShares.set(pos.id, 0);

    let contribIdx = 0;
    const perBucketShares: Map<string, number>[] = [];
    const perBucketContribCount: number[] = [];

    for (const bKey of sortedBuckets) {
      for (const [ticker, bMap] of perTickerBuckets.entries()) {
        const v = bMap.get(bKey);
        if (v !== undefined) simPrices.set(ticker, v);
      }

      while (contribIdx < contribDates.length && contribDates[contribIdx] <= bKey) {
        for (const item of enriched) {
          const pct = allocMap[item.pos.id] ?? 0;
          const amountEur = (dcaPlan.monthlyAmountEur * pct) / 100;
          const px = simPrices.get(item.pos.ticker) ?? item.unitPriceEur;
          if (amountEur > 0 && px > 0) {
            cumSimShares.set(
              item.pos.id,
              (cumSimShares.get(item.pos.id) ?? 0) + amountEur / px,
            );
          }
        }
        contribIdx += 1;
      }

      // Si hay alguna contribución pendiente al cierre del último bucket (p.ej. mercado aún sin vela de hoy)
      if (bKey === sortedBuckets[sortedBuckets.length - 1]) {
        while (contribIdx < contribDates.length) {
          for (const item of enriched) {
            const pct = allocMap[item.pos.id] ?? 0;
            const amountEur = (dcaPlan.monthlyAmountEur * pct) / 100;
            const px = simPrices.get(item.pos.ticker) ?? item.unitPriceEur;
            if (amountEur > 0 && px > 0) {
              cumSimShares.set(
                item.pos.id,
                (cumSimShares.get(item.pos.id) ?? 0) + amountEur / px,
              );
            }
          }
          contribIdx += 1;
        }
      }

      perBucketShares.push(new Map(cumSimShares));
      perBucketContribCount.push(Math.max(1, contribIdx));
    }

    // Escalar participaciones simuladas de cada posición para cuadrar exactamente con las participaciones reales de hoy
    const finalSim = perBucketShares[perBucketShares.length - 1];
    const scaleByPosition = new Map<string, number>();
    for (const item of enriched) {
      const endSim = finalSim.get(item.pos.id) ?? 0;
      scaleByPosition.set(item.pos.id, endSim > 0 ? item.pos.shares / endSim : 1);
    }

    const totalContribs = Math.max(1, contribDates.length);
    const effectiveTotalInvested =
      totalCost > 0 ? totalCost : totalContribs * dcaPlan.monthlyAmountEur;

    const fullSeries: PortfolioCurvePoint[] = [];
    const priceCursor = new Map<string, number>(firstPriceByTicker);

    for (let i = 0; i < sortedBuckets.length; i += 1) {
      const bKey = sortedBuckets[i];
      for (const [ticker, bMap] of perTickerBuckets.entries()) {
        const v = bMap.get(bKey);
        if (v !== undefined) priceCursor.set(ticker, v);
      }

      const sharesAtBucket = perBucketShares[i];
      let valueEur = 0;
      for (const item of enriched) {
        const simSh = sharesAtBucket.get(item.pos.id) ?? 0;
        const scale = scaleByPosition.get(item.pos.id) ?? 1;
        const realSharesAtBucket = simSh * scale;
        const unitEur =
          i === sortedBuckets.length - 1
            ? item.unitPriceEur
            : (priceCursor.get(item.pos.ticker) ?? item.unitPriceEur);
        valueEur += realSharesAtBucket * unitEur;
      }

      const k = perBucketContribCount[i];
      const investedEur = (k / totalContribs) * effectiveTotalInvested;
      const gainEur = valueEur - investedEur;
      const pct = investedEur > 0 ? (gainEur / investedEur) * 100 : 0;

      fullSeries.push({
        bucketKey: bKey,
        label: bucketLabels.get(bKey) ?? bKey,
        valueEur: Number(valueEur.toFixed(2)),
        investedEur: Number(investedEur.toFixed(2)),
        gainEur: Number(gainEur.toFixed(2)),
        pct: Number(pct.toFixed(2)),
      });
    }

    const windowStart = resolveWindowStart(range, dcaPlan.startDate, todayKey);
    const visiblePoints = fullSeries.filter((p) => p.bucketKey >= windowStart);
    const points = visiblePoints.length >= 2 ? visiblePoints : fullSeries;

    const firstPt = points[0];
    const lastPt = points[points.length - 1];
    let lowEur = firstPt.valueEur;
    let highEur = firstPt.valueEur;
    let peakVal = firstPt.valueEur;
    let maxDd = 0;

    for (const pt of points) {
      if (pt.valueEur < lowEur) lowEur = pt.valueEur;
      if (pt.valueEur > highEur) highEur = pt.valueEur;
      if (pt.valueEur > peakVal) peakVal = pt.valueEur;
      const dd = peakVal > 0 ? ((pt.valueEur - peakVal) / peakVal) * 100 : 0;
      if (dd < maxDd) maxDd = dd;
    }

    const isFullSinceStart = windowStart <= dcaPlan.startDate;
    const periodGainEur = isFullSinceStart
      ? lastPt.valueEur - lastPt.investedEur
      : lastPt.valueEur - firstPt.valueEur - (lastPt.investedEur - firstPt.investedEur);
    const baseInvested = isFullSinceStart ? lastPt.investedEur : firstPt.valueEur;
    const periodGainPct = baseInvested > 0 ? (periodGainEur / baseInvested) * 100 : 0;

    const clampedToStart =
      (range === "1A" || range === "3A" || range === "MAX") && windowStart === dcaPlan.startDate;

    return {
      points,
      periodGainEur,
      periodGainPct,
      lowEur,
      highEur,
      maxDrawdownPct: maxDd,
      startEur: firstPt.valueEur,
      clampedToStart,
    };
  }, [
    chartState,
    uniqueTickers,
    range,
    fetchRange,
    dcaPlan,
    todayKey,
    enriched,
    positions,
    quotes,
    totalCost,
  ]);

  const periodPositive = portfolioCurve.periodGainEur >= 0;
  const strokeColor = periodPositive ? "#30D158" : "#FF453A";

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-baseline gap-3">
          <h2 className="text-[11px] font-mono uppercase tracking-[0.12em] text-label-3">
            Cartera de inversión
          </h2>
          {positions.length > 0 && (
            <span
              className={cn(
                "text-[12px] font-mono tabular-nums",
                totalPnl >= 0 ? "text-sys-green" : "text-sys-red",
              )}
            >
              <Money value={totalPnl} hidden={privacy} signed />{" "}
              <span>({formatPct(totalPnlPct, { signed: true })})</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {positions.length > 0 && (
            <button
              type="button"
              onClick={() => setDcaModalOpen(true)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12px] font-medium transition-colors",
                dcaDueNow
                  ? "bg-accent/15 hover:bg-accent/22 border-accent/40 text-accent"
                  : "bg-surface hover:bg-elevated border-white/[0.08] text-label",
              )}
            >
              <Repeat className="w-3.5 h-3.5 text-accent" />
              <span>Compra periódica ({dcaPlan.monthlyAmountEur} €)</span>
            </button>
          )}

          <button
            type="button"
            onClick={onAdd}
            className="inline-flex items-center gap-1.5 rounded-lg bg-surface hover:bg-elevated border border-white/[0.08] px-3 py-1.5 text-[12px] font-medium text-label transition-colors"
          >
            <Plus className="w-3.5 h-3.5 text-accent" />
            <span>Añadir posición</span>
          </button>
        </div>
      </div>

      {/* Aviso discreto cuando toca compra mensual DCA */}
      {dcaDueNow && (
        <div className="rounded-xl bg-accent/[0.08] border border-accent/25 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
          <div className="flex items-center gap-2 text-label">
            <CalendarClock className="w-4 h-4 text-accent shrink-0" />
            <span>
              Toca tu compra mensual automática de{" "}
              <strong>{privacy ? "••• €" : formatEur(dcaPlan.monthlyAmountEur)}</strong> (día{" "}
              {dcaPlan.dayOfMonth}).
            </span>
          </div>
          <button
            type="button"
            onClick={() => setDcaModalOpen(true)}
            className="rounded-lg bg-accent hover:bg-accent-hover px-3 py-1 text-[12px] font-semibold text-white transition-colors"
          >
            Ejecutar compra ahora
          </button>
        </div>
      )}

      {positions.length === 0 ? (
        <div className="rounded-xl bg-surface border border-white/[0.08] p-8 text-center space-y-2">
          <p className="text-[13.5px] text-label-2">No hay posiciones registradas en tu cartera.</p>
          <button
            type="button"
            onClick={onAdd}
            className="inline-flex items-center gap-1.5 rounded-lg bg-accent hover:bg-accent-hover px-3.5 py-1.5 text-[12.5px] font-medium text-white transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Añadir primer activo</span>
          </button>
        </div>
      ) : (
        <>
          {/* Gráfico único agregado de evolución de toda la cartera con aportaciones mensuales DCA */}
          <div className="rounded-xl bg-surface border border-white/[0.08] p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-[11px] font-mono uppercase tracking-[0.12em] text-label-3">
                    Evolución de mi cartera
                  </h3>
                  <span className="text-[11px] font-mono text-label-3">
                    · {positions.length} {positions.length === 1 ? "activo" : "activos"}
                  </span>
                  {portfolioCurve.clampedToStart && (
                    <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-mono text-label-2">
                      Desde {formatStartMonthBadge(dcaPlan.startDate)}
                    </span>
                  )}
                  {isFetchingChart && (
                    <LoaderCircle className="w-3.5 h-3.5 animate-spin text-label-3" />
                  )}
                </div>

                <div className="flex flex-wrap items-baseline gap-3">
                  <span className="text-xl sm:text-2xl font-mono tabular-nums font-semibold text-label">
                    <Money value={totalValue} hidden={privacy} />
                  </span>
                  {portfolioCurve.points.length >= 2 && (
                    <span
                      className={cn(
                        "text-[12.5px] font-mono tabular-nums font-medium",
                        periodPositive ? "text-sys-green" : "text-sys-red",
                      )}
                    >
                      <Money value={portfolioCurve.periodGainEur} hidden={privacy} signed />{" "}
                      <span>
                        ({range === "MAX" ? "Máx" : range}{" "}
                        {formatPct(portfolioCurve.periodGainPct, { signed: true })})
                      </span>
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {!chartCollapsed && (
                  <div
                    role="tablist"
                    aria-label="Rango temporal de cartera"
                    className="inline-flex items-center rounded-lg bg-canvas p-0.5 border border-white/[0.08]"
                  >
                    {PORTFOLIO_RANGES.map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        role="tab"
                        aria-selected={range === r.id}
                        onClick={() => setRange(r.id)}
                        className={cn(
                          "rounded-md px-2 py-1 text-[11px] font-mono transition-colors",
                          range === r.id
                            ? "bg-elevated-2 text-label"
                            : "text-label-3 hover:text-label-2",
                        )}
                      >
                        {r.label}
                      </button>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  onClick={toggleChartCollapsed}
                  aria-expanded={!chartCollapsed}
                  title={chartCollapsed ? "Expandir gráfico" : "Encoger gráfico"}
                  className="inline-flex items-center gap-1 rounded-lg bg-canvas hover:bg-elevated border border-white/[0.08] px-2.5 py-1 text-[11.5px] font-medium text-label-2 hover:text-label transition-colors"
                >
                  {chartCollapsed ? (
                    <>
                      <ChevronDown className="w-3.5 h-3.5" />
                      <span>Expandir</span>
                    </>
                  ) : (
                    <>
                      <ChevronUp className="w-3.5 h-3.5" />
                      <span>Encoger</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {!chartCollapsed && (
              <>
                <div className="h-56 w-full min-w-0">
                  {isFetchingChart && portfolioCurve.points.length < 2 ? (
                    <div className="h-full flex items-center justify-center gap-2 text-[12.5px] text-label-2">
                      <LoaderCircle className="w-4 h-4 animate-spin text-accent" />
                      <span>Calculando evolución con aportaciones mensuales…</span>
                    </div>
                  ) : portfolioCurve.points.length < 2 ? (
                    <div className="h-full flex items-center justify-center text-[12.5px] text-label-3">
                      Sin suficientes datos históricos para el rango seleccionado.
                    </div>
                  ) : (
                    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                      <AreaChart
                        data={portfolioCurve.points}
                        margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                      >
                        <defs>
                          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor={strokeColor} stopOpacity={0.28} />
                            <stop offset="100%" stopColor={strokeColor} stopOpacity={0.0} />
                          </linearGradient>
                        </defs>
                        {(range === "1D" || range === "1S") && (
                          <ReferenceLine
                            y={privacy ? 0 : (portfolioCurve.startEur ?? undefined)}
                            stroke="rgba(255,255,255,0.12)"
                            strokeDasharray="3 3"
                          />
                        )}
                        <XAxis
                          dataKey="label"
                          minTickGap={36}
                          axisLine={false}
                          tickLine={false}
                          tick={{ fill: "rgba(235,235,245,0.4)", fontSize: 11 }}
                        />
                        <YAxis
                          domain={["auto", "auto"]}
                          orientation="right"
                          width={64}
                          axisLine={false}
                          tickLine={false}
                          tickFormatter={(v: number) =>
                            privacy
                              ? `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`
                              : `${Math.round(v)} €`
                          }
                          tick={{ fill: "rgba(235,235,245,0.45)", fontSize: 11 }}
                        />
                        <Tooltip
                          formatter={(_val, name, item) => {
                            const pt = item?.payload as PortfolioCurvePoint | undefined;
                            if (!pt) return ["—", String(name)];
                            if (name === "investedEur") {
                              return [
                                privacy ? "•••• €" : formatEur(pt.investedEur),
                                "Capital aportado",
                              ];
                            }
                            const valText = privacy ? "•••• €" : formatEur(pt.valueEur);
                            const gainText = privacy
                              ? formatPct(pt.pct, { signed: true })
                              : `${pt.gainEur >= 0 ? "+" : ""}${formatEur(pt.gainEur)} (${formatPct(pt.pct, { signed: true })})`;
                            return [`${valText} · ${gainText}`, "Valor cartera"];
                          }}
                          contentStyle={{
                            backgroundColor: "#1C1C1E",
                            border: "1px solid rgba(255,255,255,0.12)",
                            borderRadius: "8px",
                            fontSize: "12px",
                            color: "#fff",
                          }}
                          labelStyle={{ color: "rgba(235,235,245,0.6)", marginBottom: "2px" }}
                        />
                        {!privacy && range !== "1D" && range !== "1S" && (
                          <Area
                            type="stepAfter"
                            dataKey="investedEur"
                            name="investedEur"
                            stroke="rgba(235,235,245,0.38)"
                            strokeWidth={1.3}
                            strokeDasharray="4 4"
                            fill="none"
                            fillOpacity={0}
                            isAnimationActive={false}
                          />
                        )}
                        <Area
                          type="monotone"
                          dataKey={privacy ? "pct" : "valueEur"}
                          name="valueEur"
                          stroke={strokeColor}
                          strokeWidth={1.9}
                          fill={`url(#${gradId})`}
                          isAnimationActive={false}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  )}
                </div>

                {portfolioCurve.points.length >= 2 && (
                  <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-white/[0.06] text-[12px]">
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 flex-1">
                      <div>
                        <div className="text-label-3">
                          Rango ({range === "MAX" ? "Máx" : range})
                        </div>
                        <div className="font-mono tabular-nums text-label mt-0.5">
                          {portfolioCurve.lowEur !== null && portfolioCurve.highEur !== null ? (
                            <>
                              <Money value={portfolioCurve.lowEur} hidden={privacy} /> –{" "}
                              <Money value={portfolioCurve.highEur} hidden={privacy} />
                            </>
                          ) : (
                            "—"
                          )}
                        </div>
                      </div>

                      <div>
                        <div className="text-label-3">Aportado aprox.</div>
                        <div className="font-mono tabular-nums text-label mt-0.5">
                          <Money value={totalCost} hidden={privacy} />
                        </div>
                      </div>

                      <div>
                        <div className="text-label-3">Drawdown periodo</div>
                        <div className="font-mono tabular-nums text-label mt-0.5">
                          {portfolioCurve.maxDrawdownPct !== null
                            ? formatPct(portfolioCurve.maxDrawdownPct)
                            : "—"}
                        </div>
                      </div>
                    </div>

                    {!privacy && range !== "1D" && range !== "1S" && (
                      <div className="flex items-center gap-3 text-[11px] font-mono text-label-3 shrink-0">
                        <span className="inline-flex items-center gap-1.5">
                          <span
                            className="w-3 h-0.5 rounded"
                            style={{ backgroundColor: strokeColor }}
                          />
                          <span>Valor</span>
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-3 border-t border-dashed border-white/45" />
                          <span>Aportado ({dcaPlan.monthlyAmountEur} €/mes)</span>
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Tabla escritorio */}
          <div className="hidden md:block rounded-xl bg-surface border border-white/[0.08] overflow-hidden">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/[0.07] text-[10.5px] font-mono uppercase tracking-[0.08em] text-label-3">
                  <th className="py-2.5 px-4 font-medium">Activo</th>
                  <th className="py-2.5 px-3 font-medium">Categoría</th>
                  <th className="py-2.5 px-3 font-medium text-right">Part.</th>
                  <th className="py-2.5 px-3 font-medium text-right">P. medio</th>
                  <th className="py-2.5 px-3 font-medium text-right">Cotización</th>
                  <th className="py-2.5 px-3 font-medium text-right">Día</th>
                  <th className="py-2.5 px-3 font-medium text-right">Valor</th>
                  <th className="py-2.5 px-3 font-medium text-right">Plusvalía</th>
                  <th className="py-2.5 px-3 w-16" />
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] text-[13px]">
                {enriched.map(({ pos, q, unitPriceEur, currentValue, pnl, pnlPct, dayPct }) => {
                  const cat = ASSET_CATEGORY_MAP[pos.category];
                  return (
                    <tr key={pos.id} className="group hover:bg-white/[0.02] transition-colors">
                      <td className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => onInspectSymbol?.(pos.ticker)}
                          title={`Ver gráfica y análisis de ${pos.ticker}`}
                          className="text-left group/sym"
                        >
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[12px] font-semibold text-label group-hover/sym:text-accent transition-colors">
                              {pos.ticker}
                            </span>
                            {q?.stale && (
                              <span className="text-[10px] text-label-3 font-mono">ref</span>
                            )}
                          </div>
                          <div className="text-[11.5px] text-label-3 truncate max-w-[210px]">
                            {pos.name}
                          </div>
                        </button>
                      </td>
                      <td className="py-3 px-3">
                        <span className="inline-flex items-center gap-1.5 text-[12px] text-label-2">
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: cat.color }}
                          />
                          {cat.label}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-label-2">
                        {pos.shares.toLocaleString("es-ES", { maximumFractionDigits: 4 })}
                      </td>
                      <td className="py-3 px-3 text-right text-label-2">
                        <Money value={pos.avgBuyPriceEur} hidden={privacy} />
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums">
                        <div className="text-label">
                          {q ? formatNativePrice(q.price, q.currency) : "—"}
                        </div>
                        {q && q.currency !== "EUR" && (
                          <div className="text-[10.5px] text-label-3">
                            ≈ {unitPriceEur.toFixed(2).replace(".", ",")} €
                          </div>
                        )}
                      </td>
                      <td
                        className={cn(
                          "py-3 px-3 text-right font-mono tabular-nums text-[12px]",
                          !q ? "text-label-3" : dayPct >= 0 ? "text-sys-green" : "text-sys-red",
                        )}
                      >
                        {q ? formatPct(dayPct, { signed: true }) : "—"}
                      </td>
                      <td className="py-3 px-3 text-right font-medium text-label">
                        <Money value={currentValue} hidden={privacy} />
                      </td>
                      <td
                        className={cn(
                          "py-3 px-3 text-right font-mono tabular-nums",
                          pnl >= 0 ? "text-sys-green" : "text-sys-red",
                        )}
                      >
                        <div>
                          <Money value={pnl} hidden={privacy} signed />
                        </div>
                        <div className="text-[11px]">{formatPct(pnlPct, { signed: true })}</div>
                      </td>
                      <td className="py-3 px-3 text-right">
                        <div className="inline-flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                          <button
                            type="button"
                            onClick={() => onEdit(pos)}
                            title="Editar posición"
                            className="p-1 rounded-md text-label-3 hover:text-label hover:bg-white/[0.08]"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDelete(pos)}
                            title="Eliminar posición"
                            className="p-1 rounded-md text-label-3 hover:text-sys-red hover:bg-sys-red/15"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Tarjetas móvil */}
          <div className="md:hidden space-y-2.5">
            {enriched.map(({ pos, q, currentValue, pnl, pnlPct, dayPct }) => {
              const cat = ASSET_CATEGORY_MAP[pos.category];
              return (
                <article
                  key={pos.id}
                  className="rounded-xl bg-surface border border-white/[0.08] p-4 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onInspectSymbol?.(pos.ticker)}
                      className="min-w-0 text-left"
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[13px] font-semibold text-label">
                          {pos.ticker}
                        </span>
                        <span className="text-[11px] text-label-3">{cat.label}</span>
                      </div>
                      <div className="text-[12px] text-label-2 truncate">{pos.name}</div>
                    </button>
                    <div className="text-right shrink-0">
                      <div className="text-[14px] font-semibold text-label">
                        <Money value={currentValue} hidden={privacy} />
                      </div>
                      <div
                        className={cn(
                          "text-[11.5px] font-mono tabular-nums",
                          pnl >= 0 ? "text-sys-green" : "text-sys-red",
                        )}
                      >
                        <Money value={pnl} hidden={privacy} signed /> ({formatPct(pnlPct, { signed: true })})
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-white/[0.05] text-[11.5px] text-label-3">
                    <span>
                      {pos.shares} part. · Día:{" "}
                      <span className={dayPct >= 0 ? "text-sys-green" : "text-sys-red"}>
                        {q ? formatPct(dayPct, { signed: true }) : "—"}
                      </span>
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onEdit(pos)}
                        className="p-1 text-label-3 hover:text-label"
                        aria-label={`Editar ${pos.ticker}`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDelete(pos)}
                        className="p-1 text-label-3 hover:text-sys-red"
                        aria-label={`Eliminar ${pos.ticker}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}

      <DcaModal
        open={dcaModalOpen}
        positions={positions}
        quotes={quotes}
        accounts={accounts}
        plan={dcaPlan}
        privacy={privacy}
        onClose={() => setDcaModalOpen(false)}
        onSavePlan={saveDcaPlan}
        onExecuteBuy={onExecuteDcaBuy}
      />
    </section>
  );
}

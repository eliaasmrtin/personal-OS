"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp, LoaderCircle, Pencil, Plus, Trash2 } from "lucide-react";
import {
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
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
import type { AssetDetail, ChartRange, MarketQuote, PortfolioPosition } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useChartCollapsed } from "./chart-collapse";
import { Money } from "./PrivacyValue";

interface PortfolioSectionProps {
  positions: PortfolioPosition[];
  quotes: Record<string, MarketQuote>;
  privacy: boolean;
  onInspectSymbol?: (symbol: string) => void;
  onAdd: () => void;
  onEdit: (pos: PortfolioPosition) => void;
  onDelete: (pos: PortfolioPosition) => void;
}

type PortfolioChartMode = "distribution" | "evolution";

const EVOLUTION_RANGES: ChartRange[] = ["1M", "3M", "6M", "1A", "5A"];

const PORTFOLIO_PALETTE = [
  "#0A84FF",
  "#BF5AF2",
  "#FFD60A",
  "#30D158",
  "#64D2FF",
  "#FF9F0A",
  "#FF453A",
  "#AC8E68",
] as const;

export function PortfolioSection({
  positions,
  quotes,
  privacy,
  onInspectSymbol,
  onAdd,
  onEdit,
  onDelete,
}: PortfolioSectionProps) {
  const [chartCollapsed, toggleChartCollapsed] = useChartCollapsed("portfolio");
  const [chartMode, setChartMode] = useState<PortfolioChartMode>("distribution");
  const [evoRange, setEvoRange] = useState<ChartRange>("6M");
  const [evoState, setEvoState] = useState<{
    key: string;
    seriesByTicker: Record<string, AssetDetail>;
  } | null>(null);

  const enriched = useMemo(() => {
    const usedColors = new Set<string>();
    return positions.map((pos, idx) => {
      const q = quotes[pos.ticker];
      const unitPriceEur = q?.priceEur ?? pos.avgBuyPriceEur;
      const currentValue = pos.shares * unitPriceEur;
      const costBasis = pos.shares * pos.avgBuyPriceEur;
      const pnl = currentValue - costBasis;
      const pnlPct = costBasis > 0 ? (pnl / costBasis) * 100 : 0;
      const dayPct = q?.changePercent ?? 0;

      const preferredColor = ASSET_CATEGORY_MAP[pos.category].color;
      let color = preferredColor;
      if (usedColors.has(color)) {
        const unused = PORTFOLIO_PALETTE.find((c) => !usedColors.has(c));
        color = unused ?? PORTFOLIO_PALETTE[idx % PORTFOLIO_PALETTE.length];
      }
      usedColors.add(color);

      return { pos, q, unitPriceEur, currentValue, costBasis, pnl, pnlPct, dayPct, color };
    });
  }, [positions, quotes]);

  const totalValue = enriched.reduce((sum, r) => sum + r.currentValue, 0);
  const totalCost = enriched.reduce((sum, r) => sum + r.costBasis, 0);

  const totalPnl = totalValue - totalCost;
  const totalPnlPct = totalCost > 0 ? (totalPnl / totalCost) * 100 : 0;

  const uniqueTickers = useMemo(
    () => Array.from(new Set(positions.map((p) => p.ticker))),
    [positions],
  );
  const evolutionKey = `${uniqueTickers.join(",")}:${evoRange}`;
  const isFetchingEvo =
    chartMode === "evolution" &&
    !chartCollapsed &&
    uniqueTickers.length > 0 &&
    evoState?.key !== evolutionKey;

  useEffect(() => {
    if (chartMode !== "evolution" || chartCollapsed || uniqueTickers.length === 0) return;

    let active = true;
    const controller = new AbortController();

    Promise.allSettled(
      uniqueTickers.map(async (ticker) => {
        const res = await fetch(
          `/api/finance/chart?symbol=${encodeURIComponent(ticker)}&range=${evoRange}`,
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
        setEvoState({ key: evolutionKey, seriesByTicker: map });
      })
      .catch(() => {
        // abort or transient failure
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [chartMode, chartCollapsed, uniqueTickers, evoRange, evolutionKey]);

  const pieSlices = useMemo(
    () =>
      enriched
        .filter((r) => r.currentValue > 0)
        .map((r) => ({
          id: r.pos.id,
          ticker: r.pos.ticker,
          name: r.pos.name,
          value: r.currentValue,
          weightPct: totalValue > 0 ? (r.currentValue / totalValue) * 100 : 0,
          pnlPct: r.pnlPct,
          color: r.color,
        })),
    [enriched, totalValue],
  );

  const evolutionChart = useMemo(() => {
    const activeSeries =
      evoState?.key === evolutionKey ? evoState.seriesByTicker : evoState?.seriesByTicker ?? {};
    const dayLabels = new Map<string, string>();
    const perTickerByDay = new Map<string, Map<string, number>>();
    const periodReturnByTicker: Record<string, number> = {};

    for (const item of enriched) {
      const detail = activeSeries[item.pos.ticker];
      if (!detail || detail.points.length < 2) continue;
      const base = detail.points[0].price;
      if (!Number.isFinite(base) || base <= 0) continue;

      const dayMap = new Map<string, number>();
      for (const pt of detail.points) {
        const dayKey = new Date(pt.timestamp).toISOString().slice(0, 10);
        const pct = ((pt.price - base) / base) * 100;
        dayMap.set(dayKey, Number(pct.toFixed(2)));
        if (!dayLabels.has(dayKey)) {
          dayLabels.set(dayKey, pt.label);
        }
      }
      perTickerByDay.set(item.pos.ticker, dayMap);
      const lastPt = detail.points[detail.points.length - 1];
      periodReturnByTicker[item.pos.ticker] = ((lastPt.price - base) / base) * 100;
    }

    const sortedDays = Array.from(dayLabels.keys()).sort();
    const lastKnown: Record<string, number> = {};
    const rows = sortedDays.map((dayKey) => {
      const row: Record<string, string | number> = {
        dayKey,
        label: dayLabels.get(dayKey) ?? dayKey,
      };
      for (const [ticker, dayMap] of perTickerByDay.entries()) {
        const val = dayMap.get(dayKey);
        if (val !== undefined) {
          lastKnown[ticker] = val;
          row[ticker] = val;
        } else if (lastKnown[ticker] !== undefined) {
          row[ticker] = lastKnown[ticker];
        }
      }
      return row;
    });

    return { rows, periodReturnByTicker };
  }, [evoState, evolutionKey, enriched]);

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

        <button
          type="button"
          onClick={onAdd}
          className="inline-flex items-center gap-1.5 rounded-lg bg-surface hover:bg-elevated border border-white/[0.08] px-3 py-1.5 text-[12px] font-medium text-label transition-colors"
        >
          <Plus className="w-3.5 h-3.5 text-accent" />
          <span>Añadir posición</span>
        </button>
      </div>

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
          {/* Gráfico de inversiones de la cartera (Distribución + Evolución comparativa) */}
          <div className="rounded-xl bg-surface border border-white/[0.08] p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2.5">
                <h3 className="text-[11px] font-mono uppercase tracking-[0.12em] text-label-3">
                  Gráfico de mis inversiones
                </h3>
                <span className="text-[11px] font-mono text-label-3">
                  · {positions.length} {positions.length === 1 ? "posición" : "posiciones"}
                </span>
                {chartCollapsed && (
                  <span className="text-[12px] font-mono text-label">
                    <Money value={totalValue} hidden={privacy} />
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {!chartCollapsed && (
                  <>
                    <div
                      role="tablist"
                      aria-label="Tipo de gráfico de cartera"
                      className="inline-flex items-center rounded-lg bg-canvas p-0.5 border border-white/[0.08]"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={chartMode === "distribution"}
                        onClick={() => setChartMode("distribution")}
                        className={cn(
                          "rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                          chartMode === "distribution"
                            ? "bg-elevated-2 text-label"
                            : "text-label-3 hover:text-label-2",
                        )}
                      >
                        Distribución
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={chartMode === "evolution"}
                        onClick={() => setChartMode("evolution")}
                        className={cn(
                          "rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                          chartMode === "evolution"
                            ? "bg-elevated-2 text-label"
                            : "text-label-3 hover:text-label-2",
                        )}
                      >
                        Evolución (%)
                      </button>
                    </div>

                    {chartMode === "evolution" && (
                      <div
                        role="tablist"
                        aria-label="Rango comparativo"
                        className="inline-flex items-center rounded-lg bg-canvas p-0.5 border border-white/[0.08]"
                      >
                        {EVOLUTION_RANGES.map((r) => (
                          <button
                            key={r}
                            type="button"
                            role="tab"
                            aria-selected={evoRange === r}
                            onClick={() => setEvoRange(r)}
                            className={cn(
                              "rounded-md px-2 py-1 text-[11px] font-mono transition-colors",
                              evoRange === r
                                ? "bg-elevated-2 text-label"
                                : "text-label-3 hover:text-label-2",
                            )}
                          >
                            {r}
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}

                <button
                  type="button"
                  onClick={toggleChartCollapsed}
                  aria-expanded={!chartCollapsed}
                  title={chartCollapsed ? "Expandir gráfico" : "Encoger gráfico"}
                  className="inline-flex items-center gap-1 rounded-lg bg-canvas hover:bg-elevated border border-white/[0.08] px-2 py-1 text-[11.5px] font-medium text-label-2 hover:text-label transition-colors"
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

            {!chartCollapsed &&
              (chartMode === "distribution" ? (
                pieSlices.length === 0 ? (
                  <div className="py-8 text-center text-[12.5px] text-label-3">
                    Añade participaciones o valor para graficar tu cartera.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
                    <div className="md:col-span-5 h-48 w-full min-w-0">
                      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                        <PieChart>
                          <Pie
                            data={pieSlices}
                            dataKey="value"
                            nameKey="ticker"
                            cx="50%"
                            cy="50%"
                            innerRadius={48}
                            outerRadius={76}
                            paddingAngle={2}
                            stroke="none"
                            isAnimationActive={false}
                          >
                            {pieSlices.map((s) => (
                              <Cell key={s.id} fill={s.color} />
                            ))}
                          </Pie>
                          <Tooltip
                            formatter={(val, _name, item) => {
                              const num = typeof val === "number" ? val : Number(val);
                              const pct = (item?.payload as { weightPct?: number } | undefined)
                                ?.weightPct;
                              const moneyText = privacy ? "•••• €" : formatEur(num);
                              return pct !== undefined
                                ? `${moneyText} (${formatPct(pct)})`
                                : moneyText;
                            }}
                            contentStyle={{
                              backgroundColor: "#1C1C1E",
                              border: "1px solid rgba(255,255,255,0.1)",
                              borderRadius: "8px",
                              fontSize: "12px",
                              color: "#fff",
                            }}
                            itemStyle={{ color: "#fff" }}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>

                    <div className="md:col-span-7 divide-y divide-white/[0.05]">
                      {pieSlices.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => onInspectSymbol?.(s.ticker)}
                          className="w-full py-2 px-2 rounded-lg hover:bg-white/[0.03] transition-colors flex items-center justify-between gap-3 text-left"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: s.color }}
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-[12px] font-semibold text-label">
                                  {s.ticker}
                                </span>
                                <span className="text-[11px] font-mono text-label-3 tabular-nums">
                                  {formatPct(s.weightPct)}
                                </span>
                              </div>
                              <div className="text-[11.5px] text-label-3 truncate">{s.name}</div>
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <div className="text-[12.5px] font-medium text-label">
                              <Money value={s.value} hidden={privacy} />
                            </div>
                            <div
                              className={cn(
                                "text-[11px] font-mono tabular-nums",
                                s.pnlPct >= 0 ? "text-sys-green" : "text-sys-red",
                              )}
                            >
                              {formatPct(s.pnlPct, { signed: true })}
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )
              ) : (
                <div className="space-y-3">
                  <div className="h-56 w-full min-w-0 relative">
                    {isFetchingEvo && evolutionChart.rows.length === 0 ? (
                      <div className="h-full flex items-center justify-center gap-2 text-[12.5px] text-label-2">
                        <LoaderCircle className="w-4 h-4 animate-spin text-accent" />
                        <span>Cargando comparativa de tus inversiones…</span>
                      </div>
                    ) : evolutionChart.rows.length < 2 ? (
                      <div className="h-full flex items-center justify-center text-[12.5px] text-label-3">
                        Sin datos históricos suficientes para el rango seleccionado.
                      </div>
                    ) : (
                      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                        <LineChart
                          data={evolutionChart.rows}
                          margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                        >
                          <ReferenceLine
                            y={0}
                            stroke="rgba(255,255,255,0.14)"
                            strokeDasharray="3 3"
                          />
                          <XAxis
                            dataKey="label"
                            minTickGap={36}
                            axisLine={false}
                            tickLine={false}
                            tick={{ fill: "rgba(235,235,245,0.4)", fontSize: 11 }}
                          />
                          <YAxis
                            orientation="right"
                            width={52}
                            axisLine={false}
                            tickLine={false}
                            tickFormatter={(v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(0)}%`}
                            tick={{ fill: "rgba(235,235,245,0.45)", fontSize: 11 }}
                          />
                          <Tooltip
                            formatter={(val, name) => [
                              formatPct(typeof val === "number" ? val : Number(val), {
                                signed: true,
                              }),
                              String(name),
                            ]}
                            contentStyle={{
                              backgroundColor: "#1C1C1E",
                              border: "1px solid rgba(255,255,255,0.12)",
                              borderRadius: "8px",
                              fontSize: "12px",
                              color: "#fff",
                            }}
                            labelStyle={{ color: "rgba(235,235,245,0.6)", marginBottom: "2px" }}
                          />
                          {enriched.map((item) => (
                            <Line
                              key={item.pos.id}
                              type="monotone"
                              dataKey={item.pos.ticker}
                              name={item.pos.ticker}
                              stroke={item.color}
                              strokeWidth={1.9}
                              dot={false}
                              connectNulls
                              isAnimationActive={false}
                            />
                          ))}
                        </LineChart>
                      </ResponsiveContainer>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-white/[0.06]">
                    {enriched.map((item) => {
                      const ret = evolutionChart.periodReturnByTicker[item.pos.ticker];
                      return (
                        <button
                          key={item.pos.id}
                          type="button"
                          onClick={() => onInspectSymbol?.(item.pos.ticker)}
                          className="inline-flex items-center gap-1.5 rounded-md bg-canvas/80 hover:bg-elevated border border-white/[0.07] px-2 py-1 text-[11px] font-mono transition-colors"
                        >
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: item.color }}
                          />
                          <span className="text-label font-medium">{item.pos.ticker}</span>
                          {ret !== undefined && (
                            <span className={ret >= 0 ? "text-sys-green" : "text-sys-red"}>
                              {formatPct(ret, { signed: true })}
                            </span>
                          )}
                        </button>
                      );
                    })}
                    {isFetchingEvo && (
                      <LoaderCircle className="w-3.5 h-3.5 animate-spin text-label-3 ml-auto" />
                    )}
                  </div>
                </div>
              ))}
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
    </section>
  );
}

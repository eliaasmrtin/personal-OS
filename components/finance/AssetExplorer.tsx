"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  FileText,
  LoaderCircle,
  Plus,
  RefreshCw,
  Search,
  Square,
  X,
} from "lucide-react";
import {
  Area,
  AreaChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { MarkdownRenderer } from "@/components/markdown/MarkdownRenderer";
import { AIMessageExtras } from "@/components/ui/AIMessageExtras";
import { consumeAIStream, getAIRequestContext } from "@/lib/ai-client";
import { getStoredAIPreferences, thinkingToReasoning } from "@/lib/ai-preferences";
import { formatEur, formatNativePrice, formatPct } from "@/lib/finance-catalog";
import type {
  AISource,
  AssetChartPoint,
  AssetDetail,
  AssetSearchResult,
  ChartRange,
  FinanceAIRequestBody,
} from "@/lib/types";
import { cn, getClientTimeZone } from "@/lib/utils";
import { useChartCollapsed } from "./chart-collapse";

const RANGES: { id: ChartRange; label: string }[] = [
  { id: "1D", label: "1D" },
  { id: "1S", label: "1S" },
  { id: "1M", label: "1M" },
  { id: "3M", label: "3M" },
  { id: "6M", label: "6M" },
  { id: "1A", label: "1A" },
  { id: "5A", label: "5A" },
];

const QUICK_PICKS = [
  "VWCE.DE",
  "^IBEX",
  "^GSPC",
  "^NDX",
  "AAPL",
  "NVDA",
  "GC=F",
  "0P00000RQB",
];

const TYPE_LABELS: Record<string, string> = {
  EQUITY: "Acción",
  ETF: "ETF",
  MUTUALFUND: "Fondo",
  INDEX: "Índice",
  CURRENCY: "Divisa",
  FUTURE: "Futuro",
  CRYPTOCURRENCY: "Cripto",
};

function computeSeriesStats(points: AssetChartPoint[]) {
  if (points.length === 0) {
    return { high: null, low: null, maxDrawdownPct: null };
  }
  let high = points[0].price;
  let low = points[0].price;
  let peak = points[0].price;
  let maxDd = 0;
  for (const pt of points) {
    if (pt.price > high) high = pt.price;
    if (pt.price < low) low = pt.price;
    if (pt.price > peak) peak = pt.price;
    const dd = peak > 0 ? ((pt.price - peak) / peak) * 100 : 0;
    if (dd < maxDd) maxDd = dd;
  }
  return { high, low, maxDrawdownPct: maxDd };
}

interface AssetExplorerProps {
  symbol: string;
  onSelectSymbol: (symbol: string) => void;
  financialSummary: string;
  syncTick: number;
  onAddToPortfolio: (asset: { ticker: string; name: string }) => void;
}

export function AssetExplorer({
  symbol,
  onSelectSymbol,
  financialSummary,
  syncTick,
  onAddToPortfolio,
}: AssetExplorerProps) {
  const gradId = useId();
  const [range, setRange] = useState<ChartRange>("6M");
  const [manualRefresh, setManualRefresh] = useState(0);
  const [chartCollapsed, toggleChartCollapsed] = useChartCollapsed("explorer");

  // Estado de gráfica indexado por clave para no usar setState síncrono en useEffect
  const [chartState, setChartState] = useState<{
    key: string;
    detail: AssetDetail | null;
    error: string | null;
  } | null>(null);

  // Buscador instantáneo
  const [query, setQuery] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);
  const [searchState, setSearchState] = useState<{
    query: string;
    results: AssetSearchResult[];
  }>({ query: "", results: [] });

  // Análisis IA del activo
  const [analysis, setAnalysis] = useState<{
    symbol: string;
    content: string;
    error: boolean;
    statusLabel?: string;
    sources?: AISource[];
  } | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const searchBoxRef = useRef<HTMLDivElement>(null);

  const currentKey = `${symbol}:${range}`;
  const isFetchingChart = chartState?.key !== currentKey;
  const detail = chartState?.key === currentKey ? chartState.detail : chartState?.detail ?? null;
  const chartError = chartState?.key === currentKey ? chartState.error : null;

  // Carga de gráfica / cotización del activo (y refresco en vivo cada 30s si syncTick cambia)
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const fresh = manualRefresh > 0 || (range === "1D" && syncTick > 0);
    const url = `/api/finance/chart?symbol=${encodeURIComponent(symbol)}&range=${range}${fresh ? "&fresh=1" : ""}`;

    fetch(url, { signal: controller.signal })
      .then(async (res) => {
        const json = (await res.json()) as AssetDetail & { error?: string };
        if (!res.ok) throw new Error(json.error || `No se pudo cargar ${symbol}.`);
        return json;
      })
      .then((data) => {
        if (active) setChartState({ key: currentKey, detail: data, error: null });
      })
      .catch((err) => {
        if (!active || (err as Error).name === "AbortError") return;
        setChartState({
          key: currentKey,
          detail: null,
          error: err instanceof Error ? err.message : "Error cargando datos del activo.",
        });
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [symbol, range, currentKey, syncTick, manualRefresh]);

  // Buscador con debounce
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) return;
    let active = true;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/finance/search?q=${encodeURIComponent(trimmed)}`, {
        signal: controller.signal,
      })
        .then((r) => r.json())
        .then((d: { results?: AssetSearchResult[] }) => {
          if (active) setSearchState({ query: trimmed, results: d.results ?? [] });
        })
        .catch(() => {
          if (active) setSearchState({ query: trimmed, results: [] });
        });
    }, 250);

    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  // Cerrar desplegable al hacer clic fuera
  useEffect(() => {
    if (!searchFocused) return;
    const onDown = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchFocused(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [searchFocused]);

  const trimmedQuery = query.trim();
  const searching = Boolean(trimmedQuery) && searchState.query !== trimmedQuery;
  const searchResults = trimmedQuery && searchState.query === trimmedQuery ? searchState.results : [];

  function chooseSymbol(nextSym: string) {
    onSelectSymbol(nextSym.toUpperCase());
    setQuery("");
    setSearchFocused(false);
  }

  async function handleAnalyzeAsset() {
    if (!detail || analyzing) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setAnalyzing(true);
    setAnalysis({ symbol: detail.symbol, content: "", error: false });

    const stats = computeSeriesStats(detail.points);
    const assetBlock = [
      `ACTIVO INSPECCIONADO:`,
      `- Símbolo: ${detail.symbol} | Nombre: ${detail.name}`,
      `- Tipo: ${TYPE_LABELS[detail.quoteType] ?? detail.quoteType} | Bolsa: ${detail.exchange || "N/D"} | Divisa: ${detail.currency}`,
      `- Cotización actual: ${formatNativePrice(detail.price, detail.currency)} (≈ ${formatEur(detail.priceEur)})`,
      `- Variación diaria: ${formatPct(detail.dayChangePercent, { signed: true })}`,
      `- Variación periodo (${detail.effectiveRange}): ${formatPct(detail.periodChangePercent, { signed: true })}`,
      `- Máximo/Mínimo del periodo (${detail.effectiveRange}): ${stats.high !== null ? formatNativePrice(stats.high, detail.currency) : "N/D"} / ${stats.low !== null ? formatNativePrice(stats.low, detail.currency) : "N/D"}`,
      `- Drawdown máximo en el periodo: ${stats.maxDrawdownPct !== null ? formatPct(stats.maxDrawdownPct) : "N/D"}`,
      `- Rango 52 semanas: ${detail.fiftyTwoWeekLow !== null ? formatNativePrice(detail.fiftyTwoWeekLow, detail.currency) : "N/D"} – ${detail.fiftyTwoWeekHigh !== null ? formatNativePrice(detail.fiftyTwoWeekHigh, detail.currency) : "N/D"}`,
      "",
      financialSummary,
    ].join("\n");

    try {
      const { headers, memories } = await getAIRequestContext();
      const prefs = getStoredAIPreferences();
      const body: FinanceAIRequestBody = {
        messages: [
          {
            role: "user",
            content: `Analiza el activo ${detail.symbol} (${detail.name}) y su encaje en mi cartera.`,
          },
        ],
        action: "asset_analysis",
        summary: assetBlock,
        timeZone: getClientTimeZone(),
        reasoning: thinkingToReasoning(prefs.thinkingLevel),
        modelId: prefs.modelId || undefined,
        thinkingLevel: prefs.thinkingLevel,
        memories,
      };

      const res = await fetch("/api/ai/finance", {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errJson = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(errJson?.error || `Error ${res.status} del servidor.`);
      }

      let streamErr: string | null = null;
      await consumeAIStream(res, {
        onText: (fullText) => {
          setAnalysis((prev) =>
            prev
              ? { ...prev, content: fullText, statusLabel: undefined, error: false }
              : { symbol: detail.symbol, content: fullText, error: false },
          );
        },
        onStatus: (label) => {
          setAnalysis((prev) => (prev ? { ...prev, statusLabel: label } : prev));
        },
        onSources: (sources) => {
          setAnalysis((prev) => (prev ? { ...prev, sources } : prev));
        },
        onError: (msg) => {
          streamErr = msg;
        },
      });
      if (streamErr) throw new Error(streamErr);
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setAnalysis({
          symbol: detail.symbol,
          content: err instanceof Error ? err.message : "Error analizando el activo.",
          error: true,
        });
      }
    } finally {
      abortRef.current = null;
      setAnalyzing(false);
    }
  }

  const points = detail?.points ?? [];
  const periodPositive = (detail?.periodChangePercent ?? 0) >= 0;
  const strokeColor = periodPositive ? "#30D158" : "#FF453A";
  const stats = computeSeriesStats(points);

  // Posición relativa en rango 52 semanas
  const range52Pos =
    detail &&
    detail.fiftyTwoWeekLow !== null &&
    detail.fiftyTwoWeekHigh !== null &&
    detail.fiftyTwoWeekHigh > detail.fiftyTwoWeekLow
      ? Math.min(
          100,
          Math.max(
            0,
            ((detail.price - detail.fiftyTwoWeekLow) /
              (detail.fiftyTwoWeekHigh - detail.fiftyTwoWeekLow)) *
              100,
          ),
        )
      : null;

  return (
    <section className="space-y-3">
      {/* Cabecera + buscador */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-0.5">
          <h2 className="text-[11px] font-mono uppercase tracking-[0.12em] text-label-3">
            Buscador y análisis de activos
          </h2>
          <p className="text-[12px] text-label-3">
            Acciones, ETFs, fondos indexados e índices en tiempo real e histórico.
          </p>
        </div>

        <div className="relative w-full sm:w-96" ref={searchBoxRef}>
          <Search className="w-3.5 h-3.5 text-label-3 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onFocus={() => setSearchFocused(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              setSearchFocused(true);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && searchResults[0]) {
                e.preventDefault();
                chooseSymbol(searchResults[0].symbol);
              } else if (e.key === "Escape") {
                setSearchFocused(false);
              }
            }}
            placeholder="Buscar acción, ETF o fondo (ej. Apple, Inditex, Vanguard…)"
            className="w-full rounded-lg bg-surface border border-white/[0.09] pl-8 pr-8 py-1.5 text-[12.5px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent"
          />
          {searching && (
            <LoaderCircle className="w-3.5 h-3.5 animate-spin text-label-3 absolute right-2.5 top-1/2 -translate-y-1/2" />
          )}

          {searchFocused && (trimmedQuery.length > 0 || searchResults.length > 0) && (
            <div className="absolute inset-x-0 mt-1.5 z-30 rounded-xl bg-elevated border border-white/[0.1] shadow-2xl shadow-black/80 overflow-hidden max-h-80 overflow-y-auto">
              {searching && searchResults.length === 0 ? (
                <div className="px-3.5 py-3 text-[12px] text-label-3">Buscando activos…</div>
              ) : searchResults.length === 0 ? (
                <div className="px-3.5 py-3 text-[12px] text-label-3">
                  Sin resultados para &ldquo;{trimmedQuery}&rdquo;.
                </div>
              ) : (
                <div className="divide-y divide-white/[0.06]">
                  {searchResults.map((item) => (
                    <button
                      key={item.symbol}
                      type="button"
                      onClick={() => chooseSymbol(item.symbol)}
                      className="w-full px-3.5 py-2.5 text-left hover:bg-white/[0.05] transition-colors flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[12px] font-semibold text-label">
                            {item.symbol}
                          </span>
                          <span className="rounded bg-white/[0.07] px-1.5 py-0.5 text-[10px] text-label-2">
                            {TYPE_LABELS[item.quoteType] ?? item.quoteType}
                          </span>
                        </div>
                        <div className="text-[12px] text-label-2 truncate mt-0.5">{item.name}</div>
                      </div>
                      <span className="text-[11px] font-mono text-label-3 shrink-0">
                        {item.exchange}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Accesos rápidos */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        {QUICK_PICKS.map((sym) => {
          const active = sym === symbol;
          return (
            <button
              key={sym}
              type="button"
              onClick={() => chooseSymbol(sym)}
              className={cn(
                "rounded-md px-2.5 py-1 text-[11.5px] font-mono border transition-colors shrink-0",
                active
                  ? "bg-white/[0.1] border-white/[0.18] text-label"
                  : "bg-surface border-white/[0.07] text-label-3 hover:text-label-2",
              )}
            >
              {sym}
            </button>
          );
        })}
      </div>

      {/* Tarjeta principal de detalle y gráfica */}
      <div className="rounded-xl bg-surface border border-white/[0.08] p-5 space-y-5">
        {chartError && !detail ? (
          <div className="py-10 text-center space-y-2">
            <p className="text-[13.5px] text-sys-red font-medium">{chartError}</p>
            <p className="text-[12px] text-label-3">
              Prueba buscando otro ticker o nombre en la barra superior.
            </p>
          </div>
        ) : !detail ? (
          <div className="py-16 flex items-center justify-center gap-2 text-[13px] text-label-2">
            <LoaderCircle className="w-4 h-4 animate-spin text-accent" />
            <span>Cargando cotización de {symbol}…</span>
          </div>
        ) : (
          <>
            {/* Encabezado del activo */}
            <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[13px] font-semibold text-label">
                    {detail.symbol}
                  </span>
                  <span className="rounded bg-white/[0.07] px-1.5 py-0.5 text-[10.5px] text-label-2">
                    {TYPE_LABELS[detail.quoteType] ?? detail.quoteType}
                  </span>
                  {detail.exchange && (
                    <span className="text-[11px] font-mono text-label-3">{detail.exchange}</span>
                  )}
                  {isFetchingChart && (
                    <LoaderCircle className="w-3.5 h-3.5 animate-spin text-label-3" />
                  )}
                </div>
                <h3 className="text-[17px] font-semibold text-label truncate">{detail.name}</h3>
                <div className="flex flex-wrap items-baseline gap-3 pt-0.5">
                  <span className="text-2xl sm:text-[28px] font-mono tabular-nums font-semibold text-label">
                    {formatNativePrice(detail.price, detail.currency)}
                  </span>
                  {detail.currency !== "EUR" && (
                    <span className="text-[13px] font-mono tabular-nums text-label-3">
                      ≈ {formatEur(detail.priceEur)}
                    </span>
                  )}
                  <span
                    className={cn(
                      "text-[12.5px] font-mono tabular-nums font-medium",
                      detail.dayChangePercent >= 0 ? "text-sys-green" : "text-sys-red",
                    )}
                  >
                    Hoy {formatPct(detail.dayChangePercent, { signed: true })}
                  </span>
                  <span
                    className={cn(
                      "text-[12.5px] font-mono tabular-nums",
                      periodPositive ? "text-sys-green" : "text-sys-red",
                    )}
                  >
                    ({detail.effectiveRange}{" "}
                    {formatPct(detail.periodChangePercent, { signed: true })})
                  </span>
                </div>
                {detail.dailyNavNote && (
                  <p className="text-[11px] text-label-3">
                    Fondo de valoración diaria: mostrando evolución mensual de valor liquidativo.
                  </p>
                )}
              </div>

              {/* Controles de rango y acciones */}
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <div
                  role="tablist"
                  aria-label="Rango temporal"
                  className="inline-flex items-center rounded-lg bg-canvas p-0.5 border border-white/[0.08]"
                >
                  {RANGES.map((r) => {
                    const active = range === r.id;
                    return (
                      <button
                        key={r.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setRange(r.id)}
                        className={cn(
                          "rounded-md px-2 py-1 text-[11.5px] font-mono transition-colors",
                          active
                            ? "bg-elevated-2 text-label"
                            : "text-label-3 hover:text-label-2",
                        )}
                      >
                        {r.label}
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={() => setManualRefresh((n) => n + 1)}
                  title="Refrescar gráfica"
                  className="rounded-lg bg-canvas hover:bg-elevated border border-white/[0.08] p-1.5 text-label-2 hover:text-label transition-colors"
                >
                  <RefreshCw className={cn("w-3.5 h-3.5", isFetchingChart && "animate-spin")} />
                </button>

                <button
                  type="button"
                  onClick={() =>
                    onAddToPortfolio({ ticker: detail.symbol, name: detail.name })
                  }
                  className="inline-flex items-center gap-1 rounded-lg bg-canvas hover:bg-elevated border border-white/[0.08] px-2.5 py-1.5 text-[12px] font-medium text-label-2 hover:text-label transition-colors"
                >
                  <Plus className="w-3.5 h-3.5 text-accent" />
                  <span>A cartera</span>
                </button>

                <button
                  type="button"
                  onClick={toggleChartCollapsed}
                  aria-expanded={!chartCollapsed}
                  title={chartCollapsed ? "Expandir gráfica" : "Encoger gráfica"}
                  className="inline-flex items-center gap-1 rounded-lg bg-canvas hover:bg-elevated border border-white/[0.08] px-2.5 py-1.5 text-[12px] font-medium text-label-2 hover:text-label transition-colors"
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

                {analyzing ? (
                  <button
                    type="button"
                    onClick={() => abortRef.current?.abort()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-sys-red/15 border border-sys-red/25 px-3 py-1.5 text-[12px] font-medium text-sys-red"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    <span>Detener</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleAnalyzeAsset()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-accent hover:bg-accent-hover px-3 py-1.5 text-[12px] font-medium text-white transition-colors"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>Analizar activo</span>
                  </button>
                )}
              </div>
            </div>

            {/* Gráfica Recharts */}
            {!chartCollapsed && (
              <div className="h-64 w-full min-w-0">
                {points.length < 2 ? (
                  <div className="h-full flex items-center justify-center text-[12.5px] text-label-3">
                    Sin suficientes datos históricos para el rango seleccionado.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                    <AreaChart data={points} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                      <defs>
                        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={strokeColor} stopOpacity={0.28} />
                          <stop offset="100%" stopColor={strokeColor} stopOpacity={0.0} />
                        </linearGradient>
                      </defs>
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
                        width={62}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={(v: number) => v.toFixed(v >= 100 ? 0 : 2)}
                        tick={{ fill: "rgba(235,235,245,0.45)", fontSize: 11 }}
                      />
                      <Tooltip
                        formatter={(val) => [
                          formatNativePrice(
                            typeof val === "number" ? val : Number(val),
                            detail.currency,
                          ),
                          detail.symbol,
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
                      <Area
                        type="monotone"
                        dataKey="price"
                        stroke={strokeColor}
                        strokeWidth={1.8}
                        fill={`url(#${gradId})`}
                        isAnimationActive={false}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                )}
              </div>
            )}

            {/* Métricas clave del activo */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-white/[0.06] text-[12px]">
              <div>
                <div className="text-label-3">Rango periodo ({detail.effectiveRange})</div>
                <div className="font-mono tabular-nums text-label mt-0.5">
                  {stats.low !== null && stats.high !== null
                    ? `${formatNativePrice(stats.low, detail.currency)} – ${formatNativePrice(stats.high, detail.currency)}`
                    : "—"}
                </div>
              </div>

              <div>
                <div className="text-label-3">Drawdown periodo</div>
                <div className="font-mono tabular-nums text-label mt-0.5">
                  {stats.maxDrawdownPct !== null ? formatPct(stats.maxDrawdownPct) : "—"}
                </div>
              </div>

              <div>
                <div className="text-label-3">Rango 52 semanas</div>
                <div className="font-mono tabular-nums text-label mt-0.5">
                  {detail.fiftyTwoWeekLow !== null && detail.fiftyTwoWeekHigh !== null
                    ? `${formatNativePrice(detail.fiftyTwoWeekLow, detail.currency)} – ${formatNativePrice(detail.fiftyTwoWeekHigh, detail.currency)}`
                    : "—"}
                </div>
                {range52Pos !== null && (
                  <div className="mt-1.5 h-1 w-full rounded-full bg-white/[0.08] relative">
                    <div
                      className="absolute top-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-label"
                      style={{ left: `calc(${range52Pos}% - 4px)` }}
                    />
                  </div>
                )}
              </div>

              <div>
                <div className="text-label-3">Volumen / Divisa</div>
                <div className="font-mono tabular-nums text-label mt-0.5">
                  {detail.volume !== null
                    ? `${detail.volume.toLocaleString("es-ES")} · ${detail.currency}`
                    : detail.currency}
                </div>
              </div>
            </div>

            {/* Bloque de informe IA del activo */}
            {analysis && (
              <div className="rounded-lg bg-canvas border border-white/[0.08] p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.06]">
                  <span className="text-[11px] font-mono uppercase tracking-[0.12em] text-label-3">
                    Informe de activo · {analysis.symbol}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      abortRef.current?.abort();
                      setAnalysis(null);
                    }}
                    className="p-1 rounded-md text-label-3 hover:text-label hover:bg-white/[0.06]"
                    aria-label="Cerrar informe"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                {analysis.error ? (
                  <p className="text-[13px] text-sys-red">{analysis.content}</p>
                ) : (
                  <>
                    {analysis.content ? (
                      <MarkdownRenderer content={analysis.content} compact />
                    ) : !analysis.statusLabel ? (
                      <div className="flex items-center gap-2 text-[12.5px] text-label-2">
                        <LoaderCircle className="w-3.5 h-3.5 animate-spin text-accent" />
                        <span>Generando análisis de {analysis.symbol}…</span>
                      </div>
                    ) : null}
                    <AIMessageExtras
                      statusLabel={analysis.statusLabel}
                      isStreaming={analyzing}
                      sources={analysis.sources}
                    />
                  </>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

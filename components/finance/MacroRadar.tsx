"use client";

import { AlertCircle, RefreshCw } from "lucide-react";
import { formatNativePrice, formatPct, MACRO_RADAR_ITEMS } from "@/lib/finance-catalog";
import type { QuotesResponse } from "@/lib/types";
import { cn } from "@/lib/utils";

interface MacroRadarProps {
  quotesData: QuotesResponse | null;
  loading: boolean;
  selectedSymbol?: string;
  onSelectSymbol?: (symbol: string) => void;
  onRefresh: () => void;
}

function Sparkline({ points, positive }: { points: number[]; positive: boolean }) {
  if (points.length < 2) {
    return <div className="h-7 w-16" />;
  }
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const w = 68;
  const h = 26;
  const coords = points
    .map((v, i) => {
      const x = (i / (points.length - 1)) * w;
      const y = h - 3 - ((v - min) / span) * (h - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-[68px] h-[26px] shrink-0 overflow-visible" aria-hidden="true">
      <polyline
        fill="none"
        stroke={positive ? "#30D158" : "#FF453A"}
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={coords}
      />
    </svg>
  );
}

export function MacroRadar({
  quotesData,
  loading,
  selectedSymbol,
  onSelectSymbol,
  onRefresh,
}: MacroRadarProps) {
  const quotes = quotesData?.quotes ?? {};
  const updatedTime = quotesData?.updatedAt
    ? new Date(quotesData.updatedAt).toLocaleTimeString("es-ES", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
    : null;

  return (
    <section className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 className="text-[11px] font-mono uppercase tracking-[0.12em] text-label-3">
            Radar macro · España y Global
          </h2>
          {updatedTime && !quotesData?.fallbackUsed && (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-label-3">
              <span className="w-1.5 h-1.5 rounded-full bg-sys-green" />
              <span>En vivo · {updatedTime}</span>
            </span>
          )}
          {quotesData?.fallbackUsed && (
            <span
              title={quotesData.warning}
              className="inline-flex items-center gap-1 rounded-md bg-surface border border-white/[0.08] px-2 py-0.5 text-[11px] text-label-3"
            >
              <AlertCircle className="w-3 h-3" />
              <span>Referencia sin conexión</span>
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg bg-surface hover:bg-elevated border border-white/[0.08] px-2.5 py-1 text-[11.5px] font-medium text-label-2 hover:text-label disabled:opacity-50 transition-colors"
        >
          <RefreshCw className={cn("w-3 h-3", loading && "animate-spin")} />
          <span>{loading ? "Actualizando…" : "Actualizar"}</span>
        </button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 gap-2.5">
        {MACRO_RADAR_ITEMS.map((item) => {
          const q = quotes[item.symbol];
          const pct = q?.changePercent ?? 0;
          const positive = pct >= 0;
          const selected = selectedSymbol === item.symbol;

          return (
            <button
              key={item.symbol}
              type="button"
              onClick={() => onSelectSymbol?.(item.symbol)}
              className={cn(
                "rounded-xl bg-surface border p-3 flex flex-col justify-between gap-2.5 min-w-0 text-left transition-colors",
                selected
                  ? "border-white/[0.22] bg-elevated/80"
                  : "border-white/[0.07] hover:border-white/[0.15]",
              )}
            >
              <div className="flex items-start justify-between gap-1.5 w-full">
                <div className="min-w-0">
                  <div className="text-[12.5px] font-medium text-label truncate">{item.label}</div>
                  <div className="text-[10.5px] text-label-3 truncate">{item.region}</div>
                </div>
                <span className="text-[10px] font-mono text-label-3 shrink-0">{item.symbol}</span>
              </div>

              <div className="flex items-end justify-between gap-2 w-full">
                <div className="min-w-0">
                  <div className="text-[13.5px] font-mono tabular-nums font-semibold text-label truncate">
                    {q ? formatNativePrice(q.price, q.currency, item.isFx) : "—"}
                  </div>
                  <div
                    className={cn(
                      "text-[11px] font-mono tabular-nums font-medium mt-0.5",
                      !q ? "text-label-3" : positive ? "text-sys-green" : "text-sys-red",
                    )}
                  >
                    {q ? formatPct(pct, { signed: true }) : "—"}
                  </div>
                </div>
                <Sparkline points={q?.sparkline ?? []} positive={positive} />
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}

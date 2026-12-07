"use client";

import { Pencil, Plus, Trash2 } from "lucide-react";
import { ASSET_CATEGORY_MAP, formatNativePrice, formatPct } from "@/lib/finance-catalog";
import type { MarketQuote, PortfolioPosition } from "@/lib/types";
import { cn } from "@/lib/utils";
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

export function PortfolioSection({
  positions,
  quotes,
  privacy,
  onInspectSymbol,
  onAdd,
  onEdit,
  onDelete,
}: PortfolioSectionProps) {
  const enriched = positions.map((pos) => {
    const q = quotes[pos.ticker];
    const unitPriceEur = q?.priceEur ?? pos.avgBuyPriceEur;
    const currentValue = pos.shares * unitPriceEur;
    const costBasis = pos.shares * pos.avgBuyPriceEur;
    const pnl = currentValue - costBasis;
    const pnlPct = costBasis > 0 ? (pnl / costBasis) * 100 : 0;
    const dayPct = q?.changePercent ?? 0;

    return { pos, q, unitPriceEur, currentValue, costBasis, pnl, pnlPct, dayPct };
  });

  const totalValue = enriched.reduce((sum, r) => sum + r.currentValue, 0);
  const totalCost = enriched.reduce((sum, r) => sum + r.costBasis, 0);

  const totalPnl = totalValue - totalCost;
  const totalPnlPct = totalCost > 0 ? (totalPnl / totalCost) * 100 : 0;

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

"use client";

import { useMemo, useState } from "react";
import { CalendarClock, CheckCircle2, LoaderCircle, Repeat } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { formatEur } from "@/lib/finance-catalog";
import {
  computeDefaultAllocations,
  type DcaExecutionItem,
  type DcaExecutionRecord,
  type DcaPlan,
} from "@/lib/portfolio-dca";
import type { Account, MarketQuote, PortfolioPosition } from "@/lib/types";
import { cn, getLocalDateKey, uid } from "@/lib/utils";
import { Money } from "./PrivacyValue";

export interface DcaBuyPayload {
  updates: { positionId: string; shares: number; avgBuyPriceEur: number }[];
  totalEur: number;
  accountId: string | null;
  recordTransaction: boolean;
  note: string;
}

interface DcaModalProps {
  open: boolean;
  positions: PortfolioPosition[];
  quotes: Record<string, MarketQuote>;
  accounts: Account[];
  plan: DcaPlan;
  privacy: boolean;
  onClose: () => void;
  onSavePlan: (next: DcaPlan) => void;
  onExecuteBuy: (payload: DcaBuyPayload) => Promise<void>;
}

function resolveInitialAllocations(
  plan: DcaPlan,
  positions: PortfolioPosition[],
  quotes: Record<string, MarketQuote>,
): Record<string, number> {
  const hasSaved = positions.some((p) => (plan.allocations[p.id] ?? 0) > 0);
  if (hasSaved) {
    const out: Record<string, number> = {};
    for (const p of positions) {
      out[p.id] = plan.allocations[p.id] ?? 0;
    }
    return out;
  }
  return computeDefaultAllocations(positions, quotes);
}

function DcaModalForm({
  positions,
  quotes,
  accounts,
  plan,
  privacy,
  onClose,
  onSavePlan,
  onExecuteBuy,
}: Omit<DcaModalProps, "open">) {
  const [startDate, setStartDate] = useState(plan.startDate);
  const [monthlyAmount, setMonthlyAmount] = useState(String(plan.monthlyAmountEur));
  const [dayOfMonth, setDayOfMonth] = useState(String(plan.dayOfMonth));
  const [autoRemind, setAutoRemind] = useState(plan.autoRemind);
  const [allocations, setAllocations] = useState<Record<string, number>>(() =>
    resolveInitialAllocations(plan, positions, quotes),
  );
  const [accountId, setAccountId] = useState<string>(() =>
    plan.accountId && accounts.some((a) => a.id === plan.accountId)
      ? plan.accountId
      : (accounts[0]?.id ?? ""),
  );
  const [recordTransaction, setRecordTransaction] = useState(plan.recordTransaction);
  const [executing, setExecuting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const amountNum = Number(monthlyAmount.replace(",", ".")) || 0;
  const dayNum = Math.max(1, Math.min(28, Math.round(Number(dayOfMonth) || 1)));

  const totalPct = useMemo(
    () => positions.reduce((sum, p) => sum + (allocations[p.id] ?? 0), 0),
    [positions, allocations],
  );
  const pctValid = Math.abs(totalPct - 100) <= 0.5;
  const canExecute = positions.length > 0 && amountNum > 0 && pctValid && !executing;

  const previewRows = useMemo(() => {
    return positions.map((pos) => {
      const pct = allocations[pos.id] ?? 0;
      const amountEur = (amountNum * pct) / 100;
      const unitPriceEur = quotes[pos.ticker]?.priceEur ?? pos.avgBuyPriceEur;
      const sharesAdded = unitPriceEur > 0 ? amountEur / unitPriceEur : 0;
      const newShares = pos.shares + sharesAdded;
      const newAvgPrice =
        newShares > 0
          ? (pos.shares * pos.avgBuyPriceEur + amountEur) / newShares
          : pos.avgBuyPriceEur;

      return {
        pos,
        pct,
        amountEur,
        unitPriceEur,
        sharesAdded,
        newShares,
        newAvgPrice,
      };
    });
  }, [positions, allocations, amountNum, quotes]);

  function buildPlanSnapshot(extra?: Partial<DcaPlan>): DcaPlan {
    return {
      startDate: /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? startDate : plan.startDate,
      monthlyAmountEur: amountNum > 0 ? amountNum : plan.monthlyAmountEur,
      dayOfMonth: dayNum,
      autoRemind,
      allocations,
      accountId,
      recordTransaction,
      lastExecutedMonth: plan.lastExecutedMonth,
      history: plan.history,
      ...extra,
    };
  }

  function applyEqualSplit() {
    if (positions.length === 0) return;
    const base = Math.floor((100 / positions.length) * 10) / 10;
    const next: Record<string, number> = {};
    let acc = 0;
    positions.forEach((p, idx) => {
      if (idx === positions.length - 1) {
        next[p.id] = Number(Math.max(0, 100 - acc).toFixed(1));
      } else {
        next[p.id] = base;
        acc += base;
      }
    });
    setAllocations(next);
  }

  function applyCurrentWeights() {
    setAllocations(computeDefaultAllocations(positions, quotes));
  }

  function handleSaveOnly() {
    if (amountNum <= 0) {
      setErrorMsg("El importe mensual debe ser mayor que 0 €.");
      return;
    }
    onSavePlan(buildPlanSnapshot());
    onClose();
  }

  async function handleRunBuy() {
    if (!canExecute) return;
    const validRows = previewRows.filter((r) => r.pct > 0 && r.amountEur > 0 && r.unitPriceEur > 0);
    if (validRows.length === 0) {
      setErrorMsg("Necesitas al menos una posición con porcentaje > 0% y cotización válida.");
      return;
    }

    setExecuting(true);
    setErrorMsg(null);

    try {
      const todayKey = getLocalDateKey();
      const monthKey = todayKey.slice(0, 7);
      const updates = validRows.map((r) => ({
        positionId: r.pos.id,
        shares: Number(r.newShares.toFixed(6)),
        avgBuyPriceEur: Number(r.newAvgPrice.toFixed(4)),
      }));
      const tickersSummary = validRows.map((r) => r.pos.ticker).join(", ");

      await onExecuteBuy({
        updates,
        totalEur: Number(amountNum.toFixed(2)),
        accountId: recordTransaction && accountId ? accountId : null,
        recordTransaction,
        note: `DCA mensual (${tickersSummary})`,
      });

      const items: DcaExecutionItem[] = validRows.map((r) => ({
        positionId: r.pos.id,
        ticker: r.pos.ticker,
        amountEur: Number(r.amountEur.toFixed(2)),
        priceEur: Number(r.unitPriceEur.toFixed(4)),
        sharesAdded: Number(r.sharesAdded.toFixed(6)),
      }));

      const record: DcaExecutionRecord = {
        id: uid(),
        month: monthKey,
        date: todayKey,
        totalEur: Number(amountNum.toFixed(2)),
        items,
      };

      onSavePlan(
        buildPlanSnapshot({
          lastExecutedMonth: monthKey,
          history: [record, ...plan.history].slice(0, 24),
        }),
      );
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "No se pudo ejecutar la compra periódica.");
    } finally {
      setExecuting(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Parámetros del plan DCA */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <label className="block space-y-1">
          <span className="text-[11.5px] font-medium text-label-2">Fecha de inicio</span>
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-1.5 text-[13px] font-mono text-label focus:outline-none focus:border-accent"
          />
        </label>

        <label className="block space-y-1">
          <span className="text-[11.5px] font-medium text-label-2">Aportación mensual (€)</span>
          <input
            type="number"
            min="1"
            step="any"
            value={monthlyAmount}
            onChange={(e) => setMonthlyAmount(e.target.value)}
            className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-1.5 text-[13px] font-mono text-label focus:outline-none focus:border-accent"
          />
        </label>

        <label className="block space-y-1">
          <span className="text-[11.5px] font-medium text-label-2">Día del mes (1–28)</span>
          <input
            type="number"
            min="1"
            max="28"
            value={dayOfMonth}
            onChange={(e) => setDayOfMonth(e.target.value)}
            className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-1.5 text-[13px] font-mono text-label focus:outline-none focus:border-accent"
          />
        </label>
      </div>

      <label className="inline-flex items-center gap-2 text-[12px] text-label-2 cursor-pointer select-none">
        <input
          type="checkbox"
          checked={autoRemind}
          onChange={(e) => setAutoRemind(e.target.checked)}
          className="accent-accent rounded"
        />
        <span>Avisarme automáticamente cada mes en la cartera cuando toque comprar</span>
      </label>

      {/* Reparto porcentual y vista previa de orden */}
      <div className="space-y-2 pt-2 border-t border-white/[0.07]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-mono uppercase tracking-[0.1em] text-label-3">
              Reparto de la compra
            </span>
            <span
              className={cn(
                "text-[11.5px] font-mono tabular-nums",
                pctValid ? "text-sys-green" : "text-sys-orange",
              )}
            >
              ({totalPct.toFixed(1)}%)
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={applyCurrentWeights}
              className="rounded-md bg-surface hover:bg-elevated border border-white/[0.08] px-2 py-1 text-[11px] text-label-2 hover:text-label transition-colors"
            >
              Pesos actuales
            </button>
            <button
              type="button"
              onClick={applyEqualSplit}
              className="rounded-md bg-surface hover:bg-elevated border border-white/[0.08] px-2 py-1 text-[11px] text-label-2 hover:text-label transition-colors"
            >
              Partes iguales
            </button>
          </div>
        </div>

        <div className="rounded-xl bg-surface border border-white/[0.08] divide-y divide-white/[0.05] overflow-hidden">
          {previewRows.map((row) => (
            <div
              key={row.pos.id}
              className="px-3 py-2.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 text-[12.5px]"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-mono font-semibold text-label">{row.pos.ticker}</span>
                  <span className="text-[11px] text-label-3 truncate">{row.pos.name}</span>
                </div>
                <div className="text-[11px] font-mono text-label-3 mt-0.5">
                  Cotiz.: {formatEur(row.unitPriceEur)} · +
                  {row.sharesAdded.toLocaleString("es-ES", { maximumFractionDigits: 4 })} part. ·
                  Nuevo P.M.: {formatEur(row.newAvgPrice)}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <span className="text-[12px] font-mono text-label-2 w-20 text-right">
                  <Money value={row.amountEur} hidden={privacy} />
                </span>
                <div className="relative w-20">
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.5"
                    value={allocations[row.pos.id] ?? 0}
                    onChange={(e) => {
                      const val = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                      setAllocations((prev) => ({ ...prev, [row.pos.id]: val }));
                    }}
                    aria-label={`Porcentaje para ${row.pos.ticker}`}
                    className="w-full rounded-md bg-canvas border border-white/[0.09] pl-2 pr-5 py-1 text-right text-[12px] font-mono text-label focus:outline-none focus:border-accent"
                  />
                  <span className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[11px] text-label-3 pointer-events-none">
                    %
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Cuenta origen y registro en movimientos */}
      {accounts.length > 0 && (
        <div className="rounded-xl bg-surface border border-white/[0.07] p-3 space-y-2">
          <label className="inline-flex items-center gap-2 text-[12px] text-label-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={recordTransaction}
              onChange={(e) => setRecordTransaction(e.target.checked)}
              className="accent-accent rounded"
            />
            <span>Registrar movimiento de &ldquo;Inversión&rdquo; y descontar del saldo</span>
          </label>

          {recordTransaction && (
            <select
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              aria-label="Cuenta origen"
              className="w-full rounded-lg bg-canvas border border-white/[0.08] px-3 py-1.5 text-[12.5px] text-label focus:outline-none focus:border-accent"
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id} className="bg-elevated text-label">
                  {a.name} ({privacy ? "•••• €" : formatEur(a.balance)})
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      {errorMsg && <p className="text-[12px] text-sys-red">{errorMsg}</p>}

      {/* Acciones */}
      <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-white/[0.06]">
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg px-3.5 py-2 text-[12.5px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06]"
        >
          Cancelar
        </button>
        <button
          type="button"
          disabled={executing}
          onClick={handleSaveOnly}
          className="rounded-lg bg-surface hover:bg-elevated border border-white/[0.09] px-3.5 py-2 text-[12.5px] font-medium text-label transition-colors"
        >
          Guardar plan
        </button>
        <button
          type="button"
          disabled={!canExecute}
          onClick={() => void handleRunBuy()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-45 px-4 py-2 text-[12.5px] font-semibold text-white transition-colors"
        >
          {executing ? (
            <LoaderCircle className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Repeat className="w-3.5 h-3.5" />
          )}
          <span>
            {executing
              ? "Ejecutando…"
              : `Ejecutar compra de ${privacy ? "••• €" : formatEur(amountNum)}`}
          </span>
        </button>
      </div>

      {/* Últimas aportaciones ejecutadas */}
      {plan.history.length > 0 && (
        <div className="pt-2 border-t border-white/[0.06] space-y-1.5">
          <div className="inline-flex items-center gap-1.5 text-[10.5px] font-mono uppercase tracking-[0.1em] text-label-3">
            <CalendarClock className="w-3 h-3" />
            <span>Últimas compras periódicas</span>
          </div>
          <div className="space-y-1">
            {plan.history.slice(0, 3).map((rec) => (
              <div
                key={rec.id}
                className="flex items-center justify-between gap-2 text-[11.5px] text-label-2"
              >
                <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                  <CheckCircle2 className="w-3 h-3 text-sys-green shrink-0" />
                  <span className="font-mono text-label-3">{rec.date}</span>
                  <span className="truncate">
                    {rec.items.map((i) => i.ticker).join(", ")}
                  </span>
                </span>
                <span className="font-mono text-label shrink-0">
                  <Money value={rec.totalEur} hidden={privacy} />
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function DcaModal(props: DcaModalProps) {
  return (
    <Modal
      open={props.open}
      onClose={props.onClose}
      title="Compra periódica automatizada (DCA)"
      subtitle="Reparte tu aportación mensual entre tus posiciones, actualiza participaciones y precio medio en 1 clic."
      maxWidthClass="max-w-xl"
    >
      {props.open && (
        <DcaModalForm
          positions={props.positions}
          quotes={props.quotes}
          accounts={props.accounts}
          plan={props.plan}
          privacy={props.privacy}
          onClose={props.onClose}
          onSavePlan={props.onSavePlan}
          onExecuteBuy={props.onExecuteBuy}
        />
      )}
    </Modal>
  );
}

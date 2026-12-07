"use client";

import { useState } from "react";
import { Check, ChevronDown, ChevronUp, Pencil, Plus, Trash2, Wallet, X } from "lucide-react";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { Modal } from "@/components/ui/Modal";
import {
  ACCOUNT_TYPE_LABELS,
  ASSET_CATEGORIES,
  formatEur,
  formatPct,
  LIQUIDITY_COLOR,
} from "@/lib/finance-catalog";
import type { Account, AccountInput, AccountType, MarketQuote, PortfolioPosition } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useChartCollapsed } from "./chart-collapse";
import { Money } from "./PrivacyValue";

interface NetWorthHeaderProps {
  accounts: Account[];
  positions: PortfolioPosition[];
  quotes: Record<string, MarketQuote>;
  privacy: boolean;
  onCreateAccount: (input: AccountInput) => Promise<void>;
  onUpdateAccount: (id: string, patch: Partial<AccountInput>) => Promise<void>;
  onDeleteAccount: (account: Account) => void;
}

function AccountForm({
  onClose,
  onSave,
}: {
  onClose: () => void;
  onSave: (input: AccountInput) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [type, setType] = useState<AccountType>("checking");
  const [balance, setBalance] = useState("0");
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || saving) return;
    setSaving(true);
    try {
      await onSave({
        name: name.trim(),
        type,
        balance: Number(balance.replace(",", ".")) || 0,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <label className="block space-y-1.5">
        <span className="text-[12px] font-medium text-label-2">Nombre de la cuenta</span>
        <input
          type="text"
          required
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Ej. Trade Republic, Cuenta Nómina, Efectivo…"
          className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-2 text-[13.5px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent"
        />
      </label>

      <div className="grid grid-cols-2 gap-3">
        <label className="block space-y-1.5">
          <span className="text-[12px] font-medium text-label-2">Tipo</span>
          <select
            value={type}
            onChange={(e) => setType(e.target.value as AccountType)}
            className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-2 text-[13.5px] text-label focus:outline-none focus:border-accent"
          >
            {Object.entries(ACCOUNT_TYPE_LABELS).map(([k, label]) => (
              <option key={k} value={k} className="bg-elevated text-label">
                {label}
              </option>
            ))}
          </select>
        </label>

        <label className="block space-y-1.5">
          <span className="text-[12px] font-medium text-label-2">Saldo actual (€)</span>
          <input
            type="number"
            step="any"
            required
            value={balance}
            onChange={(e) => setBalance(e.target.value)}
            className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-2 text-[13.5px] font-mono text-label focus:outline-none focus:border-accent"
          />
        </label>
      </div>

      <div className="flex justify-end gap-2 pt-2">
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg px-3.5 py-1.5 text-[13px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06]"
        >
          Cancelar
        </button>
        <button
          type="submit"
          disabled={!name.trim() || saving}
          className="rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-50 px-3.5 py-1.5 text-[13px] font-medium text-white transition-colors"
        >
          {saving ? "Guardando…" : "Añadir cuenta"}
        </button>
      </div>
    </form>
  );
}

export function NetWorthHeader({
  accounts,
  positions,
  quotes,
  privacy,
  onCreateAccount,
  onUpdateAccount,
  onDeleteAccount,
}: NetWorthHeaderProps) {
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftBalance, setDraftBalance] = useState("");
  const [chartCollapsed, toggleChartCollapsed] = useChartCollapsed("networth");

  const liquidityTotal = accounts.reduce((sum, a) => sum + a.balance, 0);

  let portfolioCurrent = 0;
  let portfolioCost = 0;
  let portfolioPrevClose = 0;

  const categoryTotals: Record<string, number> = {};
  for (const cat of ASSET_CATEGORIES) categoryTotals[cat.id] = 0;

  for (const pos of positions) {
    const q = quotes[pos.ticker];
    const priceEur = q?.priceEur ?? pos.avgBuyPriceEur;
    const prevEur = q?.prevCloseEur ?? priceEur;
    const val = pos.shares * priceEur;
    portfolioCurrent += val;
    portfolioPrevClose += pos.shares * prevEur;
    portfolioCost += pos.shares * pos.avgBuyPriceEur;
    categoryTotals[pos.category] = (categoryTotals[pos.category] ?? 0) + val;
  }

  const netWorth = liquidityTotal + portfolioCurrent;
  const totalPnl = portfolioCurrent - portfolioCost;
  const totalPnlPct = portfolioCost > 0 ? (totalPnl / portfolioCost) * 100 : 0;
  const dayDelta = portfolioCurrent - portfolioPrevClose;
  const dayDeltaPct = portfolioPrevClose > 0 ? (dayDelta / portfolioPrevClose) * 100 : 0;

  const slices = [
    ...(liquidityTotal > 0
      ? [{ key: "liquidity", name: "Liquidez", value: liquidityTotal, color: LIQUIDITY_COLOR }]
      : []),
    ...ASSET_CATEGORIES.filter((c) => (categoryTotals[c.id] ?? 0) > 0).map((c) => ({
      key: c.id,
      name: c.label,
      value: categoryTotals[c.id],
      color: c.color,
    })),
  ];

  async function commitInlineBalance(account: Account) {
    const parsed = Number(draftBalance.replace(",", "."));
    setEditingId(null);
    if (!Number.isFinite(parsed) || parsed === account.balance) return;
    await onUpdateAccount(account.id, { balance: parsed });
  }

  return (
    <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Tarjeta principal estilo Apple Wallet + Cuentas */}
      <div className="lg:col-span-7 rounded-xl bg-surface border border-white/[0.08] p-5 flex flex-col justify-between gap-5">
        <div className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-[0.12em] text-label-3">
                <Wallet className="w-3.5 h-3.5 text-label-3" />
                <span>Patrimonio total</span>
              </div>
              <div className="text-3xl sm:text-[34px] font-semibold tracking-tight text-label">
                <Money value={netWorth} hidden={privacy} />
              </div>
            </div>

            {positions.length > 0 && (
              <div className="text-right space-y-0.5">
                <div className="text-[11px] text-label-3">Cartera hoy</div>
                <div
                  className={cn(
                    "text-[13px] font-mono tabular-nums font-medium",
                    dayDelta >= 0 ? "text-sys-green" : "text-sys-red",
                  )}
                >
                  <Money value={dayDelta} hidden={privacy} signed />{" "}
                  <span>({formatPct(dayDeltaPct, { signed: true })})</span>
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3 pt-3 border-t border-white/[0.06]">
            <div>
              <div className="text-[11.5px] text-label-3">Liquidez en cuentas</div>
              <div className="text-[16px] font-semibold text-label mt-0.5">
                <Money value={liquidityTotal} hidden={privacy} />
              </div>
            </div>
            <div>
              <div className="text-[11.5px] text-label-3">Cartera de inversión</div>
              <div className="flex flex-wrap items-baseline gap-2 mt-0.5">
                <span className="text-[16px] font-semibold text-label">
                  <Money value={portfolioCurrent} hidden={privacy} />
                </span>
                {portfolioCost > 0 && (
                  <span
                    className={cn(
                      "text-[11.5px] font-mono tabular-nums",
                      totalPnl >= 0 ? "text-sys-green" : "text-sys-red",
                    )}
                  >
                    {formatPct(totalPnlPct, { signed: true })}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Lista de cuentas / liquidez con edición rápida */}
        <div className="pt-3 border-t border-white/[0.06] space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-mono uppercase tracking-[0.12em] text-label-3">
              Cuentas y liquidez
            </span>
            <button
              type="button"
              onClick={() => setAccountModalOpen(true)}
              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11.5px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06] transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Cuenta</span>
            </button>
          </div>

          {accounts.length === 0 ? (
            <p className="text-[12.5px] text-label-3 py-2">
              Sin cuentas registradas. Añade tu cuenta bancaria o efectivo.
            </p>
          ) : (
            <div className="divide-y divide-white/[0.05]">
              {accounts.map((acc) => {
                const isEditing = editingId === acc.id;
                return (
                  <div key={acc.id} className="group py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-label truncate">{acc.name}</div>
                      <div className="text-[11px] text-label-3">
                        {ACCOUNT_TYPE_LABELS[acc.type]}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {isEditing ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void commitInlineBalance(acc);
                          }}
                          className="flex items-center gap-1"
                        >
                          <input
                            type="number"
                            step="any"
                            autoFocus
                            value={draftBalance}
                            onChange={(e) => setDraftBalance(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Escape") setEditingId(null);
                            }}
                            className="w-28 rounded-md bg-canvas border border-accent px-2 py-1 text-right text-[12.5px] font-mono text-label focus:outline-none"
                          />
                          <button
                            type="submit"
                            className="p-1 rounded-md text-sys-green hover:bg-white/[0.07]"
                            aria-label="Guardar saldo"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="p-1 rounded-md text-label-3 hover:text-label hover:bg-white/[0.07]"
                            aria-label="Cancelar"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </form>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(acc.id);
                              setDraftBalance(String(acc.balance));
                            }}
                            title="Pulsa para editar saldo"
                            className="rounded-md px-2 py-1 text-[13px] text-label hover:bg-white/[0.06] transition-colors inline-flex items-center gap-1.5"
                          >
                            <Money value={acc.balance} hidden={privacy} />
                            <Pencil className="w-3 h-3 text-label-3 opacity-0 group-hover:opacity-100 transition-opacity" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteAccount(acc)}
                            title="Eliminar cuenta"
                            aria-label={`Eliminar ${acc.name}`}
                            className="p-1 rounded-md text-label-3 hover:text-sys-red hover:bg-sys-red/15 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Gráfico Recharts de distribución del patrimonio */}
      <div className="lg:col-span-5 rounded-xl bg-surface border border-white/[0.08] p-5 flex flex-col justify-between gap-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[11px] font-mono uppercase tracking-[0.12em] text-label-3">
            Distribución patrimonial
          </h2>
          <div className="flex items-center gap-2">
            <span className="text-[11.5px] font-mono text-label-3">EUR</span>
            <button
              type="button"
              onClick={toggleChartCollapsed}
              aria-expanded={!chartCollapsed}
              title={chartCollapsed ? "Expandir gráfico" : "Encoger gráfico"}
              className="inline-flex items-center gap-1 rounded-md bg-canvas hover:bg-elevated border border-white/[0.08] px-2 py-0.5 text-[11px] font-medium text-label-2 hover:text-label transition-colors"
            >
              {chartCollapsed ? (
                <>
                  <ChevronDown className="w-3 h-3" />
                  <span>Expandir</span>
                </>
              ) : (
                <>
                  <ChevronUp className="w-3 h-3" />
                  <span>Encoger</span>
                </>
              )}
            </button>
          </div>
        </div>

        {slices.length === 0 ? (
          <div className="flex-1 flex items-center justify-center py-10 text-[12.5px] text-label-3">
            Sin datos patrimoniales para graficar.
          </div>
        ) : chartCollapsed ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 py-1">
            {slices.map((s) => {
              const pct = netWorth > 0 ? (s.value / netWorth) * 100 : 0;
              return (
                <div key={s.key} className="inline-flex items-center gap-1.5 text-[12px]">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: s.color }}
                  />
                  <span className="text-label-2">{s.name}</span>
                  <span className="font-mono tabular-nums text-label">{formatPct(pct)}</span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 gap-4 items-center">
            <div className="h-44 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <PieChart>
                  <Pie
                    data={slices}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={48}
                    outerRadius={72}
                    paddingAngle={2}
                    stroke="none"
                    isAnimationActive={false}
                  >
                    {slices.map((s) => (
                      <Cell key={s.key} fill={s.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(val) =>
                      privacy ? "•••• €" : formatEur(typeof val === "number" ? val : Number(val))
                    }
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

            <div className="space-y-2">
              {slices.map((s) => {
                const pct = netWorth > 0 ? (s.value / netWorth) * 100 : 0;
                return (
                  <div key={s.key} className="flex items-center justify-between gap-2 text-[12px]">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: s.color }}
                      />
                      <span className="text-label-2 truncate">{s.name}</span>
                    </div>
                    <div className="text-right font-mono tabular-nums shrink-0">
                      <span className="text-label">{formatPct(pct)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <Modal
        open={accountModalOpen}
        onClose={() => setAccountModalOpen(false)}
        title="Nueva cuenta de liquidez"
        subtitle="Cuentas bancarias, remuneradas o efectivo en euros."
        maxWidthClass="max-w-sm"
      >
        {accountModalOpen && (
          <AccountForm
            onClose={() => setAccountModalOpen(false)}
            onSave={onCreateAccount}
          />
        )}
      </Modal>
    </section>
  );
}

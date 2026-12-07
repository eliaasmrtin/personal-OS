"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, Download, Pencil, Plus, Trash2 } from "lucide-react";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Modal } from "@/components/ui/Modal";
import {
  formatEur,
  formatPct,
  TRANSACTION_CATEGORIES,
} from "@/lib/finance-catalog";
import type {
  Account,
  Transaction,
  TransactionCategory,
  TransactionInput,
  TransactionType,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { useChartCollapsed } from "./chart-collapse";
import { Money } from "./PrivacyValue";

interface CashflowSectionProps {
  accounts: Account[];
  transactions: Transaction[];
  privacy: boolean;
  onExportCsv: (filteredTxs: Transaction[], filterLabel: string) => void;
  onCreate: (input: TransactionInput, updateBalance: boolean) => Promise<void>;
  onUpdate: (id: string, patch: Partial<TransactionInput>) => Promise<void>;
  onDelete: (tx: Transaction) => void;
}

function todayStr(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function currentMonthStr(): string {
  return todayStr().slice(0, 7);
}

function EditTransactionForm({
  tx,
  accounts,
  onClose,
  onSave,
}: {
  tx: Transaction;
  accounts: Account[];
  onClose: () => void;
  onSave: (id: string, patch: Partial<TransactionInput>) => Promise<void>;
}) {
  const [type, setType] = useState<TransactionType>(tx.type);
  const [amount, setAmount] = useState(String(tx.amount));
  const [category, setCategory] = useState<TransactionCategory>(tx.category);
  const [date, setDate] = useState(tx.date);
  const [accountId, setAccountId] = useState<string>(tx.accountId ?? "");
  const [note, setNote] = useState(tx.note);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const num = Number(amount.replace(",", "."));
    if (!Number.isFinite(num) || num <= 0 || saving) return;
    setSaving(true);
    try {
      await onSave(tx.id, {
        type,
        amount: num,
        category,
        date,
        accountId: accountId || null,
        note: note.trim(),
      });
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid grid-cols-2 gap-2 rounded-lg bg-surface p-1 border border-white/[0.08]">
        {(
          [
            { id: "expense", label: "Gasto" },
            { id: "income", label: "Ingreso" },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setType(item.id)}
            className={cn(
              "rounded-md py-1.5 text-[12.5px] font-medium transition-colors",
              type === item.id ? "bg-elevated-2 text-label" : "text-label-3 hover:text-label-2",
            )}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <label className="block space-y-1.5">
          <span className="text-[12px] font-medium text-label-2">Importe (€)</span>
          <input
            type="number"
            step="any"
            min="0.01"
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-2 text-[13.5px] font-mono text-label focus:outline-none focus:border-accent"
          />
        </label>

        <label className="block space-y-1.5">
          <span className="text-[12px] font-medium text-label-2">Fecha</span>
          <input
            type="date"
            required
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-2 text-[13px] font-mono text-label focus:outline-none focus:border-accent"
          />
        </label>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <label className="block space-y-1.5">
          <span className="text-[12px] font-medium text-label-2">Categoría</span>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as TransactionCategory)}
            className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-2 text-[13px] text-label focus:outline-none focus:border-accent"
          >
            {TRANSACTION_CATEGORIES.map((c) => (
              <option key={c} value={c} className="bg-elevated text-label">
                {c}
              </option>
            ))}
          </select>
        </label>

        <label className="block space-y-1.5">
          <span className="text-[12px] font-medium text-label-2">Cuenta</span>
          <select
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-2 text-[13px] text-label focus:outline-none focus:border-accent"
          >
            <option value="" className="bg-elevated text-label">
              Sin cuenta
            </option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id} className="bg-elevated text-label">
                {a.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="block space-y-1.5">
        <span className="text-[12px] font-medium text-label-2">Nota</span>
        <input
          type="text"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Concepto breve…"
          className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-2 text-[13.5px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent"
        />
      </label>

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
          disabled={saving}
          className="rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-50 px-3.5 py-1.5 text-[13px] font-medium text-white transition-colors"
        >
          {saving ? "Guardando…" : "Guardar"}
        </button>
      </div>
    </form>
  );
}

export function CashflowSection({
  accounts,
  transactions,
  privacy,
  onExportCsv,
  onCreate,
  onUpdate,
  onDelete,
}: CashflowSectionProps) {
  // Barra de registro rápido (5 segundos)
  const [type, setType] = useState<TransactionType>("expense");
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState<TransactionCategory>("Comida");
  const [date, setDate] = useState(todayStr);
  const [accountId, setAccountId] = useState<string>(() => accounts[0]?.id ?? "");
  const [note, setNote] = useState("");
  const [syncBalance, setSyncBalance] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Filtros
  const [month, setMonth] = useState(currentMonthStr);
  const [filterCat, setFilterCat] = useState<string>("all");
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [chartCollapsed, toggleChartCollapsed] = useChartCollapsed("cashflow");

  const effectiveAccountId =
    accountId && accounts.some((a) => a.id === accountId) ? accountId : (accounts[0]?.id ?? "");

  const accountNames = Object.fromEntries(accounts.map((a) => [a.id, a.name]));

  // Opciones de mes disponibles (siempre incluye el mes seleccionado y actual)
  const monthOptions = Array.from(
    new Set([currentMonthStr(), month, ...transactions.map((t) => t.date.slice(0, 7))]),
  )
    .filter(Boolean)
    .sort((a, b) => b.localeCompare(a));

  const monthTxs = transactions.filter((t) => t.date.startsWith(month));
  const filteredTxs =
    filterCat === "all" ? monthTxs : monthTxs.filter((t) => t.category === filterCat);

  const monthIncome = monthTxs
    .filter((t) => t.type === "income")
    .reduce((sum, t) => sum + t.amount, 0);
  const monthExpense = monthTxs
    .filter((t) => t.type === "expense")
    .reduce((sum, t) => sum + t.amount, 0);
  const netSavings = monthIncome - monthExpense;
  const savingsRate = monthIncome > 0 ? (netSavings / monthIncome) * 100 : 0;

  // Desglose por categorías de gasto del mes
  const expenseMap = new Map<string, number>();
  for (const t of monthTxs) {
    if (t.type !== "expense") continue;
    expenseMap.set(t.category, (expenseMap.get(t.category) ?? 0) + t.amount);
  }
  const categoryBreakdown = Array.from(expenseMap.entries())
    .map(([name, total]) => ({ name, total }))
    .sort((a, b) => b.total - a.total);

  async function handleQuickSubmit(e: React.FormEvent) {
    e.preventDefault();
    const num = Number(amount.replace(",", "."));
    if (!Number.isFinite(num) || num <= 0 || submitting) return;
    setSubmitting(true);
    try {
      await onCreate(
        {
          accountId: effectiveAccountId || null,
          type,
          amount: num,
          category,
          date,
          note,
        },
        syncBalance,
      );
      setAmount("");
      setNote("");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[11px] font-mono uppercase tracking-[0.12em] text-label-3">
          Gastos e ingresos
        </h2>

        <div className="flex items-center gap-2">
          <select
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            aria-label="Mes"
            className="rounded-lg bg-surface border border-white/[0.08] px-2.5 py-1 text-[12px] font-mono text-label focus:outline-none focus:border-accent"
          >
            {monthOptions.map((m) => (
              <option key={m} value={m} className="bg-elevated text-label">
                {m}
              </option>
            ))}
          </select>

          <select
            value={filterCat}
            onChange={(e) => setFilterCat(e.target.value)}
            aria-label="Filtrar por categoría"
            className="rounded-lg bg-surface border border-white/[0.08] px-2.5 py-1 text-[12px] text-label-2 focus:outline-none focus:border-accent"
          >
            <option value="all" className="bg-elevated text-label">
              Todas las categorías
            </option>
            {TRANSACTION_CATEGORIES.map((c) => (
              <option key={c} value={c} className="bg-elevated text-label">
                {c}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() =>
              onExportCsv(
                filteredTxs,
                filterCat === "all" ? month : `${month} · ${filterCat}`,
              )
            }
            title="Exportar patrimonio total, cuentas, cartera y movimientos a CSV"
            className="inline-flex items-center gap-1.5 rounded-lg bg-surface hover:bg-elevated border border-white/[0.08] px-2.5 py-1 text-[12px] font-medium text-label-2 hover:text-label transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Exportar .csv</span>
          </button>
        </div>
      </div>

      {/* Barra de registro rápido (5 segundos) */}
      <form
        onSubmit={handleQuickSubmit}
        className="rounded-xl bg-surface border border-white/[0.08] p-3.5 space-y-2.5"
      >
        <div className="grid grid-cols-2 sm:grid-cols-6 lg:grid-cols-12 gap-2 items-center">
          {/* Tipo */}
          <div className="col-span-2 sm:col-span-2 lg:col-span-2 grid grid-cols-2 rounded-lg bg-canvas p-0.5 border border-white/[0.07]">
            <button
              type="button"
              onClick={() => {
                setType("expense");
                if (category === "Ingresos") setCategory("Comida");
              }}
              className={cn(
                "rounded-md py-1.5 text-[12px] font-medium transition-colors",
                type === "expense"
                  ? "bg-elevated-2 text-label"
                  : "text-label-3 hover:text-label-2",
              )}
            >
              Gasto
            </button>
            <button
              type="button"
              onClick={() => {
                setType("income");
                setCategory("Ingresos");
              }}
              className={cn(
                "rounded-md py-1.5 text-[12px] font-medium transition-colors",
                type === "income"
                  ? "bg-elevated-2 text-label"
                  : "text-label-3 hover:text-label-2",
              )}
            >
              Ingreso
            </button>
          </div>

          {/* Importe */}
          <div className="col-span-1 sm:col-span-2 lg:col-span-2 relative">
            <input
              type="number"
              step="any"
              min="0.01"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0,00"
              aria-label="Importe en euros"
              className="w-full rounded-lg bg-canvas border border-white/[0.08] pl-3 pr-7 py-1.5 text-[13px] font-mono text-label placeholder:text-label-3 focus:outline-none focus:border-accent"
            />
            <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[12px] text-label-3 pointer-events-none">
              €
            </span>
          </div>

          {/* Categoría */}
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as TransactionCategory)}
            aria-label="Categoría"
            className="col-span-1 sm:col-span-2 lg:col-span-2 rounded-lg bg-canvas border border-white/[0.08] px-2.5 py-1.5 text-[12.5px] text-label focus:outline-none focus:border-accent"
          >
            {TRANSACTION_CATEGORIES.map((c) => (
              <option key={c} value={c} className="bg-elevated text-label">
                {c}
              </option>
            ))}
          </select>

          {/* Fecha */}
          <input
            type="date"
            required
            value={date}
            onChange={(e) => setDate(e.target.value)}
            aria-label="Fecha"
            className="col-span-1 sm:col-span-2 lg:col-span-2 rounded-lg bg-canvas border border-white/[0.08] px-2.5 py-1.5 text-[12px] font-mono text-label focus:outline-none focus:border-accent"
          />

          {/* Cuenta */}
          <select
            value={effectiveAccountId}
            onChange={(e) => setAccountId(e.target.value)}
            aria-label="Cuenta"
            className="col-span-1 sm:col-span-2 lg:col-span-2 rounded-lg bg-canvas border border-white/[0.08] px-2.5 py-1.5 text-[12.5px] text-label focus:outline-none focus:border-accent"
          >
            {accounts.length === 0 ? (
              <option value="" className="bg-elevated text-label">
                Sin cuenta
              </option>
            ) : (
              accounts.map((a) => (
                <option key={a.id} value={a.id} className="bg-elevated text-label">
                  {a.name}
                </option>
              ))
            )}
          </select>

          {/* Nota + Enviar */}
          <div className="col-span-2 sm:col-span-2 lg:col-span-2 flex items-center gap-2">
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Nota opcional…"
              aria-label="Nota opcional"
              className="flex-1 min-w-0 rounded-lg bg-canvas border border-white/[0.08] px-2.5 py-1.5 text-[12.5px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent"
            />
            <button
              type="submit"
              disabled={!amount || submitting}
              className="inline-flex items-center justify-center gap-1 rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-40 px-3 py-1.5 text-[12.5px] font-medium text-white transition-colors shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Registrar</span>
            </button>
          </div>
        </div>

        {accounts.length > 0 && (
          <label className="inline-flex items-center gap-2 text-[11.5px] text-label-3 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={syncBalance}
              onChange={(e) => setSyncBalance(e.target.checked)}
              className="accent-accent rounded"
            />
            <span>Actualizar automáticamente el saldo de la cuenta seleccionada</span>
          </label>
        )}
      </form>

      {/* Resumen mensual + gráfico por categorías */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 space-y-4">
          <div className="rounded-xl bg-surface border border-white/[0.08] grid grid-cols-3 divide-x divide-white/[0.07]">
            <div className="p-4 space-y-1">
              <div className="text-[10.5px] font-mono uppercase tracking-[0.08em] text-label-3">
                Ingresos
              </div>
              <div className="text-[16px] sm:text-[18px] font-semibold text-sys-green">
                <Money value={monthIncome} hidden={privacy} />
              </div>
            </div>
            <div className="p-4 space-y-1">
              <div className="text-[10.5px] font-mono uppercase tracking-[0.08em] text-label-3">
                Gastos
              </div>
              <div className="text-[16px] sm:text-[18px] font-semibold text-label">
                <Money value={monthExpense} hidden={privacy} />
              </div>
            </div>
            <div className="p-4 space-y-1">
              <div className="text-[10.5px] font-mono uppercase tracking-[0.08em] text-label-3">
                Ahorro neto
              </div>
              <div
                className={cn(
                  "text-[16px] sm:text-[18px] font-semibold",
                  netSavings >= 0 ? "text-sys-green" : "text-sys-red",
                )}
              >
                <Money value={netSavings} hidden={privacy} signed />
              </div>
              {monthIncome > 0 && (
                <div className="text-[11px] font-mono tabular-nums text-label-3">
                  {formatPct(savingsRate)} sobre ingresos
                </div>
              )}
            </div>
          </div>

          {/* Historial filtrable */}
          <div className="rounded-xl bg-surface border border-white/[0.08] overflow-hidden">
            <div className="px-4 py-2.5 border-b border-white/[0.07] flex items-center justify-between">
              <span className="text-[11px] font-mono uppercase tracking-[0.1em] text-label-3">
                Movimientos ({filteredTxs.length})
              </span>
            </div>
            {filteredTxs.length === 0 ? (
              <p className="p-6 text-center text-[13px] text-label-3">
                No hay movimientos para los filtros seleccionados.
              </p>
            ) : (
              <div className="divide-y divide-white/[0.05] max-h-80 overflow-y-auto">
                {filteredTxs.map((tx) => (
                  <div
                    key={tx.id}
                    className="group px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-white/[0.02] transition-colors"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-medium text-label truncate">
                          {tx.note || tx.category}
                        </span>
                        <span className="rounded bg-white/[0.05] px-1.5 py-0.5 text-[10.5px] text-label-3 shrink-0">
                          {tx.category}
                        </span>
                      </div>
                      <div className="text-[11px] text-label-3 font-mono mt-0.5">
                        {tx.date}
                        {tx.accountId && accountNames[tx.accountId]
                          ? ` · ${accountNames[tx.accountId]}`
                          : ""}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={cn(
                          "text-[13px] font-medium",
                          tx.type === "income" ? "text-sys-green" : "text-label",
                        )}
                      >
                        <Money
                          value={tx.type === "income" ? tx.amount : -tx.amount}
                          hidden={privacy}
                          signed={tx.type === "income"}
                        />
                      </span>
                      <div className="flex items-center gap-0.5 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity">
                        <button
                          type="button"
                          onClick={() => setEditingTx(tx)}
                          title="Editar movimiento"
                          className="p-1 rounded-md text-label-3 hover:text-label hover:bg-white/[0.08]"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDelete(tx)}
                          title="Eliminar movimiento"
                          className="p-1 rounded-md text-label-3 hover:text-sys-red hover:bg-sys-red/15"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Gráfico de barras por categorías */}
        <div className="lg:col-span-5 rounded-xl bg-surface border border-white/[0.08] p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[11px] font-mono uppercase tracking-[0.12em] text-label-3">
              Gastos por categoría ({month})
            </h3>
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

          {categoryBreakdown.length === 0 ? (
            <div className="flex-1 flex items-center justify-center py-12 text-[12.5px] text-label-3">
              Sin gastos registrados en {month}.
            </div>
          ) : (
            <div className="space-y-3 flex-1 flex flex-col justify-between">
              {!chartCollapsed && (
                <div className="h-52 w-full min-w-0">
                  <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                    <BarChart
                      data={categoryBreakdown}
                      layout="vertical"
                      margin={{ top: 4, right: 12, left: 0, bottom: 4 }}
                    >
                      <XAxis type="number" hide />
                      <YAxis
                        type="category"
                        dataKey="name"
                        width={86}
                        axisLine={false}
                        tickLine={false}
                        tick={{ fill: "rgba(235,235,245,0.65)", fontSize: 11.5 }}
                      />
                      <Tooltip
                        cursor={{ fill: "rgba(255,255,255,0.03)" }}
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
                      />
                      <Bar
                        dataKey="total"
                        fill="#0A84FF"
                        radius={[0, 4, 4, 0]}
                        barSize={14}
                        isAnimationActive={false}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}

              <div
                className={cn(
                  "divide-y divide-white/[0.05]",
                  !chartCollapsed && "pt-2 border-t border-white/[0.06]",
                )}
              >
                {categoryBreakdown.map((item) => {
                  const share = monthExpense > 0 ? (item.total / monthExpense) * 100 : 0;
                  return (
                    <div key={item.name} className="py-1.5 flex items-center justify-between text-[12px]">
                      <span className="text-label-2">{item.name}</span>
                      <span className="font-mono tabular-nums text-label">
                        <Money value={item.total} hidden={privacy} />{" "}
                        <span className="text-label-3">({formatPct(share)})</span>
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      <Modal
        open={editingTx !== null}
        onClose={() => setEditingTx(null)}
        title="Editar movimiento"
        maxWidthClass="max-w-md"
      >
        {editingTx && (
          <EditTransactionForm
            key={editingTx.id}
            tx={editingTx}
            accounts={accounts}
            onClose={() => setEditingTx(null)}
            onSave={onUpdate}
          />
        )}
      </Modal>
    </section>
  );
}

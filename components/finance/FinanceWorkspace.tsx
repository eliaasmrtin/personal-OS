"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Cloud,
  Download,
  Eye,
  EyeOff,
  HardDrive,
  LoaderCircle,
  PanelRight,
  X,
} from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { ResizableAside } from "@/components/ui/ResizablePanel";
import {
  ASSET_CATEGORY_MAP,
  buildFullFinanceCsv,
  formatEur,
  formatNativePrice,
  formatPct,
  MACRO_RADAR_ITEMS,
} from "@/lib/finance-catalog";
import { ensureFinanceSeed } from "@/lib/finance-seed";
import { pullUserSettingsFromCloud } from "@/lib/user-settings-sync";
import { dispatchOpenStorageModal } from "@/lib/shell-events";
import {
  FINANCE_STATE_KEY,
  readStoredState,
  writeStoredState,
  type PersistedFinanceState,
} from "@/lib/session-state";
import { getRepository, isSupabaseConfigured, type Repository } from "@/lib/storage";
import { LocalRepository } from "@/lib/storage-local";
import { getSupabase } from "@/lib/supabase-client";
import type {
  Account,
  AccountInput,
  ClientAIAction,
  PortfolioPosition,
  PortfolioPositionInput,
  QuotesResponse,
  Transaction,
  TransactionInput,
} from "@/lib/types";
import { cn, downloadText, getLocalDateKey } from "@/lib/utils";
import { AssetExplorer } from "./AssetExplorer";
import { CashflowSection } from "./CashflowSection";
import { type DcaBuyPayload } from "./DcaModal";
import { FinanceAIPanel, type FinanceActionResult } from "./FinanceAIPanel";
import { MacroRadar } from "./MacroRadar";
import { NetWorthHeader } from "./NetWorthHeader";
import { PortfolioSection } from "./PortfolioSection";
import { PositionModal } from "./PositionModal";
import { usePrivacyMode } from "./PrivacyValue";

type ConfirmDelete =
  | { kind: "account"; item: Account }
  | { kind: "position"; item: PortfolioPosition }
  | { kind: "transaction"; item: Transaction }
  | null;

export function FinanceWorkspace() {
  const [privacy, togglePrivacy] = usePrivacyMode();

  const [repo, setRepo] = useState<Repository | null>(null);
  const [needsAuth, setNeedsAuth] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [positions, setPositions] = useState<PortfolioPosition[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);

  const [quotesData, setQuotesData] = useState<QuotesResponse | null>(null);
  const [quotesLoading, setQuotesLoading] = useState(false);
  const [syncTick, setSyncTick] = useState(0);
  const [inspectedSymbol, setInspectedSymbol] = useState("VWCE.DE");
  const explorerRef = useRef<HTMLDivElement>(null);

  const [rightOpen, setRightOpen] = useState(true);
  const [aiExpanded, setAiExpanded] = useState(false);
  const [mobileAiOpen, setMobileAiOpen] = useState(false);
  const bootstrappedUserRef = useRef<string | null | undefined>(undefined);

  const [positionModal, setPositionModal] = useState<{
    open: boolean;
    editing: PortfolioPosition | null;
    prefill?: { ticker: string; name: string } | null;
  }>({ open: false, editing: null, prefill: null });
  const [confirmDelete, setConfirmDelete] = useState<ConfirmDelete>(null);

  const refreshQuotes = useCallback(async (tickers: string[], fresh = false) => {
    setQuotesLoading(true);
    try {
      const params = new URLSearchParams();
      if (tickers.length) params.set("symbols", tickers.join(","));
      if (fresh) params.set("fresh", "1");
      const qs = params.toString();
      const res = await fetch(`/api/finance/quotes${qs ? `?${qs}` : ""}`);
      if (!res.ok) throw new Error("No se pudieron consultar las cotizaciones.");
      const data = (await res.json()) as QuotesResponse;
      setQuotesData(data);
      setSyncTick((n) => n + 1);
    } catch {
      // Mantiene datos previos si falla puntualmente
    } finally {
      setQuotesLoading(false);
    }
  }, []);

  const bootstrap = useCallback(
    async (activeRepo: Repository) => {
      setLoading(true);
      setErrorBanner(null);
      try {
        await ensureFinanceSeed(activeRepo);
        void pullUserSettingsFromCloud(activeRepo);
        const [accList, posList, txList] = await Promise.all([
          activeRepo.listAccounts(),
          activeRepo.listPositions(),
          activeRepo.listTransactions(),
        ]);
        setAccounts(accList);
        setPositions(posList);
        setTransactions(txList);
        const savedFinance = readStoredState<PersistedFinanceState>(FINANCE_STATE_KEY);
        if (savedFinance?.inspectedSymbol) {
          setInspectedSymbol(savedFinance.inspectedSymbol);
        }
        if (typeof savedFinance?.rightOpen === "boolean") {
          setRightOpen(savedFinance.rightOpen);
        }
        void refreshQuotes(posList.map((p) => p.ticker));
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : "No se pudieron cargar los datos.");
      } finally {
        setLoading(false);
      }
    },
    [refreshQuotes],
  );

  useEffect(() => {
    let active = true;

    async function init() {
      let currentUserId: string | null = "local";
      if (isSupabaseConfigured()) {
        const sb = getSupabase();
        const { data } = (await sb?.auth.getSession()) ?? { data: { session: null } };
        if (!data.session) {
          bootstrappedUserRef.current = null;
          if (active) {
            setNeedsAuth(true);
            setLoading(false);
          }
          return;
        }
        currentUserId = data.session.user.id;
      }
      bootstrappedUserRef.current = currentUserId;
      const r = await getRepository();
      if (!active) return;
      setRepo(r);
      await bootstrap(r);
    }

    void init();

    const sb = isSupabaseConfigured() ? getSupabase() : null;
    const sub = sb?.auth.onAuthStateChange(async (event, session) => {
      if (!active) return;
      if (event === "SIGNED_OUT") {
        bootstrappedUserRef.current = null;
        setNeedsAuth(true);
        return;
      }
      if (session) {
        if (bootstrappedUserRef.current === session.user.id) return;
        bootstrappedUserRef.current = session.user.id;
        setNeedsAuth(false);
        const r = await getRepository();
        if (!active) return;
        setRepo(r);
        await bootstrap(r);
      }
    });

    return () => {
      active = false;
      sub?.data.subscription.unsubscribe();
    };
  }, [bootstrap]);

  // Sincronización automática en tiempo real cada 30 segundos cuando la pestaña está visible
  useEffect(() => {
    if (!repo) return;
    const tickers = positions.map((p) => p.ticker);
    const id = setInterval(() => {
      if (document.visibilityState === "visible") {
        void refreshQuotes(tickers, true);
      }
    }, 30_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void refreshQuotes(tickers, true);
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [repo, positions, refreshQuotes]);

  useEffect(() => {
    if (loading || needsAuth) return;
    writeStoredState<PersistedFinanceState>(FINANCE_STATE_KEY, {
      inspectedSymbol,
      rightOpen,
    });
  }, [loading, needsAuth, inspectedSymbol, rightOpen]);

  function inspectAsset(symbol: string) {
    setInspectedSymbol(symbol.toUpperCase());
    explorerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function handleExportFullCsv(txList = transactions, filterLabel?: string) {
    const csv = buildFullFinanceCsv({
      accounts,
      positions,
      quotes: quotesData?.quotes ?? {},
      transactions: txList,
      eurUsd: quotesData?.fx.eurUsd,
      filterLabel,
    });
    const today = getLocalDateKey();
    downloadText(csv, `personal-os-economia-${today}.csv`, "text/csv;charset=utf-8");
  }

  async function useLocalFallback() {
    bootstrappedUserRef.current = "local";
    const local = new LocalRepository();
    setNeedsAuth(false);
    setRepo(local);
    await bootstrap(local);
  }

  // --- Cuentas ---------------------------------------------------------------

  async function handleCreateAccount(input: AccountInput) {
    if (!repo) return;
    const created = await repo.createAccount(input);
    setAccounts((prev) => [...prev, created]);
  }

  async function handleUpdateAccount(id: string, patch: Partial<AccountInput>) {
    if (!repo) return;
    const updated = await repo.updateAccount(id, patch);
    setAccounts((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
  }

  // --- Cartera ---------------------------------------------------------------

  async function handleSavePosition(input: PortfolioPositionInput) {
    if (!repo) return;
    if (positionModal.editing) {
      const updated = await repo.updatePosition(positionModal.editing.id, input);
      const next = positions.map((p) => (p.id === updated.id ? updated : p));
      setPositions(next);
      void refreshQuotes(next.map((p) => p.ticker));
    } else {
      const created = await repo.createPosition(input);
      const next = [...positions, created];
      setPositions(next);
      void refreshQuotes(next.map((p) => p.ticker));
    }
  }

  async function handleExecuteDcaBuy(payload: DcaBuyPayload) {
    if (!repo) return;
    const updatedPositions: PortfolioPosition[] = [];
    for (const u of payload.updates) {
      const updated = await repo.updatePosition(u.positionId, {
        shares: u.shares,
        avgBuyPriceEur: u.avgBuyPriceEur,
      });
      updatedPositions.push(updated);
    }
    const updatedMap = new Map(updatedPositions.map((p) => [p.id, p]));
    const nextPositions = positions.map((p) => updatedMap.get(p.id) ?? p);
    setPositions(nextPositions);
    void refreshQuotes(nextPositions.map((p) => p.ticker));

    if (payload.recordTransaction && payload.totalEur > 0) {
      await handleCreateTransaction(
        {
          accountId: payload.accountId,
          type: "expense",
          amount: payload.totalEur,
          category: "Inversión",
          date: getLocalDateKey(),
          note: payload.note,
        },
        Boolean(payload.accountId),
      );
    }
  }

  // --- Movimientos -----------------------------------------------------------

  async function handleCreateTransaction(input: TransactionInput, syncBalance: boolean) {
    if (!repo) return;
    const created = await repo.createTransaction(input);
    setTransactions((prev) => [created, ...prev]);

    if (syncBalance && input.accountId) {
      const acc = accounts.find((a) => a.id === input.accountId);
      if (acc) {
        const delta = input.type === "income" ? input.amount : -input.amount;
        const nextBalance = Math.round((acc.balance + delta) * 100) / 100;
        const updated = await repo.updateAccount(acc.id, { balance: nextBalance });
        setAccounts((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      }
    }
  }

  async function handleUpdateTransaction(id: string, patch: Partial<TransactionInput>) {
    if (!repo) return;
    const updated = await repo.updateTransaction(id, patch);
    setTransactions((prev) =>
      prev
        .map((t) => (t.id === updated.id ? updated : t))
        .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)),
    );
  }

  async function executeConfirmDelete() {
    if (!repo || !confirmDelete) return;
    const target = confirmDelete;
    setConfirmDelete(null);

    if (target.kind === "account") {
      await repo.deleteAccount(target.item.id);
      setAccounts((prev) => prev.filter((a) => a.id !== target.item.id));
      setTransactions((prev) =>
        prev.map((t) => (t.accountId === target.item.id ? { ...t, accountId: null } : t)),
      );
      return;
    }

    if (target.kind === "position") {
      await repo.deletePosition(target.item.id);
      setPositions((prev) => prev.filter((p) => p.id !== target.item.id));
      return;
    }

    if (target.kind === "transaction") {
      await repo.deleteTransaction(target.item.id);
      setTransactions((prev) => prev.filter((t) => t.id !== target.item.id));
    }
  }

  // Resumen estructurado para el Analista IA
  const financialSummary = useMemo(() => {
    const quotes = quotesData?.quotes ?? {};
    const liquidity = accounts.reduce((s, a) => s + a.balance, 0);
    const posEnriched = positions.map((p) => {
      const q = quotes[p.ticker];
      const unitEur = q?.priceEur ?? p.avgBuyPriceEur;
      const val = p.shares * unitEur;
      const cost = p.shares * p.avgBuyPriceEur;
      const pnl = val - cost;
      const pnlPct = cost > 0 ? (pnl / cost) * 100 : 0;
      return {
        val,
        cost,
        line: `- [id=${p.id}] ${p.ticker} (${p.name}) | Cat: ${ASSET_CATEGORY_MAP[p.category].label} | ${p.shares} part. | P.medio ${formatEur(p.avgBuyPriceEur)} | Valor: ${formatEur(val)} | P&L: ${formatEur(pnl, { signed: true })} (${formatPct(pnlPct, { signed: true })}) | Var. día: ${q ? formatPct(q.changePercent, { signed: true }) : "N/D"}`,
      };
    });
    const portfolioVal = posEnriched.reduce((s, r) => s + r.val, 0);
    const portfolioCost = posEnriched.reduce((s, r) => s + r.cost, 0);
    const posLines = posEnriched.map((r) => r.line);

    const netWorth = liquidity + portfolioVal;
    const now = new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const monthTxs = transactions.filter((t) => t.date.startsWith(ym));
    const inc = monthTxs.filter((t) => t.type === "income").reduce((s, t) => s + t.amount, 0);
    const exp = monthTxs.filter((t) => t.type === "expense").reduce((s, t) => s + t.amount, 0);
    const sav = inc - exp;

    const catTotals = new Map<string, number>();
    for (const t of monthTxs) {
      if (t.type === "expense") catTotals.set(t.category, (catTotals.get(t.category) ?? 0) + t.amount);
    }

    const radarLines = MACRO_RADAR_ITEMS.map((item) => {
      const q = quotes[item.symbol];
      return `- ${item.label} (${item.symbol}, ${item.region}): ${q ? `${formatNativePrice(q.price, q.currency, item.isFx)} (${formatPct(q.changePercent, { signed: true })})` : "sin dato"}`;
    });

    return [
      `PATRIMONIO TOTAL: ${formatEur(netWorth)} (Liquidez: ${formatEur(liquidity)} | Cartera: ${formatEur(portfolioVal)}, coste ${formatEur(portfolioCost)})`,
      `Tipo de cambio EUR/USD: ${quotesData?.fx.eurUsd.toFixed(4) ?? "N/D"}`,
      "",
      "CUENTAS:",
      ...(accounts.length
        ? accounts.map((a) => `- [id=${a.id}] ${a.name} (${a.type}): ${formatEur(a.balance)}`)
        : ["- Sin cuentas"]),
      "",
      "CARTERA DE INVERSIÓN:",
      ...(posLines.length ? posLines : ["- Sin posiciones"]),
      "",
      `FLUJO DE CAJA (${ym}): Ingresos ${formatEur(inc)} | Gastos ${formatEur(exp)} | Ahorro neto ${formatEur(sav)} (${inc > 0 ? formatPct((sav / inc) * 100) : "0,00 %"})`,
      "Desglose de gastos del mes:",
      ...(catTotals.size
        ? Array.from(catTotals.entries()).map(([k, v]) => `- ${k}: ${formatEur(v)}`)
        : ["- Sin gastos registrados"]),
      "Últimos movimientos del mes:",
      ...monthTxs
        .slice(0, 20)
        .map(
          (t) =>
            `- [id=${t.id}] ${t.date} | ${t.type === "income" ? "+" : "-"}${formatEur(t.amount)} | ${t.category}${t.note ? ` · ${t.note}` : ""}`,
        ),
      "",
      "RADAR MACRO:",
      ...radarLines,
    ].join("\n");
  }, [accounts, positions, transactions, quotesData]);

  const handleExecuteFinanceAction = useCallback(
    async (action: ClientAIAction): Promise<FinanceActionResult> => {
      if (!repo) throw new Error("Repositorio no disponible.");

      const findAccount = (needle?: string) => {
        if (!needle) return accounts[0] ?? null;
        const low = needle.toLowerCase();
        return (
          accounts.find((a) => a.id === needle) ??
          accounts.find((a) => a.name.toLowerCase() === low) ??
          accounts.find((a) => a.name.toLowerCase().includes(low)) ??
          null
        );
      };

      if (action.kind === "finance.create_transaction") {
        const p = action.payload;
        const acc = findAccount(p.accountNameOrId);
        const created = await repo.createTransaction({
          accountId: acc?.id ?? null,
          type: p.type,
          amount: p.amount,
          category: p.category,
          date: p.date,
          note: p.note ?? "",
        });
        setTransactions((prev) =>
          [created, ...prev].sort(
            (a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt),
          ),
        );

        let prevBalance: number | null = null;
        if (p.updateAccountBalance !== false && acc) {
          prevBalance = acc.balance;
          const delta = p.type === "income" ? p.amount : -p.amount;
          const nextBalance = Math.round((acc.balance + delta) * 100) / 100;
          const updatedAcc = await repo.updateAccount(acc.id, { balance: nextBalance });
          setAccounts((prev) => prev.map((a) => (a.id === updatedAcc.id ? updatedAcc : a)));
        }

        return {
          detail: action.summary,
          undo: async () => {
            await repo.deleteTransaction(created.id);
            setTransactions((prev) => prev.filter((t) => t.id !== created.id));
            if (prevBalance !== null && acc) {
              const restoredAcc = await repo.updateAccount(acc.id, { balance: prevBalance });
              setAccounts((prev) => prev.map((a) => (a.id === restoredAcc.id ? restoredAcc : a)));
            }
          },
        };
      }

      if (action.kind === "finance.update_transaction") {
        const p = action.payload;
        const existing = transactions.find((t) => t.id === p.transactionId);
        if (!existing) throw new Error(`Movimiento ${p.transactionId} no encontrado.`);
        const prevSnap: Partial<TransactionInput> = {
          type: existing.type,
          amount: existing.amount,
          category: existing.category,
          date: existing.date,
          note: existing.note,
        };
        const updated = await repo.updateTransaction(existing.id, {
          ...(p.type ? { type: p.type } : {}),
          ...(p.amount !== undefined ? { amount: p.amount } : {}),
          ...(p.category ? { category: p.category } : {}),
          ...(p.date ? { date: p.date } : {}),
          ...(p.note !== undefined ? { note: p.note } : {}),
        });
        setTransactions((prev) =>
          prev
            .map((t) => (t.id === updated.id ? updated : t))
            .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)),
        );
        return {
          detail: `Movimiento actualizado (${formatEur(updated.amount)} · ${updated.category})`,
          undo: async () => {
            const restored = await repo.updateTransaction(existing.id, prevSnap);
            setTransactions((prev) =>
              prev
                .map((t) => (t.id === restored.id ? restored : t))
                .sort(
                  (a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt),
                ),
            );
          },
        };
      }

      if (action.kind === "finance.upsert_account") {
        const p = action.payload;
        const existing =
          (p.accountId ? accounts.find((a) => a.id === p.accountId) : null) ??
          accounts.find((a) => a.name.toLowerCase() === p.name.toLowerCase()) ??
          accounts.find((a) => a.name.toLowerCase().includes(p.name.toLowerCase()));

        if (existing) {
          const prevSnap = {
            name: existing.name,
            type: existing.type,
            balance: existing.balance,
          };
          const updated = await repo.updateAccount(existing.id, {
            name: p.name,
            ...(p.type ? { type: p.type } : {}),
            balance: p.balance,
          });
          setAccounts((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
          return {
            detail: `${updated.name}: ${formatEur(updated.balance)}`,
            undo: async () => {
              const restored = await repo.updateAccount(existing.id, prevSnap);
              setAccounts((prev) => prev.map((a) => (a.id === restored.id ? restored : a)));
            },
          };
        }

        const created = await repo.createAccount({
          name: p.name,
          type: p.type ?? "checking",
          balance: p.balance,
        });
        setAccounts((prev) => [...prev, created]);
        return {
          detail: `Cuenta "${created.name}" creada (${formatEur(created.balance)})`,
          undo: async () => {
            await repo.deleteAccount(created.id);
            setAccounts((prev) => prev.filter((a) => a.id !== created.id));
          },
        };
      }

      if (action.kind === "finance.upsert_position") {
        const p = action.payload;
        const existing =
          (p.positionId ? positions.find((x) => x.id === p.positionId) : null) ??
          positions.find((x) => x.ticker.toUpperCase() === p.ticker.toUpperCase());

        if (existing) {
          const prevSnap = {
            ticker: existing.ticker,
            name: existing.name,
            category: existing.category,
            shares: existing.shares,
            avgBuyPriceEur: existing.avgBuyPriceEur,
          };
          const updated = await repo.updatePosition(existing.id, {
            ticker: p.ticker,
            ...(p.name ? { name: p.name } : {}),
            ...(p.category ? { category: p.category } : {}),
            shares: p.shares,
            avgBuyPriceEur: p.avgBuyPriceEur,
          });
          const next = positions.map((x) => (x.id === updated.id ? updated : x));
          setPositions(next);
          void refreshQuotes(next.map((x) => x.ticker), true);
          return {
            detail: `${updated.ticker}: ${updated.shares} part. @ ${formatEur(updated.avgBuyPriceEur)}`,
            undo: async () => {
              const restored = await repo.updatePosition(existing.id, prevSnap);
              setPositions((prev) => prev.map((x) => (x.id === restored.id ? restored : x)));
            },
          };
        }

        const created = await repo.createPosition({
          ticker: p.ticker,
          name: p.name ?? p.ticker,
          category: p.category ?? "other",
          shares: p.shares,
          avgBuyPriceEur: p.avgBuyPriceEur,
        });
        const next = [...positions, created];
        setPositions(next);
        void refreshQuotes(next.map((x) => x.ticker), true);
        return {
          detail: `Posición ${created.ticker} añadida (${created.shares} part.)`,
          undo: async () => {
            await repo.deletePosition(created.id);
            setPositions((prev) => prev.filter((x) => x.id !== created.id));
          },
        };
      }

      if (action.kind === "finance.delete_transaction") {
        const target = transactions.find((t) => t.id === action.payload.transactionId);
        if (!target) throw new Error("Movimiento no encontrado.");
        await repo.deleteTransaction(target.id);
        setTransactions((prev) => prev.filter((t) => t.id !== target.id));
        return { detail: `Movimiento de ${formatEur(target.amount)} eliminado` };
      }

      if (action.kind === "finance.delete_position") {
        const needle = action.payload.positionIdOrTicker.toUpperCase();
        const target =
          positions.find((x) => x.id === action.payload.positionIdOrTicker) ??
          positions.find((x) => x.ticker.toUpperCase() === needle);
        if (!target) throw new Error(`Posición ${needle} no encontrada.`);
        await repo.deletePosition(target.id);
        setPositions((prev) => prev.filter((x) => x.id !== target.id));
        return { detail: `Posición ${target.ticker} eliminada` };
      }

      if (action.kind === "finance.delete_account") {
        const needle = action.payload.accountIdOrName.toLowerCase();
        const target =
          accounts.find((a) => a.id === action.payload.accountIdOrName) ??
          accounts.find((a) => a.name.toLowerCase() === needle) ??
          accounts.find((a) => a.name.toLowerCase().includes(needle));
        if (!target) throw new Error(`Cuenta "${action.payload.accountIdOrName}" no encontrada.`);
        await repo.deleteAccount(target.id);
        setAccounts((prev) => prev.filter((a) => a.id !== target.id));
        setTransactions((prev) =>
          prev.map((t) => (t.accountId === target.id ? { ...t, accountId: null } : t)),
        );
        return { detail: `Cuenta "${target.name}" eliminada` };
      }

      throw new Error("Acción financiera no soportada.");
    },
    [repo, accounts, positions, transactions, refreshQuotes],
  );

  if (needsAuth) {
    return (
      <div className="flex-1 flex items-center justify-center p-6 bg-base">
        <div className="max-w-md w-full rounded-xl bg-surface border border-white/[0.08] p-6 space-y-4 text-center">
          <div className="w-10 h-10 rounded-lg bg-elevated border border-white/[0.08] text-label-2 flex items-center justify-center mx-auto">
            <Cloud className="w-5 h-5" />
          </div>
          <h1 className="text-lg font-semibold text-label">Conecta tu cuenta de Supabase</h1>
          <p className="text-[13.5px] text-label-2 leading-relaxed">
            Inicia sesión para sincronizar tu economía entre dispositivos, o continúa con
            almacenamiento local.
          </p>
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => dispatchOpenStorageModal()}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-accent hover:bg-accent-hover px-4 py-2 text-[13.5px] font-medium text-white transition-colors"
            >
              <Cloud className="w-4 h-4" />
              <span>Iniciar sesión en Supabase</span>
            </button>
            <button
              type="button"
              onClick={useLocalFallback}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-elevated hover:bg-elevated-2 border border-white/[0.09] px-4 py-2 text-[13.5px] font-medium text-label transition-colors"
            >
              <HardDrive className="w-4 h-4 text-label-2" />
              <span>Usar almacenamiento local ahora</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (loading || !repo) {
    return (
      <div className="flex-1 flex items-center justify-center bg-base text-label-2 gap-2.5 text-[13.5px]">
        <LoaderCircle className="w-4 h-4 animate-spin text-accent" />
        <span>Cargando Economía…</span>
      </div>
    );
  }

  const quotes = quotesData?.quotes ?? {};

  return (
    <div className="flex flex-col h-full min-h-0 bg-base">
      {/* Barra superior compacta */}
      <header className="h-11 shrink-0 flex items-center justify-between gap-2 px-4 border-b border-white/[0.06] bg-canvas/80">
        <div className="flex items-center gap-3 min-w-0">
          <h1 className="text-[13.5px] font-semibold text-label truncate">Economía</h1>
          {quotesData?.fx.eurUsd && (
            <span className="hidden sm:inline text-[11.5px] font-mono tabular-nums text-label-3">
              EUR/USD {quotesData.fx.eurUsd.toFixed(4).replace(".", ",")}
            </span>
          )}
          {errorBanner && (
            <span className="text-[12px] text-sys-red truncate max-w-xs">{errorBanner}</span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => handleExportFullCsv()}
            title="Exportar resumen patrimonial, cuentas, cartera y gastos a CSV"
            className="inline-flex items-center gap-1.5 rounded-lg bg-surface border border-white/[0.07] px-2.5 py-1 text-[12px] font-medium text-label-2 hover:text-label transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Exportar CSV</span>
          </button>

          <button
            type="button"
            onClick={togglePrivacy}
            title={privacy ? "Mostrar importes" : "Activar Modo Privacidad (ocultar importes)"}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12px] font-medium border transition-colors",
              privacy
                ? "bg-white/[0.1] border-white/[0.18] text-label"
                : "bg-surface border-white/[0.07] text-label-2 hover:text-label",
            )}
          >
            {privacy ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{privacy ? "Privacidad activa" : "Privacidad"}</span>
          </button>

          <button
            type="button"
            onClick={() => setRightOpen((v) => !v)}
            className={cn(
              "hidden md:inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12px] font-medium border transition-colors",
              rightOpen
                ? "bg-white/[0.08] border-white/[0.12] text-label"
                : "bg-surface border-white/[0.07] text-label-2 hover:text-label",
            )}
          >
            <PanelRight className="w-3.5 h-3.5 text-label-2" />
            <span>Analista</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileAiOpen(true)}
            className="md:hidden inline-flex items-center gap-1.5 rounded-lg bg-surface border border-white/[0.07] px-2.5 py-1 text-[12px] font-medium text-label"
          >
            <PanelRight className="w-3.5 h-3.5 text-label-2" />
            <span>Analista</span>
          </button>
        </div>
      </header>

      {/* Cuerpo principal + panel lateral IA */}
      <div className="flex-1 min-h-0 flex relative overflow-hidden">
        <div className="flex-1 min-w-0 h-full overflow-y-auto">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-8">
            <NetWorthHeader
              accounts={accounts}
              positions={positions}
              quotes={quotes}
              privacy={privacy}
              onCreateAccount={handleCreateAccount}
              onUpdateAccount={handleUpdateAccount}
              onDeleteAccount={(a) => setConfirmDelete({ kind: "account", item: a })}
            />

            <MacroRadar
              quotesData={quotesData}
              loading={quotesLoading}
              selectedSymbol={inspectedSymbol}
              onSelectSymbol={inspectAsset}
              onRefresh={() => void refreshQuotes(positions.map((p) => p.ticker), true)}
            />

            <div ref={explorerRef}>
              <AssetExplorer
                symbol={inspectedSymbol}
                onSelectSymbol={setInspectedSymbol}
                financialSummary={financialSummary}
                syncTick={syncTick}
                onAddToPortfolio={(asset) =>
                  setPositionModal({ open: true, editing: null, prefill: asset })
                }
              />
            </div>

            <PortfolioSection
              positions={positions}
              quotes={quotes}
              accounts={accounts}
              privacy={privacy}
              onInspectSymbol={inspectAsset}
              onAdd={() => setPositionModal({ open: true, editing: null, prefill: null })}
              onEdit={(pos) => setPositionModal({ open: true, editing: pos, prefill: null })}
              onDelete={(pos) => setConfirmDelete({ kind: "position", item: pos })}
              onExecuteDcaBuy={handleExecuteDcaBuy}
            />

            <CashflowSection
              accounts={accounts}
              transactions={transactions}
              privacy={privacy}
              onExportCsv={handleExportFullCsv}
              onCreate={handleCreateTransaction}
              onUpdate={handleUpdateTransaction}
              onDelete={(tx) => setConfirmDelete({ kind: "transaction", item: tx })}
            />
          </div>
        </div>

        {/* Panel Analista IA (escritorio) */}
        {rightOpen && (
          <ResizableAside
            side="right"
            storageKey="pos:width:finance-ai"
            defaultWidth={360}
            minWidth={280}
            maxWidth={680}
            expanded={aiExpanded}
            ariaLabel="Redimensionar panel de analista IA"
          >
            <FinanceAIPanel
              financialSummary={financialSummary}
              onExecuteAction={handleExecuteFinanceAction}
              expanded={aiExpanded}
              onToggleExpand={() => setAiExpanded((v) => !v)}
              onClose={() => {
                setAiExpanded(false);
                setRightOpen(false);
              }}
            />
          </ResizableAside>
        )}

        {/* Drawer Analista IA (móvil) */}
        {mobileAiOpen && (
          <div className="md:hidden fixed inset-0 z-50 flex">
            {!aiExpanded && (
              <div
                className="flex-1 bg-black/60 backdrop-blur-sm"
                onClick={() => setMobileAiOpen(false)}
              />
            )}
            <div
              className={cn(
                "h-full bg-canvas shadow-2xl relative flex flex-col pt-safe pb-safe",
                aiExpanded
                  ? "w-full max-w-none"
                  : "w-[90%] max-w-sm border-l border-white/[0.1]",
              )}
            >
              <button
                type="button"
                onClick={() => setMobileAiOpen(false)}
                aria-label="Cerrar analista"
                className="sr-only"
              >
                <X className="w-4 h-4" />
              </button>
              <FinanceAIPanel
                financialSummary={financialSummary}
                onExecuteAction={handleExecuteFinanceAction}
                expanded={aiExpanded}
                onToggleExpand={() => setAiExpanded((v) => !v)}
                onClose={() => {
                  setAiExpanded(false);
                  setMobileAiOpen(false);
                }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Modal añadir / editar posición */}
      <PositionModal
        open={positionModal.open}
        initial={positionModal.editing}
        prefill={positionModal.prefill}
        onClose={() => setPositionModal({ open: false, editing: null, prefill: null })}
        onSave={handleSavePosition}
      />

      {/* Confirmación de eliminación */}
      <Modal
        open={confirmDelete !== null}
        onClose={() => setConfirmDelete(null)}
        title={
          confirmDelete?.kind === "account"
            ? "Eliminar cuenta"
            : confirmDelete?.kind === "position"
              ? "Eliminar posición"
              : "Eliminar movimiento"
        }
        subtitle="Esta acción no se puede deshacer."
        maxWidthClass="max-w-sm"
      >
        <div className="space-y-4">
          <p className="text-[13.5px] text-label-2 leading-relaxed">
            {confirmDelete?.kind === "account" && (
              <>
                Se eliminará la cuenta <strong className="text-label">{confirmDelete.item.name}</strong>.
                Los movimientos asociados conservarán su historial sin cuenta vinculada.
              </>
            )}
            {confirmDelete?.kind === "position" && (
              <>
                ¿Seguro que quieres eliminar{" "}
                <strong className="text-label">{confirmDelete.item.ticker}</strong> de tu cartera?
              </>
            )}
            {confirmDelete?.kind === "transaction" && (
              <>
                ¿Seguro que quieres eliminar este movimiento de{" "}
                <strong className="text-label">{formatEur(confirmDelete.item.amount)}</strong>?
              </>
            )}
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmDelete(null)}
              className="rounded-lg px-3.5 py-1.5 text-[13px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06]"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => void executeConfirmDelete()}
              className="rounded-lg bg-sys-red/85 hover:bg-sys-red px-3.5 py-1.5 text-[13px] font-medium text-white transition-colors"
            >
              Eliminar
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

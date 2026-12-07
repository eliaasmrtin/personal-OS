import type {
  Account,
  AccountType,
  AssetCategory,
  MarketQuote,
  PortfolioPosition,
  Transaction,
  TransactionCategory,
} from "./types";

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  checking: "Cuenta corriente",
  savings: "Cuenta remunerada",
  cash: "Efectivo",
};

export const ASSET_CATEGORIES: { id: AssetCategory; label: string; color: string }[] = [
  { id: "vanguard_all_cap", label: "Vanguard All-Cap", color: "#0A84FF" },
  { id: "nasdaq_100", label: "Nasdaq 100", color: "#5E5CE6" },
  { id: "gold", label: "Oro", color: "#FFD60A" },
  { id: "emerging_markets", label: "Mercados Emergentes", color: "#30D158" },
  { id: "other", label: "Otros", color: "#8E8E93" },
];

export const ASSET_CATEGORY_MAP = Object.fromEntries(
  ASSET_CATEGORIES.map((c) => [c.id, c]),
) as Record<AssetCategory, { id: AssetCategory; label: string; color: string }>;

export const LIQUIDITY_COLOR = "#40C8E0";

export const TRANSACTION_CATEGORIES: TransactionCategory[] = [
  "Comida",
  "Transporte",
  "Vivienda",
  "Estudios",
  "Ocio",
  "Inversión",
  "Ingresos",
  "Otros",
];

export interface MacroRadarItem {
  symbol: string;
  label: string;
  region: string;
  isFx?: boolean;
}

export const MACRO_RADAR_ITEMS: MacroRadarItem[] = [
  { symbol: "^IBEX", label: "IBEX 35", region: "España" },
  { symbol: "^GSPC", label: "S&P 500", region: "EE. UU." },
  { symbol: "EURUSD=X", label: "EUR / USD", region: "Divisa", isFx: true },
  { symbol: "^NDX", label: "Nasdaq 100", region: "Tecnología" },
  { symbol: "VWCE.DE", label: "Vanguard All-World", region: "Global" },
  { symbol: "GC=F", label: "Oro", region: "Materia prima" },
  { symbol: "EMIM.L", label: "MSCI Emerging IMI", region: "Emergentes" },
];

export const TICKER_PRESETS: {
  ticker: string;
  name: string;
  category: AssetCategory;
}[] = [
  { ticker: "VWCE.DE", name: "Vanguard FTSE All-World UCITS", category: "vanguard_all_cap" },
  { ticker: "VT", name: "Vanguard Total World Stock ETF", category: "vanguard_all_cap" },
  { ticker: "QQQ", name: "Invesco QQQ Trust (Nasdaq 100)", category: "nasdaq_100" },
  { ticker: "EQQQ.DE", name: "Invesco EQQQ Nasdaq-100 UCITS", category: "nasdaq_100" },
  { ticker: "GLD", name: "SPDR Gold Shares", category: "gold" },
  { ticker: "SGLD.L", name: "Invesco Physical Gold ETC", category: "gold" },
  { ticker: "EMIM.L", name: "iShares Core MSCI EM IMI UCITS", category: "emerging_markets" },
  { ticker: "EEM", name: "iShares MSCI Emerging Markets ETF", category: "emerging_markets" },
];

const eurFmt = new Intl.NumberFormat("es-ES", {
  style: "currency",
  currency: "EUR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const numFmt = new Intl.NumberFormat("es-ES", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatEur(value: number, opts?: { signed?: boolean }): string {
  if (!Number.isFinite(value)) return "0,00 €";
  if (opts?.signed && value > 0) return `+${eurFmt.format(value)}`;
  return eurFmt.format(value);
}

export function formatNativePrice(value: number, currency: string, isFx?: boolean): string {
  if (!Number.isFinite(value)) return "—";
  if (isFx) return value.toFixed(4).replace(".", ",");
  if (currency === "EUR") return eurFmt.format(value);
  if (currency === "USD") return `${numFmt.format(value)} $`;
  if (currency === "GBp") return `${numFmt.format(value / 100)} £`;
  if (currency === "GBP") return `${numFmt.format(value)} £`;
  return `${numFmt.format(value)} ${currency}`;
}

export function formatPct(value: number, opts?: { signed?: boolean }): string {
  if (!Number.isFinite(value)) return "0,00 %";
  const prefix = opts?.signed && value > 0 ? "+" : "";
  return `${prefix}${value.toFixed(2).replace(".", ",")} %`;
}

export function buildFullFinanceCsv(params: {
  accounts: Account[];
  positions: PortfolioPosition[];
  quotes: Record<string, MarketQuote>;
  transactions: Transaction[];
  eurUsd?: number;
  filterLabel?: string;
}): string {
  const { accounts, positions, quotes, transactions, eurUsd, filterLabel } = params;
  const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const row = (cols: (string | number)[]) =>
    cols.map((c) => (typeof c === "number" ? String(c) : esc(c))).join(",");

  const accountNames = Object.fromEntries(accounts.map((a) => [a.id, a.name]));
  const liquidity = accounts.reduce((s, a) => s + a.balance, 0);

  const enrichedPositions = positions.map((pos) => {
    const q = quotes[pos.ticker];
    const unitPriceEur = q?.priceEur ?? pos.avgBuyPriceEur;
    const valueEur = pos.shares * unitPriceEur;
    const costEur = pos.shares * pos.avgBuyPriceEur;
    const pnlEur = valueEur - costEur;
    const pnlPct = costEur > 0 ? (pnlEur / costEur) * 100 : 0;
    return { pos, q, unitPriceEur, valueEur, costEur, pnlEur, pnlPct };
  });

  const portfolioValue = enrichedPositions.reduce((s, r) => s + r.valueEur, 0);
  const portfolioCost = enrichedPositions.reduce((s, r) => s + r.costEur, 0);
  const portfolioPnl = portfolioValue - portfolioCost;
  const portfolioPnlPct = portfolioCost > 0 ? (portfolioPnl / portfolioCost) * 100 : 0;
  const netWorth = liquidity + portfolioValue;

  const now = new Date();
  const currentYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const monthTxs = transactions.filter((t) => t.date.startsWith(currentYm));
  const monthIncome = monthTxs.filter((t) => t.type === "income").reduce((s, t) => s + t.amount, 0);
  const monthExpense = monthTxs.filter((t) => t.type === "expense").reduce((s, t) => s + t.amount, 0);
  const monthSavings = monthIncome - monthExpense;
  const monthSavingsPct = monthIncome > 0 ? (monthSavings / monthIncome) * 100 : 0;

  const lines: string[] = [];

  // 1. Resumen patrimonial
  lines.push(row(["RESUMEN PATRIMONIAL (EUR)"]));
  lines.push(row(["Concepto", "Valor", "Detalle"]));
  lines.push(row(["Fecha de exportación", now.toISOString().slice(0, 19).replace("T", " "), ""]));
  if (eurUsd) lines.push(row(["Tipo de cambio EUR/USD", eurUsd.toFixed(4), ""]));
  lines.push(row(["Patrimonio / Dinero Total (EUR)", netWorth.toFixed(2), "Liquidez + Cartera"]));
  lines.push(row(["Liquidez total en cuentas (EUR)", liquidity.toFixed(2), `${accounts.length} cuentas`]));
  lines.push(row(["Valor actual de cartera (EUR)", portfolioValue.toFixed(2), `${positions.length} activos`]));
  lines.push(row(["Coste invertido en cartera (EUR)", portfolioCost.toFixed(2), ""]));
  lines.push(
    row([
      "Plusvalía latente cartera (EUR)",
      portfolioPnl.toFixed(2),
      `${portfolioPnlPct.toFixed(2)} %`,
    ]),
  );
  lines.push(row([`Ingresos mes actual (${currentYm}) (EUR)`, monthIncome.toFixed(2), ""]));
  lines.push(row([`Gastos mes actual (${currentYm}) (EUR)`, monthExpense.toFixed(2), ""]));
  lines.push(
    row([
      `Ahorro neto mes actual (${currentYm}) (EUR)`,
      monthSavings.toFixed(2),
      `${monthSavingsPct.toFixed(2)} %`,
    ]),
  );

  // 2. Cuentas y liquidez
  lines.push("");
  lines.push(row(["CUENTAS Y LIQUIDEZ"]));
  lines.push(row(["Cuenta", "Tipo", "Saldo (EUR)", "Peso sobre patrimonio (%)"]));
  for (const acc of accounts) {
    const weight = netWorth > 0 ? (acc.balance / netWorth) * 100 : 0;
    lines.push(
      row([
        acc.name,
        ACCOUNT_TYPE_LABELS[acc.type],
        acc.balance.toFixed(2),
        weight.toFixed(2),
      ]),
    );
  }

  // 3. Cartera de acciones y fondos
  lines.push("");
  lines.push(row(["CARTERA DE ACCIONES Y FONDOS"]));
  lines.push(
    row([
      "Ticker",
      "Nombre",
      "Categoría",
      "Participaciones",
      "Precio medio compra (EUR)",
      "Cotización actual",
      "Divisa",
      "Cotización actual (EUR)",
      "Variación día (%)",
      "Coste total (EUR)",
      "Valor actual (EUR)",
      "Ganancia/Pérdida (EUR)",
      "Ganancia/Pérdida (%)",
      "Peso sobre patrimonio (%)",
    ]),
  );
  for (const { pos, q, unitPriceEur, valueEur, costEur, pnlEur, pnlPct } of enrichedPositions) {
    const weight = netWorth > 0 ? (valueEur / netWorth) * 100 : 0;
    lines.push(
      row([
        pos.ticker,
        pos.name,
        ASSET_CATEGORY_MAP[pos.category].label,
        pos.shares.toString(),
        pos.avgBuyPriceEur.toFixed(2),
        q ? q.price.toFixed(4) : pos.avgBuyPriceEur.toFixed(2),
        q ? q.currency : "EUR",
        unitPriceEur.toFixed(2),
        q ? q.changePercent.toFixed(2) : "0.00",
        costEur.toFixed(2),
        valueEur.toFixed(2),
        pnlEur.toFixed(2),
        pnlPct.toFixed(2),
        weight.toFixed(2),
      ]),
    );
  }

  // 4. Gastos e ingresos
  lines.push("");
  lines.push(
    row([
      filterLabel ? `GASTOS E INGRESOS (${filterLabel})` : "GASTOS E INGRESOS (HISTORIAL)",
    ]),
  );
  lines.push(
    row([
      "Fecha",
      "Tipo",
      "Categoría",
      "Importe con signo (EUR)",
      "Importe absoluto (EUR)",
      "Cuenta",
      "Nota",
    ]),
  );
  for (const tx of transactions) {
    lines.push(
      row([
        tx.date,
        tx.type === "income" ? "Ingreso" : "Gasto",
        tx.category,
        (tx.type === "income" ? tx.amount : -tx.amount).toFixed(2),
        tx.amount.toFixed(2),
        tx.accountId ? (accountNames[tx.accountId] ?? "Cuenta") : "Sin cuenta",
        tx.note,
      ]),
    );
  }

  return `\uFEFF${lines.join("\n")}`;
}

export function transactionsToCsv(
  rows: Transaction[],
  accountNames: Record<string, string>,
): string {
  const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const header = ["Fecha", "Tipo", "Categoría", "Importe (EUR)", "Cuenta", "Nota"].join(",");
  const lines = rows.map((tx) =>
    [
      tx.date,
      tx.type === "income" ? "Ingreso" : "Gasto",
      esc(tx.category),
      (tx.type === "income" ? tx.amount : -tx.amount).toFixed(2),
      esc(tx.accountId ? (accountNames[tx.accountId] ?? "Cuenta") : "Sin cuenta"),
      esc(tx.note),
    ].join(","),
  );
  return `\uFEFF${[header, ...lines].join("\n")}`;
}

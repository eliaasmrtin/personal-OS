/**
 * Datos iniciales realistas para el Modo Economía cuando aún no hay registros.
 */
import type { Repository } from "./storage";

const FINANCE_SEED_FLAG = "pos:finance-seeded:v1";

function monthDate(day: number): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const safeDay = Math.min(day, now.getDate());
  return `${y}-${m}-${String(Math.max(1, safeDay)).padStart(2, "0")}`;
}

export async function ensureFinanceSeed(repo: Repository): Promise<boolean> {
  const flagKey = `${FINANCE_SEED_FLAG}:${repo.kind}`;
  if (typeof window !== "undefined" && localStorage.getItem(flagKey)) return false;

  const [accounts, positions, txs] = await Promise.all([
    repo.listAccounts(),
    repo.listPositions(),
    repo.listTransactions(),
  ]);

  if (accounts.length > 0 || positions.length > 0 || txs.length > 0) {
    localStorage.setItem(flagKey, "1");
    return false;
  }

  const checking = await repo.createAccount({
    name: "Cuenta Corriente",
    type: "checking",
    balance: 2450,
    position: 0,
  });
  await repo.createAccount({
    name: "Cuenta Remunerada",
    type: "savings",
    balance: 6800,
    position: 1,
  });
  const cash = await repo.createAccount({
    name: "Efectivo",
    type: "cash",
    balance: 180,
    position: 2,
  });

  await Promise.all([
    repo.createPosition({
      ticker: "VWCE.DE",
      name: "Vanguard FTSE All-World UCITS",
      category: "vanguard_all_cap",
      shares: 32,
      avgBuyPriceEur: 124.5,
    }),
    repo.createPosition({
      ticker: "QQQ",
      name: "Invesco QQQ Trust (Nasdaq 100)",
      category: "nasdaq_100",
      shares: 5,
      avgBuyPriceEur: 430,
    }),
    repo.createPosition({
      ticker: "GLD",
      name: "SPDR Gold Shares",
      category: "gold",
      shares: 8,
      avgBuyPriceEur: 215,
    }),
    repo.createPosition({
      ticker: "EMIM.L",
      name: "iShares Core MSCI EM IMI",
      category: "emerging_markets",
      shares: 40,
      avgBuyPriceEur: 36.2,
    }),
  ]);

  await Promise.all([
    repo.createTransaction({
      accountId: checking.id,
      type: "income",
      amount: 2350,
      category: "Ingresos",
      date: monthDate(1),
      note: "Nómina mensual",
    }),
    repo.createTransaction({
      accountId: checking.id,
      type: "expense",
      amount: 780,
      category: "Vivienda",
      date: monthDate(2),
      note: "Alquiler",
    }),
    repo.createTransaction({
      accountId: checking.id,
      type: "expense",
      amount: 350,
      category: "Inversión",
      date: monthDate(3),
      note: "Aportación periódica cartera indexada",
    }),
    repo.createTransaction({
      accountId: checking.id,
      type: "expense",
      amount: 245.8,
      category: "Comida",
      date: monthDate(5),
      note: "Compra mensual supermercado",
    }),
    repo.createTransaction({
      accountId: checking.id,
      type: "expense",
      amount: 32,
      category: "Transporte",
      date: monthDate(6),
      note: "Abono transporte",
    }),
    repo.createTransaction({
      accountId: checking.id,
      type: "expense",
      amount: 48.5,
      category: "Estudios",
      date: monthDate(7),
      note: "Bibliografía técnica",
    }),
    repo.createTransaction({
      accountId: cash.id,
      type: "expense",
      amount: 44,
      category: "Ocio",
      date: monthDate(8),
      note: "Cena fin de semana",
    }),
  ]);

  localStorage.setItem(flagKey, "1");
  return true;
}

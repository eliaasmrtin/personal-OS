// Modelos de dominio compartidos por UI, repositorios y API.

export interface Subject {
  id: string;
  name: string;
  color: string;
  icon: string;
  position: number;
  createdAt: string;
  updatedAt: string;
}

export type SubjectInput = Pick<Subject, "name" | "color" | "icon"> & { position?: number };

export interface Note {
  id: string;
  subjectId: string;
  title: string;
  content: string;
  createdAt: string;
  updatedAt: string;
}

export type NoteInput = Pick<Note, "title" | "content">;

export interface PdfDocument {
  id: string;
  subjectId: string;
  name: string;
  size: number;
  storagePath: string;
  createdAt: string;
}

export type ChatRole = "user" | "assistant";

export interface ChatMessage {
  id: string;
  role: ChatRole;
  content: string;
  /** Etiqueta corta mostrada en la burbuja cuando el mensaje viene de una acción rápida. */
  label?: string;
  error?: boolean;
}

export type StudyAction = "summarize" | "explain_formula" | "exam_questions" | "improve_latex";

/** Cuerpo de la petición a /api/ai/study */
export interface StudyRequestBody {
  messages: { role: ChatRole; content: string }[];
  action?: StudyAction;
  selection?: string;
  note?: { title: string; content: string } | null;
  pdf?: { name: string; base64: string } | null;
  subjectName?: string;
}

// -----------------------------------------------------------------------------
// Fase 2 · Modo Economía
// -----------------------------------------------------------------------------

export type AccountType = "checking" | "savings" | "cash";

export interface Account {
  id: string;
  name: string;
  type: AccountType;
  balance: number;
  position: number;
  createdAt: string;
  updatedAt: string;
}

export type AccountInput = Pick<Account, "name" | "type" | "balance"> & { position?: number };

export type AssetCategory =
  | "vanguard_all_cap"
  | "nasdaq_100"
  | "gold"
  | "emerging_markets"
  | "other";

export interface PortfolioPosition {
  id: string;
  ticker: string;
  name: string;
  category: AssetCategory;
  shares: number;
  avgBuyPriceEur: number;
  createdAt: string;
  updatedAt: string;
}

export type PortfolioPositionInput = Pick<
  PortfolioPosition,
  "ticker" | "name" | "category" | "shares" | "avgBuyPriceEur"
>;

export type TransactionType = "expense" | "income";

export type TransactionCategory =
  | "Comida"
  | "Transporte"
  | "Vivienda"
  | "Estudios"
  | "Ocio"
  | "Inversión"
  | "Ingresos"
  | "Otros";

export interface Transaction {
  id: string;
  accountId: string | null;
  type: TransactionType;
  amount: number;
  category: TransactionCategory;
  /** Formato YYYY-MM-DD */
  date: string;
  note: string;
  createdAt: string;
}

export type TransactionInput = Pick<
  Transaction,
  "accountId" | "type" | "amount" | "category" | "date" | "note"
>;

export interface MarketQuote {
  symbol: string;
  shortName: string;
  currency: string;
  price: number;
  prevClose: number;
  change: number;
  changePercent: number;
  priceEur: number;
  prevCloseEur: number;
  sparkline: number[];
  stale?: boolean;
}

export interface QuotesResponse {
  quotes: Record<string, MarketQuote>;
  fx: { eurUsd: number; eurGbp: number };
  updatedAt: string;
  fallbackUsed: boolean;
  warning?: string;
}

export type FinanceAction = "diversification" | "expenses" | "markets" | "asset_analysis";

export interface FinanceAIRequestBody {
  messages: { role: ChatRole; content: string }[];
  action?: FinanceAction;
  summary: string;
}

export interface AssetSearchResult {
  symbol: string;
  name: string;
  quoteType: string;
  exchange: string;
}

export type ChartRange = "1D" | "1S" | "1M" | "3M" | "6M" | "1A" | "5A";

export interface AssetChartPoint {
  timestamp: number;
  label: string;
  price: number;
}

export interface AssetDetail {
  symbol: string;
  name: string;
  quoteType: string;
  exchange: string;
  currency: string;
  price: number;
  priceEur: number;
  prevClose: number;
  dayChange: number;
  dayChangePercent: number;
  periodChange: number;
  periodChangePercent: number;
  dayHigh: number | null;
  dayLow: number | null;
  fiftyTwoWeekHigh: number | null;
  fiftyTwoWeekLow: number | null;
  volume: number | null;
  requestedRange: ChartRange;
  effectiveRange: ChartRange;
  dailyNavNote?: boolean;
  points: AssetChartPoint[];
  updatedAt: string;
}

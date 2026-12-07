/**
 * Proveedor de cotizaciones, búsqueda y gráficas multi-rango en servidor.
 * - Implementación por defecto: Yahoo Finance v8 (chart) y v1 (search).
 * - Caché corta de 30 s para cotizaciones en vivo (saltable con ?fresh=1).
 * - Conversión automática a EUR usando EURUSD=X y EURGBP=X.
 */
import "server-only";
import type {
  AssetChartPoint,
  AssetDetail,
  AssetSearchResult,
  ChartRange,
  MarketQuote,
  QuotesResponse,
} from "./types";

const CACHE_TTL_MS = 30 * 1000;
const DETAIL_TTL_MS = 20 * 1000;
const SEARCH_TTL_MS = 2 * 60 * 1000;
const SYMBOL_RE = /^[A-Z0-9.^=-]{1,20}$/;

const RANGE_MAP: Record<ChartRange, { yahooRange: string; interval: string }> = {
  "1D": { yahooRange: "1d", interval: "5m" },
  "1S": { yahooRange: "5d", interval: "15m" },
  "1M": { yahooRange: "1mo", interval: "1d" },
  "3M": { yahooRange: "3mo", interval: "1d" },
  "6M": { yahooRange: "6mo", interval: "1d" },
  "1A": { yahooRange: "1y", interval: "1d" },
  "3A": { yahooRange: "3y", interval: "1wk" },
  "5A": { yahooRange: "5y", interval: "1wk" },
  MAX: { yahooRange: "max", interval: "1mo" },
};

interface RawChartQuote {
  symbol: string;
  shortName: string;
  currency: string;
  price: number;
  prevClose: number;
  sparkline: number[];
  stale?: boolean;
}

interface YahooChartPayload {
  chart?: {
    result?: Array<{
      meta?: {
        symbol?: string;
        shortName?: string;
        longName?: string;
        instrumentType?: string;
        exchangeName?: string;
        fullExchangeName?: string;
        currency?: string;
        regularMarketPrice?: number;
        chartPreviousClose?: number;
        previousClose?: number;
        regularMarketDayHigh?: number;
        regularMarketDayLow?: number;
        fiftyTwoWeekHigh?: number;
        fiftyTwoWeekLow?: number;
        regularMarketVolume?: number;
      };
      timestamp?: number[];
      indicators?: { quote?: Array<{ close?: Array<number | null> }> };
    }>;
  };
}

export interface QuoteProvider {
  readonly id: string;
  getRawQuote(symbol: string, forceFresh?: boolean): Promise<RawChartQuote>;
}

const quoteCache = new Map<string, { data: RawChartQuote; expiresAt: number }>();
const detailCache = new Map<string, { data: AssetDetail; expiresAt: number }>();
const searchCache = new Map<string, { data: AssetSearchResult[]; expiresAt: number }>();

const FALLBACK_SNAPSHOTS: Record<string, Omit<RawChartQuote, "symbol">> = {
  "^IBEX": {
    shortName: "IBEX 35",
    currency: "EUR",
    price: 19466.3,
    prevClose: 19590.0,
    sparkline: [19240, 19310, 19385, 19450, 19520, 19590, 19466.3],
  },
  "^GSPC": {
    shortName: "S&P 500",
    currency: "USD",
    price: 7297.07,
    prevClose: 7340.5,
    sparkline: [7410, 7385, 7360, 7330, 7355, 7340.5, 7297.07],
  },
  "EURUSD=X": {
    shortName: "EUR/USD",
    currency: "USD",
    price: 1.0826,
    prevClose: 1.084,
    sparkline: [1.091, 1.089, 1.087, 1.085, 1.0845, 1.084, 1.0826],
  },
  "EURGBP=X": {
    shortName: "EUR/GBP",
    currency: "GBP",
    price: 0.854,
    prevClose: 0.855,
    sparkline: [0.856, 0.855, 0.854],
  },
  "^NDX": {
    shortName: "Nasdaq 100",
    currency: "USD",
    price: 26895.39,
    prevClose: 27080.0,
    sparkline: [27400, 27310, 27220, 27140, 27110, 27080, 26895.39],
  },
  "VWCE.DE": {
    shortName: "Vanguard FTSE All-World",
    currency: "EUR",
    price: 168.96,
    prevClose: 169.4,
    sparkline: [170.2, 169.9, 169.5, 169.1, 169.3, 169.4, 168.96],
  },
  "GC=F": {
    shortName: "Gold Futures",
    currency: "USD",
    price: 3785.2,
    prevClose: 3768.0,
    sparkline: [3710, 3725, 3740, 3755, 3760, 3768, 3785.2],
  },
  "EMIM.L": {
    shortName: "iShares Core MSCI EM IMI",
    currency: "GBp",
    price: 3739,
    prevClose: 3752,
    sparkline: [3780, 3772, 3765, 3758, 3755, 3752, 3739],
  },
  QQQ: {
    shortName: "Invesco QQQ Trust",
    currency: "USD",
    price: 625.4,
    prevClose: 629.1,
    sparkline: [634, 632, 631, 629.5, 629.1, 625.4],
  },
  GLD: {
    shortName: "SPDR Gold Shares",
    currency: "USD",
    price: 348.2,
    prevClose: 346.5,
    sparkline: [341, 343, 344.8, 345.9, 346.5, 348.2],
  },
};

async function fetchYahooJson<T>(pathAndQuery: string): Promise<T> {
  const headers = {
    "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36",
    Accept: "application/json",
  };
  for (const host of ["query1.finance.yahoo.com", "query2.finance.yahoo.com"]) {
    try {
      const res = await fetch(`https://${host}${pathAndQuery}`, {
        headers,
        cache: "no-store",
        signal: AbortSignal.timeout(6500),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as T;
    } catch (err) {
      if (host === "query2.finance.yahoo.com") throw err;
    }
  }
  throw new Error("Sin respuesta del proveedor de mercado.");
}

class YahooQuoteProvider implements QuoteProvider {
  readonly id = "yahoo";

  async getRawQuote(symbol: string, forceFresh = false): Promise<RawChartQuote> {
    const key = symbol.toUpperCase();
    const cached = quoteCache.get(key);
    if (!forceFresh && cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }

    try {
      const json = await fetchYahooJson<YahooChartPayload>(
        `/v8/finance/chart/${encodeURIComponent(key)}?interval=1d&range=1mo`,
      );
      const result = json.chart?.result?.[0];
      const meta = result?.meta;
      if (!meta) throw new Error(`Sin datos de mercado para ${key}`);

      const rawCloses = result?.indicators?.quote?.[0]?.close ?? [];
      const closes = rawCloses.filter(
        (n): n is number => typeof n === "number" && Number.isFinite(n),
      );

      const price =
        typeof meta.regularMarketPrice === "number" &&
        Number.isFinite(meta.regularMarketPrice) &&
        meta.regularMarketPrice > 0
          ? meta.regularMarketPrice
          : (closes.at(-1) ?? 0);

      if (!Number.isFinite(price) || price <= 0) {
        throw new Error(`Sin precio válido para ${key}`);
      }

      const candidatePrev =
        closes.length >= 2
          ? closes[closes.length - 2]
          : (meta.previousClose ?? meta.chartPreviousClose ?? price);
      const prevClose =
        typeof candidatePrev === "number" && Number.isFinite(candidatePrev) && candidatePrev > 0
          ? candidatePrev
          : price;

      const data: RawChartQuote = {
        symbol: key,
        shortName: meta.shortName || meta.longName || key,
        currency: meta.currency || "USD",
        price,
        prevClose,
        sparkline: closes.length >= 2 ? closes.slice(-20) : [prevClose, price],
      };
      quoteCache.set(key, { data, expiresAt: Date.now() + CACHE_TTL_MS });
      return data;
    } catch (err) {
      if (cached) return { ...cached.data, stale: true };
      const snap = FALLBACK_SNAPSHOTS[key];
      if (snap) return { symbol: key, ...snap, stale: true };
      throw err;
    }
  }
}

const activeProvider: QuoteProvider = new YahooQuoteProvider();

export function convertToEur(
  amount: number,
  currency: string,
  eurUsd: number,
  eurGbp: number,
): number {
  if (!Number.isFinite(amount)) return 0;
  const safeUsd = Number.isFinite(eurUsd) && eurUsd > 0 ? eurUsd : 1.0826;
  const safeGbp = Number.isFinite(eurGbp) && eurGbp > 0 ? eurGbp : 0.854;
  switch (currency) {
    case "EUR":
      return amount;
    case "USD":
      return amount / safeUsd;
    case "GBP":
      return amount / safeGbp;
    case "GBp":
      return (amount * 0.01) / safeGbp;
    default:
      return amount;
  }
}

export async function getFxRates(forceFresh = false): Promise<{ eurUsd: number; eurGbp: number }> {
  const [usdRes, gbpRes] = await Promise.allSettled([
    activeProvider.getRawQuote("EURUSD=X", forceFresh),
    activeProvider.getRawQuote("EURGBP=X", forceFresh),
  ]);
  return {
    eurUsd: usdRes.status === "fulfilled" && usdRes.value.price > 0 ? usdRes.value.price : 1.0826,
    eurGbp: gbpRes.status === "fulfilled" && gbpRes.value.price > 0 ? gbpRes.value.price : 0.854,
  };
}

export function sanitizeSymbols(rawSymbols: string[]): string[] {
  const unique = new Set<string>();
  for (const s of rawSymbols) {
    const clean = s.trim().toUpperCase();
    if (clean && SYMBOL_RE.test(clean)) unique.add(clean);
  }
  return Array.from(unique).slice(0, 32);
}

export function isValidSymbol(symbol: string): boolean {
  return SYMBOL_RE.test(symbol.trim().toUpperCase());
}

export async function fetchMarketQuotes(
  symbols: string[],
  forceFresh = false,
): Promise<QuotesResponse> {
  const list = sanitizeSymbols(symbols);
  const withFx = Array.from(new Set([...list, "EURUSD=X", "EURGBP=X"]));

  const settled = await Promise.allSettled(
    withFx.map((sym) => activeProvider.getRawQuote(sym, forceFresh)),
  );

  const rawMap = new Map<string, RawChartQuote>();
  let fallbackUsed = false;
  const failedSymbols: string[] = [];

  settled.forEach((res, idx) => {
    const sym = withFx[idx];
    if (res.status === "fulfilled") {
      rawMap.set(sym, res.value);
      if (res.value.stale) fallbackUsed = true;
    } else {
      fallbackUsed = true;
      failedSymbols.push(sym);
    }
  });

  const rawUsd = rawMap.get("EURUSD=X")?.price;
  const rawGbp = rawMap.get("EURGBP=X")?.price;
  const eurUsd = typeof rawUsd === "number" && Number.isFinite(rawUsd) && rawUsd > 0 ? rawUsd : 1.0826;
  const eurGbp = typeof rawGbp === "number" && Number.isFinite(rawGbp) && rawGbp > 0 ? rawGbp : 0.854;

  const quotes: Record<string, MarketQuote> = {};
  for (const sym of list) {
    const raw = rawMap.get(sym);
    if (!raw || !Number.isFinite(raw.price)) continue;
    const safePrev =
      Number.isFinite(raw.prevClose) && raw.prevClose > 0 ? raw.prevClose : raw.price;
    const change = raw.price - safePrev;
    const changePercent = safePrev > 0 ? (change / safePrev) * 100 : 0;

    quotes[sym] = {
      symbol: raw.symbol,
      shortName: raw.shortName,
      currency: raw.currency,
      price: raw.price,
      prevClose: safePrev,
      change: Number.isFinite(change) ? change : 0,
      changePercent: Number.isFinite(changePercent) ? changePercent : 0,
      priceEur: convertToEur(raw.price, raw.currency, eurUsd, eurGbp),
      prevCloseEur: convertToEur(safePrev, raw.currency, eurUsd, eurGbp),
      sparkline: raw.sparkline,
      stale: raw.stale,
    };
  }

  let warning: string | undefined;
  if (failedSymbols.length > 0) {
    warning = `Sin cotización en vivo para: ${failedSymbols.join(", ")}.`;
  } else if (fallbackUsed) {
    warning = "Cotizaciones en modo de referencia (sin conexión con el proveedor).";
  }

  return {
    quotes,
    fx: { eurUsd, eurGbp },
    updatedAt: new Date().toISOString(),
    fallbackUsed,
    warning,
  };
}

export async function searchMarketAssets(query: string): Promise<AssetSearchResult[]> {
  const clean = query.trim();
  if (!clean) return [];
  const cacheKey = clean.toLowerCase();
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.data;

  const json = await fetchYahooJson<{
    quotes?: Array<{
      symbol?: string;
      shortname?: string;
      longname?: string;
      quoteType?: string;
      exchDisp?: string;
      exchange?: string;
    }>;
  }>(`/v1/finance/search?q=${encodeURIComponent(clean)}&quotesCount=10&newsCount=0`);

  const results: AssetSearchResult[] = [];
  for (const item of json.quotes ?? []) {
    if (!item.symbol) continue;
    results.push({
      symbol: item.symbol.toUpperCase(),
      name: item.shortname || item.longname || item.symbol.toUpperCase(),
      quoteType: item.quoteType || "EQUITY",
      exchange: item.exchDisp || item.exchange || "",
    });
  }

  searchCache.set(cacheKey, { data: results, expiresAt: Date.now() + SEARCH_TTL_MS });
  return results;
}

function formatPointLabel(tsSec: number, range: ChartRange): string {
  const d = new Date(tsSec * 1000);
  if (range === "1D") {
    return d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
  }
  if (range === "1S") {
    return d.toLocaleString("es-ES", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  if (range === "1A" || range === "3A" || range === "5A" || range === "MAX") {
    return d.toLocaleDateString("es-ES", { month: "short", year: "2-digit" });
  }
  return d.toLocaleDateString("es-ES", { day: "2-digit", month: "short" });
}

export async function fetchAssetDetail(
  rawSymbol: string,
  requestedRange: ChartRange,
  forceFresh = false,
): Promise<AssetDetail> {
  const symbol = rawSymbol.trim().toUpperCase();
  const cacheKey = `${symbol}:${requestedRange}`;
  const cached = detailCache.get(cacheKey);
  if (!forceFresh && cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const loadRange = async (range: ChartRange) => {
    const cfg = RANGE_MAP[range];
    const payload = await fetchYahooJson<YahooChartPayload>(
      `/v8/finance/chart/${encodeURIComponent(symbol)}?range=${cfg.yahooRange}&interval=${cfg.interval}`,
    );
    const result = payload.chart?.result?.[0];
    if (!result?.meta) throw new Error(`No se encontraron datos para ${symbol}`);
    const timestamps = result.timestamp ?? [];
    const closes = result.indicators?.quote?.[0]?.close ?? [];
    const points: AssetChartPoint[] = [];
    for (let i = 0; i < timestamps.length; i++) {
      const c = closes[i];
      if (typeof c === "number" && Number.isFinite(c)) {
        points.push({
          timestamp: timestamps[i],
          label: formatPointLabel(timestamps[i], range),
          price: c,
        });
      }
    }
    return { meta: result.meta, points };
  };

  const [initialRes, dailyRes, fx] = await Promise.all([
    loadRange(requestedRange),
    requestedRange === "1M" ? Promise.resolve(null) : loadRange("1M").catch(() => null),
    getFxRates(forceFresh),
  ]);

  let { meta, points } = initialRes;
  let effectiveRange = requestedRange;
  let dailyNavNote = false;

  // Los fondos de inversión (VL diario) no devuelven puntos intradía en 1D; usamos 1M automáticamente.
  if (requestedRange === "1D" && points.length < 2 && dailyRes && dailyRes.points.length >= 2) {
    meta = dailyRes.meta;
    points = dailyRes.points;
    effectiveRange = "1M";
    dailyNavNote = true;
  }

  const rawPrice =
    typeof meta.regularMarketPrice === "number" && Number.isFinite(meta.regularMarketPrice)
      ? meta.regularMarketPrice
      : (points.at(-1)?.price ?? 0);
  const price = Number.isFinite(rawPrice) ? rawPrice : 0;

  // Referencia de cierre anterior para variación diaria
  const dailyPoints = dailyRes?.points ?? points;
  const candidatePrevClose =
    dailyPoints.length >= 2
      ? dailyPoints[dailyPoints.length - 2].price
      : (meta.previousClose ?? meta.chartPreviousClose ?? price);
  const prevClose =
    typeof candidatePrevClose === "number" && Number.isFinite(candidatePrevClose) && candidatePrevClose > 0
      ? candidatePrevClose
      : price;

  const dayChange = Number.isFinite(price - prevClose) ? price - prevClose : 0;
  const dayChangePercent = prevClose > 0 && Number.isFinite(dayChange) ? (dayChange / prevClose) * 100 : 0;

  const firstPrice = points[0]?.price ?? prevClose;
  const safeFirstPrice = Number.isFinite(firstPrice) && firstPrice > 0 ? firstPrice : prevClose;
  const periodChange = Number.isFinite(price - safeFirstPrice) ? price - safeFirstPrice : 0;
  const periodChangePercent =
    safeFirstPrice > 0 && Number.isFinite(periodChange) ? (periodChange / safeFirstPrice) * 100 : 0;

  const currency = meta.currency || "USD";
  const detail: AssetDetail = {
    symbol,
    name: meta.longName || meta.shortName || symbol,
    quoteType: meta.instrumentType || "EQUITY",
    exchange: meta.fullExchangeName || meta.exchangeName || "",
    currency,
    price,
    priceEur: convertToEur(price, currency, fx.eurUsd, fx.eurGbp),
    prevClose,
    dayChange,
    dayChangePercent,
    periodChange,
    periodChangePercent,
    dayHigh: typeof meta.regularMarketDayHigh === "number" ? meta.regularMarketDayHigh : null,
    dayLow: typeof meta.regularMarketDayLow === "number" ? meta.regularMarketDayLow : null,
    fiftyTwoWeekHigh: typeof meta.fiftyTwoWeekHigh === "number" ? meta.fiftyTwoWeekHigh : null,
    fiftyTwoWeekLow: typeof meta.fiftyTwoWeekLow === "number" ? meta.fiftyTwoWeekLow : null,
    volume: typeof meta.regularMarketVolume === "number" ? meta.regularMarketVolume : null,
    requestedRange,
    effectiveRange,
    dailyNavNote: dailyNavNote || undefined,
    points,
    updatedAt: new Date().toISOString(),
  };

  detailCache.set(cacheKey, { data: detail, expiresAt: Date.now() + DETAIL_TTL_MS });
  return detail;
}

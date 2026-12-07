/**
 * Herramientas web y de mercado en servidor para evitar alucinaciones y consultar
 * fuentes actualizadas sin depender de cuotas externas de grounding.
 */
import "server-only";
import type { AIToolDefinition, AIToolHandlerResult } from "./ai";
import { formatEur, formatNativePrice, formatPct } from "./finance-catalog";
import { fetchAssetDetail, searchMarketAssets } from "./finance-quotes";
import type { AISource } from "./types";

interface SearchHit {
  title: string;
  url: string;
  snippet: string;
  publisher: string;
}

const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (PersonalOS/2.0)";

export const WEB_TOOL_DEFINITIONS: AIToolDefinition[] = [
  {
    name: "web_search",
    description:
      "Busca información actualizada y verificable en internet (noticias, datos macro, comisiones/TER de fondos, bibliografía, conceptos científicos). Úsala siempre antes de responder hechos recientes o externos que no estén en el contexto.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Consulta de búsqueda clara y específica.",
        },
        scope: {
          type: "string",
          enum: ["general", "news", "academic", "finance"],
          description: "Ámbito prioritario de la búsqueda.",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "read_webpage",
    description:
      "Descarga y lee el texto principal de una URL pública (http/https) para comprobar datos completos de un artículo, documentación o ficha de producto.",
    parameters: {
      type: "object",
      properties: {
        url: { type: "string", description: "URL completa http:// o https://" },
      },
      required: ["url"],
    },
  },
];

export const MARKET_LOOKUP_TOOL_DEFINITION: AIToolDefinition = {
  name: "lookup_market_asset",
  description:
    "Consulta la cotización en vivo, conversión a EUR, variación diaria y de 6 meses y rango 52 semanas de cualquier acción, ETF, fondo o índice por nombre o ticker.",
  parameters: {
    type: "object",
    properties: {
      query: {
        type: "string",
        description: "Ticker o nombre del activo (ej. 'AAPL', 'Inditex', 'VWCE.DE', '0P00000RQB').",
      },
    },
    required: ["query"],
  },
};

function decodeXmlEntities(str: string): string {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function searchGoogleNews(query: string): Promise<SearchHit[]> {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=es&gl=ES&ceid=ES:es`;
  const res = await fetch(url, {
    headers: { "User-Agent": UA },
    signal: AbortSignal.timeout(4500),
  });
  if (!res.ok) return [];
  const xml = await res.text();
  const items = xml.match(/<item>[\s\S]*?<\/item>/g) ?? [];
  const hits: SearchHit[] = [];
  for (const item of items.slice(0, 5)) {
    const title = decodeXmlEntities(item.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "");
    const link = (item.match(/<link>([\s\S]*?)<\/link>/)?.[1] ?? "").trim();
    const source = decodeXmlEntities(item.match(/<source[^>]*>([\s\S]*?)<\/source>/)?.[1] ?? "Google News");
    const pubDate = decodeXmlEntities(item.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] ?? "");
    if (title && link) {
      hits.push({
        title,
        url: link,
        publisher: source,
        snippet: pubDate ? `Publicado: ${pubDate}` : title,
      });
    }
  }
  return hits;
}

async function searchWikipedia(lang: "es" | "en", query: string): Promise<SearchHit[]> {
  const url = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
    query,
  )}&srlimit=3&format=json&origin=*`;
  const res = await fetch(url, {
    headers: { "User-Agent": UA },
    signal: AbortSignal.timeout(4500),
  });
  if (!res.ok) return [];
  const json = (await res.json()) as {
    query?: { search?: Array<{ title?: string; snippet?: string }> };
  };
  const hits: SearchHit[] = [];
  for (const item of json.query?.search ?? []) {
    if (!item.title) continue;
    hits.push({
      title: item.title,
      url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(item.title.replace(/ /g, "_"))}`,
      publisher: `Wikipedia (${lang.toUpperCase()})`,
      snippet: decodeXmlEntities(item.snippet ?? ""),
    });
  }
  return hits;
}

async function searchArxiv(query: string): Promise<SearchHit[]> {
  const url = `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(query)}&max_results=3`;
  const res = await fetch(url, {
    headers: { "User-Agent": UA },
    signal: AbortSignal.timeout(4500),
  });
  if (!res.ok) return [];
  const xml = await res.text();
  const entries = xml.match(/<entry>[\s\S]*?<\/entry>/g) ?? [];
  const hits: SearchHit[] = [];
  for (const entry of entries) {
    const title = decodeXmlEntities(entry.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "");
    const link = (entry.match(/<id>([\s\S]*?)<\/id>/)?.[1] ?? "").trim();
    const summary = decodeXmlEntities(entry.match(/<summary>([\s\S]*?)<\/summary>/)?.[1] ?? "");
    if (title && link) {
      hits.push({
        title,
        url: link,
        publisher: "arXiv",
        snippet: summary.slice(0, 320),
      });
    }
  }
  return hits;
}

async function searchYahooNews(query: string): Promise<SearchHit[]> {
  const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=3&newsCount=4`;
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "application/json" },
    signal: AbortSignal.timeout(4500),
  });
  if (!res.ok) return [];
  const json = (await res.json()) as {
    news?: Array<{ title?: string; link?: string; publisher?: string }>;
  };
  const hits: SearchHit[] = [];
  for (const n of json.news ?? []) {
    if (n.title && n.link) {
      hits.push({
        title: n.title,
        url: n.link,
        publisher: n.publisher || "Yahoo Finance",
        snippet: n.title,
      });
    }
  }
  return hits;
}

function isBlockedHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || h === "::1" || h === "[::1]") {
    return true;
  }
  if (/^127\.|^10\.|^192\.168\.|^0\.|^169\.254\./.test(h)) return true;
  const m172 = h.match(/^172\.(\d+)\./);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

async function runWebSearch(query: string, scope: string): Promise<AIToolHandlerResult> {
  const tasks: Promise<SearchHit[]>[] = [
    searchGoogleNews(query),
    searchWikipedia("es", query),
    searchWikipedia("en", query),
  ];
  if (scope === "academic") tasks.push(searchArxiv(query));
  if (scope === "finance") tasks.push(searchYahooNews(query));

  const settled = await Promise.allSettled(tasks);
  const allHits: SearchHit[] = [];
  for (const res of settled) {
    if (res.status === "fulfilled") allHits.push(...res.value);
  }

  // Deduplicar por URL
  const seen = new Set<string>();
  const uniqueHits: SearchHit[] = [];
  for (const h of allHits) {
    if (!seen.has(h.url)) {
      seen.add(h.url);
      uniqueHits.push(h);
    }
  }

  const top = uniqueHits.slice(0, 8);
  const sources: AISource[] = top.slice(0, 6).map((h) => ({
    title: h.title,
    url: h.url,
    publisher: h.publisher,
  }));

  return {
    statusLabel: `Buscando "${query}" en internet…`,
    sources,
    result: {
      query,
      results: top,
      note:
        top.length === 0
          ? "No se encontraron resultados externos para esta consulta."
          : "Usa exclusivamente estos resultados verificados y cita las fuentes relevantes.",
    },
  };
}

async function runReadWebpage(rawUrl: string): Promise<AIToolHandlerResult> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { result: { error: "URL inválida." } };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { result: { error: "Solo se permiten URLs http o https." } };
  }
  if (isBlockedHost(parsed.hostname)) {
    return { result: { error: "Host local o privado no permitido." } };
  }

  try {
    const res = await fetch(parsed.toString(), {
      headers: { "User-Agent": UA, Accept: "text/html,text/plain;q=0.9" },
      signal: AbortSignal.timeout(5500),
    });
    if (!res.ok) return { result: { error: `HTTP ${res.status} al leer ${parsed.hostname}` } };
    const html = await res.text();
    const title = decodeXmlEntities(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? parsed.hostname);
    const cleaned = html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 7500);

    return {
      statusLabel: `Leyendo ${parsed.hostname}…`,
      sources: [{ title, url: parsed.toString(), publisher: parsed.hostname }],
      result: { url: parsed.toString(), title, content: cleaned },
    };
  } catch (err) {
    return {
      result: { error: err instanceof Error ? err.message : "No se pudo descargar la página." },
    };
  }
}

async function runMarketLookup(query: string): Promise<AIToolHandlerResult> {
  try {
    const matches = await searchMarketAssets(query);
    const best = matches[0]?.symbol ?? query.trim().toUpperCase();
    const detail = await fetchAssetDetail(best, "6M", true);

    return {
      statusLabel: `Consultando cotización de ${detail.symbol}…`,
      result: {
        symbol: detail.symbol,
        name: detail.name,
        quoteType: detail.quoteType,
        exchange: detail.exchange,
        currency: detail.currency,
        priceFormatted: formatNativePrice(detail.price, detail.currency),
        priceEurFormatted: formatEur(detail.priceEur),
        priceEur: detail.priceEur,
        dayChangePercent: formatPct(detail.dayChangePercent, { signed: true }),
        sixMonthChangePercent: formatPct(detail.periodChangePercent, { signed: true }),
        fiftyTwoWeekLow: detail.fiftyTwoWeekLow,
        fiftyTwoWeekHigh: detail.fiftyTwoWeekHigh,
        alternatives: matches.slice(1, 5),
      },
    };
  } catch (err) {
    return {
      result: { error: err instanceof Error ? err.message : `Sin datos para "${query}".` },
    };
  }
}

export async function tryHandleWebTool(
  name: string,
  args: Record<string, unknown>,
): Promise<AIToolHandlerResult | null> {
  if (name === "web_search") {
    const query = typeof args.query === "string" ? args.query : "";
    const scope = typeof args.scope === "string" ? args.scope : "general";
    if (!query.trim()) return { result: { error: "Falta query." } };
    return runWebSearch(query, scope);
  }
  if (name === "read_webpage") {
    const url = typeof args.url === "string" ? args.url : "";
    return runReadWebpage(url);
  }
  if (name === "lookup_market_asset") {
    const query = typeof args.query === "string" ? args.query : "";
    if (!query.trim()) return { result: { error: "Falta query." } };
    return runMarketLookup(query);
  }
  return null;
}

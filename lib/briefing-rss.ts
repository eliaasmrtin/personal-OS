import "server-only";
import {
  BRIEFING_CATEGORIES,
  resolveActiveFeeds,
} from "./briefing-catalog";
import type {
  BriefingCategory,
  BriefingFeedSource,
  BriefingNewsItem,
  BriefingPreferencesInput,
  DailyBriefingInput,
} from "./types";

const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) PersonalOS/3.0 Safari/537.36";

export interface RssCandidate {
  refId: number;
  title: string;
  summary: string;
  url: string;
  source: string;
  category: BriefingCategory;
  publishedAt: string;
}

function isBlockedHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (
    h === "localhost" ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    h === "::1" ||
    h === "[::1]"
  ) {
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

export function isValidPublicFeedUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    return !isBlockedHost(parsed.hostname);
  } catch {
    return false;
  }
}

function decodeHtmlAndXml(raw: string): string {
  const unwrapped = raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  return unwrapped
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&mdash;/g, "—")
    .replace(/&ndash;/g, "–")
    .replace(/&hellip;/g, "…")
    .replace(/&ldquo;|&rdquo;/g, '"')
    .replace(/&lsquo;|&rsquo;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTag(block: string, tagNames: string[]): string {
  for (const tag of tagNames) {
    const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i");
    const m = block.match(re);
    if (m?.[1]) return m[1];
  }
  return "";
}

function extractAtomLink(block: string): string {
  const linkTags = block.match(/<link\b[^>]*>/gi) ?? [];
  for (const tag of linkTags) {
    const rel = tag.match(/\brel=["']([^"']+)["']/i)?.[1]?.toLowerCase();
    const href = tag.match(/\bhref=["']([^"']+)["']/i)?.[1];
    if (href && (!rel || rel === "alternate")) return href.trim();
  }
  const rssLink = extractTag(block, ["link", "guid"]);
  return rssLink.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").trim();
}

function normalizeDate(raw: string): string {
  const clean = decodeHtmlAndXml(raw);
  if (!clean) return new Date().toISOString();
  const parsed = new Date(clean);
  if (Number.isNaN(parsed.getTime())) return new Date().toISOString();
  return parsed.toISOString();
}

function decodeResponseBuffer(buf: ArrayBuffer, contentType: string | null): string {
  const ctMatch = contentType?.match(/charset=([^\s;]+)/i)?.[1]?.toLowerCase();
  const utf8Preview = new TextDecoder("utf-8", { fatal: false }).decode(buf.slice(0, 220));
  const xmlEncoding = utf8Preview.match(/encoding=["']([^"']+)["']/i)?.[1]?.toLowerCase();
  const charset = ctMatch || xmlEncoding || "utf-8";

  if (charset.includes("iso-8859-1") || charset.includes("latin1") || charset.includes("windows-1252")) {
    try {
      return new TextDecoder("windows-1252").decode(buf);
    } catch {
      return new TextDecoder("utf-8").decode(buf);
    }
  }
  return new TextDecoder("utf-8").decode(buf);
}

interface ParsedFeedEntry {
  title: string;
  summary: string;
  url: string;
  publishedAt: string;
}

function parseRssOrAtom(xml: string, maxItems = 6): ParsedFeedEntry[] {
  const isRss = /<item[\s>]/i.test(xml);
  const rawBlocks = isRss
    ? (xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? [])
    : (xml.match(/<entry\b[\s\S]*?<\/entry>/gi) ?? []);

  const entries: ParsedFeedEntry[] = [];
  for (const block of rawBlocks.slice(0, maxItems)) {
    const title = decodeHtmlAndXml(extractTag(block, ["title"]));
    const rawUrl = isRss
      ? decodeHtmlAndXml(extractTag(block, ["link", "guid"]))
      : extractAtomLink(block);

    let validUrl = "";
    try {
      const u = new URL(rawUrl);
      if (u.protocol === "http:" || u.protocol === "https:") {
        validUrl = u.toString();
      }
    } catch {
      validUrl = "";
    }

    if (!title || !validUrl) continue;

    const rawDesc = extractTag(block, [
      "description",
      "summary",
      "content:encoded",
      "content",
      "media:description",
    ]);
    const summary = decodeHtmlAndXml(rawDesc).slice(0, 420);
    const rawDate = extractTag(block, ["pubDate", "published", "updated", "dc:date"]);
    const publishedAt = normalizeDate(rawDate);

    entries.push({
      title: title.slice(0, 180),
      summary: summary || title,
      url: validUrl,
      publishedAt,
    });
  }

  return entries;
}

async function fetchSingleFeed(feed: BriefingFeedSource): Promise<{
  feed: BriefingFeedSource;
  entries: ParsedFeedEntry[];
}> {
  if (!isValidPublicFeedUrl(feed.url)) {
    return { feed, entries: [] };
  }

  const res = await fetch(feed.url, {
    headers: {
      "User-Agent": UA,
      Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
    },
    signal: AbortSignal.timeout(4500),
    cache: "no-store",
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status} en ${feed.name}`);
  }

  const buf = await res.arrayBuffer();
  const xml = decodeResponseBuffer(buf, res.headers.get("content-type"));
  const entries = parseRssOrAtom(xml, 6);
  return { feed, entries };
}

export interface RssHarvestResult {
  candidates: RssCandidate[];
  respondedFeeds: number;
  totalFeeds: number;
}

export async function harvestRssCandidates(
  prefs?: Partial<BriefingPreferencesInput> | null,
): Promise<RssHarvestResult> {
  const feeds = resolveActiveFeeds(prefs);
  if (feeds.length === 0) {
    return { candidates: [], respondedFeeds: 0, totalFeeds: 0 };
  }

  const settled = await Promise.allSettled(feeds.map((feed) => fetchSingleFeed(feed)));

  let respondedFeeds = 0;
  const rawPool: Omit<RssCandidate, "refId">[] = [];
  const seenUrls = new Set<string>();
  const seenTitles = new Set<string>();

  for (const result of settled) {
    if (result.status !== "fulfilled") continue;
    const { feed, entries } = result.value;
    if (entries.length === 0) continue;
    respondedFeeds += 1;

    for (const entry of entries) {
      const normTitle = entry.title.toLowerCase().replace(/[^a-z0-9áéíóúñü]+/gi, "");
      if (seenUrls.has(entry.url) || seenTitles.has(normTitle)) continue;
      seenUrls.add(entry.url);
      seenTitles.add(normTitle);
      rawPool.push({
        title: entry.title,
        summary: entry.summary,
        url: entry.url,
        source: feed.name,
        category: feed.category,
        publishedAt: entry.publishedAt,
      });
    }
  }

  // Ordenar por frescura manteniendo diversidad entre categorías para que el pool
  // enviado a la IA no quede monopolizado por un único medio con 30 ítems.
  const byCategory = new Map<BriefingCategory, Omit<RssCandidate, "refId">[]>();
  for (const cat of BRIEFING_CATEGORIES) byCategory.set(cat.id, []);
  for (const item of rawPool) {
    byCategory.get(item.category)?.push(item);
  }
  for (const list of byCategory.values()) {
    list.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  }

  const balanced: Omit<RssCandidate, "refId">[] = [];
  const maxTotal = 42;
  let round = 0;
  while (balanced.length < maxTotal) {
    let addedInRound = false;
    for (const cat of BRIEFING_CATEGORIES) {
      const item = byCategory.get(cat.id)?.[round];
      if (item) {
        balanced.push(item);
        addedInRound = true;
        if (balanced.length >= maxTotal) break;
      }
    }
    if (!addedInRound) break;
    round += 1;
  }

  const candidates: RssCandidate[] = balanced.map((item, idx) => ({
    ...item,
    refId: idx + 1,
  }));

  return { candidates, respondedFeeds, totalFeeds: feeds.length };
}

function toSentenceIdea(summary: string, title: string): string {
  const clean = summary.trim();
  if (!clean || clean === title) return title;
  const firstSentence = clean.split(/(?<=[.!?])\s+/)[0]?.trim() ?? clean;
  if (firstSentence.length >= 28 && firstSentence.length <= 180) return firstSentence;
  return clean.slice(0, 160).trim() + (clean.length > 160 ? "…" : "");
}

export function candidateToNewsItem(c: RssCandidate, idx: number): BriefingNewsItem {
  return {
    id: `rss-${c.refId}-${idx + 1}`,
    titulo: c.title,
    categoria: c.category,
    resumen: c.summary || c.title,
    ideaClave: toSentenceIdea(c.summary, c.title),
    fuente: c.source,
    urlOriginal: c.url,
    fechaPublicacion: c.publishedAt,
  };
}

export function buildRssFallbackBriefing(params: {
  date: string;
  harvest: RssHarvestResult;
  notice: string;
}): DailyBriefingInput {
  const { date, harvest, notice } = params;
  const chosen: RssCandidate[] = [];
  const usedRefs = new Set<number>();

  // Primera pasada: 1 noticia más reciente por cada categoría distinta
  for (const cat of BRIEFING_CATEGORIES) {
    if (chosen.length >= 5) break;
    const match = harvest.candidates.find((c) => c.category === cat.id && !usedRefs.has(c.refId));
    if (match) {
      chosen.push(match);
      usedRefs.add(match.refId);
    }
  }

  // Segunda pasada: completar hasta 5
  for (const c of harvest.candidates) {
    if (chosen.length >= 5) break;
    if (!usedRefs.has(c.refId)) {
      chosen.push(c);
      usedRefs.add(c.refId);
    }
  }

  const items = chosen.map((c, idx) => candidateToNewsItem(c, idx));
  const catsLabel = Array.from(new Set(items.map((i) => i.categoria))).join(", ");

  return {
    date,
    executiveSummary:
      items.length > 0
        ? `Selección directa de ${items.length} titulares recientes procedentes de ${harvest.respondedFeeds} fuentes RSS abiertas (${catsLabel}).`
        : "No se han podido recuperar entradas recientes de las fuentes RSS activas.",
    items,
    aiGenerated: false,
    notice,
    sourcesUsed: harvest.respondedFeeds,
  };
}

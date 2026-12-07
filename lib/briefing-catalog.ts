import type {
  BriefingCategory,
  BriefingFeedSource,
  BriefingNewsItem,
  BriefingPreferences,
  BriefingPreferencesInput,
} from "./types";

export const BRIEFING_CATEGORIES: {
  id: BriefingCategory;
  label: string;
  color: string;
}[] = [
  { id: "Geopolítica", label: "Geopolítica", color: "#0A84FF" },
  { id: "Política", label: "Política", color: "#5E5CE6" },
  { id: "Economía", label: "Economía", color: "#30D158" },
  { id: "Tecnología", label: "Tecnología", color: "#40C8E0" },
  { id: "Ciencia", label: "Ciencia", color: "#BF5AF2" },
  { id: "Matemáticas", label: "Matemáticas", color: "#FF9F0A" },
  { id: "Filosofía", label: "Filosofía", color: "#FF375F" },
];

export const BRIEFING_CATEGORY_MAP = Object.fromEntries(
  BRIEFING_CATEGORIES.map((c) => [c.id, c]),
) as Record<BriefingCategory, { id: BriefingCategory; label: string; color: string }>;

export const DEFAULT_BRIEFING_FEEDS: BriefingFeedSource[] = [
  {
    id: "bbc-world",
    name: "BBC World",
    url: "https://feeds.bbci.co.uk/news/world/rss.xml",
    category: "Geopolítica",
    builtIn: true,
    enabled: true,
  },
  {
    id: "elpais-internacional",
    name: "El País Internacional",
    url: "https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/section/internacional/portada",
    category: "Geopolítica",
    builtIn: true,
    enabled: true,
  },
  {
    id: "politico-europe",
    name: "Politico Europe",
    url: "https://www.politico.eu/feed/",
    category: "Geopolítica",
    builtIn: true,
    enabled: true,
  },
  {
    id: "elpais-portada",
    name: "El País Portada",
    url: "https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/portada",
    category: "Política",
    builtIn: true,
    enabled: true,
  },
  {
    id: "elpais-espana",
    name: "El País España",
    url: "https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/section/espana/portada",
    category: "Política",
    builtIn: true,
    enabled: true,
  },
  {
    id: "ft-global-economy",
    name: "Financial Times Global Economy",
    url: "https://www.ft.com/global-economy?format=rss",
    category: "Economía",
    builtIn: true,
    enabled: true,
  },
  {
    id: "expansion",
    name: "Expansión",
    url: "https://e00-expansion.uecdn.es/rss/portada.xml",
    category: "Economía",
    builtIn: true,
    enabled: true,
  },
  {
    id: "cnbc-world",
    name: "CNBC World Economy",
    url: "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=20910258",
    category: "Economía",
    builtIn: true,
    enabled: true,
  },
  {
    id: "ars-technica",
    name: "Ars Technica",
    url: "https://feeds.arstechnica.com/arstechnica/index",
    category: "Tecnología",
    builtIn: true,
    enabled: true,
  },
  {
    id: "mit-tech-review",
    name: "MIT Technology Review",
    url: "https://www.technologyreview.com/feed/",
    category: "Tecnología",
    builtIn: true,
    enabled: true,
  },
  {
    id: "nature-news",
    name: "Nature News",
    url: "https://www.nature.com/nature.rss",
    category: "Ciencia",
    builtIn: true,
    enabled: true,
  },
  {
    id: "sciencedaily",
    name: "ScienceDaily",
    url: "https://www.sciencedaily.com/rss/top/science.xml",
    category: "Ciencia",
    builtIn: true,
    enabled: true,
  },
  {
    id: "quanta-magazine",
    name: "Quanta Magazine",
    url: "https://www.quantamagazine.org/feed/",
    category: "Matemáticas",
    builtIn: true,
    enabled: true,
  },
  {
    id: "aeon-magazine",
    name: "Aeon Magazine",
    url: "https://aeon.co/feed.rss",
    category: "Filosofía",
    builtIn: true,
    enabled: true,
  },
  {
    id: "daily-nous",
    name: "Daily Nous",
    url: "https://dailynous.com/feed/",
    category: "Filosofía",
    builtIn: true,
    enabled: true,
  },
];

export const DEFAULT_BRIEFING_PREFERENCES: BriefingPreferences = {
  enabledCategories: BRIEFING_CATEGORIES.map((c) => c.id),
  disabledFeedIds: [],
  customFeeds: [],
  updatedAt: new Date(0).toISOString(),
};

export function normalizeBriefingCategory(raw: string): BriefingCategory {
  const clean = raw.trim().toLowerCase();
  const exact = BRIEFING_CATEGORIES.find((c) => c.id.toLowerCase() === clean);
  if (exact) return exact.id;
  if (clean.includes("geopol")) return "Geopolítica";
  if (clean.includes("polít") || clean.includes("polit")) return "Política";
  if (clean.includes("econ") || clean.includes("finan") || clean.includes("macro")) return "Economía";
  if (clean.includes("tec") || clean.includes("ia") || clean.includes("comp")) return "Tecnología";
  if (clean.includes("mate") || clean.includes("álgeb") || clean.includes("geom")) return "Matemáticas";
  if (clean.includes("filo") || clean.includes("ética") || clean.includes("epist")) return "Filosofía";
  return "Ciencia";
}

export function resolveActiveFeeds(
  prefs?: Partial<BriefingPreferencesInput> | null,
): BriefingFeedSource[] {
  const enabledCats = new Set<BriefingCategory>(
    prefs?.enabledCategories?.length
      ? prefs.enabledCategories
      : DEFAULT_BRIEFING_PREFERENCES.enabledCategories,
  );
  const disabledSet = new Set(prefs?.disabledFeedIds ?? []);

  const builtInActive = DEFAULT_BRIEFING_FEEDS.filter(
    (f) => enabledCats.has(f.category) && !disabledSet.has(f.id),
  );
  const customActive = (prefs?.customFeeds ?? []).filter(
    (f) => f.enabled !== false && enabledCats.has(f.category),
  );

  return [...builtInActive, ...customActive];
}

export function buildStudyNoteFromNews(
  item: BriefingNewsItem,
  briefingDate: string,
): { title: string; content: string } {
  const title = item.titulo.trim() || "Nota de Briefing";
  const published = item.fechaPublicacion
    ? new Date(item.fechaPublicacion).toLocaleDateString("es-ES", {
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    : briefingDate;

  const content = [
    `# ${title}`,
    "",
    `**Categoría:** ${item.categoria} · **Fuente:** ${item.fuente} · **Fecha:** ${published}`,
    "",
    `> **Idea clave:** ${item.ideaClave}`,
    "",
    "## Síntesis",
    "",
    item.resumen,
    "",
    "## Fuente original",
    "",
    `- [${item.fuente} — Artículo completo](${item.urlOriginal})`,
    "",
    "## Notas personales",
    "",
    "- ",
    "",
  ].join("\n");

  return { title, content };
}

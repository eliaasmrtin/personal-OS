import { NextResponse } from "next/server";
import { extractBearerToken, safeEqualSecret } from "@/lib/access-gate";
import { completeChat, getAIProvider, getLastUsedAI, sanitizeAIErrorMessage } from "@/lib/ai";
import {
  DEFAULT_BRIEFING_PREFERENCES,
  normalizeBriefingCategory,
} from "@/lib/briefing-catalog";
import { BRIEFING_CURATION_SYSTEM_PROMPT } from "@/lib/briefing-prompts";
import {
  buildRssFallbackBriefing,
  candidateToNewsItem,
  harvestRssCandidates,
  type RssCandidate,
} from "@/lib/briefing-rss";
import type {
  BriefingNewsItem,
  BriefingPreferencesInput,
  DailyBriefingInput,
} from "@/lib/types";
import { getZonedDateKey } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface CachedBriefingEntry {
  expiresAt: number;
  data: DailyBriefingInput;
}

const SERVER_CACHE = new Map<string, CachedBriefingEntry>();
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

const BRIEFING_CURATION_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    executiveSummary: { type: "string" },
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          refId: { type: "integer" },
          titulo: { type: "string" },
          categoria: {
            type: "string",
            enum: [
              "Geopolítica",
              "Política",
              "Economía",
              "Tecnología",
              "Ciencia",
              "Matemáticas",
              "Filosofía",
            ],
          },
          resumen: { type: "string" },
          ideaClave: { type: "string" },
        },
        required: ["refId", "titulo", "categoria", "resumen", "ideaClave"],
      },
    },
  },
  required: ["executiveSummary", "items"],
};

interface RawAICuration {
  executiveSummary?: unknown;
  items?: unknown;
}

interface RawAIItem {
  refId?: unknown;
  titulo?: unknown;
  categoria?: unknown;
  resumen?: unknown;
  ideaClave?: unknown;
}

function buildCacheKey(date: string, prefs: BriefingPreferencesInput): string {
  const sig = JSON.stringify({
    c: [...prefs.enabledCategories].sort(),
    d: [...prefs.disabledFeedIds].sort(),
    f: prefs.customFeeds.map((x) => `${x.url}:${x.category}:${x.enabled !== false}`),
  });
  return `${date}::${sig}`;
}

function parseJsonObject(raw: string): RawAICuration | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    return JSON.parse(cleaned) as RawAICuration;
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1)) as RawAICuration;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function mapAICurationToBriefing(params: {
  date: string;
  model: string;
  rawText: string;
  candidates: RssCandidate[];
  sourcesUsed: number;
}): DailyBriefingInput | null {
  const parsed = parseJsonObject(params.rawText);
  if (!parsed || !Array.isArray(parsed.items)) return null;

  const byRef = new Map<number, RssCandidate>(
    params.candidates.map((c) => [c.refId, c]),
  );
  const usedRefs = new Set<number>();
  const curated: BriefingNewsItem[] = [];

  for (const rawItem of parsed.items as RawAIItem[]) {
    if (curated.length >= 5) break;
    const refId = Number(rawItem.refId);
    const candidate = byRef.get(refId);
    if (!candidate || usedRefs.has(refId)) continue;
    usedRefs.add(refId);

    const titulo =
      typeof rawItem.titulo === "string" && rawItem.titulo.trim().length > 4
        ? rawItem.titulo.trim()
        : candidate.title;
    const resumen =
      typeof rawItem.resumen === "string" && rawItem.resumen.trim().length > 10
        ? rawItem.resumen.trim()
        : candidate.summary;
    const ideaClave =
      typeof rawItem.ideaClave === "string" && rawItem.ideaClave.trim().length > 5
        ? rawItem.ideaClave.trim()
        : titulo;
    const categoria =
      typeof rawItem.categoria === "string"
        ? normalizeBriefingCategory(rawItem.categoria)
        : candidate.category;

    curated.push({
      id: `briefing-${params.date}-${curated.length + 1}`,
      titulo,
      categoria,
      resumen,
      ideaClave,
      fuente: candidate.source,
      urlOriginal: candidate.url,
      fechaPublicacion: candidate.publishedAt,
    });
  }

  if (curated.length === 0) return null;

  // Si la IA devolvió menos de 5 y había más candidatos reales, completamos hasta 5.
  for (const candidate of params.candidates) {
    if (curated.length >= 5) break;
    if (!usedRefs.has(candidate.refId)) {
      usedRefs.add(candidate.refId);
      curated.push(candidateToNewsItem(candidate, curated.length));
    }
  }

  const executiveSummary =
    typeof parsed.executiveSummary === "string" && parsed.executiveSummary.trim()
      ? parsed.executiveSummary.trim()
      : `Síntesis multidisciplinar de las ${curated.length} piezas más relevantes de la jornada.`;

  return {
    date: params.date,
    executiveSummary,
    items: curated,
    aiGenerated: true,
    model: params.model,
    sourcesUsed: params.sourcesUsed,
  };
}

async function authorizeCronIfPresent(req: Request): Promise<{
  isCron: boolean;
  authorized: boolean;
}> {
  const url = new URL(req.url);
  const headerSecret = req.headers.get("x-cron-secret")?.trim() ?? "";
  const bearer = extractBearerToken(req.headers.get("authorization"));
  const sentSecret = headerSecret || bearer;
  const cronParam = url.searchParams.get("cron") === "1";

  const isCron = Boolean(sentSecret || cronParam);
  const expected = process.env.CRON_SECRET?.trim();

  if (!isCron) return { isCron: false, authorized: true };
  if (!expected) return { isCron: true, authorized: false };
  return {
    isCron: true,
    authorized:
      (Boolean(headerSecret) && (await safeEqualSecret(headerSecret, expected))) ||
      (Boolean(bearer) && (await safeEqualSecret(bearer, expected))),
  };
}

async function generateBriefing(params: {
  date: string;
  force: boolean;
  preferences: BriefingPreferencesInput;
}): Promise<DailyBriefingInput> {
  const { date, force, preferences } = params;
  const cacheKey = buildCacheKey(date, preferences);

  if (!force) {
    const cached = SERVER_CACHE.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }
  }

  const harvest = await harvestRssCandidates(preferences);
  if (harvest.candidates.length === 0) {
    return {
      date,
      executiveSummary:
        "No se recibieron artículos de los feeds RSS configurados en este momento.",
      items: [],
      aiGenerated: false,
      notice:
        "No hay fuentes disponibles o ninguna respondió a tiempo. Revisa tu conexión o los feeds en Ajustes.",
      sourcesUsed: 0,
    };
  }

  let result: DailyBriefingInput;

  try {
    const provider = getAIProvider();
    if (!provider.isConfigured()) {
      result = buildRssFallbackBriefing({
        date,
        harvest,
        notice:
          "Vista RSS directa sin síntesis IA (configura GEMINI_API_KEY, OPENROUTER_API_KEY, GROQ_API_KEY u OLLAMA_BASE_URL en .env.local).",
      });
    } else {
      const poolText = harvest.candidates
        .map(
          (c) =>
            `[#${c.refId}] (${c.category} · ${c.source} · ${c.publishedAt.slice(0, 10)})\nTítulo: ${c.title}\nExtracto: ${c.summary}\nURL: ${c.url}`,
        )
        .join("\n\n");

      const rawOutput = await completeChat(
        {
          system: BRIEFING_CURATION_SYSTEM_PROMPT,
          messages: [
            {
              role: "user",
              content: `Fecha de hoy: ${date}\nCategorías activas: ${preferences.enabledCategories.join(", ")}\n\nCandidatos RSS verificados (${harvest.candidates.length} entradas de ${harvest.respondedFeeds} fuentes):\n\n${poolText}`,
            },
          ],
          reasoning: "fast",
          responseSchema: BRIEFING_CURATION_SCHEMA,
        },
        provider,
      );

      const mapped = mapAICurationToBriefing({
        date,
        model: getLastUsedAI()?.model ?? provider.model,
        rawText: rawOutput,
        candidates: harvest.candidates,
        sourcesUsed: harvest.respondedFeeds,
      });

      result =
        mapped ??
        buildRssFallbackBriefing({
          date,
          harvest,
          notice:
            "Vista RSS directa: la respuesta editorial de la IA no pudo estructurarse y se muestran titulares verificados.",
        });
    }
  } catch (err) {
    const detail = sanitizeAIErrorMessage(err);
    result = buildRssFallbackBriefing({
      date,
      harvest,
      notice: `Vista RSS directa sin síntesis IA (${detail}).`,
    });
  }

  SERVER_CACHE.set(cacheKey, {
    expiresAt: Date.now() + CACHE_TTL_MS,
    data: result,
  });

  return result;
}

export async function GET(req: Request) {
  const cron = await authorizeCronIfPresent(req);
  if (!cron.authorized) {
    return NextResponse.json({ error: "x-cron-secret inválido." }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const date = searchParams.get("date") || getZonedDateKey();
  const force = searchParams.get("force") === "1" || cron.isCron;

  const data = await generateBriefing({
    date,
    force,
    preferences: {
      enabledCategories: DEFAULT_BRIEFING_PREFERENCES.enabledCategories,
      disabledFeedIds: DEFAULT_BRIEFING_PREFERENCES.disabledFeedIds,
      customFeeds: DEFAULT_BRIEFING_PREFERENCES.customFeeds,
    },
  });

  return NextResponse.json(data);
}

export async function POST(req: Request) {
  const cron = await authorizeCronIfPresent(req);
  if (!cron.authorized) {
    return NextResponse.json({ error: "x-cron-secret inválido." }, { status: 401 });
  }

  let body: {
    date?: string;
    force?: boolean;
    preferences?: Partial<BriefingPreferencesInput>;
  } = {};

  try {
    body = (await req.json()) as typeof body;
  } catch {
    body = {};
  }

  const date = typeof body.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date)
    ? body.date
    : getZonedDateKey();
  const force = Boolean(body.force) || cron.isCron;

  const preferences: BriefingPreferencesInput = {
    enabledCategories:
      Array.isArray(body.preferences?.enabledCategories) &&
      body.preferences.enabledCategories.length > 0
        ? body.preferences.enabledCategories
        : DEFAULT_BRIEFING_PREFERENCES.enabledCategories,
    disabledFeedIds: Array.isArray(body.preferences?.disabledFeedIds)
      ? body.preferences.disabledFeedIds
      : [],
    customFeeds: Array.isArray(body.preferences?.customFeeds)
      ? body.preferences.customFeeds
      : [],
  };

  const data = await generateBriefing({ date, force, preferences });
  return NextResponse.json(data);
}

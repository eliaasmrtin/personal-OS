/**
 * Herramientas multimedia para la IA:
 *   1. `generate_image`: generación de imágenes originales con Gemini Image Generation.
 *   2. `search_web_images`: búsqueda de fotos reales verificadas (Wikipedia, Wikimedia Commons, Openverse).
 */
import "server-only";
import type { AIToolDefinition, AIToolHandlerResult } from "./ai";
import { createGeminiMediaClient } from "./ai-providers/gemini";
import type { AIMediaItem, AISource } from "./types";

const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (PersonalOS/2.0)";
const VALID_ASPECT_RATIOS = new Set(["1:1", "16:9", "4:3", "3:4", "9:16"]);

function mediaUid(prefix: string): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export const MEDIA_TOOL_DEFINITIONS: AIToolDefinition[] = [
  {
    name: "generate_image",
    description:
      "Genera una imagen, fotografía o ilustración original mediante IA y la muestra directamente en el chat. Úsala cuando el usuario pida crear, generar o dibujar una imagen, foto artística, escena o ilustración.",
    parameters: {
      type: "object",
      properties: {
        prompt: {
          type: "string",
          description:
            "Descripción visual detallada de la imagen a generar (sujeto, composición, estilo, iluminación).",
        },
        aspectRatio: {
          type: "string",
          enum: ["1:1", "16:9", "4:3", "3:4", "9:16"],
          description: "Relación de aspecto deseada (por defecto '4:3').",
        },
        caption: {
          type: "string",
          description: "Pie de foto o título breve en español para mostrar debajo de la imagen.",
        },
      },
      required: ["prompt"],
    },
  },
  {
    name: "search_web_images",
    description:
      "Busca fotografías e imágenes reales verificadas en internet (Wikipedia, Wikimedia Commons y Openverse) y las muestra directamente en el chat. Úsala cuando el usuario pida fotos reales de lugares, personas, obras de arte, historia, anatomía/ciencia o ejemplos visuales reales.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Término de búsqueda visual claro (ej. 'Alhambra Granada', 'célula eucariota', 'Acueducto de Segovia').",
        },
        limit: {
          type: "number",
          description: "Número máximo de fotos a mostrar (entre 1 y 4, por defecto 3).",
        },
      },
      required: ["query"],
    },
  },
];

function isModelRetryableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /not found|404|unsupported|invalid model|model.*not|permission|400/i.test(msg);
}

async function runGenerateImage(
  prompt: string,
  rawAspectRatio: string,
  caption?: string,
): Promise<AIToolHandlerResult> {
  const ai = createGeminiMediaClient();
  if (!ai) {
    return {
      result: {
        error:
          "Configura GEMINI_API_KEY o Vertex AI en .env.local para generar imágenes con IA.",
      },
    };
  }

  const aspectRatio = VALID_ASPECT_RATIOS.has(rawAspectRatio) ? rawAspectRatio : "4:3";
  const primaryModel = process.env.GEMINI_IMAGE_MODEL?.trim() || "gemini-3.1-flash-image";
  const candidateModels =
    primaryModel === "gemini-2.5-flash-image"
      ? [primaryModel]
      : [primaryModel, "gemini-2.5-flash-image"];

  let lastErr: unknown = null;

  for (let i = 0; i < candidateModels.length; i++) {
    const model = candidateModels[i];
    try {
      const response = await ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          responseModalities: ["IMAGE", "TEXT"],
          imageConfig: { aspectRatio },
        },
      });

      const candidates = response.candidates ?? [];
      for (const cand of candidates) {
        const parts = cand.content?.parts ?? [];
        for (const part of parts) {
          const inlineData = part.inlineData;
          if (inlineData?.data && inlineData?.mimeType?.startsWith("image/")) {
            const altText = caption?.trim() || prompt.slice(0, 120);
            const item: AIMediaItem = {
              id: mediaUid("genimg"),
              kind: "generated_image",
              url: `data:${inlineData.mimeType};base64,${inlineData.data}`,
              alt: altText,
              caption: caption?.trim() || undefined,
              attribution: `Generada con ${model}`,
              aspectRatio,
            };
            return {
              statusLabel: "Generando imagen con IA…",
              media: [item],
              result: {
                status: "generated",
                model,
                caption: item.alt,
                aspectRatio,
                note: "La imagen ya se muestra automáticamente en el chat. No incluyas base64 ni URLs inventadas en tu texto.",
              },
            };
          }
        }
      }

      lastErr = new Error(`El modelo ${model} no devolvió ninguna imagen en la respuesta.`);
    } catch (err) {
      lastErr = err;
      if (i < candidateModels.length - 1 && isModelRetryableError(err)) {
        continue;
      }
      break;
    }
  }

  return {
    result: {
      error:
        lastErr instanceof Error
          ? lastErr.message
          : "No se pudo generar la imagen solicitada.",
    },
  };
}

interface RawImageHit {
  url: string;
  alt: string;
  caption?: string;
  sourceUrl?: string;
  attribution?: string;
  publisher?: string;
  width?: number;
}

const EXCLUDED_EXT_RE = /\.(svg|tiff?|pdf|webm|ogv|ogg|djvu)(\?|$)/i;

function isAcceptableImageUrl(rawUrl: string, width?: number): boolean {
  if (!rawUrl || !rawUrl.startsWith("https://")) return false;
  if (EXCLUDED_EXT_RE.test(rawUrl)) return false;
  if (typeof width === "number" && width > 0 && width < 200) return false;
  return true;
}

function stripHtmlTags(str: string): string {
  return str.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

async function searchWikipediaImages(lang: "es" | "en", query: string): Promise<RawImageHit[]> {
  const url = `https://${lang}.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
    query,
  )}&gsrlimit=4&prop=pageimages|info&piprop=thumbnail&pithumbsize=1000&inprop=url&format=json&origin=*`;
  const res = await fetch(url, {
    headers: { "User-Agent": UA },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) return [];
  const json = (await res.json()) as {
    query?: {
      pages?: Record<
        string,
        {
          title?: string;
          fullurl?: string;
          thumbnail?: { source?: string; width?: number; height?: number };
        }
      >;
    };
  };

  const hits: RawImageHit[] = [];
  for (const page of Object.values(json.query?.pages ?? {})) {
    const src = page.thumbnail?.source;
    const width = page.thumbnail?.width;
    if (!src || !isAcceptableImageUrl(src, width)) continue;
    const title = page.title?.trim() || query;
    hits.push({
      url: src,
      alt: title,
      caption: title,
      sourceUrl: page.fullurl || `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`,
      attribution: `Wikipedia (${lang.toUpperCase()})`,
      publisher: `Wikipedia (${lang.toUpperCase()})`,
      width,
    });
  }
  return hits;
}

async function searchWikimediaCommonsImages(query: string): Promise<RawImageHit[]> {
  const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(
    query,
  )}&gsrlimit=5&prop=imageinfo&iiprop=url|mime|size|extmetadata&iiurlwidth=1000&format=json&origin=*`;
  const res = await fetch(url, {
    headers: { "User-Agent": UA },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) return [];
  const json = (await res.json()) as {
    query?: {
      pages?: Record<
        string,
        {
          title?: string;
          imageinfo?: Array<{
            url?: string;
            thumburl?: string;
            descriptionurl?: string;
            mime?: string;
            width?: number;
            thumbwidth?: number;
            extmetadata?: {
              ObjectName?: { value?: string };
              ImageDescription?: { value?: string };
              Artist?: { value?: string };
            };
          }>;
        }
      >;
    };
  };

  const hits: RawImageHit[] = [];
  for (const page of Object.values(json.query?.pages ?? {})) {
    const info = page.imageinfo?.[0];
    if (!info) continue;
    if (info.mime && !/^image\/(jpeg|png|webp|gif)$/i.test(info.mime)) continue;
    const imgUrl = info.thumburl || info.url;
    const width = info.thumbwidth ?? info.width;
    if (!imgUrl || !isAcceptableImageUrl(imgUrl, width)) continue;
    const cleanTitle = (page.title || "")
      .replace(/^File:/i, "")
      .replace(/\.[a-z0-9]+$/i, "")
      .replace(/_/g, " ")
      .trim();
    const objName = info.extmetadata?.ObjectName?.value
      ? stripHtmlTags(info.extmetadata.ObjectName.value)
      : "";
    const artist = info.extmetadata?.Artist?.value
      ? stripHtmlTags(info.extmetadata.Artist.value).slice(0, 60)
      : "";
    const label = objName || cleanTitle || query;
    hits.push({
      url: imgUrl,
      alt: label,
      caption: label,
      sourceUrl: info.descriptionurl || info.url,
      attribution: artist ? `Wikimedia Commons · ${artist}` : "Wikimedia Commons",
      publisher: "Wikimedia Commons",
      width,
    });
  }
  return hits;
}

async function searchOpenverseImages(query: string): Promise<RawImageHit[]> {
  const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&page_size=4`;
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "application/json" },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) return [];
  const json = (await res.json()) as {
    results?: Array<{
      title?: string;
      url?: string;
      thumbnail?: string;
      foreign_landing_url?: string;
      creator?: string;
      source?: string;
      width?: number;
    }>;
  };

  const hits: RawImageHit[] = [];
  for (const item of json.results ?? []) {
    const imgUrl = item.url || item.thumbnail;
    if (!imgUrl || !isAcceptableImageUrl(imgUrl, item.width)) continue;
    const title = item.title?.trim() || query;
    const attributionParts = [
      item.source ? `Openverse (${item.source})` : "Openverse",
      item.creator ? item.creator.slice(0, 50) : null,
    ].filter(Boolean);
    hits.push({
      url: imgUrl,
      alt: title,
      caption: title,
      sourceUrl: item.foreign_landing_url || imgUrl,
      attribution: attributionParts.join(" · "),
      publisher: item.source || "Openverse",
      width: item.width,
    });
  }
  return hits;
}

async function runSearchWebImages(query: string, rawLimit: unknown): Promise<AIToolHandlerResult> {
  const limit =
    typeof rawLimit === "number" && Number.isFinite(rawLimit)
      ? Math.max(1, Math.min(4, Math.round(rawLimit)))
      : 3;

  const settled = await Promise.allSettled([
    searchWikipediaImages("es", query),
    searchWikipediaImages("en", query),
    searchWikimediaCommonsImages(query),
    searchOpenverseImages(query),
  ]);

  const rawHits: RawImageHit[] = [];
  for (const res of settled) {
    if (res.status === "fulfilled") {
      rawHits.push(...res.value);
    }
  }

  const seenUrls = new Set<string>();
  const uniqueHits: RawImageHit[] = [];
  for (const hit of rawHits) {
    if (!seenUrls.has(hit.url)) {
      seenUrls.add(hit.url);
      uniqueHits.push(hit);
    }
  }

  const selected = uniqueHits.slice(0, limit);
  const media: AIMediaItem[] = selected.map((h) => ({
    id: mediaUid("webimg"),
    kind: "web_image",
    url: h.url,
    alt: h.alt,
    caption: h.caption,
    sourceUrl: h.sourceUrl,
    attribution: h.attribution,
  }));

  const sources: AISource[] = selected
    .filter((h): h is RawImageHit & { sourceUrl: string } => Boolean(h.sourceUrl))
    .map((h) => ({
      title: h.alt,
      url: h.sourceUrl,
      publisher: h.publisher,
    }));

  return {
    statusLabel: `Buscando fotos de "${query}"…`,
    media,
    sources,
    result: {
      query,
      count: media.length,
      images: media.map((m) => ({
        caption: m.caption || m.alt,
        sourceUrl: m.sourceUrl,
        attribution: m.attribution,
      })),
      note:
        media.length === 0
          ? "No se encontraron fotografías verificadas para esta consulta."
          : "Las imágenes encontradas ya se muestran automáticamente en una galería visual al usuario. No repitas estas URLs en Markdown salvo para citar la fuente.",
    },
  };
}

export async function tryHandleMediaTool(
  name: string,
  args: Record<string, unknown>,
): Promise<AIToolHandlerResult | null> {
  if (name === "generate_image") {
    const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
    if (!prompt) return { result: { error: "Falta prompt para generar la imagen." } };
    const aspectRatio =
      typeof args.aspectRatio === "string" ? args.aspectRatio.trim() : "4:3";
    const caption = typeof args.caption === "string" ? args.caption.trim() : undefined;
    return runGenerateImage(prompt, aspectRatio, caption);
  }

  if (name === "search_web_images") {
    const query = typeof args.query === "string" ? args.query.trim() : "";
    if (!query) return { result: { error: "Falta query para buscar imágenes." } };
    return runSearchWebImages(query, args.limit);
  }

  return null;
}

import type { AIMemoryCategory, AIMemoryContextItem } from "./types";

export const AI_MEMORIES_UPDATED_EVENT = "pos:ai-memories-updated";

export const AI_MEMORY_CATEGORIES: ReadonlyArray<{
  id: AIMemoryCategory;
  label: string;
  color: string;
}> = [
  { id: "perfil", label: "Perfil", color: "#0A84FF" },
  { id: "estudios", label: "Estudios", color: "#BF5AF2" },
  { id: "economia", label: "Economía", color: "#30D158" },
  { id: "preferencias", label: "Preferencias", color: "#FF9F0A" },
];

export function getMemoryCategoryMeta(category: AIMemoryCategory) {
  return (
    AI_MEMORY_CATEGORIES.find((c) => c.id === category) ?? AI_MEMORY_CATEGORIES[3]
  );
}

export function normalizeMemoryCategory(raw: unknown): AIMemoryCategory {
  if (typeof raw !== "string") return "preferencias";
  const normalized = raw.trim().toLowerCase();
  if (normalized === "perfil") return "perfil";
  if (normalized === "estudios" || normalized === "estudio") return "estudios";
  if (normalized === "economia" || normalized === "economía" || normalized === "finanzas") {
    return "economia";
  }
  return "preferencias";
}

export function sanitizeMemoryItems(
  items: unknown,
  maxItems = 50,
  maxCharsPerItem = 400,
): AIMemoryContextItem[] {
  if (!Array.isArray(items)) return [];
  const out: AIMemoryContextItem[] = [];
  const seen = new Set<string>();
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    const obj = raw as Record<string, unknown>;
    const content = typeof obj.content === "string" ? obj.content.trim().slice(0, maxCharsPerItem) : "";
    if (!content) continue;
    const key = content.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      category: normalizeMemoryCategory(obj.category),
      content,
    });
    if (out.length >= maxItems) break;
  }
  return out;
}

export function formatMemoriesForSystemPrompt(memories: AIMemoryContextItem[]): string {
  const clean = sanitizeMemoryItems(memories, 50, 400);
  if (clean.length === 0) return "";

  const lines: string[] = [];
  let totalChars = 0;
  for (const item of clean) {
    const line = `- [${item.category}] ${item.content}`;
    if (totalChars + line.length > 4000) break;
    lines.push(line);
    totalChars += line.length + 1;
  }

  if (lines.length === 0) return "";
  return `<memoria_persistente_usuario>\nRecuerdos activos sobre el usuario (úsalos como contexto natural sin repetirlos innecesariamente):\n${lines.join("\n")}\n</memoria_persistente_usuario>`;
}

export const MEMORY_EXTRACTION_INSTRUCTION = `Detección silenciosa de memoria persistente:
Si el usuario dice explícitamente "recuerda que..." o revela un dato duradero importante sobre su perfil, estudios (curso, exámenes/PAU, asignaturas), economía (estrategia de inversión, objetivos) o preferencias de trabajo, puedes añadir al FINAL absoluto de tu respuesta (sin mencionarlo en el texto visible) uno o varios bloques con el formato exacto:
[[MEMORY:{"category":"perfil|estudios|economia|preferencias","content":"dato conciso en tercera persona o afirmación directa"}]]
Úsalo solo para datos verdaderamente duraderos, nunca para preguntas puntuales.`;

/**
 * Extrae bloques `[[MEMORY:{...}]]` completos y limpia cualquier prefijo parcial
 * al final del stream para evitar parpadeos durante el streaming.
 */
export function parseMemoryTags(rawText: string): {
  cleanText: string;
  memories: AIMemoryContextItem[];
} {
  const memories: AIMemoryContextItem[] = [];
  const seen = new Set<string>();

  let cleanText = rawText.replace(/\[\[MEMORY:(\{[\s\S]*?\})\]\]/g, (_match, jsonStr: string) => {
    try {
      const parsed = JSON.parse(jsonStr) as Record<string, unknown>;
      const content = typeof parsed.content === "string" ? parsed.content.trim().slice(0, 400) : "";
      if (content) {
        const key = content.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          memories.push({
            category: normalizeMemoryCategory(parsed.category),
            content,
          });
        }
      }
    } catch {
      // ignore malformed JSON memory tag
    }
    return "";
  });

  // Elimina un posible fragmento incompleto al final mientras se hace streaming
  cleanText = cleanText.replace(/\[\[(?:M(?:E(?:M(?:O(?:R(?:Y(?::[\s\S]*)?)?)?)?)?)?)?$/g, "");

  return {
    cleanText: cleanText.replace(/\n{3,}/g, "\n\n").trimEnd(),
    memories,
  };
}

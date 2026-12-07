import "server-only";
import {
  formatMemoriesForSystemPrompt,
  MEMORY_EXTRACTION_INSTRUCTION,
  normalizeMemoryCategory,
  sanitizeMemoryItems,
} from "./ai-memory";
import { getAuthenticatedUser } from "./supabase-admin";
import type { AIMemoryContextItem } from "./types";

/**
 * Carga los recuerdos activos del usuario:
 * 1) Si hay sesión Supabase válida en Authorization: Bearer <token>, lee `ai_memories` desde Supabase.
 * 2) En caso contrario (modo local IndexedDB o sin token), usa los recuerdos saneados enviados por el cliente.
 */
export async function loadUserMemoriesForRequest(
  req: Request,
  clientMemories?: AIMemoryContextItem[],
): Promise<AIMemoryContextItem[]> {
  try {
    const { user, admin } = await getAuthenticatedUser(req);
    if (user && admin) {
      const { data, error } = await admin
        .from("ai_memories")
        .select("category, content")
        .eq("user_id", user.id)
        .eq("active", true)
        .order("updated_at", { ascending: false })
        .limit(50);

      if (!error && Array.isArray(data)) {
        const fromDb = data.map((row) => ({
          category: normalizeMemoryCategory((row as { category?: unknown }).category),
          content: String((row as { content?: unknown }).content ?? "").trim(),
        }));
        const sanitized = sanitizeMemoryItems(fromDb, 50, 400);
        if (sanitized.length > 0) return sanitized;
      }
    }
  } catch {
    // fallback silencioso a los recuerdos enviados por el cliente
  }

  return sanitizeMemoryItems(clientMemories, 50, 400);
}

export function buildMemorySystemBlock(
  memories: AIMemoryContextItem[],
  enableExtraction = true,
): string {
  const parts: string[] = [];
  const formatted = formatMemoriesForSystemPrompt(memories);
  if (formatted) parts.push(formatted);
  if (enableExtraction) parts.push(MEMORY_EXTRACTION_INSTRUCTION);
  return parts.join("\n\n");
}

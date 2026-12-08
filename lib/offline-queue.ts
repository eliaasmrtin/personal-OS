/**
 * Cola persistente en IndexedDB para mutaciones realizadas sin conexión hacia Supabase.
 * Permite trabajar offline en estudio/flashcards/finanzas y sincronizar en orden al recuperar red.
 */
import type {
  AccountInput,
  FlashcardPatch,
  FlashcardRating,
  NoteInput,
  PdfAnnotationsDoc,
  TransactionInput,
  UserSettingKey,
} from "./types";
import { nowIso, uid } from "./utils";

export const OFFLINE_QUEUE_DB = "personal-os-offline-queue";
export const OFFLINE_QUEUE_STORE = "mutations";
export const OFFLINE_QUEUE_EVENT = "pos:offline-queue-change";
const OFFLINE_COUNT_CACHE_KEY = "pos:offline-queue-count";

export type QueuedMutation =
  | {
      id: string;
      kind: "updateNote";
      dedupeKey: string;
      payload: { id: string; patch: Partial<NoteInput> };
      createdAt: string;
      attempts: number;
      lastError?: string;
    }
  | {
      id: string;
      kind: "reviewFlashcard";
      dedupeKey: string;
      payload: { id: string; rating: FlashcardRating; desiredRetention?: number };
      createdAt: string;
      attempts: number;
      lastError?: string;
    }
  | {
      id: string;
      kind: "updateFlashcard";
      dedupeKey: string;
      payload: { id: string; patch: FlashcardPatch };
      createdAt: string;
      attempts: number;
      lastError?: string;
    }
  | {
      id: string;
      kind: "createTransaction";
      dedupeKey: string;
      payload: { input: TransactionInput };
      createdAt: string;
      attempts: number;
      lastError?: string;
    }
  | {
      id: string;
      kind: "updateTransaction";
      dedupeKey: string;
      payload: { id: string; patch: Partial<TransactionInput> };
      createdAt: string;
      attempts: number;
      lastError?: string;
    }
  | {
      id: string;
      kind: "updateAccount";
      dedupeKey: string;
      payload: { id: string; patch: Partial<AccountInput> };
      createdAt: string;
      attempts: number;
      lastError?: string;
    }
  | {
      id: string;
      kind: "savePdfAnnotations";
      dedupeKey: string;
      payload: { pdfId: string; doc: PdfAnnotationsDoc };
      createdAt: string;
      attempts: number;
      lastError?: string;
    }
  | {
      id: string;
      kind: "setUserSetting";
      dedupeKey: string;
      payload: { key: UserSettingKey; value: unknown };
      createdAt: string;
      attempts: number;
      lastError?: string;
    };

export type QueuedMutationInput =
  | { kind: "updateNote"; payload: { id: string; patch: Partial<NoteInput> } }
  | {
      kind: "reviewFlashcard";
      payload: { id: string; rating: FlashcardRating; desiredRetention?: number };
    }
  | { kind: "updateFlashcard"; payload: { id: string; patch: FlashcardPatch } }
  | { kind: "createTransaction"; payload: { input: TransactionInput } }
  | { kind: "updateTransaction"; payload: { id: string; patch: Partial<TransactionInput> } }
  | { kind: "updateAccount"; payload: { id: string; patch: Partial<AccountInput> } }
  | { kind: "savePdfAnnotations"; payload: { pdfId: string; doc: PdfAnnotationsDoc } }
  | { kind: "setUserSetting"; payload: { key: UserSettingKey; value: unknown } };

export interface OfflineMutationExecutor {
  updateNote(id: string, patch: Partial<NoteInput>): Promise<unknown>;
  reviewFlashcard(
    id: string,
    rating: FlashcardRating,
    desiredRetention?: number,
  ): Promise<unknown>;
  updateFlashcard(id: string, patch: FlashcardPatch): Promise<unknown>;
  createTransaction(input: TransactionInput): Promise<unknown>;
  updateTransaction(id: string, patch: Partial<TransactionInput>): Promise<unknown>;
  updateAccount(id: string, patch: Partial<AccountInput>): Promise<unknown>;
  savePdfAnnotations(pdfId: string, doc: PdfAnnotationsDoc): Promise<unknown>;
  setUserSetting<T = unknown>(key: UserSettingKey, value: T): Promise<unknown>;
}

export function isNetworkOfflineError(err: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return true;
  }
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /failed to fetch|networkerror|network request failed|load failed|fetch failed|err_internet_disconnected|offline/i.test(
    msg,
  );
}

export function buildDedupeKey(input: QueuedMutationInput): string {
  switch (input.kind) {
    case "updateNote":
      return `updateNote:${input.payload.id}`;
    case "savePdfAnnotations":
      return `savePdfAnnotations:${input.payload.pdfId}`;
    case "setUserSetting":
      return `setUserSetting:${input.payload.key}`;
    case "updateFlashcard":
      return `updateFlashcard:${input.payload.id}`;
    case "updateAccount":
      return `updateAccount:${input.payload.id}`;
    case "updateTransaction":
      return `updateTransaction:${input.payload.id}`;
    case "reviewFlashcard":
      return `reviewFlashcard:${input.payload.id}:${uid()}`;
    case "createTransaction":
      return `createTransaction:${uid()}`;
  }
}

export function mergeQueuedMutation(
  existing: QueuedMutation[],
  input: QueuedMutationInput,
): QueuedMutation[] {
  const dedupeKey = buildDedupeKey(input);
  const createdAt = nowIso();
  const nextItem: QueuedMutation = {
    ...input,
    id: uid(),
    dedupeKey,
    createdAt,
    attempts: 0,
  } as QueuedMutation;

  if (
    input.kind === "updateNote" ||
    input.kind === "savePdfAnnotations" ||
    input.kind === "setUserSetting" ||
    input.kind === "updateAccount" ||
    input.kind === "updateTransaction" ||
    input.kind === "updateFlashcard"
  ) {
    const prevIdx = existing.findIndex((item) => item.dedupeKey === dedupeKey);
    if (prevIdx >= 0) {
      const prev = existing[prevIdx];
      const mergedPayload =
        input.kind === "updateNote" && prev.kind === "updateNote"
          ? { id: input.payload.id, patch: { ...prev.payload.patch, ...input.payload.patch } }
          : input.kind === "updateFlashcard" && prev.kind === "updateFlashcard"
            ? { id: input.payload.id, patch: { ...prev.payload.patch, ...input.payload.patch } }
            : input.kind === "updateTransaction" && prev.kind === "updateTransaction"
              ? { id: input.payload.id, patch: { ...prev.payload.patch, ...input.payload.patch } }
              : input.kind === "updateAccount" && prev.kind === "updateAccount"
                ? { id: input.payload.id, patch: { ...prev.payload.patch, ...input.payload.patch } }
                : input.payload;
      const copy = [...existing];
      copy[prevIdx] = {
        ...nextItem,
        id: prev.id,
        payload: mergedPayload,
      } as QueuedMutation;
      return copy;
    }
  }

  return [...existing, nextItem];
}

function updateCachedQueueCount(count: number): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(OFFLINE_COUNT_CACHE_KEY, String(count));
    window.dispatchEvent(new CustomEvent(OFFLINE_QUEUE_EVENT, { detail: { count } }));
  } catch {
    // ignore
  }
}

export function getCachedOfflineQueueCount(): number {
  if (typeof window === "undefined") return 0;
  try {
    const raw = window.localStorage.getItem(OFFLINE_COUNT_CACHE_KEY);
    const n = raw ? Number.parseInt(raw, 10) : 0;
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

function openQueueDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB no disponible."));
      return;
    }
    const req = indexedDB.open(OFFLINE_QUEUE_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(OFFLINE_QUEUE_STORE)) {
        db.createObjectStore(OFFLINE_QUEUE_STORE, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Error abriendo cola offline."));
  });
}

export async function listOfflineMutations(): Promise<QueuedMutation[]> {
  try {
    const db = await openQueueDb();
    return await new Promise<QueuedMutation[]>((resolve) => {
      const tx = db.transaction(OFFLINE_QUEUE_STORE, "readonly");
      const req = tx.objectStore(OFFLINE_QUEUE_STORE).getAll();
      req.onsuccess = () => {
        const list = Array.isArray(req.result) ? (req.result as QueuedMutation[]) : [];
        list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        resolve(list);
      };
      req.onerror = () => resolve([]);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return [];
  }
}

async function replaceOfflineMutations(nextList: QueuedMutation[]): Promise<void> {
  try {
    const db = await openQueueDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(OFFLINE_QUEUE_STORE, "readwrite");
      const store = tx.objectStore(OFFLINE_QUEUE_STORE);
      store.clear();
      for (const item of nextList) {
        store.put(item);
      }
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error("No se pudo actualizar la cola offline."));
      };
    });
    updateCachedQueueCount(nextList.length);
  } catch {
    // ignore
  }
}

export async function enqueueOfflineMutation(input: QueuedMutationInput): Promise<QueuedMutation[]> {
  const current = await listOfflineMutations();
  const next = mergeQueuedMutation(current, input);
  await replaceOfflineMutations(next);
  return next;
}

export async function executeQueuedMutation(
  executor: OfflineMutationExecutor,
  item: QueuedMutation,
): Promise<void> {
  switch (item.kind) {
    case "updateNote":
      await executor.updateNote(item.payload.id, item.payload.patch);
      return;
    case "reviewFlashcard":
      await executor.reviewFlashcard(
        item.payload.id,
        item.payload.rating,
        item.payload.desiredRetention,
      );
      return;
    case "updateFlashcard":
      await executor.updateFlashcard(item.payload.id, item.payload.patch);
      return;
    case "createTransaction":
      await executor.createTransaction(item.payload.input);
      return;
    case "updateTransaction":
      await executor.updateTransaction(item.payload.id, item.payload.patch);
      return;
    case "updateAccount":
      await executor.updateAccount(item.payload.id, item.payload.patch);
      return;
    case "savePdfAnnotations":
      await executor.savePdfAnnotations(item.payload.pdfId, item.payload.doc);
      return;
    case "setUserSetting":
      await executor.setUserSetting(item.payload.key, item.payload.value);
      return;
  }
}

let flushingPromise: Promise<{ synced: number; remaining: number }> | null = null;

export async function flushOfflineQueue(
  executor: OfflineMutationExecutor,
): Promise<{ synced: number; remaining: number }> {
  if (flushingPromise) return flushingPromise;

  flushingPromise = (async () => {
    const queue = await listOfflineMutations();
    if (queue.length === 0) {
      updateCachedQueueCount(0);
      return { synced: 0, remaining: 0 };
    }

    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      updateCachedQueueCount(queue.length);
      return { synced: 0, remaining: queue.length };
    }

    let synced = 0;
    const remaining: QueuedMutation[] = [];

    for (let i = 0; i < queue.length; i++) {
      const item = queue[i];
      try {
        await executeQueuedMutation(executor, item);
        synced += 1;
      } catch (err) {
        if (isNetworkOfflineError(err)) {
          remaining.push(
            {
              ...item,
              attempts: item.attempts + 1,
              lastError: err instanceof Error ? err.message : "Sin conexión",
            },
            ...queue.slice(i + 1),
          );
          break;
        }
        // Si es un error permanente del servidor (p. ej. registro borrado), descartamos tras 3 reintentos
        if (item.attempts + 1 < 3) {
          remaining.push({
            ...item,
            attempts: item.attempts + 1,
            lastError: err instanceof Error ? err.message : "Error al sincronizar",
          });
        }
      }
    }

    await replaceOfflineMutations(remaining);
    return { synced, remaining: remaining.length };
  })().finally(() => {
    flushingPromise = null;
  });

  return flushingPromise;
}

export const OPEN_STORAGE_MODAL_EVENT = "pos:open-storage-modal";
export const OPEN_AI_STATUS_EVENT = "pos:open-ai-status";
export const OPEN_AI_MEMORY_EVENT = "pos:open-ai-memory";

export function dispatchOpenStorageModal(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OPEN_STORAGE_MODAL_EVENT));
  }
}

export function dispatchOpenAIStatus(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OPEN_AI_STATUS_EVENT));
  }
}

export function dispatchOpenAIMemory(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OPEN_AI_MEMORY_EVENT));
  }
}

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Brain,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FileCode,
  FileText,
  GraduationCap,
  LoaderCircle,
  Paperclip,
  Send,
  ShieldCheck,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { MarkdownRenderer } from "@/components/markdown/MarkdownRenderer";
import { AIMessageExtras } from "@/components/ui/AIMessageExtras";
import { ChatMessageAttachments } from "@/components/ui/ChatMessageAttachments";
import {
  GoogleDriveIcon,
  GoogleDrivePickerModal,
} from "@/components/ui/GoogleDrivePickerModal";
import { ModelSelector } from "@/components/ui/ModelSelector";
import {
  CHAT_FILE_ACCEPT,
  prepareAttachmentsForSend,
  processDraftFile,
  type DraftAttachment,
} from "@/lib/ai-attachments";
import { consumeAIStream, getAIRequestContext, saveAIMemory } from "@/lib/ai-client";
import { parseMemoryTags } from "@/lib/ai-memory";
import { useAIPreferences } from "@/lib/ai-preferences";
import { FLASHCARD_TUTOR_QUICK_ACTIONS } from "@/lib/flashcard-tutor-prompts";
import type { Repository } from "@/lib/storage";
import type {
  AIIncomingAttachment,
  AIMediaItem,
  AISource,
  ChatAttachmentMeta,
  ChatMessage,
  Flashcard,
  FlashcardTutorRequestBody,
  Note,
} from "@/lib/types";
import { cn, formatBytes, getClientTimeZone, uid } from "@/lib/utils";

interface FlashcardTutorProps {
  repo: Repository;
  card: Flashcard;
  subjectName?: string;
  revealed: boolean;
  scratchpadText?: string;
  messages: ChatMessage[];
  onMessagesChange: (cardId: string, updater: (prev: ChatMessage[]) => ChatMessage[]) => void;
  focusSignal?: number;
}

const MAX_OCCLUSION_IMAGE_DIM = 1280;

async function buildOcclusionTutorAttachment(
  repo: Repository,
  card: Flashcard,
): Promise<AIIncomingAttachment | null> {
  const occ = card.imageOcclusion;
  if (!occ || typeof window === "undefined" || typeof document === "undefined") {
    return null;
  }

  let objectUrl: string | null = null;
  try {
    const blob = await repo.getFlashcardImageBlob(occ.imageRef);
    objectUrl = URL.createObjectURL(blob);

    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("No se pudo leer la imagen de oclusión."));
      el.src = objectUrl!;
    });

    const naturalW = img.naturalWidth || img.width;
    const naturalH = img.naturalHeight || img.height;
    if (!naturalW || !naturalH) return null;

    const scale = Math.min(1, MAX_OCCLUSION_IMAGE_DIM / Math.max(naturalW, naturalH));
    const width = Math.max(1, Math.round(naturalW * scale));
    const height = Math.max(1, Math.round(naturalH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    ctx.drawImage(img, 0, 0, width, height);

    const lineW = Math.max(3, Math.round(width / 220));
    for (const box of occ.boxes) {
      if (box.group !== occ.targetGroup) continue;
      const bx = (box.x / 100) * width;
      const by = (box.y / 100) * height;
      const bw = (box.w / 100) * width;
      const bh = (box.h / 100) * height;

      ctx.save();
      ctx.strokeStyle = "#0a84ff";
      ctx.lineWidth = lineW;
      ctx.strokeRect(bx, by, bw, bh);

      // Etiqueta pequeña en la esquina para señalar la caja objetivo sin tapar el texto interno
      const badgeLabel = `#${occ.targetGroup}`;
      const fontSize = Math.max(11, Math.round(width / 55));
      ctx.font = `700 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      const textW = ctx.measureText(badgeLabel).width;
      const padX = 5;
      const badgeH = fontSize + 6;
      const badgeY = by >= badgeH + 2 ? by - badgeH - 2 : by + 2;
      ctx.fillStyle = "#0a84ff";
      ctx.fillRect(bx, badgeY, textW + padX * 2, badgeH);
      ctx.fillStyle = "#ffffff";
      ctx.textBaseline = "middle";
      ctx.fillText(badgeLabel, bx + padX, badgeY + badgeH / 2);
      ctx.restore();
    }

    const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    const commaIdx = dataUrl.indexOf(",");
    if (commaIdx === -1) return null;

    return {
      kind: "image",
      name: `oclusion_caja_${occ.targetGroup}.jpg`,
      mimeType: "image/jpeg",
      base64: dataUrl.slice(commaIdx + 1),
    };
  } catch {
    return null;
  } finally {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}

export function FlashcardTutor({
  repo,
  card,
  subjectName,
  revealed,
  scratchpadText,
  messages,
  onMessagesChange,
  focusSignal,
}: FlashcardTutorProps) {
  const notesCacheRef = useRef<Map<string, Note[]>>(new Map());
  const occlusionCacheRef = useRef<Map<string, AIIncomingAttachment | null>>(new Map());

  const resolveNoteContext = useCallback(
    async (targetCard: Flashcard): Promise<{ title: string; content: string } | null> => {
      if (!targetCard.noteId) return null;
      let subjectNotes = notesCacheRef.current.get(targetCard.subjectId);
      if (!subjectNotes) {
        try {
          subjectNotes = await repo.listNotes(targetCard.subjectId);
          notesCacheRef.current.set(targetCard.subjectId, subjectNotes);
        } catch {
          return null;
        }
      }
      const match = subjectNotes.find((n) => n.id === targetCard.noteId);
      if (!match) return null;
      return {
        title: match.title,
        content: match.content.slice(0, 20_000),
      };
    },
    [repo],
  );

  const resolveOcclusionAttachment = useCallback(
    async (targetCard: Flashcard): Promise<AIIncomingAttachment | null> => {
      if (!targetCard.imageOcclusion) return null;
      const cacheKey = `${targetCard.id}:${targetCard.updatedAt}`;
      if (occlusionCacheRef.current.has(cacheKey)) {
        return occlusionCacheRef.current.get(cacheKey) ?? null;
      }
      const built = await buildOcclusionTutorAttachment(repo, targetCard);
      occlusionCacheRef.current.set(cacheKey, built);
      return built;
    },
    [repo],
  );

  return (
    <FlashcardTutorSession
      key={card.id}
      repo={repo}
      card={card}
      subjectName={subjectName}
      revealed={revealed}
      scratchpadText={scratchpadText}
      messages={messages}
      onMessagesChange={onMessagesChange}
      resolveNoteContext={resolveNoteContext}
      resolveOcclusionAttachment={resolveOcclusionAttachment}
      focusSignal={focusSignal}
    />
  );
}

interface FlashcardTutorSessionProps extends FlashcardTutorProps {
  resolveNoteContext: (card: Flashcard) => Promise<{ title: string; content: string } | null>;
  resolveOcclusionAttachment: (card: Flashcard) => Promise<AIIncomingAttachment | null>;
}

function FlashcardTutorSession({
  repo,
  card,
  subjectName,
  revealed,
  scratchpadText,
  messages,
  onMessagesChange,
  resolveNoteContext,
  resolveOcclusionAttachment,
  focusSignal,
}: FlashcardTutorSessionProps) {
  const {
    status,
    models,
    modelId,
    thinkingLevel,
    reasoning,
    setModelId,
    setThinkingLevel,
  } = useAIPreferences();

  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [drafts, setDrafts] = useState<DraftAttachment[]>([]);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [processingFiles, setProcessingFiles] = useState(false);
  const [driveOpen, setDriveOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [rememberedIds, setRememberedIds] = useState<Set<string>>(new Set());

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const mountedRef = useRef(true);
  const lastFocusSignalRef = useRef(focusSignal ?? 0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (focusSignal !== undefined && focusSignal !== lastFocusSignalRef.current) {
      lastFocusSignalRef.current = focusSignal;
      textareaRef.current?.focus();
    }
  }, [focusSignal]);

  useEffect(() => {
    if (!open) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [open, messages, streaming]);

  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, 96)}px`;
  }, [input]);

  async function ingestFiles(files: File[]) {
    if (files.length === 0) return;
    setAttachError(null);
    setProcessingFiles(true);
    try {
      const remaining = Math.max(0, 4 - drafts.length);
      if (remaining === 0) {
        setAttachError("Máximo 4 archivos por mensaje.");
        return;
      }
      const processed: DraftAttachment[] = [];
      for (const file of files.slice(0, remaining)) {
        processed.push(await processDraftFile(file));
      }
      if (mountedRef.current) {
        setDrafts((prev) => [...prev, ...processed]);
      }
    } catch (err) {
      if (mountedRef.current) {
        setAttachError(err instanceof Error ? err.message : "No se pudo adjuntar el archivo.");
      }
    } finally {
      if (mountedRef.current) setProcessingFiles(false);
    }
  }

  async function sendMessage(overrideText?: string, label?: string) {
    const trimmed = (overrideText ?? input).trim();
    const currentDrafts = label ? [] : drafts;
    if ((!trimmed && currentDrafts.length === 0) || streaming || processingFiles) return;

    setAttachError(null);
    setOpen(true);

    const assistantId = uid();
    const controller = new AbortController();
    abortRef.current = controller;
    setStreaming(true);

    try {
      let incomingAttachments: AIIncomingAttachment[] = [];
      let persistedAttachments: ChatAttachmentMeta[] = [];

      if (currentDrafts.length > 0) {
        const prepared = await prepareAttachmentsForSend(currentDrafts, {
          repo,
          persist: false,
        });
        incomingAttachments = prepared.incoming;
        persistedAttachments = prepared.persisted;
      }

      if (!mountedRef.current || controller.signal.aborted) return;

      const userMsg: ChatMessage = {
        id: uid(),
        role: "user",
        content: trimmed,
        label,
        attachments: persistedAttachments.length > 0 ? persistedAttachments : undefined,
      };
      const history = [...messages, userMsg];

      onMessagesChange(card.id, () => [
        ...history,
        { id: assistantId, role: "assistant", content: "" },
      ]);
      if (!label) {
        setInput("");
        setDrafts([]);
      }

      const [{ headers, memories }, noteContext, occlusionAttachment] = await Promise.all([
        getAIRequestContext(),
        resolveNoteContext(card),
        resolveOcclusionAttachment(card),
      ]);

      if (!mountedRef.current || controller.signal.aborted) return;

      const allAttachments: AIIncomingAttachment[] = occlusionAttachment
        ? [occlusionAttachment, ...incomingAttachments]
        : incomingAttachments;

      const targetLabels = card.imageOcclusion
        ? card.imageOcclusion.boxes
            .filter((b) => b.group === card.imageOcclusion?.targetGroup && b.label?.trim())
            .map((b) => b.label!.trim())
        : undefined;

      const body: FlashcardTutorRequestBody = {
        messages: history.map((m) => ({
          role: m.role,
          content: m.content || (m.attachments?.length ? "Analiza los archivos adjuntos." : ""),
        })),
        card: {
          id: card.id,
          cardType: card.cardType,
          front: card.front,
          back: card.back,
          parentContext: card.parentContext || undefined,
          tags: card.tags.length > 0 ? card.tags : undefined,
          state: card.state,
          reps: card.reps,
          lapses: card.lapses,
          imageOcclusion: card.imageOcclusion
            ? {
                mode: card.imageOcclusion.mode,
                targetGroup: card.imageOcclusion.targetGroup,
                caption: card.imageOcclusion.caption,
                labels: targetLabels && targetLabels.length > 0 ? targetLabels : undefined,
              }
            : undefined,
        },
        revealed,
        scratchpadText: scratchpadText?.trim() || undefined,
        subjectName,
        note: noteContext,
        timeZone: getClientTimeZone(),
        attachments: allAttachments.length > 0 ? allAttachments : undefined,
        reasoning,
        modelId,
        thinkingLevel,
        memories,
      };

      const res = await fetch("/api/ai/flashcard-tutor", {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errJson = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(errJson?.error || `Error ${res.status} del servidor.`);
      }

      let streamErr: string | null = null;
      const collectedMedia: AIMediaItem[] = [];

      const finalText = await consumeAIStream(res, {
        onText: (fullText) => {
          const { cleanText } = parseMemoryTags(fullText);
          onMessagesChange(card.id, (prev) =>
            prev.map((m) =>
              m.id === assistantId ? { ...m, content: cleanText, statusLabel: undefined } : m,
            ),
          );
        },
        onStatus: (statusText) => {
          onMessagesChange(card.id, (prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, statusLabel: statusText } : m)),
          );
        },
        onMeta: (meta) => {
          onMessagesChange(card.id, (prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, modelMeta: meta } : m)),
          );
        },
        onSources: (sources: AISource[]) => {
          onMessagesChange(card.id, (prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, sources } : m)),
          );
        },
        onMedia: (media: AIMediaItem[]) => {
          collectedMedia.push(...media);
          const snapshot = [...collectedMedia];
          onMessagesChange(card.id, (prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, media: snapshot } : m)),
          );
        },
        onError: (msg) => {
          streamErr = msg;
        },
      });

      if (streamErr) {
        throw new Error(streamErr);
      }

      const parsed = parseMemoryTags(finalText);
      if (parsed.memories.length > 0) {
        await Promise.all(parsed.memories.map((m) => saveAIMemory(m)));
        onMessagesChange(card.id, (prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, content: parsed.cleanText, savedMemories: parsed.memories }
              : m,
          ),
        );
      }

      if (!parsed.cleanText.trim()) {
        onMessagesChange(card.id, (prev) =>
          prev.map((m) =>
            m.id === assistantId && !(m.media?.length)
              ? { ...m, content: "_Sin respuesta del modelo._", statusLabel: undefined }
              : { ...m, statusLabel: undefined },
          ),
        );
      }
    } catch (err) {
      if ((err as Error).name === "AbortError") {
        onMessagesChange(card.id, (prev) => {
          const target = prev.find((m) => m.id === assistantId);
          if (target && !target.content && !mountedRef.current) {
            return prev.filter((m) => m.id !== assistantId);
          }
          return prev.map((m) =>
            m.id === assistantId && !m.content
              ? { ...m, content: "_Generación detenida._", statusLabel: undefined }
              : { ...m, statusLabel: undefined },
          );
        });
      } else {
        const msg = err instanceof Error ? err.message : "Error inesperado.";
        onMessagesChange(card.id, (prev) => {
          const exists = prev.some((m) => m.id === assistantId);
          if (!exists) {
            if (mountedRef.current) setAttachError(msg);
            return prev;
          }
          return prev.map((m) =>
            m.id === assistantId
              ? { ...m, content: msg, error: true, statusLabel: undefined }
              : m,
          );
        });
      }
    } finally {
      abortRef.current = null;
      if (mountedRef.current) setStreaming(false);
    }
  }

  function handleCopy(id: string, text: string) {
    navigator.clipboard?.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1500);
  }

  async function handleRemember(id: string, text: string) {
    const clean = text.trim().slice(0, 500);
    if (!clean) return;
    await saveAIMemory({ category: "estudios", content: clean });
    setRememberedIds((prev) => new Set(prev).add(id));
  }

  const quickActions = FLASHCARD_TUTOR_QUICK_ACTIONS.filter(
    (qa) => qa.when === (revealed ? "revealed" : "hidden"),
  );

  const canSend =
    (input.trim().length > 0 || drafts.length > 0) && !streaming && !processingFiles;

  return (
    <div className="shrink-0 w-full px-4 sm:px-6 pb-3.5 pt-1 pb-safe bg-gradient-to-t from-base via-base/95 to-transparent">
      <div className="max-w-2xl mx-auto">
        {/* Panel desplegable del Tutor IA */}
        {open && (
          <div className="mb-2.5 rounded-2xl bg-surface/95 backdrop-blur-xl border border-white/[0.1] shadow-2xl shadow-black/60 overflow-hidden animate-fade-in">
            {/* Cabecera del Tutor */}
            <div className="px-3.5 py-2 border-b border-white/[0.06] bg-canvas/55 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-6 h-6 rounded-lg bg-sys-purple/18 border border-sys-purple/30 text-sys-purple flex items-center justify-center shrink-0">
                  <GraduationCap className="w-3.5 h-3.5" />
                </span>
                <span className="text-[12.5px] font-semibold text-label truncate">
                  Tutor de Flashcards
                </span>
                <span
                  title={
                    revealed
                      ? "La respuesta de la tarjeta ya está visible en pantalla."
                      : "Modo anti-spoiler: el tutor evalúa tu intento y da pistas sin revelar la solución."
                  }
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium shrink-0",
                    revealed
                      ? "bg-sys-green/12 border-sys-green/25 text-sys-green"
                      : "bg-sys-purple/12 border-sys-purple/25 text-sys-purple",
                  )}
                >
                  <ShieldCheck className="w-2.5 h-2.5" />
                  <span>{revealed ? "Respuesta visible" : "Sin spoiler"}</span>
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <ModelSelector
                  variant="pill"
                  align="right"
                  placement="top"
                  models={models}
                  modelId={modelId}
                  thinkingLevel={thinkingLevel}
                  onSelectModel={setModelId}
                  onSelectThinking={setThinkingLevel}
                  disabled={streaming}
                />

                {messages.length > 0 && (
                  <button
                    type="button"
                    disabled={streaming}
                    onClick={() => onMessagesChange(card.id, () => [])}
                    title="Limpiar chat de esta tarjeta"
                    aria-label="Limpiar chat de esta tarjeta"
                    className="rounded-lg p-1.5 text-label-3 hover:text-sys-red hover:bg-white/[0.06] disabled:opacity-40 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  title="Minimizar tutor"
                  aria-label="Minimizar tutor"
                  className="rounded-lg p-1.5 text-label-3 hover:text-label hover:bg-white/[0.06] transition-colors"
                >
                  <ChevronDown className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Aviso si no hay clave configurada */}
            {status && !status.configured && (
              <div className="mx-3.5 mt-3 rounded-xl bg-canvas/70 border border-white/[0.08] p-2.5 text-[11.5px] text-label-2 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-label-3 shrink-0 mt-0.5" />
                <div>
                  Configura una clave en <code className="font-mono text-label">.env.local</code>{" "}
                  para usar el Tutor IA.
                </div>
              </div>
            )}

            {/* Mensajes o sugerencias iniciales (desaparecen tras el primer mensaje) */}
            <div
              ref={scrollRef}
              className="max-h-[32vh] sm:max-h-[38vh] overflow-y-auto px-3.5 py-3 space-y-3"
            >
              {messages.length === 0 ? (
                <div className="space-y-2.5">
                  <p className="text-[12px] text-label-2 leading-relaxed">
                    {revealed
                      ? "Pregúntame cualquier duda sobre esta tarjeta: por qué es correcta la respuesta, ejemplos, pasos o reglas para memorizarla."
                      : "Escribe tu respuesta abajo para que la evalúe o pídeme una pista. No revelaré la solución oculta salvo que me la pidas."}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {quickActions.map((qa) => (
                      <button
                        key={qa.id}
                        type="button"
                        disabled={streaming}
                        onClick={() => void sendMessage(qa.prompt, qa.label)}
                        className="rounded-lg bg-canvas/80 hover:bg-elevated border border-white/[0.08] hover:border-sys-purple/40 disabled:opacity-40 px-2.5 py-1.5 text-[11.5px] font-medium text-label-2 hover:text-label transition-colors"
                      >
                        {qa.label}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((msg, idx) => {
                  const isLastAssistant =
                    streaming && idx === messages.length - 1 && msg.role === "assistant";

                  if (msg.role === "user") {
                    return (
                      <div key={msg.id} className="flex justify-end">
                        <div className="max-w-[88%] rounded-xl bg-elevated border border-white/[0.08] px-3 py-2 text-[12.5px] text-label space-y-1.5">
                          {(msg.label || msg.content) && (
                            <div className="whitespace-pre-wrap leading-relaxed">
                              {msg.label ? (
                                <span className="font-medium text-label">{msg.label}</span>
                              ) : (
                                msg.content
                              )}
                            </div>
                          )}
                          <ChatMessageAttachments attachments={msg.attachments} repo={repo} />
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={msg.id}
                      className={cn(
                        "text-[12.5px] space-y-2",
                        msg.error
                          ? "rounded-xl bg-sys-red/10 border border-sys-red/25 px-3 py-2 text-sys-red"
                          : "px-0.5 py-0.5 border-b border-white/[0.06] last:border-b-0",
                      )}
                    >
                      {msg.content ? (
                        <MarkdownRenderer content={msg.content} compact />
                      ) : !msg.statusLabel ? (
                        <span className="inline-block w-1.5 h-3.5 bg-label-2 animate-pulse-soft" />
                      ) : null}

                      <AIMessageExtras
                        statusLabel={msg.statusLabel}
                        isStreaming={isLastAssistant}
                        sources={msg.sources}
                        media={msg.media}
                        savedMemories={msg.savedMemories}
                        modelMeta={msg.modelMeta}
                      />

                      {msg.content && !msg.error && !streaming && (
                        <div className="flex flex-wrap items-center gap-3 pt-0.5">
                          <button
                            type="button"
                            onClick={() => handleCopy(msg.id, msg.content)}
                            className="inline-flex items-center gap-1 text-[11px] text-label-3 hover:text-label transition-colors"
                          >
                            {copiedId === msg.id ? (
                              <Check className="w-3 h-3 text-label-2" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            <span>{copiedId === msg.id ? "Copiado" : "Copiar"}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleRemember(msg.id, msg.content)}
                            className={cn(
                              "inline-flex items-center gap-1 text-[11px] transition-colors",
                              rememberedIds.has(msg.id)
                                ? "text-sys-purple"
                                : "text-label-3 hover:text-label",
                            )}
                          >
                            <Brain className="w-3 h-3" />
                            <span>{rememberedIds.has(msg.id) ? "Recordado" : "Recordar esto"}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* Barra inferior permanente estilo RemNote */}
        <div
          onDragOver={(e) => {
            if (streaming) return;
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            if (e.currentTarget.contains(e.relatedTarget as Node)) return;
            setDragging(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setDragging(false);
            if (streaming) return;
            void ingestFiles(Array.from(e.dataTransfer?.files ?? []));
          }}
          className={cn(
            "rounded-2xl bg-surface/95 backdrop-blur-md border shadow-xl shadow-black/40 transition-colors",
            dragging
              ? "border-sys-purple ring-1 ring-sys-purple/50 bg-sys-purple/[0.06]"
              : "border-white/[0.1] focus-within:border-sys-purple/60",
          )}
        >
          {drafts.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 px-3 pt-2.5 pb-1">
              {drafts.map((draft) => (
                <div
                  key={draft.id}
                  className="relative flex items-center gap-1.5 rounded-lg bg-elevated border border-white/[0.08] p-1 pr-6 max-w-[190px]"
                >
                  {draft.kind === "image" && draft.previewDataUrl ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={draft.previewDataUrl}
                      alt={draft.name}
                      className="w-8 h-8 rounded object-cover shrink-0 border border-white/[0.06]"
                    />
                  ) : (
                    <div className="w-7 h-7 rounded bg-accent/15 text-accent flex items-center justify-center shrink-0">
                      {draft.kind === "pdf" ? (
                        <FileText className="w-3.5 h-3.5" />
                      ) : (
                        <FileCode className="w-3.5 h-3.5" />
                      )}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-label truncate">{draft.name}</div>
                    <div className="text-[10px] text-label-3 tabular-nums truncate">
                      {formatBytes(draft.size)}
                      {draft.source === "google_drive" ? " · Drive" : ""}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setDrafts((prev) => prev.filter((d) => d.id !== draft.id));
                      setAttachError(null);
                    }}
                    aria-label={`Quitar ${draft.name}`}
                    className="absolute top-1 right-1 rounded-full bg-surface/90 hover:bg-sys-red/85 text-label-3 hover:text-white p-0.5 transition-colors"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {attachError && (
            <div className="px-3.5 pt-2 text-[11px] text-sys-red leading-snug">{attachError}</div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (canSend) void sendMessage();
            }}
            className="flex items-end gap-1.5 px-2.5 py-1.5"
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={CHAT_FILE_ACCEPT}
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = "";
                void ingestFiles(files);
              }}
              className="hidden"
            />

            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              title={open ? "Minimizar Tutor IA" : "Abrir Tutor IA"}
              aria-label={open ? "Minimizar Tutor IA" : "Abrir Tutor IA"}
              className={cn(
                "relative shrink-0 w-8 h-8 rounded-xl border flex items-center justify-center transition-colors",
                open
                  ? "bg-sys-purple/25 border-sys-purple/50 text-sys-purple"
                  : "bg-sys-purple/15 border-sys-purple/30 text-sys-purple hover:bg-sys-purple/22",
              )}
            >
              <GraduationCap className="w-4 h-4" />
              {!open && messages.length > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[15px] h-[15px] px-1 rounded-full bg-accent text-[9.5px] font-semibold text-white flex items-center justify-center tabular-nums">
                  {messages.filter((m) => m.role === "assistant" && m.content).length || "•"}
                </span>
              )}
            </button>

            <textarea
              ref={textareaRef}
              value={input}
              rows={1}
              onChange={(e) => setInput(e.target.value)}
              onPaste={(e) => {
                const items = Array.from(e.clipboardData?.items ?? []);
                const pastedFiles: File[] = [];
                for (const item of items) {
                  if (item.kind === "file") {
                    const f = item.getAsFile();
                    if (f) pastedFiles.push(f);
                  }
                }
                if (pastedFiles.length > 0) {
                  e.preventDefault();
                  void ingestFiles(pastedFiles);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  e.currentTarget.blur();
                  return;
                }
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  if (canSend) void sendMessage();
                }
              }}
              placeholder={
                dragging
                  ? "Suelta imágenes o apuntes aquí…"
                  : revealed
                    ? "Pregúntale al tutor sobre esta tarjeta…"
                    : "Escribe tu respuesta o haz una pregunta…"
              }
              aria-label="Pregunta o respuesta para el tutor IA"
              className="flex-1 min-w-0 resize-none bg-transparent text-[13px] text-label placeholder:text-label-3 px-1.5 py-1.5 focus:outline-none leading-relaxed max-h-24"
            />

            <button
              type="button"
              disabled={streaming || processingFiles}
              onClick={() => fileInputRef.current?.click()}
              title="Adjuntar foto de tu resolución o archivo"
              aria-label="Adjuntar archivo al tutor"
              className="shrink-0 w-8 h-8 rounded-lg flex items-center justify-center text-label-3 hover:text-label hover:bg-white/[0.06] disabled:opacity-40 transition-colors"
            >
              {processingFiles ? (
                <LoaderCircle className="w-4 h-4 animate-spin text-accent" />
              ) : (
                <Paperclip className="w-4 h-4" />
              )}
            </button>

            <button
              type="button"
              disabled={streaming || processingFiles}
              onClick={() => {
                setAttachError(null);
                if (drafts.length >= 4) {
                  setAttachError("Máximo 4 archivos por mensaje.");
                  return;
                }
                setDriveOpen(true);
              }}
              title="Agregar fotos o archivos de Google Drive"
              aria-label="Agregar desde Google Drive"
              className="shrink-0 w-8 h-8 rounded-lg flex items-center justify-center text-label-3 hover:text-label hover:bg-white/[0.06] disabled:opacity-40 transition-colors"
            >
              <GoogleDriveIcon className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              title={open ? "Ocultar conversación" : "Ver sugerencias y chat del tutor"}
              aria-label={open ? "Ocultar conversación" : "Ver sugerencias y chat del tutor"}
              className="shrink-0 w-8 h-8 rounded-lg flex items-center justify-center text-label-3 hover:text-label hover:bg-white/[0.06] transition-colors"
            >
              {open ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
            </button>

            {streaming ? (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                title="Detener"
                aria-label="Detener respuesta del tutor"
                className="shrink-0 w-8 h-8 rounded-xl bg-sys-red/20 text-sys-red hover:bg-sys-red/30 flex items-center justify-center transition-colors"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={!canSend}
                title="Enviar al tutor (Enter)"
                aria-label="Enviar al tutor"
                className="shrink-0 w-8 h-8 rounded-xl bg-sys-purple hover:bg-sys-purple/85 disabled:opacity-35 text-white flex items-center justify-center transition-colors"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            )}
          </form>
        </div>
      </div>

      <GoogleDrivePickerModal
        open={driveOpen}
        onClose={() => setDriveOpen(false)}
        maxSelect={Math.max(1, 4 - drafts.length)}
        onImport={(imported) => {
          setAttachError(null);
          setDrafts((prev) => [...prev, ...imported].slice(0, 4));
        }}
      />
    </div>
  );
}

"use client";

import { useEffect, useState } from "react";
import {
  Brain,
  Check,
  Download,
  ExternalLink,
  FilePlus2,
  ImageOff,
  LoaderCircle,
  Maximize2,
  Minimize2,
  Send,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import type {
  AIMediaItem,
  AIMemoryContextItem,
  AIMessageModelMeta,
  AIReasoningMode,
  AISource,
  AIThinkingLevel,
  ChatActionItem,
} from "@/lib/types";
import { cn, downloadBlob, sanitizeExternalUrl } from "@/lib/utils";

export function AIPanelExpandButton({
  expanded,
  onToggle,
  restoreLabel = "Reducir",
}: {
  expanded: boolean;
  onToggle: () => void;
  restoreLabel?: string;
}) {
  useEffect(() => {
    if (!expanded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (document.querySelector('[role="dialog"]')) return;
      onToggle();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [expanded, onToggle]);

  return (
    <button
      type="button"
      onClick={onToggle}
      title={expanded ? `Volver a ${restoreLabel} (Esc)` : "Ampliar IA a pantalla completa"}
      aria-label={expanded ? `Volver a ${restoreLabel}` : "Ampliar IA a pantalla completa"}
      className={cn(
        "inline-flex items-center gap-1 rounded-md transition-colors",
        expanded
          ? "bg-elevated hover:bg-elevated-2 border border-white/[0.1] px-2 py-1 text-[11px] font-medium text-label"
          : "p-1.5 text-label-3 hover:text-label hover:bg-white/[0.06]",
      )}
    >
      {expanded ? (
        <>
          <Minimize2 className="w-3.5 h-3.5 text-accent" />
          <span>Volver a {restoreLabel}</span>
        </>
      ) : (
        <Maximize2 className="w-3.5 h-3.5" />
      )}
    </button>
  );
}

export function ReasoningToggle({
  value,
  onChange,
  disabled = false,
}: {
  value: AIReasoningMode;
  onChange: (mode: AIReasoningMode) => void;
  disabled?: boolean;
}) {
  return (
    <div
      role="group"
      aria-label="Nivel de razonamiento"
      className="inline-flex items-center rounded-md bg-surface p-0.5 border border-white/[0.08]"
    >
      {(
        [
          { id: "fast", label: "Rápido" },
          { id: "deep", label: "Profundo" },
        ] as const
      ).map((opt) => {
        const active = value === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            disabled={disabled}
            onClick={() => onChange(opt.id)}
            title={
              opt.id === "fast"
                ? "Respuestas instantáneas (Flash-Lite)"
                : "Razonamiento profundo (Gemini 4 Hydrogen)"
            }
            className={cn(
              "rounded px-2 py-0.5 text-[10.5px] font-medium transition-colors disabled:opacity-50",
              active ? "bg-elevated-2 text-label" : "text-label-3 hover:text-label-2",
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

function getHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "fuente";
  }
}

interface AIMessageExtrasProps {
  statusLabel?: string;
  isStreaming?: boolean;
  actions?: ChatActionItem[];
  sources?: AISource[];
  media?: AIMediaItem[];
  savedMemories?: AIMemoryContextItem[];
  modelMeta?: AIMessageModelMeta;
  onUndoAction?: (actionId: string) => void;
  onConfirmAction?: (actionId: string) => void;
  onCancelAction?: (actionId: string) => void;
  onInsertMediaToNote?: (item: AIMediaItem) => void;
}

function formatThinkingBadge(level?: AIThinkingLevel): string | null {
  if (!level) return null;
  if (level === "high") return "Profundo";
  if (level === "medium") return "Normal";
  return "Rápido";
}

export function AIMessageExtras({
  statusLabel,
  isStreaming,
  actions,
  sources,
  media,
  savedMemories,
  modelMeta,
  onUndoAction,
  onConfirmAction,
  onCancelAction,
  onInsertMediaToNote,
}: AIMessageExtrasProps) {
  const [lightboxMedia, setLightboxMedia] = useState<AIMediaItem | null>(null);
  const [brokenMediaIds, setBrokenMediaIds] = useState<Set<string>>(new Set());

  const hasActions = Boolean(actions && actions.length > 0);
  const hasSources = Boolean(sources && sources.length > 0);
  const hasMedia = Boolean(media && media.length > 0);
  const hasMemories = Boolean(savedMemories && savedMemories.length > 0);

  if (!statusLabel && !hasActions && !hasSources && !hasMedia && !hasMemories && !modelMeta) {
    return null;
  }

  async function handleDownloadMedia(item: AIMediaItem) {
    try {
      if (item.url.startsWith("data:")) {
        const res = await fetch(item.url);
        const blob = await res.blob();
        const ext = blob.type.split("/")[1] || "png";
        downloadBlob(blob, `${item.alt.slice(0, 32).replace(/[^a-z0-9_-]+/gi, "_") || "imagen"}.${ext}`);
      } else {
        window.open(item.url, "_blank", "noopener,noreferrer");
      }
    } catch {
      // ignore download errors
    }
  }

  return (
    <div className="space-y-2 pt-1">
      {isStreaming && statusLabel && (
        <div className="inline-flex items-center gap-1.5 text-[11.5px] text-label-3 font-mono">
          <LoaderCircle className="w-3 h-3 animate-spin text-accent" />
          <span>{statusLabel}</span>
        </div>
      )}

      {hasActions && (
        <div className="space-y-1.5">
          {actions!.map((item) => {
            const { action, status, detail, canUndo } = item;
            if (status === "pending") {
              if (action.kind === "workspace.send_email") {
                return (
                  <div
                    key={action.id}
                    className="rounded-lg bg-accent/[0.06] border border-accent/30 p-2.5 space-y-2"
                  >
                    <div className="flex items-start gap-2 text-[12px] text-label">
                      <Send className="w-3.5 h-3.5 text-accent shrink-0 mt-0.5" />
                      <div className="min-w-0 space-y-1 flex-1">
                        <div className="font-medium leading-snug">
                          Para: <span className="font-mono text-[11.5px]">{action.payload.to}</span>
                        </div>
                        <div className="text-label-2 truncate">
                          Asunto: <span className="text-label">{action.payload.subject}</span>
                        </div>
                      </div>
                    </div>
                    <div className="rounded-md bg-surface/90 border border-white/[0.07] px-2.5 py-2 text-[11.5px] text-label-2 whitespace-pre-wrap max-h-36 overflow-y-auto leading-relaxed">
                      {action.payload.body}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onConfirmAction?.(action.id)}
                        className="inline-flex items-center gap-1.5 rounded-md bg-accent hover:bg-accent-hover px-2.5 py-1 text-[11.5px] font-medium text-white transition-colors"
                      >
                        <Send className="w-3 h-3" />
                        <span>Enviar correo</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onCancelAction?.(action.id)}
                        className="rounded-md bg-surface hover:bg-elevated border border-white/[0.08] px-2.5 py-1 text-[11.5px] font-medium text-label-2 hover:text-label transition-colors"
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={action.id}
                  className="rounded-lg bg-sys-red/[0.06] border border-sys-red/25 p-2.5 space-y-2"
                >
                  <div className="flex items-start gap-2 text-[12px] text-label">
                    <Trash2 className="w-3.5 h-3.5 text-sys-red shrink-0 mt-0.5" />
                    <span className="leading-snug">{action.summary}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onConfirmAction?.(action.id)}
                      className="rounded-md bg-sys-red/85 hover:bg-sys-red px-2.5 py-1 text-[11.5px] font-medium text-white transition-colors"
                    >
                      Confirmar eliminación
                    </button>
                    <button
                      type="button"
                      onClick={() => onCancelAction?.(action.id)}
                      className="rounded-md bg-surface hover:bg-elevated border border-white/[0.08] px-2.5 py-1 text-[11.5px] font-medium text-label-2 hover:text-label transition-colors"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              );
            }

            if (status === "failed") {
              return (
                <div
                  key={action.id}
                  className="rounded-lg bg-sys-red/10 border border-sys-red/20 px-2.5 py-1.5 text-[11.5px] text-sys-red flex items-center gap-1.5"
                >
                  <X className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{detail || `No se pudo aplicar: ${action.summary}`}</span>
                </div>
              );
            }

            if (status === "cancelled" || status === "undone") {
              return (
                <div
                  key={action.id}
                  className="rounded-lg bg-surface border border-white/[0.06] px-2.5 py-1.5 text-[11.5px] text-label-3"
                >
                  {status === "undone" ? `Deshecho: ${action.summary}` : `Cancelado: ${action.summary}`}
                </div>
              );
            }

            // applied | confirmed
            return (
              <div
                key={action.id}
                className="rounded-lg bg-surface border border-white/[0.08] px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11.5px]"
              >
                <div className="flex items-center gap-1.5 min-w-0 text-label-2">
                  <Check className="w-3.5 h-3.5 text-sys-green shrink-0" />
                  <span className="truncate">{detail || action.summary}</span>
                </div>
                {canUndo && onUndoAction && (
                  <button
                    type="button"
                    onClick={() => onUndoAction(action.id)}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-label-3 hover:text-label hover:bg-white/[0.07] shrink-0 transition-colors"
                  >
                    <Undo2 className="w-3 h-3" />
                    <span>Deshacer</span>
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {hasMedia && (
        <div
          className={cn(
            "grid gap-2 pt-1",
            media!.length === 1 ? "grid-cols-1 max-w-md" : "grid-cols-1 sm:grid-cols-2",
          )}
        >
          {media!.map((item) => {
            const broken = brokenMediaIds.has(item.id);
            const safeSource = item.sourceUrl ? sanitizeExternalUrl(item.sourceUrl) : null;
            return (
              <div
                key={item.id}
                className="group rounded-xl overflow-hidden border border-white/[0.1] bg-surface/90 flex flex-col"
              >
                {broken ? (
                  <div className="h-36 flex flex-col items-center justify-center gap-1.5 text-[11px] text-label-3 bg-canvas/50 px-3 text-center">
                    <ImageOff className="w-4 h-4" />
                    <span className="truncate max-w-full">{item.alt}</span>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setLightboxMedia(item)}
                    className="relative overflow-hidden bg-black/30 cursor-zoom-in text-left"
                    title="Ampliar imagen"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={item.url}
                      alt={item.alt}
                      loading="lazy"
                      onError={() =>
                        setBrokenMediaIds((prev) => new Set(prev).add(item.id))
                      }
                      className={cn(
                        "w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]",
                        media!.length === 1 ? "max-h-72 object-contain bg-black/40" : "h-40",
                      )}
                    />
                    <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-full bg-black/65 backdrop-blur-sm border border-white/[0.12] px-2 py-0.5 text-[10px] font-medium text-white">
                      {item.kind === "generated_image" ? (
                        <>
                          <Sparkles className="w-2.5 h-2.5 text-accent" />
                          <span>Generada con IA</span>
                        </>
                      ) : (
                        <span>{item.attribution || (safeSource ? getHostname(safeSource) : "Web")}</span>
                      )}
                    </span>
                  </button>
                )}

                <div className="px-2.5 py-2 flex items-center justify-between gap-2 text-[11px] border-t border-white/[0.06]">
                  <span className="text-label-2 truncate" title={item.caption || item.alt}>
                    {item.caption || item.alt}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    {onInsertMediaToNote && (
                      <button
                        type="button"
                        onClick={() => onInsertMediaToNote(item)}
                        title="Insertar imagen en el apunte"
                        className="rounded p-1 text-label-3 hover:text-label hover:bg-white/[0.07] transition-colors"
                      >
                        <FilePlus2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleDownloadMedia(item)}
                      title="Descargar o abrir imagen"
                      className="rounded p-1 text-label-3 hover:text-label hover:bg-white/[0.07] transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                    {safeSource && (
                      <a
                        href={safeSource}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Abrir fuente original"
                        className="rounded p-1 text-label-3 hover:text-label hover:bg-white/[0.07] transition-colors"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {hasSources && (
        <div className="pt-1 border-t border-white/[0.06] space-y-1">
          <div className="text-[10px] font-mono uppercase tracking-[0.1em] text-label-3">
            Fuentes consultadas
          </div>
          <div className="flex flex-wrap gap-1.5">
            {sources!.map((src) => {
              const safeUrl = sanitizeExternalUrl(src.url);
              if (!safeUrl) return null;
              return (
                <a
                  key={src.url}
                  href={safeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={src.title}
                  className="inline-flex items-center gap-1 rounded-md bg-surface hover:bg-elevated border border-white/[0.07] px-2 py-0.5 text-[11px] text-label-2 hover:text-label max-w-[220px] transition-colors"
                >
                  <span className="truncate">
                    {src.publisher || getHostname(safeUrl)} · {src.title}
                  </span>
                  <ExternalLink className="w-2.5 h-2.5 shrink-0 text-label-3" />
                </a>
              );
            })}
          </div>
        </div>
      )}
      {hasMemories && (
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {savedMemories!.map((mem, idx) => (
            <span
              key={`${mem.category}_${idx}`}
              className="inline-flex items-center gap-1.5 rounded-full bg-sys-purple/12 border border-sys-purple/25 px-2.5 py-0.5 text-[10.5px] text-label-2"
              title={`Guardado en categoría ${mem.category}`}
            >
              <Brain className="w-3 h-3 text-sys-purple shrink-0" />
              <span className="truncate max-w-[260px]">
                Guardado en memoria: <span className="text-label">{mem.content}</span>
              </span>
            </span>
          ))}
        </div>
      )}

      {!isStreaming && modelMeta && (
        <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-label-3 pt-0.5">
          <span>
            {modelMeta.providerLabel} · {modelMeta.model}
          </span>
          {formatThinkingBadge(modelMeta.thinkingLevel) && (
            <span className="rounded px-1.5 py-0 bg-surface border border-white/[0.07]">
              {formatThinkingBadge(modelMeta.thinkingLevel)}
            </span>
          )}
          {modelMeta.fallbackFrom && (
            <span className="text-sys-orange">
              · Fallback desde {modelMeta.fallbackFrom}
            </span>
          )}
        </div>
      )}

      {lightboxMedia && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-fade-in"
          onClick={() => setLightboxMedia(null)}
          role="dialog"
          aria-modal="true"
          aria-label={lightboxMedia.alt}
        >
          <div
            className="relative max-w-4xl max-h-[90vh] flex flex-col items-center gap-2.5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="self-end flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleDownloadMedia(lightboxMedia)}
                className="inline-flex items-center gap-1.5 rounded-full bg-elevated border border-white/[0.12] px-3 py-1 text-[11.5px] text-label-2 hover:text-label transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Descargar</span>
              </button>
              <button
                type="button"
                onClick={() => setLightboxMedia(null)}
                className="rounded-full bg-elevated border border-white/[0.12] p-1.5 text-label-2 hover:text-label transition-colors"
                aria-label="Cerrar vista previa"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={lightboxMedia.url}
              alt={lightboxMedia.alt}
              className="max-w-full max-h-[78vh] rounded-xl border border-white/[0.1] object-contain shadow-2xl"
            />
            <div className="text-center space-y-0.5">
              <div className="text-[12.5px] text-label">{lightboxMedia.caption || lightboxMedia.alt}</div>
              {lightboxMedia.attribution && (
                <div className="text-[11px] text-label-3">{lightboxMedia.attribution}</div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

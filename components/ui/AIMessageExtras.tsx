"use client";

import { Brain, Check, ExternalLink, LoaderCircle, Send, Trash2, Undo2, X } from "lucide-react";
import type {
  AIMemoryContextItem,
  AIMessageModelMeta,
  AIReasoningMode,
  AISource,
  AIThinkingLevel,
  ChatActionItem,
} from "@/lib/types";
import { cn, sanitizeExternalUrl } from "@/lib/utils";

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
  savedMemories?: AIMemoryContextItem[];
  modelMeta?: AIMessageModelMeta;
  onUndoAction?: (actionId: string) => void;
  onConfirmAction?: (actionId: string) => void;
  onCancelAction?: (actionId: string) => void;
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
  savedMemories,
  modelMeta,
  onUndoAction,
  onConfirmAction,
  onCancelAction,
}: AIMessageExtrasProps) {
  const hasActions = Boolean(actions && actions.length > 0);
  const hasSources = Boolean(sources && sources.length > 0);
  const hasMemories = Boolean(savedMemories && savedMemories.length > 0);

  if (!statusLabel && !hasActions && !hasSources && !hasMemories && !modelMeta) return null;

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
    </div>
  );
}

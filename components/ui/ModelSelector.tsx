"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Cloud, Cpu, Sparkles } from "lucide-react";
import type { AIModelCatalogItem, AIModelTier, AIThinkingLevel } from "@/lib/types";
import { cn } from "@/lib/utils";

interface ModelSelectorProps {
  models: AIModelCatalogItem[];
  modelId: string;
  thinkingLevel: AIThinkingLevel;
  onSelectModel: (modelId: string) => void;
  onSelectThinking: (level: AIThinkingLevel) => void;
  disabled?: boolean;
  variant?: "pill" | "panel";
  align?: "left" | "right";
  placement?: "bottom" | "top";
}

const THINKING_OPTIONS: ReadonlyArray<{
  id: AIThinkingLevel;
  label: string;
  hint: string;
}> = [
  { id: "low", label: "Rápido", hint: "Razonamiento mínimo (~1 s)" },
  { id: "medium", label: "Normal", hint: "Equilibrio velocidad y precisión" },
  { id: "high", label: "Profundo", hint: "Máximo razonamiento paso a paso" },
];

const GROUP_ORDER: ReadonlyArray<{
  id: AIModelCatalogItem["providerGroup"];
  title: string;
}> = [
  { id: "vertex", title: "Google Cloud Vertex" },
  { id: "gemini", title: "Gemini AI Studio" },
  { id: "other", title: "OpenRouter / Groq" },
];

function tierBadgeClass(tier: AIModelTier): string {
  if (tier === "max") return "bg-sys-purple/15 text-sys-purple border-sys-purple/25";
  if (tier === "balanced") return "bg-accent/15 text-accent border-accent/25";
  return "bg-sys-green/15 text-sys-green border-sys-green/25";
}

function GroupIcon({ group }: { group: AIModelCatalogItem["providerGroup"] }) {
  if (group === "vertex") return <Cloud className="w-3 h-3 text-accent" />;
  if (group === "gemini") return <Sparkles className="w-3 h-3 text-sys-purple" />;
  return <Cpu className="w-3 h-3 text-label-3" />;
}

export function ModelSelector({
  models,
  modelId,
  thinkingLevel,
  onSelectModel,
  onSelectThinking,
  disabled = false,
  variant = "pill",
  align,
  placement = "bottom",
}: ModelSelectorProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const selected = useMemo(
    () => models.find((m) => m.id === modelId) ?? models.find((m) => m.configured) ?? models[0] ?? null,
    [models, modelId],
  );

  const supportsThinking = selected?.supportsThinking ?? modelId.includes("gemini-4-");

  const grouped = useMemo(() => {
    return GROUP_ORDER.map((g) => ({
      ...g,
      items: models.filter((m) => m.providerGroup === g.id),
    })).filter((g) => g.items.length > 0);
  }, [models]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const effectiveAlign = align ?? (variant === "panel" ? "left" : "right");

  const thinkingBadge =
    thinkingLevel === "high" ? "Profundo" : thinkingLevel === "medium" ? "Normal" : "Rápido";

  return (
    <div ref={rootRef} className={cn("relative inline-flex items-center gap-1.5", variant === "panel" && "w-full flex-col items-stretch")}>
      <div className={cn("flex items-center gap-1.5 min-w-0", variant === "panel" && "w-full justify-between")}>
        <button
          type="button"
          disabled={disabled || models.length === 0}
          onClick={() => setOpen((v) => !v)}
          title={selected ? `${selected.providerLabel} · ${selected.label}` : "Seleccionar modelo"}
          className={cn(
            "inline-flex items-center gap-1.5 border transition-colors disabled:opacity-50 min-w-0",
            variant === "pill"
              ? "rounded-full bg-surface hover:bg-elevated border-white/[0.09] hover:border-white/[0.16] px-2.5 py-1 text-[11px] font-medium text-label max-w-[190px]"
              : "flex-1 justify-between rounded-xl bg-surface hover:bg-elevated border-white/[0.08] hover:border-white/[0.15] px-3 py-2 text-[12.5px] font-medium text-label",
          )}
        >
          <span className="inline-flex items-center gap-1.5 min-w-0">
            <span
              className={cn(
                "w-1.5 h-1.5 rounded-full shrink-0",
                selected?.configured ? "bg-sys-green" : "bg-label-3",
              )}
            />
            {selected?.providerId === "vertex" && (
              <span className="text-[9.5px] font-mono uppercase tracking-wider text-accent shrink-0">
                GCP
              </span>
            )}
            <span className="truncate">{selected?.label ?? "Modelo IA"}</span>
          </span>
          <ChevronDown
            className={cn(
              "w-3 h-3 text-label-3 shrink-0 transition-transform",
              open && "rotate-180",
            )}
          />
        </button>

        {variant === "pill" && supportsThinking && (
          <div
            role="group"
            aria-label="Nivel de razonamiento"
            className="inline-flex items-center rounded-full bg-surface p-0.5 border border-white/[0.08] shrink-0"
          >
            {THINKING_OPTIONS.map((opt) => {
              const active = thinkingLevel === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => onSelectThinking(opt.id)}
                  title={`${opt.label}: ${opt.hint}`}
                  className={cn(
                    "rounded-full px-2 py-0.5 text-[10px] font-medium transition-colors disabled:opacity-50",
                    active ? "bg-elevated-2 text-label" : "text-label-3 hover:text-label-2",
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {variant === "panel" && supportsThinking && (
        <div className="flex items-center justify-between gap-2 rounded-xl bg-surface border border-white/[0.07] px-3 py-2">
          <div className="min-w-0">
            <div className="text-[12px] font-medium text-label">Razonamiento Gemini 4</div>
            <div className="text-[10.5px] text-label-3">
              {THINKING_OPTIONS.find((o) => o.id === thinkingLevel)?.hint ?? thinkingBadge}
            </div>
          </div>
          <div
            role="group"
            aria-label="Nivel de razonamiento"
            className="inline-flex items-center rounded-lg bg-canvas p-0.5 border border-white/[0.08] shrink-0"
          >
            {THINKING_OPTIONS.map((opt) => {
              const active = thinkingLevel === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => onSelectThinking(opt.id)}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors",
                    active ? "bg-elevated-2 text-label" : "text-label-3 hover:text-label-2",
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {open && (
        <div
          className={cn(
            "absolute z-50 w-[min(320px,calc(100vw-2rem))] rounded-2xl bg-elevated/95 backdrop-blur-xl border border-white/[0.12] shadow-2xl overflow-hidden",
            placement === "top"
              ? "bottom-full mb-1.5"
              : variant === "panel"
                ? "top-[42px] mt-1.5"
                : "top-full mt-1.5",
            effectiveAlign === "right" ? "right-0" : "left-0",
          )}
        >
          <div className="max-h-[360px] overflow-y-auto divide-y divide-white/[0.06]">
            {grouped.map((group) => (
              <div key={group.id} className="p-2 space-y-1">
                <div className="flex items-center justify-between px-2 py-1">
                  <span className="inline-flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-[0.1em] text-label-3">
                    <GroupIcon group={group.id} />
                    <span>{group.title}</span>
                  </span>
                  {!group.items.some((i) => i.configured) && (
                    <span className="text-[10px] font-mono text-label-4">Sin configurar</span>
                  )}
                </div>

                {group.items.map((item) => {
                  const isSelected = item.id === selected?.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={!item.configured}
                      onClick={() => {
                        onSelectModel(item.id);
                        setOpen(false);
                      }}
                      className={cn(
                        "w-full text-left rounded-xl px-2.5 py-2 transition-colors flex items-start justify-between gap-2",
                        item.configured
                          ? isSelected
                            ? "bg-accent/15 border border-accent/30"
                            : "hover:bg-white/[0.06] border border-transparent"
                          : "opacity-40 cursor-not-allowed border border-transparent",
                      )}
                    >
                      <div className="min-w-0 space-y-0.5 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[12px] font-medium text-label truncate">
                            {item.label}
                          </span>
                          <span
                            className={cn(
                              "rounded-full border px-1.5 py-0 text-[9.5px] font-medium leading-4",
                              tierBadgeClass(item.tier),
                            )}
                          >
                            {item.tierLabel}
                          </span>
                        </div>
                        <p className="text-[11px] text-label-3 leading-snug">{item.description}</p>
                      </div>
                      {isSelected && <Check className="w-3.5 h-3.5 text-accent shrink-0 mt-0.5" />}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

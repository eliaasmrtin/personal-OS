"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  ArrowRight,
  Brain,
  CalendarDays,
  LogOut,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { AIMemoryModal } from "@/components/shell/AIMemoryModal";
import { Modal } from "@/components/ui/Modal";
import { ModelSelector } from "@/components/ui/ModelSelector";
import { AI_LAST_USED_EVENT, AI_LAST_USED_STORAGE_KEY } from "@/lib/ai-client";
import { AI_MEMORIES_UPDATED_EVENT } from "@/lib/ai-memory";
import { useAIPreferences } from "@/lib/ai-preferences";
import { dispatchOpenFileSearch } from "@/lib/file-search";
import { OPEN_AI_MEMORY_EVENT, OPEN_AI_STATUS_EVENT } from "@/lib/shell-events";
import { getRepository } from "@/lib/storage";
import type {
  AILastUsedInfo,
  AIStatusResponse,
  GoogleConnectionStatus,
} from "@/lib/types";
import { cn, formatRelative } from "@/lib/utils";

interface AIStatusControlProps {
  variant: "sidebar" | "mobile";
  collapsed?: boolean;
}

const DEFAULT_AI_STATUS: AIStatusResponse = {
  configured: false,
  providers: [
    { id: "gemini", label: "Gemini AI Studio", model: "gemini-3.8-flash", configured: false, supportsPdf: true, priority: 1 },
    { id: "vertex", label: "Google Cloud Vertex", model: "gemini-4-neon", configured: false, supportsPdf: true, priority: 2 },
    { id: "openrouter", label: "OpenRouter", model: "openrouter/free", configured: false, supportsPdf: false, priority: 3 },
    { id: "groq", label: "Groq", model: "openai/gpt-oss-120b", configured: false, supportsPdf: false, priority: 4 },
    { id: "ollama", label: "Ollama (local)", model: "llama3.2", configured: false, supportsPdf: false, priority: 5 },
  ],
  models: [],
  lastUsed: null,
};

export function AIStatusControl({ variant, collapsed = false }: AIStatusControlProps) {
  const [open, setOpen] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [activeMemoryCount, setActiveMemoryCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [aiStatus, setAiStatus] = useState<AIStatusResponse>(DEFAULT_AI_STATUS);
  const [googleStatus, setGoogleStatus] = useState<GoogleConnectionStatus | null>(null);
  const [clientLastUsed, setClientLastUsed] = useState<AILastUsedInfo | null>(null);
  const {
    models,
    modelId,
    thinkingLevel,
    setModelId,
    setThinkingLevel,
    refreshStatus: refreshPrefsStatus,
  } = useAIPreferences();

  const fetchMemoryCount = useCallback(async () => {
    try {
      const repo = await getRepository();
      const list = await repo.listMemories();
      setActiveMemoryCount(list.filter((m) => m.active).length);
    } catch {
      // ignore
    }
  }, []);

  const fetchStatus = useCallback(async () => {
    setLoading(true);
    try {
      const [aiRes, gRes] = await Promise.all([
        fetch("/api/ai/status", { cache: "no-store" }),
        fetch("/api/google/status", { cache: "no-store" }).catch(() => null),
      ]);
      if (aiRes.ok) {
        const data = (await aiRes.json()) as AIStatusResponse;
        setAiStatus(data);
      }
      if (gRes && gRes.ok) {
        const gData = (await gRes.json()) as GoogleConnectionStatus;
        setGoogleStatus(gData);
      }
    } catch {
      // keep existing state
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;

    async function init() {
      try {
        const raw = window.localStorage.getItem(AI_LAST_USED_STORAGE_KEY);
        if (raw && active) {
          setClientLastUsed(JSON.parse(raw) as AILastUsedInfo);
        }
      } catch {
        // ignore
      }
      if (active) {
        await fetchStatus();
        await fetchMemoryCount();
      }
    }

    void init();

    const onLastUsed = (e: Event) => {
      const detail = (e as CustomEvent<AILastUsedInfo>).detail;
      if (detail) setClientLastUsed(detail);
      void fetchStatus();
    };
    const onMemoryUpdated = () => {
      void fetchMemoryCount();
    };
    const onOpenStatus = () => {
      setOpen(true);
      void fetchStatus();
      void fetchMemoryCount();
      void refreshPrefsStatus();
    };
    const onOpenMemory = () => {
      setMemoryOpen(true);
      void fetchMemoryCount();
    };

    window.addEventListener(AI_LAST_USED_EVENT, onLastUsed);
    window.addEventListener(AI_MEMORIES_UPDATED_EVENT, onMemoryUpdated);
    window.addEventListener(OPEN_AI_STATUS_EVENT, onOpenStatus);
    window.addEventListener(OPEN_AI_MEMORY_EVENT, onOpenMemory);
    return () => {
      active = false;
      window.removeEventListener(AI_LAST_USED_EVENT, onLastUsed);
      window.removeEventListener(AI_MEMORIES_UPDATED_EVENT, onMemoryUpdated);
      window.removeEventListener(OPEN_AI_STATUS_EVENT, onOpenStatus);
      window.removeEventListener(OPEN_AI_MEMORY_EVENT, onOpenMemory);
    };
  }, [fetchStatus, fetchMemoryCount, refreshPrefsStatus]);

  function handleOpen() {
    setOpen(true);
    void fetchStatus();
    void fetchMemoryCount();
    void refreshPrefsStatus();
  }

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await fetch("/api/access/logout", { method: "POST" });
      if ("caches" in window) {
        const keys = await caches.keys();
        for (const k of keys) {
          await caches.delete(k);
        }
      }
    } catch {
      // continue to login redirect
    } finally {
      window.location.replace("/login");
    }
  }

  const effectiveLastUsed = (() => {
    const server = aiStatus.lastUsed;
    const local = clientLastUsed;
    if (server && local) {
      return new Date(server.timestamp).getTime() >= new Date(local.timestamp).getTime()
        ? server
        : local;
    }
    return server ?? local ?? null;
  })();

  const configuredCount = aiStatus.providers.filter((p) => p.configured).length;

  return (
    <>
      {variant === "sidebar" ? (
        <button
          type="button"
          onClick={handleOpen}
          title={
            aiStatus.configured
              ? `IA conectada (${configuredCount} proveedor${configuredCount === 1 ? "" : "es"})`
              : "Estado de proveedores de IA y Google"
          }
          className={cn(
            "w-full flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[12px] text-label-2 hover:text-label hover:bg-white/[0.05] transition-colors",
            collapsed && "justify-center px-0",
          )}
        >
          <span className="relative flex items-center justify-center shrink-0">
            <SlidersHorizontal className="w-3.5 h-3.5 text-label-3" />
            <span
              className={cn(
                "absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full ring-2 ring-canvas",
                aiStatus.configured ? "bg-sys-green" : "bg-label-3",
              )}
            />
          </span>
          {!collapsed && (
            <span className="flex-1 flex items-center justify-between gap-2 min-w-0">
              <span className="truncate">Estado IA</span>
              {effectiveLastUsed && (
                <span className="text-[10px] font-mono text-label-3 truncate max-w-[78px]">
                  {effectiveLastUsed.providerLabel}
                </span>
              )}
            </span>
          )}
        </button>
      ) : (
        <button
          type="button"
          onClick={handleOpen}
          aria-label="Ajustes y estado de IA"
          className="flex flex-col items-center justify-center gap-0.5 text-[10.5px] font-medium text-label-3 active:text-label-2 transition-colors"
        >
          <span className="relative">
            <SlidersHorizontal className="w-5 h-5" strokeWidth={1.7} />
            <span
              className={cn(
                "absolute -top-0.5 -right-1 w-2 h-2 rounded-full ring-2 ring-canvas",
                aiStatus.configured ? "bg-sys-green" : "bg-label-3",
              )}
            />
          </span>
          <span>Estado</span>
        </button>
      )}

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Estado del sistema y IA"
        subtitle="Proveedores configurados en .env.local (sin exponer claves) y última respuesta."
      >
        <div className="space-y-4">
          {variant === "mobile" && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                dispatchOpenFileSearch();
              }}
              className="w-full flex items-center justify-between rounded-xl bg-surface hover:bg-white/[0.06] border border-white/[0.08] px-3.5 py-2.5 text-[13px] font-medium text-label transition-colors"
            >
              <span className="inline-flex items-center gap-2">
                <Search className="w-4 h-4 text-accent" />
                <span>Buscar archivos en Estudio</span>
              </span>
              <ArrowRight className="w-3.5 h-3.5 text-label-3" />
            </button>
          )}

          {/* Selector de modelo preferido + razonamiento */}
          <div className="space-y-2">
            <span className="text-[11px] font-mono uppercase tracking-[0.1em] text-label-3">
              Modelo preferido por defecto
            </span>
            <ModelSelector
              variant="panel"
              models={models.length > 0 ? models : aiStatus.models}
              modelId={modelId}
              thinkingLevel={thinkingLevel}
              onSelectModel={setModelId}
              onSelectThinking={setThinkingLevel}
            />
          </div>

          {/* Gestor de Memoria Persistente */}
          <div className="rounded-xl bg-surface border border-white/[0.07] px-3.5 py-2.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <Brain className="w-4 h-4 text-sys-purple shrink-0" />
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium text-label truncate">
                  Memoria persistente
                </div>
                <div className="text-[11px] text-label-3 truncate">
                  {activeMemoryCount} recuerdo{activeMemoryCount === 1 ? "" : "s"} activo{activeMemoryCount === 1 ? "" : "s"}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setMemoryOpen(true)}
              className="inline-flex items-center gap-1 rounded-lg bg-elevated hover:bg-elevated-2 border border-white/[0.08] px-2.5 py-1 text-[11.5px] font-medium text-label transition-colors shrink-0"
            >
              <span>Gestionar</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>

          {/* Protección de costes y anti-bucles (Capa 4) */}
          {aiStatus.usage && (
            <div className="rounded-xl bg-surface border border-white/[0.07] px-3.5 py-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-label">
                  <ShieldCheck className="w-3.5 h-3.5 text-accent shrink-0" />
                  <span>Protección de costes</span>
                </span>
                <span className="text-[11.5px] font-mono tabular-nums text-label-2">
                  Hoy: {aiStatus.usage.todayCount} / {aiStatus.usage.dailyMax} peticiones
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-white/[0.06] overflow-hidden">
                <div
                  className={cn(
                    "h-full rounded-full transition-all",
                    aiStatus.usage.todayCount >= aiStatus.usage.dailyMax
                      ? "bg-sys-red"
                      : aiStatus.usage.todayCount >= aiStatus.usage.dailyMax * 0.8
                        ? "bg-sys-orange"
                        : "bg-accent",
                  )}
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round(
                        (aiStatus.usage.todayCount / Math.max(1, aiStatus.usage.dailyMax)) * 100,
                      ),
                    )}%`,
                  }}
                />
              </div>
              <div className="flex items-center justify-between text-[10.5px] text-label-3">
                <span>Anti-bucles: máx. {aiStatus.usage.minuteMax}/min</span>
                <span className="font-mono tabular-nums">
                  Minuto actual: {aiStatus.usage.minuteCount} / {aiStatus.usage.minuteMax}
                </span>
              </div>
            </div>
          )}

          {/* Último proveedor que respondió */}
          <div className="rounded-xl bg-surface border border-white/[0.07] p-3.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-[0.1em] text-label-3">
                <Sparkles className="w-3.5 h-3.5 text-accent" />
                <span>Último mensaje respondido por</span>
              </span>
              {effectiveLastUsed && (
                <span className="text-[11px] font-mono text-label-3">
                  {formatRelative(effectiveLastUsed.timestamp)}
                </span>
              )}
            </div>

            {effectiveLastUsed ? (
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-[13.5px] font-medium text-label">
                  <span className="w-2 h-2 rounded-full bg-sys-green shrink-0" />
                  <span>{effectiveLastUsed.providerLabel}</span>
                  <span className="text-[11.5px] font-mono text-label-3 truncate">
                    · {effectiveLastUsed.model}
                  </span>
                </div>
                {effectiveLastUsed.fallbackFrom && (
                  <p className="text-[11.5px] text-sys-orange">
                    Fallback automático tras fallo/límite en {effectiveLastUsed.fallbackFrom}.
                  </p>
                )}
              </div>
            ) : (
              <p className="text-[12.5px] text-label-3">
                Todavía no se ha enviado ninguna consulta en esta sesión.
              </p>
            )}
          </div>

          {/* Lista de proveedores en orden de fallback */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono uppercase tracking-[0.1em] text-label-3">
                Proveedores de IA (prioridad)
              </span>
              <button
                type="button"
                onClick={() => void fetchStatus()}
                disabled={loading}
                className="inline-flex items-center gap-1 text-[11px] text-label-3 hover:text-label transition-colors disabled:opacity-50"
              >
                <RefreshCw className={cn("w-3 h-3", loading && "animate-spin")} />
                <span>Actualizar</span>
              </button>
            </div>

            <div className="rounded-xl bg-surface border border-white/[0.07] divide-y divide-white/[0.06] overflow-hidden">
              {aiStatus.providers.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={cn(
                        "w-2 h-2 rounded-full shrink-0",
                        p.configured ? "bg-sys-green" : "bg-label-4",
                      )}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[13px] font-medium text-label truncate">
                          {p.label}
                        </span>
                        {p.supportsPdf && (
                          <span className="rounded px-1.5 py-0.5 text-[10px] font-mono bg-accent/15 text-accent">
                            PDF nativo
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-label-3 truncate">{p.model}</div>
                    </div>
                  </div>

                  <span
                    className={cn(
                      "text-[11px] font-mono shrink-0",
                      p.configured ? "text-sys-green" : "text-label-3",
                    )}
                  >
                    {p.configured ? "Conectado" : "Sin clave"}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Estado Google Calendar + Gmail + Drive */}
          <div className="rounded-xl bg-surface border border-white/[0.07] px-3.5 py-2.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <span
                className={cn(
                  "w-2 h-2 rounded-full shrink-0",
                  googleStatus?.connected ? "bg-sys-green" : "bg-label-4",
                )}
              />
              <CalendarDays className="w-3.5 h-3.5 text-label-3 shrink-0" />
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium text-label truncate">
                  Google (Calendar + Gmail + Drive)
                </div>
                <div className="text-[11px] text-label-3 truncate">
                  {googleStatus?.connected
                    ? googleStatus.driveEnabled === false
                      ? `${googleStatus.email || "Conectado"} · falta autorizar Drive`
                      : googleStatus.email || "Sesión conectada"
                    : googleStatus?.oauthConfigured
                      ? "OAuth listo · pendiente de conectar"
                      : "Modo Demo activo (sin credenciales OAuth)"}
                </div>
              </div>
            </div>

            {googleStatus?.connected && googleStatus.driveEnabled === false ? (
              <a
                href="/api/google/auth?next=/agenda"
                className="inline-flex items-center gap-1 text-[11.5px] font-medium text-sys-orange hover:underline shrink-0"
              >
                <span>Autorizar Drive</span>
                <ArrowRight className="w-3 h-3" />
              </a>
            ) : (
              <Link
                href="/agenda"
                onClick={() => setOpen(false)}
                className="inline-flex items-center gap-1 text-[11.5px] font-medium text-accent hover:text-accent-hover shrink-0"
              >
                <span>Abrir</span>
                <ArrowRight className="w-3 h-3" />
              </Link>
            )}
          </div>

          {/* Cerrar sesión */}
          <div className="pt-1 border-t border-white/[0.06]">
            <button
              type="button"
              disabled={loggingOut}
              onClick={() => void handleLogout()}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-sys-red/15 hover:bg-sys-red/25 border border-sys-red/25 disabled:opacity-50 px-4 py-2 text-[13px] font-medium text-sys-red transition-colors"
            >
              <LogOut className="w-4 h-4" />
              <span>{loggingOut ? "Cerrando sesión…" : "Cerrar sesión"}</span>
            </button>
          </div>
        </div>
      </Modal>

      <AIMemoryModal open={memoryOpen} onClose={() => setMemoryOpen(false)} />
    </>
  );
}

"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Brain, Check, Pencil, Plus, Trash2, X } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import {
  AI_MEMORIES_UPDATED_EVENT,
  AI_MEMORY_CATEGORIES,
  getMemoryCategoryMeta,
} from "@/lib/ai-memory";
import { getRepository } from "@/lib/storage";
import type { AIMemory, AIMemoryCategory } from "@/lib/types";
import { cn } from "@/lib/utils";

interface AIMemoryModalProps {
  open: boolean;
  onClose: () => void;
}

export function AIMemoryModal({ open, onClose }: AIMemoryModalProps) {
  const [memories, setMemories] = useState<AIMemory[]>([]);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<AIMemoryCategory | "all">("all");
  const [newCategory, setNewCategory] = useState<AIMemoryCategory>("preferencias");
  const [newContent, setNewContent] = useState("");
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editCategory, setEditCategory] = useState<AIMemoryCategory>("preferencias");
  const [editContent, setEditContent] = useState("");
  const [error, setError] = useState<string | null>(null);

  const loadMemories = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const repo = await getRepository();
      const list = await repo.listMemories();
      setMemories(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudieron cargar los recuerdos.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    let active = true;
    getRepository()
      .then((repo) => repo.listMemories())
      .then((list) => {
        if (active) {
          setMemories(list);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : "No se pudieron cargar los recuerdos.");
        }
      });
    return () => {
      active = false;
    };
  }, [open]);

  useEffect(() => {
    const onUpdate = () => {
      if (open) void loadMemories();
    };
    window.addEventListener(AI_MEMORIES_UPDATED_EVENT, onUpdate);
    return () => window.removeEventListener(AI_MEMORIES_UPDATED_EVENT, onUpdate);
  }, [open, loadMemories]);

  const filtered = useMemo(() => {
    if (filter === "all") return memories;
    return memories.filter((m) => m.category === filter);
  }, [memories, filter]);

  const activeCount = useMemo(
    () => memories.filter((m) => m.active).length,
    [memories],
  );

  function notifyChanged() {
    window.dispatchEvent(new CustomEvent(AI_MEMORIES_UPDATED_EVENT));
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    const content = newContent.trim();
    if (!content || saving) return;
    setSaving(true);
    setError(null);
    try {
      const repo = await getRepository();
      const created = await repo.createMemory({
        category: newCategory,
        content,
        active: true,
      });
      setMemories((prev) => [created, ...prev]);
      setNewContent("");
      notifyChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar el recuerdo.");
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(item: AIMemory) {
    try {
      const repo = await getRepository();
      const updated = await repo.updateMemory(item.id, { active: !item.active });
      setMemories((prev) => prev.map((m) => (m.id === item.id ? updated : m)));
      notifyChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo actualizar el recuerdo.");
    }
  }

  async function handleSaveEdit(id: string) {
    const trimmed = editContent.trim();
    if (!trimmed) return;
    try {
      const repo = await getRepository();
      const updated = await repo.updateMemory(id, {
        category: editCategory,
        content: trimmed,
      });
      setMemories((prev) => prev.map((m) => (m.id === id ? updated : m)));
      setEditingId(null);
      notifyChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo editar el recuerdo.");
    }
  }

  async function handleDelete(id: string) {
    try {
      const repo = await getRepository();
      await repo.deleteMemory(id);
      setMemories((prev) => prev.filter((m) => m.id !== id));
      if (editingId === id) setEditingId(null);
      notifyChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo eliminar el recuerdo.");
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Memoria persistente de IA"
      subtitle={`${activeCount} activo${activeCount === 1 ? "" : "s"} de ${memories.length} recuerdo${memories.length === 1 ? "" : "s"} · se inyectan en todos los chats`}
      maxWidthClass="max-w-xl"
    >
      <div className="space-y-4">
        {/* Añadir manualmente */}
        <form onSubmit={(e) => void handleAdd(e)} className="rounded-xl bg-surface border border-white/[0.08] p-3 space-y-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {AI_MEMORY_CATEGORIES.map((cat) => {
              const selected = newCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setNewCategory(cat.id)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium border transition-colors",
                    selected
                      ? "bg-white/[0.1] border-white/[0.2] text-label"
                      : "bg-canvas border-white/[0.06] text-label-3 hover:text-label-2",
                  )}
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full"
                    style={{ backgroundColor: cat.color }}
                  />
                  <span>{cat.label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            <input
              type="text"
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              placeholder="Ej. Estudio 2º Bachillerato Científico, PAU en junio, prefiero explicaciones con rigor..."
              className="flex-1 rounded-lg bg-canvas border border-white/[0.08] focus:border-white/[0.22] px-3 py-1.5 text-[12.5px] text-label placeholder:text-label-3 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!newContent.trim() || saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-40 px-3 py-1.5 text-[12px] font-medium text-white transition-colors shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Añadir</span>
            </button>
          </div>
        </form>

        {/* Filtro por categoría */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          <button
            type="button"
            onClick={() => setFilter("all")}
            className={cn(
              "rounded-full px-2.5 py-1 text-[11px] font-medium border transition-colors shrink-0",
              filter === "all"
                ? "bg-elevated-2 border-white/[0.16] text-label"
                : "bg-surface border-white/[0.06] text-label-3 hover:text-label-2",
            )}
          >
            Todos ({memories.length})
          </button>
          {AI_MEMORY_CATEGORIES.map((cat) => {
            const count = memories.filter((m) => m.category === cat.id).length;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setFilter(cat.id)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium border transition-colors shrink-0",
                  filter === cat.id
                    ? "bg-elevated-2 border-white/[0.16] text-label"
                    : "bg-surface border-white/[0.06] text-label-3 hover:text-label-2",
                )}
              >
                <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: cat.color }} />
                <span>{cat.label}</span>
                <span className="text-label-3">({count})</span>
              </button>
            );
          })}
        </div>

        {error && (
          <div className="rounded-lg bg-sys-red/10 border border-sys-red/25 px-3 py-2 text-[12px] text-sys-red">
            {error}
          </div>
        )}

        {/* Lista de recuerdos */}
        <div className="max-h-[320px] overflow-y-auto space-y-2 pr-0.5">
          {loading ? (
            <div className="py-8 text-center text-[12.5px] text-label-3">Cargando memoria…</div>
          ) : filtered.length === 0 ? (
            <div className="rounded-xl bg-surface border border-white/[0.06] py-8 px-4 text-center space-y-1.5">
              <Brain className="w-5 h-5 text-label-3 mx-auto" />
              <p className="text-[12.5px] text-label-2">
                Aún no hay recuerdos{filter !== "all" ? " en esta categoría" : ""}.
              </p>
              <p className="text-[11px] text-label-3">
                Di &ldquo;recuerda que…&rdquo; en cualquier chat o pulsa el botón de memoria en un mensaje.
              </p>
            </div>
          ) : (
            filtered.map((item) => {
              const cat = getMemoryCategoryMeta(item.category);
              const isEditing = editingId === item.id;

              return (
                <div
                  key={item.id}
                  className={cn(
                    "rounded-xl border px-3 py-2.5 transition-colors",
                    item.active
                      ? "bg-surface border-white/[0.08]"
                      : "bg-canvas/60 border-white/[0.05] opacity-60",
                  )}
                >
                  {isEditing ? (
                    <div className="space-y-2">
                      <div className="flex flex-wrap gap-1">
                        {AI_MEMORY_CATEGORIES.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => setEditCategory(c.id)}
                            className={cn(
                              "rounded-full px-2 py-0.5 text-[10.5px] border transition-colors",
                              editCategory === c.id
                                ? "bg-white/[0.1] border-white/[0.2] text-label"
                                : "bg-canvas border-white/[0.06] text-label-3",
                            )}
                          >
                            {c.label}
                          </button>
                        ))}
                      </div>
                      <textarea
                        rows={2}
                        value={editContent}
                        onChange={(e) => setEditContent(e.target.value)}
                        className="w-full resize-none rounded-lg bg-canvas border border-white/[0.1] px-2.5 py-1.5 text-[12.5px] text-label focus:outline-none"
                      />
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-label-3 hover:text-label"
                        >
                          <X className="w-3 h-3" />
                          <span>Cancelar</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSaveEdit(item.id)}
                          className="inline-flex items-center gap-1 rounded-md bg-accent hover:bg-accent-hover px-2.5 py-1 text-[11px] font-medium text-white"
                        >
                          <Check className="w-3 h-3" />
                          <span>Guardar</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2">
                          <span
                            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium bg-canvas border border-white/[0.06] text-label-2"
                          >
                            <span
                              className="w-1.5 h-1.5 rounded-full"
                              style={{ backgroundColor: cat.color }}
                            />
                            <span>{cat.label}</span>
                          </span>
                          {!item.active && (
                            <span className="text-[10px] font-mono text-label-3">Desactivado</span>
                          )}
                        </div>
                        <p className="text-[12.5px] text-label leading-relaxed break-words">
                          {item.content}
                        </p>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={item.active}
                          onClick={() => void handleToggleActive(item)}
                          title={item.active ? "Desactivar recuerdo" : "Activar recuerdo"}
                          className={cn(
                            "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors mr-1",
                            item.active ? "bg-sys-green" : "bg-white/[0.12]",
                          )}
                        >
                          <span
                            className={cn(
                              "inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform",
                              item.active ? "translate-x-4.5" : "translate-x-0.5",
                            )}
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(item.id);
                            setEditCategory(item.category);
                            setEditContent(item.content);
                          }}
                          title="Editar recuerdo"
                          className="rounded-md p-1.5 text-label-3 hover:text-label hover:bg-white/[0.06] transition-colors"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(item.id)}
                          title="Eliminar recuerdo"
                          className="rounded-md p-1.5 text-label-3 hover:text-sys-red hover:bg-sys-red/10 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </Modal>
  );
}

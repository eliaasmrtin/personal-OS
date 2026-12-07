"use client";

import { useEffect, useRef, useState } from "react";
import { Check, History, MessageSquare, Pencil, Plus, Trash2, X } from "lucide-react";
import type { AIConversation } from "@/lib/types";
import { cn, formatRelative } from "@/lib/utils";

interface ChatHistoryBarProps {
  conversations: AIConversation[];
  activeConversationId: string | null;
  disabled?: boolean;
  onNewChat: () => void;
  onSelectConversation: (id: string) => void | Promise<void>;
  onRenameConversation: (id: string, title: string) => void | Promise<void>;
  onDeleteConversation: (id: string) => void | Promise<void>;
}

export function ChatHistoryBar({
  conversations,
  activeConversationId,
  disabled = false,
  onNewChat,
  onSelectConversation,
  onRenameConversation,
  onDeleteConversation,
}: ChatHistoryBarProps) {
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setEditingId(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        setEditingId(null);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  function startEdit(conv: AIConversation) {
    setEditingId(conv.id);
    setEditTitle(conv.title);
  }

  async function commitEdit(id: string) {
    const trimmed = editTitle.trim();
    setEditingId(null);
    if (!trimmed) return;
    await onRenameConversation(id, trimmed);
  }

  return (
    <div ref={containerRef} className="relative flex items-center gap-1">
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          setOpen(false);
          onNewChat();
        }}
        title="Nuevo chat"
        className="inline-flex items-center gap-1 rounded-lg bg-surface hover:bg-elevated border border-white/[0.08] px-2 py-1 text-[11px] font-medium text-label-2 hover:text-label disabled:opacity-45 transition-colors"
      >
        <Plus className="w-3 h-3 text-accent" />
        <span className="hidden sm:inline">Nuevo chat</span>
      </button>

      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
        title="Historial de conversaciones"
        aria-expanded={open}
        className={cn(
          "inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors disabled:opacity-45",
          open
            ? "bg-accent/15 border-accent/35 text-accent"
            : "bg-surface hover:bg-elevated border-white/[0.08] text-label-2 hover:text-label",
        )}
      >
        <History className="w-3 h-3" />
        <span className="hidden sm:inline">Historial</span>
        {conversations.length > 0 && (
          <span className="rounded px-1 py-0 text-[10px] tabular-nums bg-white/[0.06] text-label-3">
            {conversations.length}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Historial de chats"
          className="absolute right-0 top-full mt-1.5 z-50 w-[min(320px,86vw)] rounded-xl bg-elevated border border-white/[0.11] shadow-2xl shadow-black/80 overflow-hidden animate-scale-in"
        >
          <div className="flex items-center justify-between px-3 py-2 border-b border-white/[0.06] bg-surface/60">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-label-3">
              Conversaciones recientes
            </span>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onNewChat();
              }}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-accent hover:bg-accent/12 transition-colors"
            >
              <Plus className="w-3 h-3" />
              <span>Nuevo</span>
            </button>
          </div>

          <div className="max-h-72 overflow-y-auto p-1.5 space-y-0.5">
            {conversations.length === 0 ? (
              <div className="py-7 px-3 text-center space-y-1">
                <MessageSquare className="w-5 h-5 text-label-3 mx-auto" />
                <p className="text-[12px] text-label-2">Sin conversaciones guardadas</p>
                <p className="text-[11px] text-label-3">
                  Tus chats se guardan automáticamente aquí al enviar el primer mensaje.
                </p>
              </div>
            ) : (
              conversations.map((conv) => {
                const isActive = conv.id === activeConversationId;
                const isEditing = editingId === conv.id;

                return (
                  <div
                    key={conv.id}
                    className={cn(
                      "group flex items-center gap-1.5 rounded-lg px-2 py-1.5 transition-colors",
                      isActive
                        ? "bg-accent/15 border border-accent/30"
                        : "border border-transparent hover:bg-white/[0.05]",
                    )}
                  >
                    {isEditing ? (
                      <div className="flex-1 flex items-center gap-1 min-w-0">
                        <input
                          type="text"
                          autoFocus
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              void commitEdit(conv.id);
                            } else if (e.key === "Escape") {
                              setEditingId(null);
                            }
                          }}
                          className="flex-1 min-w-0 rounded bg-surface border border-white/[0.15] px-1.5 py-0.5 text-[12px] text-label focus:outline-none focus:border-accent"
                        />
                        <button
                          type="button"
                          onClick={() => void commitEdit(conv.id)}
                          className="rounded p-1 text-sys-green hover:bg-white/[0.07]"
                          title="Guardar título"
                        >
                          <Check className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="rounded p-1 text-label-3 hover:text-label hover:bg-white/[0.07]"
                          title="Cancelar"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setOpen(false);
                            void onSelectConversation(conv.id);
                          }}
                          className="flex-1 min-w-0 text-left"
                        >
                          <div
                            className={cn(
                              "text-[12.5px] font-medium truncate",
                              isActive ? "text-accent" : "text-label",
                            )}
                          >
                            {conv.title}
                          </div>
                          <div className="text-[10.5px] text-label-3">
                            {formatRelative(conv.updatedAt)}
                          </div>
                        </button>

                        <div className="flex items-center gap-0.5 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              startEdit(conv);
                            }}
                            title="Renombrar"
                            className="rounded p-1 text-label-3 hover:text-label hover:bg-white/[0.08] transition-colors"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void onDeleteConversation(conv.id);
                            }}
                            title="Eliminar conversación"
                            className="rounded p-1 text-label-3 hover:text-sys-red hover:bg-sys-red/10 transition-colors"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

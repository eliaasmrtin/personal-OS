"use client";

import { useEffect, useState } from "react";
import { Modal } from "@/components/ui/Modal";
import type { Subject, SubjectInput } from "@/lib/types";
import { cn } from "@/lib/utils";
import { SUBJECT_COLORS, SUBJECT_ICONS, SubjectIcon } from "./subject-catalog";

interface SubjectModalProps {
  open: boolean;
  initial?: Subject | null;
  onClose: () => void;
  onSave: (input: SubjectInput) => Promise<void>;
}

function SubjectForm({
  initial,
  onClose,
  onSave,
}: Omit<SubjectModalProps, "open">) {
  const [name, setName] = useState(initial?.name ?? "");
  const [color, setColor] = useState<string>(initial?.color ?? SUBJECT_COLORS[0].id);
  const [icon, setIcon] = useState<string>(initial?.icon ?? SUBJECT_ICONS[0].id);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || saving) return;
    setSaving(true);
    try {
      await onSave({ name: name.trim(), color, icon });
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {/* Vista previa + nombre */}
      <div className="flex items-center gap-3">
        <div
          className="w-10 h-10 rounded-lg flex items-center justify-center border border-white/[0.08] shrink-0"
          style={{ backgroundColor: `${color}1F`, color }}
        >
          <SubjectIcon icon={icon} className="w-4.5 h-4.5" />
        </div>
        <input
          type="text"
          autoFocus
          required
          maxLength={80}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Ej. Álgebra Lineal, Macroeconomía…"
          className="flex-1 rounded-lg bg-surface border border-white/[0.09] px-3 py-2 text-[13.5px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent"
        />
      </div>

      {/* Selector de color */}
      <div className="space-y-2">
        <span className="block text-[12px] font-medium text-label-2">Color</span>
        <div className="flex flex-wrap gap-2">
          {SUBJECT_COLORS.map((c) => {
            const selected = color === c.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => setColor(c.id)}
                title={c.label}
                aria-label={c.label}
                className={cn(
                  "w-7 h-7 rounded-full transition-transform",
                  selected
                    ? "scale-110 ring-2 ring-white ring-offset-2 ring-offset-elevated"
                    : "hover:scale-105 opacity-80 hover:opacity-100",
                )}
                style={{ backgroundColor: c.id }}
              />
            );
          })}
        </div>
      </div>

      {/* Selector de icono */}
      <div className="space-y-2">
        <span className="block text-[12px] font-medium text-label-2">Icono</span>
        <div className="grid grid-cols-5 gap-2">
          {SUBJECT_ICONS.map(({ id, label, Icon }) => {
            const selected = icon === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setIcon(id)}
                title={label}
                className={cn(
                  "flex flex-col items-center justify-center gap-1 rounded-lg py-2 border transition-colors",
                  selected
                    ? "bg-white/[0.09] border-white/[0.18] text-label"
                    : "bg-surface border-white/[0.06] text-label-2 hover:text-label hover:bg-white/[0.05]",
                )}
              >
                <Icon className="w-4 h-4" strokeWidth={1.8} />
                <span className="text-[10px] truncate max-w-[90%]">{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex justify-end gap-2 pt-2">
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg px-3.5 py-1.5 text-[13px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06] transition-colors"
        >
          Cancelar
        </button>
        <button
          type="submit"
          disabled={!name.trim() || saving}
          className="rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-50 px-3.5 py-1.5 text-[13px] font-medium text-white transition-colors"
        >
          {saving ? "Guardando…" : initial ? "Guardar cambios" : "Crear asignatura"}
        </button>
      </div>
    </form>
  );
}

export function SubjectModal({ open, initial, onClose, onSave }: SubjectModalProps) {
  // Mantiene la prop useEffect-free montando el formulario fresco cada vez que abre
  useEffect(() => {}, [open]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={initial ? "Editar asignatura" : "Nueva asignatura"}
      subtitle="Organiza tus apuntes y documentos PDF por materia."
    >
      {open && (
        <SubjectForm
          key={initial?.id ?? "new"}
          initial={initial}
          onClose={onClose}
          onSave={onSave}
        />
      )}
    </Modal>
  );
}

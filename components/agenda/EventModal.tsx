"use client";

import { useState } from "react";
import { CalendarPlus, LoaderCircle, Sparkles } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { getAIRequestContext } from "@/lib/ai-client";
import { getStoredAIPreferences } from "@/lib/ai-preferences";
import type { CalendarEventInput } from "@/lib/types";
import { cn, getLocalDateKey } from "@/lib/utils";

const EVENT_COLORS = [
  { id: "9", label: "Azul", hex: "#0a84ff" },
  { id: "3", label: "Púrpura", hex: "#bf5af2" },
  { id: "2", label: "Verde", hex: "#30d158" },
  { id: "6", label: "Naranja", hex: "#ff9f0a" },
  { id: "11", label: "Rojo", hex: "#ff453a" },
  { id: "7", label: "Turquesa", hex: "#40c8e0" },
] as const;

interface EventModalProps {
  open: boolean;
  initialDate?: string;
  onClose: () => void;
  onCreate: (input: CalendarEventInput) => Promise<void>;
}

export function EventModal({ open, initialDate, onClose, onCreate }: EventModalProps) {
  const defaultDate = initialDate || getLocalDateKey();
  const [tab, setTab] = useState<"manual" | "natural">("manual");
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(defaultDate);
  const [allDay, setAllDay] = useState(false);
  const [startTime, setStartTime] = useState("10:00");
  const [endTime, setEndTime] = useState("11:00");
  const [location, setLocation] = useState("");
  const [description, setDescription] = useState("");
  const [colorId, setColorId] = useState("9");

  const [naturalText, setNaturalText] = useState("");
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [lastInitialDate, setLastInitialDate] = useState(defaultDate);
  if (defaultDate !== lastInitialDate) {
    setLastInitialDate(defaultDate);
    setDate(defaultDate);
  }

  function resetForm() {
    setTitle("");
    setDate(initialDate || getLocalDateKey());
    setAllDay(false);
    setStartTime("10:00");
    setEndTime("11:00");
    setLocation("");
    setDescription("");
    setColorId("9");
    setNaturalText("");
    setError(null);
    setTab("manual");
  }

  async function handleParseNatural() {
    if (!naturalText.trim() || parsing) return;
    setParsing(true);
    setError(null);
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Madrid";
      const { headers, memories } = await getAIRequestContext();
      const prefs = getStoredAIPreferences();
      const res = await fetch("/api/ai/workspace", {
        method: "POST",
        headers,
        body: JSON.stringify({
          mode: "parse_event",
          naturalText: naturalText.trim(),
          timeZone: tz,
          modelId: prefs.modelId || undefined,
          thinkingLevel: prefs.thinkingLevel,
          memories,
        }),
      });
      const json = (await res.json()) as { event?: CalendarEventInput; error?: string };
      if (!res.ok || !json.event) {
        throw new Error(json.error || "No se pudo interpretar el texto.");
      }

      setTitle(json.event.title);
      setDate(json.event.date);
      setAllDay(Boolean(json.event.allDay));
      setStartTime(json.event.startTime || "10:00");
      setEndTime(json.event.endTime || "11:00");
      setLocation(json.event.location || "");
      setDescription(json.event.description || "");
      setTab("manual");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al interpretar el texto con IA.");
    } finally {
      setParsing(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || !date.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onCreate({
        title: title.trim(),
        date,
        startTime,
        endTime,
        allDay,
        location: location.trim(),
        description: description.trim(),
        colorId,
      });
      resetForm();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo crear el evento.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Nuevo evento"
      subtitle="Añade un evento rápido o descríbelo en lenguaje natural con IA."
    >
      <div className="space-y-4">
        {/* Selector de modo */}
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-surface p-1 border border-white/[0.07]">
          <button
            type="button"
            onClick={() => {
              setTab("manual");
              setError(null);
            }}
            className={cn(
              "inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-[12.5px] font-medium transition-colors",
              tab === "manual"
                ? "bg-elevated-2 text-label"
                : "text-label-2 hover:text-label",
            )}
          >
            <CalendarPlus className="w-3.5 h-3.5" />
            <span>Formulario</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setTab("natural");
              setError(null);
            }}
            className={cn(
              "inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-[12.5px] font-medium transition-colors",
              tab === "natural"
                ? "bg-elevated-2 text-label"
                : "text-label-2 hover:text-label",
            )}
          >
            <Sparkles className="w-3.5 h-3.5 text-accent" />
            <span>Texto natural (IA)</span>
          </button>
        </div>

        {tab === "natural" ? (
          <div className="space-y-3">
            <label className="block space-y-1.5">
              <span className="text-[12px] font-medium text-label-2">
                Describe el evento como lo dirías
              </span>
              <textarea
                rows={3}
                value={naturalText}
                onChange={(e) => setNaturalText(e.target.value)}
                placeholder='Ej. "Examen de Álgebra el viernes a las 10:00 en el aula 3"'
                className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-2 text-[13.5px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent resize-none"
              />
            </label>

            {error && (
              <div className="rounded-lg bg-sys-red/10 border border-sys-red/25 px-3 py-2 text-[12px] text-sys-red">
                {error}
              </div>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg bg-surface hover:bg-elevated border border-white/[0.08] px-3.5 py-2 text-[13px] font-medium text-label-2 hover:text-label transition-colors"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={!naturalText.trim() || parsing}
                onClick={() => void handleParseNatural()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-45 px-4 py-2 text-[13px] font-medium text-white transition-colors"
              >
                {parsing ? (
                  <>
                    <LoaderCircle className="w-3.5 h-3.5 animate-spin" />
                    <span>Interpretando…</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Extraer evento</span>
                  </>
                )}
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
            <label className="block space-y-1">
              <span className="text-[12px] font-medium text-label-2">Título</span>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ej. Bloque de estudio · Cálculo"
                className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-2 text-[13.5px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-[12px] font-medium text-label-2">Fecha</span>
                <input
                  type="date"
                  required
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-2 text-[13px] font-mono text-label focus:outline-none focus:border-accent"
                />
              </label>

              <div className="flex items-end pb-1.5">
                <label className="inline-flex items-center gap-2 text-[13px] text-label-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={allDay}
                    onChange={(e) => setAllDay(e.target.checked)}
                    className="accent-accent rounded"
                  />
                  <span>Todo el día</span>
                </label>
              </div>
            </div>

            {!allDay && (
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-[12px] font-medium text-label-2">Inicio</span>
                  <input
                    type="time"
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-2 text-[13px] font-mono text-label focus:outline-none focus:border-accent"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[12px] font-medium text-label-2">Fin</span>
                  <input
                    type="time"
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-2 text-[13px] font-mono text-label focus:outline-none focus:border-accent"
                  />
                </label>
              </div>
            )}

            <label className="block space-y-1">
              <span className="text-[12px] font-medium text-label-2">Ubicación (opcional)</span>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Aula 3, Biblioteca, Google Meet…"
                className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-2 text-[13px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[12px] font-medium text-label-2">Descripción (opcional)</span>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Notas rápidas para el evento…"
                className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-2 text-[13px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent resize-none"
              />
            </label>

            <div className="space-y-1.5">
              <span className="text-[12px] font-medium text-label-2">Color</span>
              <div className="flex items-center gap-2">
                {EVENT_COLORS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    title={c.label}
                    onClick={() => setColorId(c.id)}
                    className={cn(
                      "w-6 h-6 rounded-full transition-transform",
                      colorId === c.id
                        ? "ring-2 ring-white ring-offset-2 ring-offset-elevated scale-110"
                        : "opacity-75 hover:opacity-100",
                    )}
                    style={{ backgroundColor: c.hex }}
                  />
                ))}
              </div>
            </div>

            {error && (
              <div className="rounded-lg bg-sys-red/10 border border-sys-red/25 px-3 py-2 text-[12px] text-sys-red">
                {error}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg bg-surface hover:bg-elevated border border-white/[0.08] px-3.5 py-2 text-[13px] font-medium text-label-2 hover:text-label transition-colors"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={!title.trim() || saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-45 px-4 py-2 text-[13px] font-medium text-white transition-colors"
              >
                {saving && <LoaderCircle className="w-3.5 h-3.5 animate-spin" />}
                <span>{saving ? "Guardando…" : "Crear evento"}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}

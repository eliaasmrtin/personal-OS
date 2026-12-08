"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  MapPin,
  Plus,
  Trash2,
  Video,
} from "lucide-react";
import {
  CALENDAR_STATE_KEY,
  readStoredState,
  writeStoredState,
  type PersistedCalendarState,
} from "@/lib/session-state";
import type { CalendarEventItem, CalendarViewMode } from "@/lib/types";
import { cn, getLocalDateKey, sanitizeExternalUrl } from "@/lib/utils";

interface CalendarSectionProps {
  events: CalendarEventItem[];
  loading: boolean;
  onNewEvent: (dateKey?: string) => void;
  onDeleteEvent: (id: string) => Promise<void>;
}

const WEEKDAYS_SHORT = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];

function eventDateKey(ev: CalendarEventItem): string {
  if (ev.allDay) return ev.start.slice(0, 10);
  const parsed = new Date(ev.start);
  if (Number.isNaN(parsed.getTime())) return ev.start.slice(0, 10);
  return getLocalDateKey(parsed);
}

function formatEventTimeRange(ev: CalendarEventItem): string {
  if (ev.allDay) return "Todo el día";
  const s = new Date(ev.start);
  const e = new Date(ev.end);
  if (Number.isNaN(s.getTime())) return ev.start.slice(11, 16);
  const fmt = (d: Date) =>
    d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit", hour12: false });
  return `${fmt(s)} – ${Number.isNaN(e.getTime()) ? "" : fmt(e)}`;
}

function formatShortTime(ev: CalendarEventItem): string {
  if (ev.allDay) return "Día";
  const s = new Date(ev.start);
  if (Number.isNaN(s.getTime())) return ev.start.slice(11, 16);
  return s.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit", hour12: false });
}

function getMondayOfWeek(d: Date): Date {
  const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const day = copy.getDay(); // 0=Dom..6=Sáb
  const diff = day === 0 ? -6 : 1 - day;
  copy.setDate(copy.getDate() + diff);
  return copy;
}

function formatDayHeading(dateKey: string, todayKey: string): string {
  if (dateKey === todayKey) return "Hoy";
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (dateKey === getLocalDateKey(tomorrow)) return "Mañana";

  const d = new Date(`${dateKey}T12:00:00`);
  const label = new Intl.DateTimeFormat("es-ES", {
    weekday: "long",
    day: "numeric",
    month: "short",
  }).format(d);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function CalendarSection({
  events,
  loading,
  onNewEvent,
  onDeleteEvent,
}: CalendarSectionProps) {
  const [view, setView] = useState<CalendarViewMode>("agenda");
  const [cursorDate, setCursorDate] = useState(() => new Date());
  const [selectedDayKey, setSelectedDayKey] = useState(() => getLocalDateKey());
  const [selectedEvent, setSelectedEvent] = useState<CalendarEventItem | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const restoredCalRef = useRef(false);

  useEffect(() => {
    if (restoredCalRef.current) return;
    restoredCalRef.current = true;
    const saved = readStoredState<PersistedCalendarState>(CALENDAR_STATE_KEY);
    if (!saved) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      if (saved.view) setView(saved.view);
      if (saved.selectedDayKey && /^\d{4}-\d{2}-\d{2}$/.test(saved.selectedDayKey)) {
        setSelectedDayKey(saved.selectedDayKey);
        const parsed = new Date(`${saved.selectedDayKey}T12:00:00`);
        if (!Number.isNaN(parsed.getTime())) setCursorDate(parsed);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!restoredCalRef.current) return;
    writeStoredState<PersistedCalendarState>(CALENDAR_STATE_KEY, {
      view,
      selectedDayKey,
    });
  }, [view, selectedDayKey]);

  const todayKey = getLocalDateKey();

  const eventsByDay = useMemo(() => {
    const map = new Map<string, CalendarEventItem[]>();
    const sorted = [...events].sort((a, b) => a.start.localeCompare(b.start));
    for (const ev of sorted) {
      const key = eventDateKey(ev);
      const list = map.get(key) ?? [];
      list.push(ev);
      map.set(key, list);
    }
    return map;
  }, [events]);

  const agendaDays = useMemo(() => {
    const keys = [...eventsByDay.keys()].filter((k) => k >= todayKey).sort();
    return keys.map((k) => ({ dateKey: k, items: eventsByDay.get(k) ?? [] }));
  }, [eventsByDay, todayKey]);

  const weekDays = useMemo(() => {
    const monday = getMondayOfWeek(cursorDate);
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday);
      d.setDate(monday.getDate() + i);
      return {
        date: d,
        key: getLocalDateKey(d),
        dayNum: d.getDate(),
        weekday: WEEKDAYS_SHORT[i],
      };
    });
  }, [cursorDate]);

  const monthCells = useMemo(() => {
    const year = cursorDate.getFullYear();
    const month = cursorDate.getMonth();
    const first = new Date(year, month, 1);
    const startOffset = (first.getDay() + 6) % 7; // Lunes = 0
    const gridStart = new Date(year, month, 1 - startOffset);

    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(gridStart);
      d.setDate(gridStart.getDate() + i);
      return {
        date: d,
        key: getLocalDateKey(d),
        dayNum: d.getDate(),
        inMonth: d.getMonth() === month,
      };
    });
  }, [cursorDate]);

  const periodLabel = useMemo(() => {
    if (view === "week") {
      const start = weekDays[0].date;
      const end = weekDays[6].date;
      const fmt = (d: Date) =>
        d.toLocaleDateString("es-ES", { day: "numeric", month: "short" });
      return `${fmt(start)} – ${fmt(end)}`;
    }
    const label = new Intl.DateTimeFormat("es-ES", {
      month: "long",
      year: "numeric",
    }).format(cursorDate);
    return label.charAt(0).toUpperCase() + label.slice(1);
  }, [view, cursorDate, weekDays]);

  function stepPeriod(dir: -1 | 1) {
    setCursorDate((prev) => {
      const next = new Date(prev);
      if (view === "week") next.setDate(prev.getDate() + dir * 7);
      else next.setMonth(prev.getMonth() + dir);
      return next;
    });
  }

  function goToday() {
    const now = new Date();
    setCursorDate(now);
    setSelectedDayKey(getLocalDateKey(now));
  }

  async function handleDelete(id: string) {
    setDeletingId(id);
    try {
      await onDeleteEvent(id);
      if (selectedEvent?.id === id) setSelectedEvent(null);
      setConfirmDeleteId(null);
    } finally {
      setDeletingId(null);
    }
  }

  const renderEventRow = (ev: CalendarEventItem) => (
    <div
      key={ev.id}
      className="group rounded-xl bg-surface hover:bg-elevated/70 border border-white/[0.07] px-3.5 py-3 flex items-start gap-3 transition-colors"
    >
      <span
        className="w-1 self-stretch rounded-full shrink-0 mt-0.5"
        style={{ backgroundColor: ev.color }}
      />

      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11.5px] font-mono tabular-nums text-label-2">
            {formatEventTimeRange(ev)}
          </span>
          <div className="flex items-center gap-1.5">
            {(() => {
              const safeMeet = sanitizeExternalUrl(ev.meetLink);
              return safeMeet ? (
                <a
                  href={safeMeet}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-md bg-accent/15 hover:bg-accent/25 border border-accent/25 px-2 py-0.5 text-[11px] font-medium text-accent transition-colors"
                >
                  <Video className="w-3 h-3" />
                  <span>Unirse</span>
                </a>
              ) : null;
            })()}
            {(() => {
              const safeHtmlLink = sanitizeExternalUrl(ev.htmlLink);
              return safeHtmlLink ? (
                <a
                  href={safeHtmlLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Abrir en Google Calendar"
                  className="rounded-md p-1 text-label-3 hover:text-label hover:bg-white/[0.06] transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              ) : null;
            })()}
            {confirmDeleteId === ev.id ? (
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  disabled={deletingId === ev.id}
                  onClick={() => void handleDelete(ev.id)}
                  className="rounded px-2 py-0.5 text-[11px] font-medium bg-sys-red text-white hover:opacity-90"
                >
                  {deletingId === ev.id ? "…" : "Borrar"}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteId(null)}
                  className="rounded px-1.5 py-0.5 text-[11px] text-label-3 hover:text-label"
                >
                  No
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDeleteId(ev.id)}
                title="Eliminar evento"
                className="opacity-0 group-hover:opacity-100 focus:opacity-100 rounded-md p-1 text-label-3 hover:text-sys-red hover:bg-sys-red/10 transition-all"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="text-[14px] font-medium text-label leading-snug">{ev.title}</div>

        {(ev.location || ev.description) && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-label-3">
            {ev.location && (
              <span className="inline-flex items-center gap-1 truncate max-w-full">
                <MapPin className="w-3 h-3 shrink-0" />
                <span className="truncate">{ev.location}</span>
              </span>
            )}
            {ev.description && <span className="line-clamp-1">{ev.description}</span>}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="space-y-5">
      {/* Barra de controles */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center rounded-lg bg-surface p-0.5 border border-white/[0.08]">
          {(
            [
              { id: "agenda", label: "Agenda" },
              { id: "week", label: "Semana" },
              { id: "month", label: "Mes" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setView(item.id)}
              className={cn(
                "rounded-md px-3 py-1 text-[12px] font-medium transition-colors",
                view === item.id
                  ? "bg-elevated-2 text-label"
                  : "text-label-2 hover:text-label",
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {view !== "agenda" && (
            <div className="inline-flex items-center gap-1 rounded-lg bg-surface border border-white/[0.08] px-1.5 py-1">
              <button
                type="button"
                onClick={() => stepPeriod(-1)}
                aria-label="Periodo anterior"
                className="rounded p-1 text-label-2 hover:text-label hover:bg-white/[0.06]"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="px-2 text-[12px] font-medium text-label min-w-[116px] text-center">
                {periodLabel}
              </span>
              <button
                type="button"
                onClick={() => stepPeriod(1)}
                aria-label="Periodo siguiente"
                className="rounded p-1 text-label-2 hover:text-label hover:bg-white/[0.06]"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={goToday}
                className="ml-0.5 rounded px-2 py-0.5 text-[11px] font-medium text-accent hover:bg-accent/10"
              >
                Hoy
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => onNewEvent(selectedDayKey)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-accent hover:bg-accent-hover px-3 py-1.5 text-[12px] font-medium text-white transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Nuevo evento</span>
          </button>
        </div>
      </div>

      {/* Vista Agenda (Lista) */}
      {view === "agenda" && (
        <div className="space-y-6">
          {loading && events.length === 0 ? (
            <div className="rounded-xl bg-surface border border-white/[0.07] p-8 text-center text-[13px] text-label-3">
              Cargando eventos del calendario…
            </div>
          ) : agendaDays.length === 0 ? (
            <div className="rounded-xl bg-surface border border-white/[0.07] p-8 text-center space-y-3">
              <p className="text-[13.5px] text-label-2">
                No tienes eventos próximos registrados.
              </p>
              <button
                type="button"
                onClick={() => onNewEvent(todayKey)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-elevated hover:bg-elevated-2 border border-white/[0.09] px-3.5 py-1.5 text-[12.5px] font-medium text-label transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Crear primer evento</span>
              </button>
            </div>
          ) : (
            agendaDays.map(({ dateKey, items }) => (
              <section key={dateKey} className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 px-0.5">
                  <div className="flex items-center gap-2">
                    <h3
                      className={cn(
                        "text-[12px] font-mono uppercase tracking-[0.1em]",
                        dateKey === todayKey ? "text-accent font-semibold" : "text-label-3",
                      )}
                    >
                      {formatDayHeading(dateKey, todayKey)}
                    </h3>
                    <span className="text-[11px] font-mono text-label-3">· {dateKey}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNewEvent(dateKey)}
                    className="text-[11px] text-label-3 hover:text-label transition-colors"
                  >
                    + Añadir
                  </button>
                </div>
                <div className="space-y-2">{items.map(renderEventRow)}</div>
              </section>
            ))
          )}
        </div>
      )}

      {/* Vista Semana */}
      {view === "week" && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2.5">
            {weekDays.map((day) => {
              const dayEvents = eventsByDay.get(day.key) ?? [];
              const isToday = day.key === todayKey;
              return (
                <div
                  key={day.key}
                  className={cn(
                    "rounded-xl bg-surface border p-2.5 min-h-[180px] flex flex-col gap-2",
                    isToday ? "border-accent/45 bg-elevated/40" : "border-white/[0.07]",
                  )}
                >
                  <div className="flex items-center justify-between gap-1 pb-1.5 border-b border-white/[0.06]">
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-[11px] font-mono uppercase text-label-3">
                        {day.weekday}
                      </span>
                      <span
                        className={cn(
                          "text-[13px] font-semibold tabular-nums",
                          isToday
                            ? "inline-flex items-center justify-center w-6 h-6 rounded-full bg-accent text-white text-[12px]"
                            : "text-label",
                        )}
                      >
                        {day.dayNum}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onNewEvent(day.key)}
                      title={`Nuevo evento el ${day.key}`}
                      className="rounded p-1 text-label-3 hover:text-label hover:bg-white/[0.06]"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>

                  <div className="space-y-1.5 flex-1">
                    {dayEvents.length === 0 ? (
                      <div className="text-[11px] text-label-4 pt-2">Libre</div>
                    ) : (
                      dayEvents.map((ev) => (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={() => setSelectedEvent(ev)}
                          className={cn(
                            "w-full text-left rounded-lg px-2 py-1.5 border transition-colors",
                            selectedEvent?.id === ev.id
                              ? "bg-elevated-2 border-white/[0.18]"
                              : "bg-canvas/70 hover:bg-elevated border-white/[0.06]",
                          )}
                        >
                          <div className="flex items-center gap-1.5">
                            <span
                              className="w-1.5 h-1.5 rounded-full shrink-0"
                              style={{ backgroundColor: ev.color }}
                            />
                            <span className="text-[10.5px] font-mono tabular-nums text-label-3">
                              {formatShortTime(ev)}
                            </span>
                          </div>
                          <div className="text-[12px] font-medium text-label line-clamp-2 mt-0.5 leading-snug">
                            {ev.title}
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {selectedEvent && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-mono uppercase tracking-[0.1em] text-label-3">
                  Detalle seleccionado
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedEvent(null)}
                  className="text-[11px] text-label-3 hover:text-label"
                >
                  Cerrar detalle
                </button>
              </div>
              {renderEventRow(selectedEvent)}
            </div>
          )}
        </div>
      )}

      {/* Vista Mes */}
      {view === "month" && (
        <div className="space-y-5">
          <div className="rounded-xl bg-surface border border-white/[0.07] overflow-hidden">
            <div className="grid grid-cols-7 border-b border-white/[0.06] bg-canvas/60">
              {WEEKDAYS_SHORT.map((wd) => (
                <div
                  key={wd}
                  className="py-2 text-center text-[10.5px] font-mono uppercase tracking-wider text-label-3"
                >
                  {wd}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7 divide-x divide-y divide-white/[0.05]">
              {monthCells.map((cell) => {
                const dayEvents = eventsByDay.get(cell.key) ?? [];
                const isToday = cell.key === todayKey;
                const isSelected = cell.key === selectedDayKey;
                return (
                  <button
                    key={cell.key}
                    type="button"
                    onClick={() => setSelectedDayKey(cell.key)}
                    className={cn(
                      "min-h-[78px] sm:min-h-[92px] p-1.5 sm:p-2 text-left flex flex-col gap-1 transition-colors",
                      isSelected ? "bg-elevated/80" : "hover:bg-white/[0.03]",
                      !cell.inMonth && "opacity-40",
                    )}
                  >
                    <span
                      className={cn(
                        "inline-flex items-center justify-center w-6 h-6 rounded-full text-[11.5px] font-mono tabular-nums",
                        isToday
                          ? "bg-accent text-white font-semibold"
                          : isSelected
                            ? "bg-white/[0.12] text-label"
                            : "text-label-2",
                      )}
                    >
                      {cell.dayNum}
                    </span>

                    <div className="space-y-0.5 w-full overflow-hidden">
                      {dayEvents.slice(0, 2).map((ev) => (
                        <div
                          key={ev.id}
                          className="rounded px-1.5 py-0.5 text-[10px] text-label truncate flex items-center gap-1 bg-white/[0.04]"
                        >
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: ev.color }}
                          />
                          <span className="truncate">{ev.title}</span>
                        </div>
                      ))}
                      {dayEvents.length > 2 && (
                        <div className="text-[10px] font-mono text-label-3 px-1">
                          +{dayEvents.length - 2} más
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-[12px] font-mono uppercase tracking-[0.1em] text-label-3">
                {formatDayHeading(selectedDayKey, todayKey)} · {selectedDayKey}
              </h3>
              <button
                type="button"
                onClick={() => onNewEvent(selectedDayKey)}
                className="inline-flex items-center gap-1 text-[12px] text-accent hover:text-accent-hover"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Añadir este día</span>
              </button>
            </div>

            {(eventsByDay.get(selectedDayKey) ?? []).length === 0 ? (
              <div className="rounded-xl bg-surface border border-white/[0.07] px-4 py-5 text-[13px] text-label-3">
                Sin eventos para este día.
              </div>
            ) : (
              <div className="space-y-2">
                {(eventsByDay.get(selectedDayKey) ?? []).map(renderEventRow)}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

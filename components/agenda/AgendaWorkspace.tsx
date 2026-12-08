"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarDays,
  CheckCircle2,
  Info,
  LogOut,
  Mail,
  PanelRight,
  Plus,
  RefreshCw,
  X,
} from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { ResizableAside } from "@/components/ui/ResizablePanel";
import { createDemoEmails, createDemoEvents } from "@/lib/google-demo";
import {
  AGENDA_STATE_KEY,
  readStoredState,
  writeStoredState,
  type PersistedAgendaState,
} from "@/lib/session-state";
import type {
  CalendarEventInput,
  CalendarEventItem,
  ClientAIAction,
  EmailMessageItem,
  GoogleConnectionStatus,
  MailFilter,
  SendEmailInput,
} from "@/lib/types";
import { cn, getLocalDateKey, uid } from "@/lib/utils";
import { AgendaAIPanel, type WorkspaceActionResult } from "./AgendaAIPanel";
import { CalendarSection } from "./CalendarSection";
import { EventModal } from "./EventModal";
import { MailSection } from "./MailSection";

export const AGENDA_DEMO_KEY = "pos:agenda-demo-mode";

const COLOR_HEX_BY_ID: Record<string, string> = {
  "1": "#5e5ce6",
  "2": "#30d158",
  "3": "#bf5af2",
  "5": "#ffd60a",
  "6": "#ff9f0a",
  "7": "#40c8e0",
  "9": "#0a84ff",
  "11": "#ff453a",
};

export function AgendaWorkspace() {
  const [section, setSection] = useState<"calendar" | "mail">("calendar");
  const [status, setStatus] = useState<GoogleConnectionStatus>({
    oauthConfigured: false,
    connected: false,
    email: null,
  });
  const [statusLoaded, setStatusLoaded] = useState(false);

  // Modo Demo (activado por defecto si no hay sesión Google para probar al instante)
  const [demoEnabled, setDemoEnabled] = useState(true);
  const [demoEvents, setDemoEvents] = useState<CalendarEventItem[]>(() => createDemoEvents());
  const [demoEmails, setDemoEmails] = useState<EmailMessageItem[]>(() => createDemoEmails());

  // Datos reales de Google
  const [realEvents, setRealEvents] = useState<CalendarEventItem[]>([]);
  const [realEmails, setRealEmails] = useState<EmailMessageItem[]>([]);
  const [realUnreadCount, setRealUnreadCount] = useState(0);
  const [loadingCal, setLoadingCal] = useState(false);
  const [loadingMail, setLoadingMail] = useState(false);

  // Filtros de correo y selección
  const [mailFilter, setMailFilter] = useState<MailFilter>("priority");
  const [mailQuery, setMailQuery] = useState("");
  const [selectedEmailId, setSelectedEmailId] = useState<string | null>(null);

  // Modales y panel IA
  const [rightOpen, setRightOpen] = useState(false);
  const [aiExpanded, setAiExpanded] = useState(false);
  const [mobileAiOpen, setMobileAiOpen] = useState(false);
  const [eventModalOpen, setEventModalOpen] = useState(false);
  const [eventModalDate, setEventModalDate] = useState<string | undefined>(undefined);
  const [setupGuideOpen, setSetupGuideOpen] = useState(false);
  const [bannerMsg, setBannerMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const stateHydratedRef = useRef(false);

  const loadCalendar = useCallback(async () => {
    setLoadingCal(true);
    try {
      const now = new Date();
      const timeMin = new Date(now.getFullYear(), now.getMonth() - 1, 1).toISOString();
      const timeMax = new Date(now.getFullYear(), now.getMonth() + 3, 0, 23, 59, 59).toISOString();
      const res = await fetch(
        `/api/google/calendar?timeMin=${encodeURIComponent(timeMin)}&timeMax=${encodeURIComponent(timeMax)}`,
        { cache: "no-store" },
      );
      if (res.status === 401) {
        setStatus((prev) => ({ ...prev, connected: false, email: null }));
        return;
      }
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(j?.error || "Error al cargar el calendario.");
      }
      const data = (await res.json()) as { events: CalendarEventItem[] };
      setRealEvents(data.events ?? []);
    } catch (err) {
      setBannerMsg({
        kind: "err",
        text: err instanceof Error ? err.message : "Error cargando Google Calendar.",
      });
    } finally {
      setLoadingCal(false);
    }
  }, []);

  const loadMail = useCallback(async (filter: MailFilter, q: string) => {
    setLoadingMail(true);
    try {
      const res = await fetch(
        `/api/google/gmail?filter=${encodeURIComponent(filter)}&q=${encodeURIComponent(q)}&max=20`,
        { cache: "no-store" },
      );
      if (res.status === 401) {
        setStatus((prev) => ({ ...prev, connected: false, email: null }));
        return;
      }
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(j?.error || "Error al cargar Gmail.");
      }
      const data = (await res.json()) as {
        messages: EmailMessageItem[];
        unreadCount: number;
      };
      setRealEmails(data.messages ?? []);
      setRealUnreadCount(data.unreadCount ?? 0);
    } catch (err) {
      setBannerMsg({
        kind: "err",
        text: err instanceof Error ? err.message : "Error cargando Gmail.",
      });
    } finally {
      setLoadingMail(false);
    }
  }, []);

  useEffect(() => {
    let active = true;

    async function init() {
      let initialFilter: MailFilter = "priority";
      let initialQuery = "";
      // Leer preferencia local de modo demo, estado guardado y query params de URL
      try {
        const storedDemo = window.localStorage.getItem(AGENDA_DEMO_KEY);
        if (storedDemo === "0" && active) setDemoEnabled(false);

        const saved = readStoredState<PersistedAgendaState>(AGENDA_STATE_KEY);
        const params = new URLSearchParams(window.location.search);
        const tab = params.get("tab");
        if (tab === "mail" && active) {
          setSection("mail");
        } else if (saved?.section && active) {
          setSection(saved.section);
        }
        if (saved && active) {
          if (saved.mailFilter) {
            initialFilter = saved.mailFilter;
            setMailFilter(saved.mailFilter);
          }
          if (typeof saved.mailQuery === "string") {
            initialQuery = saved.mailQuery;
            setMailQuery(saved.mailQuery);
          }
          if (saved.selectedEmailId !== undefined) setSelectedEmailId(saved.selectedEmailId);
          if (typeof saved.rightOpen === "boolean") setRightOpen(saved.rightOpen);
        }
        if (params.get("google_connected") === "1" && active) {
          setBannerMsg({ kind: "ok", text: "Cuenta de Google conectada correctamente." });
          window.history.replaceState({}, "", window.location.pathname);
        }
        const gErr = params.get("google_error");
        if (gErr && active) {
          const text =
            gErr === "not_configured"
              ? "Faltan GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET en .env.local."
              : gErr === "invalid_state"
                ? "La verificación OAuth expiró. Inténtalo de nuevo."
                : `No se pudo completar la conexión con Google (${gErr}).`;
          setBannerMsg({ kind: "err", text });
          window.history.replaceState({}, "", window.location.pathname);
        }
      } catch {
        // ignore
      } finally {
        stateHydratedRef.current = true;
      }

      try {
        const res = await fetch("/api/google/status", { cache: "no-store" });
        const st = (await res.json()) as GoogleConnectionStatus;
        if (!active) return;
        setStatus(st);
        setStatusLoaded(true);

        if (st.connected) {
          await Promise.all([loadCalendar(), loadMail(initialFilter, initialQuery)]);
        }
      } catch {
        if (active) setStatusLoaded(true);
      }
    }

    void init();
    return () => {
      active = false;
    };
  }, [loadCalendar, loadMail]);

  useEffect(() => {
    if (!stateHydratedRef.current) return;
    writeStoredState<PersistedAgendaState>(AGENDA_STATE_KEY, {
      section,
      mailFilter,
      mailQuery,
      selectedEmailId,
      rightOpen,
    });
  }, [section, mailFilter, mailQuery, selectedEmailId, rightOpen]);

  // Refrescar Gmail cuando cambia el filtro o búsqueda (con pequeño debounce)
  useEffect(() => {
    if (!status.connected) return;
    const t = window.setTimeout(() => {
      void loadMail(mailFilter, mailQuery);
    }, 220);
    return () => window.clearTimeout(t);
  }, [status.connected, mailFilter, mailQuery, loadMail]);

  function toggleDemoMode() {
    const next = !demoEnabled;
    setDemoEnabled(next);
    try {
      window.localStorage.setItem(AGENDA_DEMO_KEY, next ? "1" : "0");
    } catch {
      // ignore
    }
  }

  async function handleDisconnect() {
    await fetch("/api/google/disconnect", { method: "POST" }).catch(() => undefined);
    setStatus((prev) => ({ ...prev, connected: false, email: null }));
    setRealEvents([]);
    setRealEmails([]);
    setRealUnreadCount(0);
    setBannerMsg({ kind: "ok", text: "Sesión de Google desconectada." });
  }

  async function handleCreateEvent(input: CalendarEventInput): Promise<CalendarEventItem> {
    if (status.connected) {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Madrid";
      const res = await fetch("/api/google/calendar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...input, timeZone: tz }),
      });
      const json = (await res.json()) as { event?: CalendarEventItem; error?: string };
      if (!res.ok || !json.event) {
        throw new Error(json.error || "No se pudo crear el evento.");
      }
      setRealEvents((prev) =>
        [...prev, json.event!].sort((a, b) => a.start.localeCompare(b.start)),
      );
      return json.event;
    }

    // Modo demo: creación local inmediata
    const newItem: CalendarEventItem = {
      id: `demo-${uid()}`,
      title: input.title,
      description: input.description || "",
      location: input.location || "",
      start: input.allDay ? input.date : `${input.date}T${input.startTime}:00`,
      end: input.allDay ? input.date : `${input.date}T${input.endTime}:00`,
      allDay: Boolean(input.allDay),
      color: COLOR_HEX_BY_ID[input.colorId || "9"] || "#0a84ff",
      colorId: input.colorId || "9",
    };
    setDemoEvents((prev) => [...prev, newItem].sort((a, b) => a.start.localeCompare(b.start)));
    return newItem;
  }

  async function handleUpdateEvent(
    id: string,
    patch: Partial<CalendarEventInput>,
  ): Promise<CalendarEventItem> {
    if (status.connected) {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Madrid";
      const res = await fetch("/api/google/calendar", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...patch, timeZone: tz }),
      });
      const json = (await res.json()) as { event?: CalendarEventItem; error?: string };
      if (!res.ok || !json.event) {
        throw new Error(json.error || "No se pudo actualizar el evento.");
      }
      setRealEvents((prev) =>
        prev
          .map((e) => (e.id === id ? json.event! : e))
          .sort((a, b) => a.start.localeCompare(b.start)),
      );
      return json.event;
    }

    let updatedItem: CalendarEventItem | null = null;
    setDemoEvents((prev) =>
      prev
        .map((e) => {
          if (e.id !== id) return e;
          const date = patch.date ?? e.start.slice(0, 10);
          const allDay = patch.allDay ?? e.allDay;
          const startTime = patch.startTime ?? (e.allDay ? "09:00" : e.start.slice(11, 16));
          const endTime = patch.endTime ?? (e.allDay ? "10:00" : e.end.slice(11, 16));
          updatedItem = {
            ...e,
            title: patch.title ?? e.title,
            description: patch.description ?? e.description,
            location: patch.location ?? e.location,
            allDay,
            start: allDay ? date : `${date}T${startTime}:00`,
            end: allDay ? date : `${date}T${endTime}:00`,
          };
          return updatedItem;
        })
        .sort((a, b) => a.start.localeCompare(b.start)),
    );
    if (!updatedItem) throw new Error("Evento no encontrado.");
    return updatedItem;
  }

  async function handleDeleteEvent(id: string) {
    if (status.connected) {
      const res = await fetch(`/api/google/calendar?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: string } | null;
        const msg = j?.error || "No se pudo eliminar el evento.";
        setBannerMsg({ kind: "err", text: msg });
        throw new Error(msg);
      }
      setRealEvents((prev) => prev.filter((e) => e.id !== id));
      return;
    }
    setDemoEvents((prev) => prev.filter((e) => e.id !== id));
  }

  async function handleMailAction(
    id: string,
    action: "mark_read" | "mark_unread" | "archive" | "trash",
  ) {
    if (status.connected) {
      const res = await fetch("/api/google/gmail", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action }),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: string } | null;
        const msg = j?.error || "Error actualizando el correo.";
        setBannerMsg({ kind: "err", text: msg });
        throw new Error(msg);
      }
      if (action === "archive" || action === "trash") {
        const removed = realEmails.find((m) => m.id === id);
        setRealEmails((prev) => prev.filter((m) => m.id !== id));
        if (removed?.unread) {
          setRealUnreadCount((c) => Math.max(0, c - 1));
        }
      } else {
        const nextUnread = action === "mark_unread";
        setRealEmails((prev) =>
          prev.map((m) => (m.id === id ? { ...m, unread: nextUnread } : m)),
        );
        setRealUnreadCount((c) => Math.max(0, c + (nextUnread ? 1 : -1)));
      }
      return;
    }

    if (action === "archive" || action === "trash") {
      setDemoEmails((prev) => prev.filter((m) => m.id !== id));
    } else {
      const nextUnread = action === "mark_unread";
      setDemoEmails((prev) =>
        prev.map((m) => (m.id === id ? { ...m, unread: nextUnread } : m)),
      );
    }
  }

  async function handleSendEmail(input: SendEmailInput): Promise<void> {
    if (status.connected) {
      const res = await fetch("/api/google/gmail", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "send", ...input }),
      });
      const json = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        throw new Error(json?.error || "No se pudo enviar el correo.");
      }
      setBannerMsg({ kind: "ok", text: `Correo enviado a ${input.to}.` });
      return;
    }

    setBannerMsg({
      kind: "ok",
      text: `Modo Demo: envío simulado a ${input.to} ("${input.subject}"). Conecta Google para enviarlo realmente.`,
    });
  }

  const showingDemo = !status.connected && demoEnabled;
  const activeEvents = useMemo(
    () => (status.connected ? realEvents : showingDemo ? demoEvents : []),
    [status.connected, realEvents, showingDemo, demoEvents],
  );

  const filteredDemoEmails = useMemo(() => {
    const q = mailQuery.trim().toLowerCase();
    return demoEmails.filter((m) => {
      if (mailFilter === "unread" && !m.unread) return false;
      if (mailFilter === "priority" && !m.important && !m.starred && !m.unread) return false;
      if (q) {
        const hay = `${m.fromName} ${m.fromEmail} ${m.subject} ${m.snippet}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [demoEmails, mailFilter, mailQuery]);

  const activeEmails = useMemo(
    () => (status.connected ? realEmails : showingDemo ? filteredDemoEmails : []),
    [status.connected, realEmails, showingDemo, filteredDemoEmails],
  );

  const unreadCount = status.connected
    ? realUnreadCount
    : showingDemo
      ? demoEmails.filter((m) => m.unread).length
      : 0;

  const focusedEmail = useMemo(
    () => activeEmails.find((e) => e.id === selectedEmailId) ?? null,
    [activeEmails, selectedEmailId],
  );

  function findEventByQuery(query: string, eventDate?: string): CalendarEventItem | undefined {
    const q = query.trim().toLowerCase();
    const candidates = eventDate
      ? activeEvents.filter((e) => e.start.slice(0, 10) === eventDate)
      : activeEvents;
    return (
      candidates.find((e) => e.id === query) ??
      candidates.find((e) => e.title.toLowerCase() === q) ??
      candidates.find((e) => e.title.toLowerCase().includes(q)) ??
      activeEvents.find((e) => e.id === query) ??
      activeEvents.find((e) => e.title.toLowerCase().includes(q))
    );
  }

  function findEmailByQuery(query: string): EmailMessageItem | undefined {
    const q = query.trim().toLowerCase();
    const pool = status.connected ? realEmails : demoEmails;
    return (
      pool.find((m) => m.id === query) ??
      pool.find((m) => m.subject.toLowerCase() === q) ??
      pool.find(
        (m) =>
          m.subject.toLowerCase().includes(q) || m.fromName.toLowerCase().includes(q),
      )
    );
  }

  async function handleExecuteWorkspaceAction(
    action: ClientAIAction,
  ): Promise<WorkspaceActionResult> {
    switch (action.kind) {
      case "workspace.create_event": {
        const created = await handleCreateEvent(action.payload);
        return {
          detail: `Cita creada: "${created.title}" (${created.start.slice(0, 10)})`,
          undo: async () => {
            await handleDeleteEvent(created.id);
          },
        };
      }
      case "workspace.update_event": {
        const target = findEventByQuery(action.payload.eventIdOrTitle, action.payload.date);
        if (!target) {
          throw new Error(`No encontré la cita "${action.payload.eventIdOrTitle}".`);
        }
        const prevDate = target.start.slice(0, 10);
        const prevStartTime = target.allDay
          ? "09:00"
          : new Date(target.start).toLocaleTimeString("es-ES", {
              hour: "2-digit",
              minute: "2-digit",
              hour12: false,
            });
        const prevEndTime = target.allDay
          ? "10:00"
          : new Date(target.end).toLocaleTimeString("es-ES", {
              hour: "2-digit",
              minute: "2-digit",
              hour12: false,
            });
        const nextDate = action.payload.date ?? prevDate;
        const nextAllDay = action.payload.allDay ?? target.allDay;
        const nextStartTime = action.payload.startTime ?? prevStartTime;
        const nextEndTime = action.payload.endTime ?? prevEndTime;

        const updated = await handleUpdateEvent(target.id, {
          title: action.payload.title ?? target.title,
          date: nextDate,
          allDay: nextAllDay,
          startTime: nextStartTime,
          endTime: nextEndTime,
          location: action.payload.location ?? target.location,
          description: action.payload.description ?? target.description,
        });
        return {
          detail: `Cita actualizada: "${updated.title}"`,
          undo: async () => {
            await handleUpdateEvent(target.id, {
              title: target.title,
              date: prevDate,
              allDay: target.allDay,
              startTime: prevStartTime,
              endTime: prevEndTime,
              location: target.location,
              description: target.description,
            });
          },
        };
      }
      case "workspace.delete_event": {
        const target = findEventByQuery(action.payload.eventIdOrTitle, action.payload.eventDate);
        if (!target) {
          throw new Error(`No encontré la cita "${action.payload.eventIdOrTitle}".`);
        }
        await handleDeleteEvent(target.id);
        return { detail: `Cita eliminada: "${target.title}"` };
      }
      case "workspace.send_email": {
        await handleSendEmail(action.payload);
        return {
          detail: status.connected
            ? `Correo enviado a ${action.payload.to}`
            : `Modo Demo: envío simulado a ${action.payload.to}`,
        };
      }
      case "workspace.delete_email": {
        const target = findEmailByQuery(action.payload.emailIdOrSubject);
        if (!target) {
          throw new Error(`No encontré el correo "${action.payload.emailIdOrSubject}".`);
        }
        await handleMailAction(target.id, "trash");
        return { detail: `Movido a papelera: "${target.subject}"` };
      }
      default:
        return {};
    }
  }

  return (
    <div className="flex flex-col h-full min-h-0 bg-base">
      {/* Barra superior compacta */}
      <header className="h-11 shrink-0 flex items-center justify-between gap-2 px-4 border-b border-white/[0.06] bg-canvas/80">
        <div className="flex items-center gap-2.5 min-w-0">
          <h1 className="text-[13.5px] font-semibold text-label truncate">Agenda y Correo</h1>
          <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-mono text-label-3 truncate">
            <span
              className={cn(
                "w-1.5 h-1.5 rounded-full shrink-0",
                status.connected
                  ? "bg-sys-green"
                  : showingDemo
                    ? "bg-sys-teal"
                    : "bg-label-4",
              )}
            />
            <span className="truncate">
              {status.connected
                ? status.email || "Google conectado"
                : showingDemo
                  ? "Modo Demo"
                  : "Sin conectar"}
            </span>
          </span>
        </div>

        <div className="flex items-center gap-2">
          {/* Switch Calendario / Correo */}
          <div className="inline-flex items-center rounded-lg bg-surface p-0.5 border border-white/[0.07]">
            <button
              type="button"
              onClick={() => setSection("calendar")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors",
                section === "calendar"
                  ? "bg-elevated-2 text-label"
                  : "text-label-2 hover:text-label",
              )}
            >
              <CalendarDays className="w-3.5 h-3.5" />
              <span>Calendario</span>
            </button>
            <button
              type="button"
              onClick={() => setSection("mail")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors",
                section === "mail"
                  ? "bg-elevated-2 text-label"
                  : "text-label-2 hover:text-label",
              )}
            >
              <Mail className="w-3.5 h-3.5" />
              <span>Correo</span>
              {unreadCount > 0 && (
                <span className="rounded-full bg-accent/20 text-accent px-1.5 py-0 text-[10px] font-mono tabular-nums">
                  {unreadCount}
                </span>
              )}
            </button>
          </div>

          {status.connected && (
            <>
              <button
                type="button"
                onClick={() => void Promise.all([loadCalendar(), loadMail(mailFilter, mailQuery)])}
                title="Sincronizar ahora"
                className="rounded-lg bg-surface border border-white/[0.07] p-1.5 text-label-2 hover:text-label transition-colors"
              >
                <RefreshCw
                  className={cn("w-3.5 h-3.5", (loadingCal || loadingMail) && "animate-spin text-accent")}
                />
              </button>
              <button
                type="button"
                onClick={() => void handleDisconnect()}
                title="Desconectar Google"
                className="hidden sm:inline-flex items-center gap-1 rounded-lg bg-surface border border-white/[0.07] px-2.5 py-1 text-[12px] font-medium text-label-2 hover:text-sys-red transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Salir</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setRightOpen((v) => !v)}
            className={cn(
              "hidden md:inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12px] font-medium border transition-colors",
              rightOpen
                ? "bg-white/[0.08] border-white/[0.12] text-label"
                : "bg-surface border-white/[0.07] text-label-2 hover:text-label",
            )}
          >
            <PanelRight className="w-3.5 h-3.5 text-label-2" />
            <span>Asistente</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileAiOpen(true)}
            className="md:hidden inline-flex items-center gap-1.5 rounded-lg bg-surface border border-white/[0.07] px-2.5 py-1 text-[12px] font-medium text-label"
          >
            <PanelRight className="w-3.5 h-3.5 text-label-2" />
            <span>IA</span>
          </button>
        </div>
      </header>

      {/* Cuerpo + Panel IA */}
      <div className="flex-1 min-h-0 flex relative overflow-hidden">
        <div className="flex-1 min-w-0 h-full overflow-y-auto">
          <div className="max-w-5xl mx-auto px-5 sm:px-8 py-6 sm:py-8 space-y-6">
            {/* Aviso de feedback */}
            {bannerMsg && (
              <div
                className={cn(
                  "rounded-xl border px-4 py-2.5 flex items-center justify-between gap-3 text-[12.5px]",
                  bannerMsg.kind === "ok"
                    ? "bg-sys-green/10 border-sys-green/25 text-sys-green"
                    : "bg-sys-red/10 border-sys-red/25 text-sys-red",
                )}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {bannerMsg.kind === "ok" ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <Info className="w-4 h-4 shrink-0" />
                  )}
                  <span className="truncate">{bannerMsg.text}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setBannerMsg(null)}
                  className="rounded p-1 hover:bg-white/[0.06]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Banner elegante de conexión Google + Toggle Modo Demo */}
            {statusLoaded && !status.connected && (
              <section className="rounded-xl bg-surface border border-white/[0.08] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[14px] font-semibold text-label">
                      Conecta tu cuenta de Google
                    </span>
                    {!status.oauthConfigured && (
                      <span className="rounded-full bg-white/[0.06] border border-white/[0.08] px-2 py-0.5 text-[10.5px] font-mono text-label-3">
                        OAuth pendiente en .env.local
                      </span>
                    )}
                  </div>
                  <p className="text-[12.5px] text-label-2 leading-relaxed">
                    {status.oauthConfigured
                      ? "Vincula Google Calendar, Gmail y Drive con una sola cuenta para ver eventos, resumir correos y adjuntar fotos o archivos en cualquier chat."
                      : "Puedes activar los datos de ejemplo para probar el calendario, el triaje de correo y la IA desde ahora mismo."}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-3 shrink-0">
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none rounded-lg bg-canvas border border-white/[0.07] px-3 py-1.5 text-[12px] text-label-2 hover:text-label transition-colors">
                    <input
                      type="checkbox"
                      checked={demoEnabled}
                      onChange={toggleDemoMode}
                      className="sr-only"
                    />
                    <span
                      className={cn(
                        "w-7 h-4 rounded-full relative transition-colors",
                        demoEnabled ? "bg-accent" : "bg-elevated-2",
                      )}
                    >
                      <span
                        className={cn(
                          "absolute top-0.5 w-3 h-3 rounded-full bg-white transition-transform",
                          demoEnabled ? "translate-x-3.5" : "translate-x-0.5",
                        )}
                      />
                    </span>
                    <span>Ver datos de ejemplo</span>
                  </label>

                  {status.oauthConfigured ? (
                    <a
                      href="/api/google/auth"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-accent hover:bg-accent-hover px-3.5 py-1.5 text-[12.5px] font-medium text-white transition-colors"
                    >
                      <span>Conectar Google</span>
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setSetupGuideOpen(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-accent hover:bg-accent-hover px-3.5 py-1.5 text-[12.5px] font-medium text-white transition-colors"
                    >
                      <span>Conectar Google</span>
                    </button>
                  )}
                </div>
              </section>
            )}

            {/* Estado vacío si no está conectado ni en demo */}
            {statusLoaded && !status.connected && !demoEnabled ? (
              <div className="rounded-xl bg-surface border border-white/[0.07] p-10 text-center space-y-3">
                <CalendarDays className="w-7 h-7 text-label-3 mx-auto" />
                <p className="text-[14px] font-medium text-label">
                  Agenda y correo en pausa
                </p>
                <p className="text-[13px] text-label-3 max-w-md mx-auto">
                  Conecta tu cuenta de Google o activa el interruptor &ldquo;Ver datos de ejemplo&rdquo;
                  para explorar todas las vistas y la IA.
                </p>
                <div className="pt-1 flex justify-center gap-2">
                  <button
                    type="button"
                    onClick={toggleDemoMode}
                    className="rounded-lg bg-elevated hover:bg-elevated-2 border border-white/[0.08] px-3.5 py-1.5 text-[12.5px] font-medium text-label transition-colors"
                  >
                    Ver datos de ejemplo
                  </button>
                </div>
              </div>
            ) : section === "calendar" ? (
              <CalendarSection
                events={activeEvents}
                loading={loadingCal}
                onNewEvent={(dateKey) => {
                  setEventModalDate(dateKey || getLocalDateKey());
                  setEventModalOpen(true);
                }}
                onDeleteEvent={handleDeleteEvent}
              />
            ) : (
              <MailSection
                emails={activeEmails}
                loading={loadingMail}
                filter={mailFilter}
                onChangeFilter={setMailFilter}
                searchQuery={mailQuery}
                onChangeSearch={setMailQuery}
                selectedEmailId={selectedEmailId}
                onSelectEmail={(email) => setSelectedEmailId(email?.id ?? null)}
                onAction={handleMailAction}
                onSendEmail={handleSendEmail}
              />
            )}
          </div>
        </div>

        {/* Panel lateral IA (escritorio) */}
        {rightOpen && (
          <ResizableAside
            side="right"
            storageKey="pos:width:agenda-ai"
            defaultWidth={360}
            minWidth={280}
            maxWidth={680}
            expanded={aiExpanded}
            ariaLabel="Redimensionar panel de IA"
          >
            <AgendaAIPanel
              events={activeEvents}
              emails={activeEmails}
              focusedEmail={focusedEmail}
              onExecuteAction={handleExecuteWorkspaceAction}
              expanded={aiExpanded}
              onToggleExpand={() => setAiExpanded((v) => !v)}
              onClose={() => {
                setAiExpanded(false);
                setRightOpen(false);
              }}
            />
          </ResizableAside>
        )}

        {/* Drawer IA (móvil) */}
        {mobileAiOpen && (
          <div className="md:hidden fixed inset-0 z-50 flex">
            {!aiExpanded && (
              <div
                className="flex-1 bg-black/60 backdrop-blur-sm"
                onClick={() => setMobileAiOpen(false)}
              />
            )}
            <div
              className={cn(
                "h-full bg-canvas shadow-2xl relative flex flex-col pt-safe pb-safe",
                aiExpanded
                  ? "w-full max-w-none"
                  : "w-[90%] max-w-sm border-l border-white/[0.1]",
              )}
            >
              <AgendaAIPanel
                events={activeEvents}
                emails={activeEmails}
                focusedEmail={focusedEmail}
                onExecuteAction={handleExecuteWorkspaceAction}
                expanded={aiExpanded}
                onToggleExpand={() => setAiExpanded((v) => !v)}
                onClose={() => {
                  setAiExpanded(false);
                  setMobileAiOpen(false);
                }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Modal "+ Nuevo evento" */}
      <EventModal
        open={eventModalOpen}
        initialDate={eventModalDate}
        onClose={() => setEventModalOpen(false)}
        onCreate={async (input) => {
          await handleCreateEvent(input);
        }}
      />

      {/* Modal guía rápida cuando aún no hay credenciales OAuth */}
      <Modal
        open={setupGuideOpen}
        onClose={() => setSetupGuideOpen(false)}
        title="Configurar Google OAuth 2.0"
        subtitle="Necesitas añadir tus credenciales en .env.local para conectar Gmail, Calendar y Drive."
      >
        <div className="space-y-3.5 text-[13px] text-label-2 leading-relaxed">
          <p>
            Sigue los pasos exactos en <code className="font-mono text-label">GOOGLE_OAUTH_SETUP.md</code>{" "}
            (tarda ~3 minutos en modo Prueba gratuito, sin verificación pública de Google) y define
            en <code className="font-mono text-label">.env.local</code>:
          </p>
          <pre className="rounded-lg bg-canvas border border-white/[0.07] p-3 text-[11.5px] font-mono text-label overflow-x-auto">
{`GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
GOOGLE_REDIRECT_URI=http://localhost:3000/api/google/callback`}
          </pre>
          <p className="text-[12px] text-label-3">
            Después reinicia <code className="font-mono text-label-2">npm run dev</code> y pulsa
            de nuevo en &ldquo;Conectar Google&rdquo;. Mientras tanto puedes usar el modo de ejemplo.
          </p>
          <div className="flex justify-end pt-1">
            <button
              type="button"
              onClick={() => setSetupGuideOpen(false)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-accent hover:bg-accent-hover px-4 py-1.5 text-[12.5px] font-medium text-white transition-colors"
            >
              <Plus className="w-3.5 h-3.5 rotate-45" />
              <span>Entendido</span>
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  Award,
  Brain,
  CalendarDays,
  ChevronRight,
  Cloud,
  GraduationCap,
  Home,
  Layers,
  LayoutGrid,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  SlidersHorizontal,
  Sparkles,
  Sunrise,
  Wallet,
} from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { ResizeHandle, useResizableWidth } from "@/components/ui/ResizablePanel";
import { dispatchOpenFileSearch, OPEN_FILE_SEARCH_EVENT } from "@/lib/file-search";
import {
  APP_SESSION_ACTIVE_KEY,
  readLastRoute,
  saveLastRoute,
} from "@/lib/session-state";
import { dispatchOpenStorageModal, dispatchOpenAIStatus, dispatchOpenAIMemory } from "@/lib/shell-events";
import { flushOfflineQueue, listOfflineMutations } from "@/lib/offline-queue";
import { getRepository, isSupabaseConfigured } from "@/lib/storage";
import { getSupabase } from "@/lib/supabase-client";
import { attachUserSettingsAutoPush } from "@/lib/user-settings-sync";
import { cn } from "@/lib/utils";
import { FocusProvider, useFocusMode } from "./FocusContext";
import { AIStatusControl } from "./AIStatusControl";
import { FileSearchModal } from "./FileSearchModal";
import { FlashcardReminderWatcher } from "./FlashcardReminderWatcher";
import { StorageBadge } from "./StorageBadge";

const NAV_ITEMS = [
  { href: "/", label: "Inicio", short: "Inicio", Icon: Home },
  { href: "/briefing", label: "Briefing", short: "Briefing", Icon: Sunrise },
  { href: "/chat", label: "Chat Global", short: "Chat", Icon: Sparkles },
  { href: "/estudio", label: "Estudio", short: "Estudio", Icon: GraduationCap },
  { href: "/flashcards", label: "Flashcards", short: "Cards", Icon: Layers },
  { href: "/notas", label: "Notas y PAU", short: "Notas", Icon: Award },
  { href: "/economia", label: "Economía", short: "Economía", Icon: Wallet },
  { href: "/agenda", label: "Agenda y Correo", short: "Agenda", Icon: CalendarDays },
] as const;

const MOBILE_PRIMARY_TABS = [
  { href: "/", short: "Inicio", Icon: Home },
  { href: "/estudio", short: "Estudio", Icon: GraduationCap },
  { href: "/chat", short: "Chat", Icon: Sparkles },
  { href: "/agenda", short: "Agenda", Icon: CalendarDays },
] as const;

const MOBILE_MORE_SPACES = [
  { href: "/briefing", label: "Briefing", subtitle: "Noticias y pulso", Icon: Sunrise, accent: "text-sys-yellow" },
  { href: "/flashcards", label: "Flashcards", subtitle: "Repaso FSRS", Icon: Layers, accent: "text-sys-orange" },
  { href: "/notas", label: "Notas PAU", subtitle: "Media y meta 13", Icon: Award, accent: "text-sys-purple" },
  { href: "/economia", label: "Economía", subtitle: "Patrimonio y DCA", Icon: Wallet, accent: "text-sys-green" },
] as const;

const COLLAPSE_KEY = "pos:sidebar-collapsed";
const COLLAPSE_EVENT = "pos:sidebar-collapsed-change";

function subscribeCollapsed(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(COLLAPSE_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(COLLAPSE_EVENT, cb);
  };
}

function getCollapsedSnapshot(): boolean {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === "1";
  } catch {
    return false;
  }
}

function ShellInner({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { focusMode } = useFocusMode();
  const [searchOpen, setSearchOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const coldRestoreCheckedRef = useRef(false);
  const collapsed = useSyncExternalStore(subscribeCollapsed, getCollapsedSnapshot, () => false);
  const { width, isDragging, getHandleProps } = useResizableWidth({
    storageKey: "pos:width:app-nav",
    defaultWidth: 224,
    minWidth: 176,
    maxWidth: 340,
  });

  const isLoginRoute = pathname === "/login" || pathname.startsWith("/login/");

  useEffect(() => {
    if (isLoginRoute) return;

    const detachPush = attachUserSettingsAutoPush();

    const tryFlushOffline = async () => {
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      if (!isSupabaseConfigured()) return;
      try {
        const sb = getSupabase();
        const { data } = (await sb?.auth.getSession()) ?? { data: { session: null } };
        if (!data.session) return;
        const pending = await listOfflineMutations();
        if (pending.length === 0) return;
        const repo = await getRepository();
        const maybeSync = repo as unknown as {
          flushPending?: () => Promise<{ synced: number; remaining: number }>;
        };
        if (maybeSync.flushPending) {
          await maybeSync.flushPending();
        } else {
          await flushOfflineQueue(repo);
        }
      } catch {
        // retry on next online event
      }
    };

    void tryFlushOffline();
    const onOnline = () => {
      void tryFlushOffline();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void tryFlushOffline();
    };
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      detachPush();
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [isLoginRoute]);

  useEffect(() => {
    if (isLoginRoute) return;

    let wasActiveSession = true;
    if (!coldRestoreCheckedRef.current) {
      coldRestoreCheckedRef.current = true;
      try {
        wasActiveSession = window.sessionStorage.getItem(APP_SESSION_ACTIVE_KEY) === "1";
        window.sessionStorage.setItem(APP_SESSION_ACTIVE_KEY, "1");
      } catch {
        wasActiveSession = true;
      }

      if (!wasActiveSession && pathname === "/" && !window.location.search) {
        const savedRoute = readLastRoute();
        if (savedRoute && savedRoute !== "/") {
          router.replace(savedRoute);
          return;
        }
      }
    }

    saveLastRoute(`${pathname}${window.location.search}`);
  }, [isLoginRoute, pathname, router]);

  useEffect(() => {
    if (isLoginRoute) return;

    const persistNow = () => {
      saveLastRoute(`${window.location.pathname}${window.location.search}`);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") persistNow();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", persistNow);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", persistNow);
    };
  }, [isLoginRoute]);

  useEffect(() => {
    if (isLoginRoute) return;
    return attachUserSettingsAutoPush();
  }, [isLoginRoute]);

  useEffect(() => {
    if (isLoginRoute) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    const onOpenEvent = () => setSearchOpen(true);

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener(OPEN_FILE_SEARCH_EVENT, onOpenEvent);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(OPEN_FILE_SEARCH_EVENT, onOpenEvent);
    };
  }, [isLoginRoute]);

  if (isLoginRoute) {
    return (
      <div className="fixed inset-0 flex w-full overflow-hidden bg-base text-label pt-safe pb-safe px-safe">
        {children}
      </div>
    );
  }

  function toggleCollapsed() {
    const next = !collapsed;
    try {
      localStorage.setItem(COLLAPSE_KEY, next ? "1" : "0");
      window.dispatchEvent(new Event(COLLAPSE_EVENT));
    } catch {
      // ignore
    }
  }

  const isActive = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));
  const isMoreRouteActive = MOBILE_MORE_SPACES.some((item) => isActive(item.href));

  async function handleMobileLogout() {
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

  return (
    <div className="fixed inset-0 flex flex-col md:flex-row w-full overflow-hidden bg-base text-label">
      {/* Barra lateral izquierda (escritorio) */}
      {!focusMode && (
        <aside
          style={{ width: collapsed ? "60px" : `${width}px` }}
          className={cn(
            "hidden md:flex flex-col shrink-0 relative bg-canvas border-r border-white/[0.08] select-none pt-safe pb-safe",
            !isDragging && "transition-[width] duration-200 ease-out",
          )}
        >
          {/* Marca + colapsar */}
          <div
            className={cn(
              "h-13 flex items-center border-b border-white/[0.06] px-3",
              collapsed ? "justify-center" : "justify-between",
            )}
          >
            {!collapsed && (
              <Link href="/" className="flex items-center gap-2 min-w-0">
                <span className="w-5 h-5 rounded-[4px] border border-white/15 bg-white/[0.04] flex items-center justify-center text-[9px] font-mono font-semibold text-label-2 shrink-0">
                  OS
                </span>
                <span className="text-[13px] font-medium tracking-tight text-label truncate">
                  Personal OS
                </span>
              </Link>
            )}
            <button
              type="button"
              onClick={toggleCollapsed}
              title={collapsed ? "Expandir barra lateral" : "Colapsar barra lateral"}
              className="rounded-lg p-1.5 text-label-3 hover:text-label hover:bg-white/[0.06] transition-colors"
              aria-label={collapsed ? "Expandir barra lateral" : "Colapsar barra lateral"}
            >
              {collapsed ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>
          </div>

          {/* Buscador rápido de archivos */}
          <div className="px-2 pt-2 pb-1">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              title="Buscar archivos (⌘K)"
              aria-label="Buscar archivos"
              className={cn(
                "w-full flex items-center gap-2 rounded-lg border border-white/[0.07] bg-surface/80 hover:bg-white/[0.06] hover:border-white/[0.12] text-label-2 hover:text-label transition-colors",
                collapsed ? "justify-center p-2" : "justify-between px-2.5 py-1.5",
              )}
            >
              <span className="flex items-center gap-2 min-w-0">
                <Search className="w-3.5 h-3.5 text-label-3 shrink-0" />
                {!collapsed && <span className="text-[12.5px] truncate">Buscar archivos</span>}
              </span>
              {!collapsed && (
                <kbd className="text-[10px] font-mono text-label-3 bg-white/[0.05] border border-white/[0.08] rounded px-1.5 py-0.5 shrink-0">
                  ⌘K
                </kbd>
              )}
            </button>
          </div>

          {/* 4 Modos */}
          <nav className="flex-1 p-2 space-y-1 overflow-y-auto" aria-label="Modos principales">
            {NAV_ITEMS.map(({ href, label, Icon }) => {
              const active = isActive(href);
              return (
                <Link
                  key={href}
                  href={href}
                  title={collapsed ? label : undefined}
                  className={cn(
                    "group flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition-colors",
                    collapsed && "justify-center px-0",
                    active
                      ? "bg-white/[0.08] text-label"
                      : "text-label-2 hover:text-label hover:bg-white/[0.04]",
                  )}
                >
                  <Icon
                    className={cn(
                      "w-[16px] h-[16px] shrink-0 transition-colors",
                      active ? "text-accent" : "text-label-3 group-hover:text-label-2",
                    )}
                    strokeWidth={active ? 2 : 1.75}
                  />
                  {!collapsed && <span className="truncate">{label}</span>}
                </Link>
              );
            })}
          </nav>

          {/* Pie discreto: estado IA y almacenamiento */}
          <div className="p-2 border-t border-white/[0.06] space-y-1">
            <AIStatusControl variant="sidebar" collapsed={collapsed} />
            <StorageBadge collapsed={collapsed} />
          </div>

          {!collapsed && (
            <ResizeHandle
              side="left"
              isDragging={isDragging}
              ariaLabel="Redimensionar barra lateral"
              {...getHandleProps("left")}
            />
          )}
        </aside>
      )}

      {/* Contenido principal */}
      <main
        className={cn(
          "flex-1 min-w-0 min-h-0 overflow-hidden flex flex-col bg-base pt-safe md:pt-0 px-safe md:px-0",
          focusMode && "pb-safe md:pb-0",
        )}
      >
        {children}
      </main>

      {/* Barra inferior estilo iOS (móvil, máx. 5 pestañas + hoja "Más") */}
      {!focusMode && (
        <nav
          aria-label="Navegación móvil"
          className="md:hidden shrink-0 z-40 glass border-t border-white/[0.08] pb-safe px-safe"
        >
          <div className="grid grid-cols-5 h-14">
            {MOBILE_PRIMARY_TABS.map(({ href, short, Icon }) => {
              const active = isActive(href);
              return (
                <Link
                  key={href}
                  href={href}
                  onClick={() => setMoreOpen(false)}
                  className={cn(
                    "flex flex-col items-center justify-center gap-0.5 text-[10.5px] font-medium transition-colors",
                    active && !moreOpen ? "text-accent" : "text-label-3 active:text-label-2",
                  )}
                >
                  <Icon className="w-[19px] h-[19px]" strokeWidth={active && !moreOpen ? 2.1 : 1.7} />
                  <span>{short}</span>
                </Link>
              );
            })}
            <button
              type="button"
              onClick={() => setMoreOpen(true)}
              aria-label="Más espacios y ajustes"
              className={cn(
                "flex flex-col items-center justify-center gap-0.5 text-[10.5px] font-medium transition-colors",
                moreOpen || isMoreRouteActive ? "text-accent" : "text-label-3 active:text-label-2",
              )}
            >
              <LayoutGrid
                className="w-[19px] h-[19px]"
                strokeWidth={moreOpen || isMoreRouteActive ? 2.1 : 1.7}
              />
              <span>Más</span>
            </button>
          </div>
        </nav>
      )}

      <Modal
        open={moreOpen}
        onClose={() => setMoreOpen(false)}
        title="Espacios y ajustes"
        subtitle="Accede al resto de módulos, tu cuenta en la nube, IA y backups."
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            {MOBILE_MORE_SPACES.map(({ href, label, subtitle, Icon, accent }) => {
              const active = isActive(href);
              return (
                <Link
                  key={href}
                  href={href}
                  onClick={() => setMoreOpen(false)}
                  className={cn(
                    "rounded-xl border p-3 flex flex-col items-start gap-2 transition-colors",
                    active
                      ? "bg-accent/15 border-accent/35"
                      : "bg-surface hover:bg-elevated-2 border-white/[0.08]",
                  )}
                >
                  <Icon className={cn("w-5 h-5", accent)} />
                  <div className="min-w-0 w-full">
                    <div className="text-[12.5px] font-semibold text-label truncate">{label}</div>
                    <div className="text-[10.5px] text-label-3 truncate">{subtitle}</div>
                  </div>
                </Link>
              );
            })}
          </div>

          <div className="rounded-xl bg-surface border border-white/[0.08] divide-y divide-white/[0.06] overflow-hidden">
            <button
              type="button"
              onClick={() => {
                setMoreOpen(false);
                dispatchOpenFileSearch();
              }}
              className="w-full flex items-center justify-between gap-3 px-3.5 py-3 text-left hover:bg-white/[0.04] transition-colors"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Search className="w-4 h-4 text-accent shrink-0" />
                <span className="text-[13px] font-medium text-label truncate">
                  Buscar archivos y flashcards
                </span>
              </span>
              <ChevronRight className="w-4 h-4 text-label-3 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => {
                setMoreOpen(false);
                dispatchOpenStorageModal();
              }}
              className="w-full flex items-center justify-between gap-3 px-3.5 py-3 text-left hover:bg-white/[0.04] transition-colors"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Cloud className="w-4 h-4 text-sys-green shrink-0" />
                <span className="min-w-0">
                  <span className="block text-[13px] font-medium text-label truncate">
                    {isSupabaseConfigured() ? "Cuenta Supabase, Nube y Backup" : "Datos locales y Backup"}
                  </span>
                  <span className="block text-[11px] text-label-3 truncate">
                    Iniciar sesión, exportar/restaurar .json y sincronización
                  </span>
                </span>
              </span>
              <ChevronRight className="w-4 h-4 text-label-3 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => {
                setMoreOpen(false);
                dispatchOpenAIStatus();
              }}
              className="w-full flex items-center justify-between gap-3 px-3.5 py-3 text-left hover:bg-white/[0.04] transition-colors"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <SlidersHorizontal className="w-4 h-4 text-sys-purple shrink-0" />
                <span className="min-w-0">
                  <span className="block text-[13px] font-medium text-label truncate">
                    Estado IA, Modelos y Google
                  </span>
                  <span className="block text-[11px] text-label-3 truncate">
                    Cambiar modelo por defecto, cuotas y proveedores
                  </span>
                </span>
              </span>
              <ChevronRight className="w-4 h-4 text-label-3 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => {
                setMoreOpen(false);
                dispatchOpenAIMemory();
              }}
              className="w-full flex items-center justify-between gap-3 px-3.5 py-3 text-left hover:bg-white/[0.04] transition-colors"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Brain className="w-4 h-4 text-sys-teal shrink-0" />
                <span className="text-[13px] font-medium text-label truncate">
                  Memoria persistente de IA
                </span>
              </span>
              <ChevronRight className="w-4 h-4 text-label-3 shrink-0" />
            </button>
          </div>

          <button
            type="button"
            disabled={loggingOut}
            onClick={() => void handleMobileLogout()}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-sys-red/15 hover:bg-sys-red/25 border border-sys-red/25 disabled:opacity-50 px-4 py-2.5 text-[13px] font-medium text-sys-red transition-colors"
          >
            <LogOut className="w-4 h-4" />
            <span>{loggingOut ? "Cerrando sesión…" : "Cerrar sesión de Personal OS"}</span>
          </button>
        </div>
      </Modal>

      <FileSearchModal open={searchOpen} onClose={() => setSearchOpen(false)} />
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <FocusProvider>
      <ShellInner>{children}</ShellInner>
      <FlashcardReminderWatcher />
    </FocusProvider>
  );
}

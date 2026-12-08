"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  CalendarDays,
  GraduationCap,
  Home,
  Layers,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Sparkles,
  Sunrise,
  Wallet,
} from "lucide-react";
import { OPEN_FILE_SEARCH_EVENT } from "@/lib/file-search";
import {
  APP_SESSION_ACTIVE_KEY,
  readLastRoute,
  saveLastRoute,
} from "@/lib/session-state";
import { cn } from "@/lib/utils";
import { ResizeHandle, useResizableWidth } from "@/components/ui/ResizablePanel";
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
  { href: "/economia", label: "Economía", short: "Economía", Icon: Wallet },
  { href: "/agenda", label: "Agenda y Correo", short: "Agenda", Icon: CalendarDays },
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

      {/* Barra inferior estilo iOS (móvil) */}
      {!focusMode && (
        <nav
          aria-label="Navegación móvil"
          className="md:hidden shrink-0 z-40 glass border-t border-white/[0.08] pb-safe px-safe"
        >
          <div className="grid grid-cols-7 h-14">
            {NAV_ITEMS.map(({ href, short, Icon }) => {
              const active = isActive(href);
              return (
                <Link
                  key={href}
                  href={href}
                  className={cn(
                    "flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors",
                    active ? "text-accent" : "text-label-3 active:text-label-2",
                  )}
                >
                  <Icon className="w-[18px] h-[18px]" strokeWidth={active ? 2.1 : 1.7} />
                  <span>{short}</span>
                </Link>
              );
            })}
          </div>
        </nav>
      )}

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

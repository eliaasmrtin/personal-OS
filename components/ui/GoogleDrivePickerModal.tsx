"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  ChevronRight,
  Clock,
  FileCode,
  FileSpreadsheet,
  FileText,
  Folder,
  Image as ImageIcon,
  LayoutGrid,
  List,
  LoaderCircle,
  Presentation,
  RefreshCw,
  Search,
  ShieldAlert,
  Users,
  X,
} from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { importDriveItemToDraft, type DraftAttachment } from "@/lib/ai-attachments";
import { MAX_CHAT_ATTACHMENT_BYTES } from "@/lib/storage";
import type {
  DriveFilterMode,
  GoogleConnectionStatus,
  GoogleDriveItem,
  GoogleDriveListResponse,
} from "@/lib/types";
import { cn, formatBytes, formatRelative } from "@/lib/utils";

export function GoogleDriveIcon({
  className = "w-4 h-4",
  colored = false,
}: {
  className?: string;
  colored?: boolean;
}) {
  if (colored) {
    return (
      <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
        <path
          d="M7.71 3.5L1.15 15l3.43 5.95L11.14 9.5 7.71 3.5z"
          fill="#00AC47"
        />
        <path
          d="M16.29 3.5H7.71l6.58 11.4H22.85L16.29 3.5z"
          fill="#FFBA00"
        />
        <path
          d="M1.15 15l3.43 5.95h14.84L22.85 15H1.15z"
          fill="#2684FC"
        />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M12 3L4.5 16h15L12 3z" />
      <path d="M4.5 16l2.5 4.2h10l2.5-4.2" />
      <path d="M8.5 9.2L15.5 20.2" />
    </svg>
  );
}

interface GoogleDrivePickerModalProps {
  open: boolean;
  onClose: () => void;
  maxSelect: number;
  onImport: (drafts: DraftAttachment[]) => void;
}

const MODE_TABS: Array<{
  id: DriveFilterMode;
  label: string;
  icon: typeof Clock;
}> = [
  { id: "recent", label: "Recientes", icon: Clock },
  { id: "photos", label: "Fotos", icon: ImageIcon },
  { id: "docs", label: "Documentos", icon: FileText },
  { id: "drive", label: "Mi unidad", icon: Folder },
  { id: "shared", label: "Compartidos", icon: Users },
];

interface BreadcrumbNode {
  id: string;
  name: string;
}

function getDriveTypeBadge(item: GoogleDriveItem): string {
  const mime = item.mimeType.toLowerCase();
  if (mime === "application/vnd.google-apps.document") return "Google Docs";
  if (mime === "application/vnd.google-apps.spreadsheet") return "Google Sheets";
  if (mime === "application/vnd.google-apps.presentation") return "Google Slides";
  if (mime === "application/vnd.google-apps.drawing") return "Google Drawings";
  if (mime === "application/pdf") return "PDF";
  if (item.attachmentKind === "image") {
    const sub = mime.split("/")[1]?.toUpperCase() || "Imagen";
    return sub === "JPEG" ? "JPG" : sub;
  }
  if (mime.includes("wordprocessingml") || mime === "application/msword") return "Word";
  if (mime === "text/csv") return "CSV";
  if (mime === "text/markdown") return "Markdown";
  if (mime.startsWith("text/") || mime === "application/json") return "Texto";
  return "Archivo";
}

function DriveItemTypeIcon({
  item,
  className = "w-4 h-4",
}: {
  item: GoogleDriveItem;
  className?: string;
}) {
  if (item.isFolder) {
    return <Folder className={cn(className, "text-accent")} />;
  }
  const mime = item.mimeType.toLowerCase();
  if (item.attachmentKind === "image") {
    return <ImageIcon className={cn(className, "text-sys-green")} />;
  }
  if (mime === "application/vnd.google-apps.spreadsheet" || mime === "text/csv") {
    return <FileSpreadsheet className={cn(className, "text-sys-green")} />;
  }
  if (mime === "application/vnd.google-apps.presentation") {
    return <Presentation className={cn(className, "text-sys-orange")} />;
  }
  if (item.attachmentKind === "pdf") {
    return <FileText className={cn(className, "text-sys-orange")} />;
  }
  if (item.attachmentKind === "text") {
    return <FileCode className={cn(className, "text-accent")} />;
  }
  return <FileText className={cn(className, "text-label-3")} />;
}

function DriveThumbnail({
  item,
  size = 320,
  className,
  iconClassName,
}: {
  item: GoogleDriveItem;
  size?: number;
  className?: string;
  iconClassName?: string;
}) {
  const [failed, setFailed] = useState(false);
  const targetId = item.targetId || item.id;

  if (!item.hasThumbnail || item.isFolder || failed) {
    return (
      <div className={cn("flex items-center justify-center bg-surface/80", className)}>
        <DriveItemTypeIcon item={item} className={iconClassName || "w-6 h-6"} />
      </div>
    );
  }

  return (
    /* eslint-disable-next-line @next/next/no-img-element */
    <img
      src={`/api/google/drive/thumbnail?fileId=${encodeURIComponent(targetId)}&sz=${size}`}
      alt={item.name}
      loading="lazy"
      onError={() => setFailed(true)}
      className={cn("object-cover bg-surface/80", className)}
    />
  );
}

export function GoogleDrivePickerModal({
  open,
  onClose,
  maxSelect,
  onImport,
}: GoogleDrivePickerModalProps) {
  if (!open) return null;
  return (
    <GoogleDrivePickerDialog
      onClose={onClose}
      maxSelect={maxSelect}
      onImport={onImport}
    />
  );
}

function GoogleDrivePickerDialog({
  onClose,
  maxSelect,
  onImport,
}: {
  onClose: () => void;
  maxSelect: number;
  onImport: (drafts: DraftAttachment[]) => void;
}) {
  const pathname = usePathname() || "/chat";
  const authHref = `/api/google/auth?next=${encodeURIComponent(pathname)}`;

  const [status, setStatus] = useState<GoogleConnectionStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);

  const [mode, setMode] = useState<DriveFilterMode>("recent");
  const [viewMode, setViewMode] = useState<"grid" | "list">("list");
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbNode[]>([
    { id: "root", name: "Mi unidad" },
  ]);
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  const [items, setItems] = useState<GoogleDriveItem[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);

  const [driveError, setDriveError] = useState<{
    message: string;
    needsAuth?: boolean;
    needsDriveScope?: boolean;
    apiDisabled?: boolean;
  } | null>(null);

  const [selectedMap, setSelectedMap] = useState<Map<string, GoogleDriveItem>>(() => new Map());
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const currentFolderId = breadcrumbs[breadcrumbs.length - 1]?.id || "root";
  const activeQueryKey = `${mode}:${currentFolderId}:${debouncedSearch}:${refreshTick}`;
  const loadingList = Boolean(
    status?.connected && status.driveEnabled !== false && loadedKey !== activeQueryKey,
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 280);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    let active = true;

    async function initStatus() {
      try {
        const res = await fetch("/api/google/status", { cache: "no-store" });
        if (!res.ok) throw new Error("No se pudo comprobar la conexión con Google.");
        const data = (await res.json()) as GoogleConnectionStatus;
        if (active) {
          setStatus(data);
          setDriveError(null);
        }
      } catch (err) {
        if (active) {
          setDriveError({
            message: err instanceof Error ? err.message : "Error al verificar estado de Google.",
          });
        }
      } finally {
        if (active) setStatusLoading(false);
      }
    }

    void initStatus();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!status?.connected || status.driveEnabled === false) return;
    let active = true;
    const controller = new AbortController();

    async function load() {
      try {
        const params = new URLSearchParams({ mode });
        if ((mode === "drive" || mode === "shared") && !debouncedSearch) {
          if (currentFolderId !== "root" || mode === "drive") {
            params.set("folderId", currentFolderId);
          }
        }
        if (debouncedSearch) {
          params.set("q", debouncedSearch);
        }

        const res = await fetch(`/api/google/drive?${params.toString()}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const json = (await res.json().catch(() => null)) as
          | (GoogleDriveListResponse & {
              error?: string;
              needsAuth?: boolean;
              needsDriveScope?: boolean;
              apiDisabled?: boolean;
            })
          | null;

        if (!active) return;

        if (!res.ok) {
          setDriveError({
            message: json?.error || `Error ${res.status} al cargar Google Drive.`,
            needsAuth: json?.needsAuth,
            needsDriveScope: json?.needsDriveScope,
            apiDisabled: json?.apiDisabled,
          });
          setItems([]);
          setNextPageToken(null);
          return;
        }

        setDriveError(null);
        setItems(json?.items ?? []);
        setNextPageToken(json?.nextPageToken ?? null);
      } catch (err) {
        if (!active || controller.signal.aborted) return;
        setDriveError({
          message:
            err instanceof Error
              ? err.message
              : "No se pudo conectar con Google Drive.",
        });
      } finally {
        if (active) setLoadedKey(activeQueryKey);
      }
    }

    void load();
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 40);

    return () => {
      active = false;
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [status, mode, currentFolderId, debouncedSearch, activeQueryKey]);

  const handleRefresh = useCallback(() => {
    setRefreshTick((t) => t + 1);
  }, []);

  const handleLoadMore = useCallback(async () => {
    if (!nextPageToken || loadingMore || !status?.connected) return;
    setLoadingMore(true);
    try {
      const params = new URLSearchParams({ mode, pageToken: nextPageToken });
      if ((mode === "drive" || mode === "shared") && !debouncedSearch) {
        if (currentFolderId !== "root" || mode === "drive") {
          params.set("folderId", currentFolderId);
        }
      }
      if (debouncedSearch) {
        params.set("q", debouncedSearch);
      }

      const res = await fetch(`/api/google/drive?${params.toString()}`, {
        cache: "no-store",
      });
      const json = (await res.json().catch(() => null)) as
        | (GoogleDriveListResponse & { error?: string })
        | null;
      if (!res.ok) {
        setDriveError({
          message: json?.error || `Error ${res.status} al cargar más archivos.`,
        });
        return;
      }
      const nextItems = json?.items ?? [];
      setItems((prev) => {
        const seen = new Set(prev.map((i) => i.id));
        return [...prev, ...nextItems.filter((i) => !seen.has(i.id))];
      });
      setNextPageToken(json?.nextPageToken ?? null);
    } catch (err) {
      setDriveError({
        message: err instanceof Error ? err.message : "Error al cargar más archivos.",
      });
    } finally {
      setLoadingMore(false);
    }
  }, [nextPageToken, loadingMore, status, mode, currentFolderId, debouncedSearch]);

  function handleSwitchMode(nextMode: DriveFilterMode) {
    setMode(nextMode);
    setViewMode(nextMode === "photos" ? "grid" : "list");
    setBreadcrumbs([
      {
        id: "root",
        name: nextMode === "shared" ? "Compartidos" : "Mi unidad",
      },
    ]);
  }

  function handleOpenFolder(item: GoogleDriveItem) {
    const targetId = item.targetId || item.id;
    setSearchInput("");
    setDebouncedSearch("");
    if (mode !== "drive" && mode !== "shared") {
      setMode("drive");
    }
    setBreadcrumbs((prev) => [...prev, { id: targetId, name: item.name }]);
  }

  function isSelectable(item: GoogleDriveItem): boolean {
    if (item.isFolder || !item.supported) return false;
    if (item.size !== null && item.size > MAX_CHAT_ATTACHMENT_BYTES) return false;
    return true;
  }

  function toggleSelection(item: GoogleDriveItem) {
    if (!isSelectable(item) || importing) return;
    setImportError(null);

    setSelectedMap((prev) => {
      const next = new Map(prev);
      if (next.has(item.id)) {
        next.delete(item.id);
        return next;
      }
      if (maxSelect <= 1) {
        next.clear();
        next.set(item.id, item);
        return next;
      }
      if (next.size >= maxSelect) {
        setImportError(`Solo puedes agregar hasta ${maxSelect} archivo(s) más en este mensaje.`);
        return prev;
      }
      next.set(item.id, item);
      return next;
    });
  }

  async function importItems(list: GoogleDriveItem[]) {
    if (list.length === 0 || importing) return;
    setImporting(true);
    setImportError(null);
    const drafts: DraftAttachment[] = [];

    try {
      for (let i = 0; i < list.length; i += 1) {
        const item = list[i];
        setImportProgress(
          list.length > 1
            ? `Importando ${i + 1} de ${list.length}: ${item.name}…`
            : `Importando ${item.name}…`,
        );
        const draft = await importDriveItemToDraft(item);
        drafts.push(draft);
      }
      onImport(drafts);
      onClose();
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : "No se pudieron importar los archivos de Drive.",
      );
    } finally {
      setImporting(false);
      setImportProgress(null);
    }
  }

  const selectedItems = useMemo(() => Array.from(selectedMap.values()), [selectedMap]);

  const showNeedsScopeBanner =
    Boolean(status?.connected && status.driveEnabled === false) ||
    Boolean(driveError?.needsDriveScope);

  return (
    <Modal
      open
      onClose={() => {
        if (!importing) onClose();
      }}
      title="Google Drive"
      subtitle={
        status?.connected && status.email
          ? `Cuenta conectada: ${status.email}`
          : "Agrega fotos, PDFs y documentos de Drive al chat"
      }
      maxWidthClass="max-w-3xl"
    >
      {statusLoading ? (
        <div className="py-12 flex flex-col items-center justify-center gap-2.5 text-[13px] text-label-2">
          <LoaderCircle className="w-5 h-5 animate-spin text-accent" />
          <span>Comprobando conexión con Google…</span>
        </div>
      ) : !status?.oauthConfigured ? (
        <div className="rounded-xl bg-surface border border-white/[0.08] p-5 space-y-3 text-[13px] text-label-2 leading-relaxed">
          <div className="flex items-center gap-2 text-label font-medium">
            <GoogleDriveIcon colored className="w-5 h-5 shrink-0" />
            <span>Falta configurar Google OAuth 2.0</span>
          </div>
          <p>
            Añade <code className="font-mono text-label">GOOGLE_CLIENT_ID</code> y{" "}
            <code className="font-mono text-label">GOOGLE_CLIENT_SECRET</code> en{" "}
            <code className="font-mono text-label">.env.local</code> siguiendo{" "}
            <code className="font-mono text-label">GOOGLE_OAUTH_SETUP.md</code> y habilita{" "}
            <strong>Google Drive API</strong> en Google Cloud Console.
          </p>
          <div className="flex justify-end gap-2 pt-1">
            <Link
              href="/agenda"
              onClick={onClose}
              className="rounded-lg bg-elevated hover:bg-elevated-2 border border-white/[0.08] px-3.5 py-1.5 text-[12.5px] font-medium text-label transition-colors"
            >
              Ver guía en Agenda
            </Link>
          </div>
        </div>
      ) : !status.connected || driveError?.needsAuth ? (
        <div className="rounded-xl bg-surface border border-white/[0.08] p-6 text-center space-y-3.5">
          <div className="w-11 h-11 rounded-2xl bg-elevated border border-white/[0.08] flex items-center justify-center mx-auto">
            <GoogleDriveIcon colored className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h3 className="text-[14.5px] font-semibold text-label">
              Conecta tu cuenta de Google
            </h3>
            <p className="text-[12.5px] text-label-2 max-w-md mx-auto leading-relaxed">
              Conecta Google una sola vez para explorar tus fotos, PDFs y documentos de Google Drive
              y adjuntarlos directamente en cualquier chat.
            </p>
          </div>
          <div className="flex justify-center gap-2 pt-1">
            <a
              href={authHref}
              className="inline-flex items-center gap-2 rounded-lg bg-accent hover:bg-accent-hover px-4 py-2 text-[13px] font-medium text-white transition-colors"
            >
              <GoogleDriveIcon className="w-4 h-4" />
              <span>Conectar Google</span>
            </a>
          </div>
        </div>
      ) : showNeedsScopeBanner ? (
        <div className="rounded-xl bg-surface border border-white/[0.08] p-6 text-center space-y-3.5">
          <div className="w-11 h-11 rounded-2xl bg-sys-orange/15 border border-sys-orange/30 flex items-center justify-center mx-auto text-sys-orange">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h3 className="text-[14.5px] font-semibold text-label">
              Autoriza el acceso de lectura a Google Drive
            </h3>
            <p className="text-[12.5px] text-label-2 max-w-md mx-auto leading-relaxed">
              Tu cuenta <span className="text-label font-medium">{status.email}</span> está conectada
              para Calendar y Gmail, pero todavía no incluye permiso para Google Drive.
            </p>
          </div>
          <div className="flex justify-center gap-2 pt-1">
            <a
              href={authHref}
              className="inline-flex items-center gap-2 rounded-lg bg-accent hover:bg-accent-hover px-4 py-2 text-[13px] font-medium text-white transition-colors"
            >
              <GoogleDriveIcon className="w-4 h-4" />
              <span>Autorizar Google Drive</span>
            </a>
          </div>
        </div>
      ) : driveError?.apiDisabled ? (
        <div className="rounded-xl bg-surface border border-sys-orange/30 p-5 space-y-3 text-[13px] text-label-2 leading-relaxed">
          <div className="flex items-center gap-2 text-sys-orange font-medium">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>Falta habilitar Google Drive API en Google Cloud</span>
          </div>
          <p>
            Entra en <strong>Google Cloud Console → APIs y servicios → Biblioteca</strong>, busca{" "}
            <strong>Google Drive API</strong> y pulsa <strong>Habilitar</strong>. También
            asegúrate de incluir el scope{" "}
            <code className="font-mono text-[11.5px] text-label">drive.readonly</code> en tu
            pantalla de consentimiento si configuraste permisos manuales.
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={handleRefresh}
              className="inline-flex items-center gap-1.5 rounded-lg bg-accent hover:bg-accent-hover px-3.5 py-1.5 text-[12.5px] font-medium text-white transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Reintentar</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {/* Barra superior: búsqueda + cambio de vista + refrescar */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-label-3 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Buscar fotos, PDFs o documentos en Drive…"
                className="w-full rounded-lg bg-surface border border-white/[0.08] focus:border-accent/60 pl-8 pr-8 py-1.5 text-[12.5px] text-label placeholder:text-label-3 focus:outline-none"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => setSearchInput("")}
                  aria-label="Limpiar búsqueda"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-label-3 hover:text-label"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1 rounded-lg bg-surface border border-white/[0.08] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                title="Vista en cuadrícula"
                aria-label="Vista en cuadrícula"
                className={cn(
                  "rounded-md p-1.5 transition-colors",
                  viewMode === "grid"
                    ? "bg-elevated-2 text-label"
                    : "text-label-3 hover:text-label",
                )}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode("list")}
                title="Vista en lista"
                aria-label="Vista en lista"
                className={cn(
                  "rounded-md p-1.5 transition-colors",
                  viewMode === "list"
                    ? "bg-elevated-2 text-label"
                    : "text-label-3 hover:text-label",
                )}
              >
                <List className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={handleRefresh}
              disabled={loadingList}
              title="Actualizar"
              aria-label="Actualizar archivos"
              className="rounded-lg bg-surface border border-white/[0.08] hover:border-white/[0.16] p-1.5 text-label-3 hover:text-label disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={cn("w-3.5 h-3.5", loadingList && "animate-spin")} />
            </button>
          </div>

          {/* Pestañas de filtro */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {MODE_TABS.map((tab) => {
              const Icon = tab.icon;
              const active = mode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleSwitchMode(tab.id)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-medium whitespace-nowrap transition-colors border",
                    active
                      ? "bg-accent/15 border-accent/40 text-accent"
                      : "bg-surface border-white/[0.07] text-label-2 hover:text-label hover:border-white/[0.14]",
                  )}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* Migas de pan de carpetas */}
          {(mode === "drive" || mode === "shared") && !debouncedSearch && breadcrumbs.length > 0 && (
            <div className="flex items-center flex-wrap gap-1 text-[11.5px] text-label-3 px-0.5">
              {breadcrumbs.map((crumb, idx) => {
                const isLast = idx === breadcrumbs.length - 1;
                return (
                  <div key={`${crumb.id}-${idx}`} className="flex items-center gap-1 min-w-0">
                    {idx > 0 && <ChevronRight className="w-3 h-3 shrink-0" />}
                    <button
                      type="button"
                      disabled={isLast}
                      onClick={() => setBreadcrumbs((prev) => prev.slice(0, idx + 1))}
                      className={cn(
                        "truncate max-w-[180px] transition-colors",
                        isLast ? "text-label font-medium" : "hover:text-label",
                      )}
                    >
                      {crumb.name}
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {driveError && (
            <div className="rounded-lg bg-sys-red/10 border border-sys-red/25 px-3 py-2 text-[12px] text-sys-red flex items-center justify-between gap-2">
              <span>{driveError.message}</span>
              <button
                type="button"
                onClick={handleRefresh}
                className="text-[11.5px] font-medium underline shrink-0"
              >
                Reintentar
              </button>
            </div>
          )}

          {/* Listado o cuadrícula */}
          <div className="rounded-xl bg-surface border border-white/[0.07] min-h-[260px] max-h-[46vh] overflow-y-auto p-2">
            {loadingList ? (
              <div className="h-[240px] flex flex-col items-center justify-center gap-2 text-[12.5px] text-label-3">
                <LoaderCircle className="w-5 h-5 animate-spin text-accent" />
                <span>Cargando archivos de Google Drive…</span>
              </div>
            ) : items.length === 0 ? (
              <div className="h-[240px] flex flex-col items-center justify-center gap-2 text-center px-4">
                <GoogleDriveIcon className="w-6 h-6 text-label-3" />
                <p className="text-[13px] text-label-2 font-medium">
                  {debouncedSearch
                    ? `Sin resultados para "${debouncedSearch}"`
                    : "No hay elementos en esta vista"}
                </p>
                <p className="text-[11.5px] text-label-3">
                  Prueba cambiando de pestaña o buscando por nombre.
                </p>
              </div>
            ) : viewMode === "grid" ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                {items.map((item) => {
                  const selected = selectedMap.has(item.id);
                  const selectable = isSelectable(item);
                  const tooBig = item.size !== null && item.size > MAX_CHAT_ATTACHMENT_BYTES;

                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={!item.isFolder && !selectable}
                      onClick={() => {
                        if (item.isFolder) {
                          handleOpenFolder(item);
                        } else {
                          toggleSelection(item);
                        }
                      }}
                      onDoubleClick={() => {
                        if (selectable) {
                          void importItems([item]);
                        }
                      }}
                      className={cn(
                        "group relative flex flex-col rounded-xl border overflow-hidden text-left transition-all",
                        selected
                          ? "border-accent ring-1 ring-accent/60 bg-accent/[0.08]"
                          : item.isFolder || selectable
                            ? "border-white/[0.08] bg-canvas/70 hover:border-white/[0.2]"
                            : "border-white/[0.05] bg-canvas/40 opacity-45 cursor-not-allowed",
                      )}
                    >
                      <div className="relative aspect-[4/3] w-full overflow-hidden border-b border-white/[0.06]">
                        <DriveThumbnail
                          item={item}
                          size={360}
                          className="w-full h-full"
                          iconClassName="w-7 h-7"
                        />
                        {selected && (
                          <span className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-accent text-white flex items-center justify-center shadow">
                            <Check className="w-3 h-3" />
                          </span>
                        )}
                      </div>
                      <div className="p-2 min-w-0 space-y-0.5">
                        <div className="text-[11.5px] font-medium text-label truncate">
                          {item.name}
                        </div>
                        <div className="flex items-center justify-between gap-1 text-[10px] text-label-3">
                          <span className="truncate">
                            {item.isFolder
                              ? "Carpeta"
                              : tooBig
                                ? "> 25 MB"
                                : !item.supported
                                  ? "No compatible"
                                  : getDriveTypeBadge(item)}
                          </span>
                          {item.size !== null && !item.isFolder && (
                            <span className="tabular-nums shrink-0">{formatBytes(item.size)}</span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="divide-y divide-white/[0.05]">
                {items.map((item) => {
                  const selected = selectedMap.has(item.id);
                  const selectable = isSelectable(item);
                  const tooBig = item.size !== null && item.size > MAX_CHAT_ATTACHMENT_BYTES;

                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={!item.isFolder && !selectable}
                      onClick={() => {
                        if (item.isFolder) {
                          handleOpenFolder(item);
                        } else {
                          toggleSelection(item);
                        }
                      }}
                      onDoubleClick={() => {
                        if (selectable) {
                          void importItems([item]);
                        }
                      }}
                      className={cn(
                        "w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-left transition-colors",
                        selected
                          ? "bg-accent/12 text-label"
                          : item.isFolder || selectable
                            ? "hover:bg-white/[0.04]"
                            : "opacity-45 cursor-not-allowed",
                      )}
                    >
                      {item.isFolder ? (
                        <div className="w-9 h-9 rounded-lg bg-accent/12 flex items-center justify-center shrink-0">
                          <Folder className="w-4 h-4 text-accent" />
                        </div>
                      ) : item.attachmentKind === "image" && item.hasThumbnail ? (
                        <DriveThumbnail
                          item={item}
                          size={120}
                          className="w-9 h-9 rounded-lg shrink-0 border border-white/[0.08]"
                          iconClassName="w-4 h-4"
                        />
                      ) : (
                        <div className="w-9 h-9 rounded-lg bg-elevated border border-white/[0.06] flex items-center justify-center shrink-0">
                          <DriveItemTypeIcon item={item} className="w-4 h-4" />
                        </div>
                      )}

                      <div className="flex-1 min-w-0">
                        <div className="text-[12.5px] font-medium text-label truncate">
                          {item.name}
                        </div>
                        <div className="flex items-center gap-2 text-[11px] text-label-3">
                          <span>
                            {item.isFolder
                              ? "Carpeta"
                              : tooBig
                                ? "Supera 25 MB"
                                : !item.supported
                                  ? "Formato no compatible"
                                  : getDriveTypeBadge(item)}
                          </span>
                          {item.size !== null && !item.isFolder && (
                            <>
                              <span>·</span>
                              <span className="tabular-nums">{formatBytes(item.size)}</span>
                            </>
                          )}
                          {item.modifiedTime && (
                            <>
                              <span className="hidden sm:inline">·</span>
                              <span className="hidden sm:inline truncate">
                                {formatRelative(item.modifiedTime)}
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      {item.isFolder ? (
                        <ChevronRight className="w-4 h-4 text-label-3 shrink-0" />
                      ) : (
                        <span
                          className={cn(
                            "w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors",
                            selected
                              ? "bg-accent border-accent text-white"
                              : "border-white/[0.18] bg-canvas/60",
                          )}
                        >
                          {selected && <Check className="w-3.5 h-3.5" />}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {nextPageToken && !loadingList && (
              <div className="pt-2 pb-1 flex justify-center">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void handleLoadMore()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-elevated hover:bg-elevated-2 border border-white/[0.08] px-3 py-1.5 text-[12px] text-label-2 hover:text-label disabled:opacity-50 transition-colors"
                >
                  {loadingMore && <LoaderCircle className="w-3.5 h-3.5 animate-spin" />}
                  <span>{loadingMore ? "Cargando…" : "Cargar más archivos"}</span>
                </button>
              </div>
            )}
          </div>

          {importError && (
            <div className="rounded-lg bg-sys-red/10 border border-sys-red/25 px-3 py-2 text-[12px] text-sys-red">
              {importError}
            </div>
          )}

          {/* Pie del modal */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="text-[12px] text-label-3">
              {importProgress ? (
                <span className="text-accent font-medium">{importProgress}</span>
              ) : selectedItems.length > 0 ? (
                <span>
                  <strong className="text-label">{selectedItems.length}</strong>{" "}
                  {selectedItems.length === 1 ? "archivo seleccionado" : "archivos seleccionados"}
                  {maxSelect > 1 && ` (máx. ${maxSelect})`}
                </span>
              ) : (
                <span>Haz clic para seleccionar o doble clic para adjuntar rápido.</span>
              )}
            </div>

            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                disabled={importing}
                onClick={onClose}
                className="rounded-lg bg-surface hover:bg-elevated border border-white/[0.08] px-3.5 py-1.5 text-[12.5px] font-medium text-label-2 hover:text-label disabled:opacity-40 transition-colors"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={selectedItems.length === 0 || importing}
                onClick={() => void importItems(selectedItems)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-40 px-4 py-1.5 text-[12.5px] font-medium text-white transition-colors"
              >
                {importing && <LoaderCircle className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {importing
                    ? "Importando…"
                    : selectedItems.length > 0
                      ? `Agregar (${selectedItems.length})`
                      : "Agregar al chat"}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}

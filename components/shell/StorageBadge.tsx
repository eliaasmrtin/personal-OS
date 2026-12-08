"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  Cloud,
  CloudUpload,
  Download,
  FileText,
  HardDrive,
  LoaderCircle,
  Lock,
  LogOut,
  Mail,
  RefreshCw,
  Upload,
} from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import {
  exportFullBackup,
  exportStudyMarkdownBundle,
  getLastBackupAt,
  importFullBackup,
  LAST_BACKUP_EVENT,
  migrateLocalToSupabase,
  resolveActiveRepository,
} from "@/lib/backup";
import {
  flushOfflineQueue,
  getCachedOfflineQueueCount,
  listOfflineMutations,
  OFFLINE_QUEUE_EVENT,
} from "@/lib/offline-queue";
import { OPEN_STORAGE_MODAL_EVENT } from "@/lib/shell-events";
import { isSupabaseConfigured } from "@/lib/storage";
import { getSupabase } from "@/lib/supabase-client";
import { cn, formatRelative } from "@/lib/utils";

function subscribeBackup(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(LAST_BACKUP_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(LAST_BACKUP_EVENT, cb);
  };
}

function subscribeOfflineCount(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(OFFLINE_QUEUE_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(OFFLINE_QUEUE_EVENT, cb);
  };
}

export function StorageBadge({ collapsed }: { collapsed: boolean }) {
  const supabaseOn = isSupabaseConfigured();
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [mode, setMode] = useState<"password" | "magic">("password");
  const [emailInput, setEmailInput] = useState("");
  const [passwordInput, setPasswordInput] = useState("");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [exportingKind, setExportingKind] = useState<"json" | "md" | "import" | "migrate" | null>(
    null,
  );
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);

  const lastBackupAt = useSyncExternalStore(subscribeBackup, getLastBackupAt, () => null);
  const pendingOfflineCount = useSyncExternalStore(
    subscribeOfflineCount,
    getCachedOfflineQueueCount,
    () => 0,
  );

  useEffect(() => {
    void listOfflineMutations().then((items) => {
      if (items.length !== getCachedOfflineQueueCount()) {
        try {
          window.localStorage.setItem("pos:offline-queue-count", String(items.length));
          window.dispatchEvent(new CustomEvent(OFFLINE_QUEUE_EVENT, { detail: { count: items.length } }));
        } catch {
          // ignore
        }
      }
    });
  }, [modalOpen]);

  useEffect(() => {
    const onOpen = () => setModalOpen(true);
    window.addEventListener(OPEN_STORAGE_MODAL_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_STORAGE_MODAL_EVENT, onOpen);
  }, []);

  useEffect(() => {
    if (!supabaseOn) return;
    const sb = getSupabase();
    if (!sb) return;

    sb.auth.getSession().then(({ data }) => {
      setUserEmail(data.session?.user.email ?? null);
    });

    const { data: sub } = sb.auth.onAuthStateChange((_event, session) => {
      setUserEmail(session?.user.email ?? null);
    });
    return () => sub.subscription.unsubscribe();
  }, [supabaseOn]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const sb = getSupabase();
    if (!sb || !emailInput.trim()) return;
    setSending(true);
    setStatusMsg(null);
    setErrorMsg(null);

    if (mode === "password") {
      const { error } = await sb.auth.signInWithPassword({
        email: emailInput.trim(),
        password: passwordInput,
      });
      setSending(false);
      if (error) {
        setErrorMsg(error.message);
      } else {
        setModalOpen(false);
        window.location.reload();
      }
      return;
    }

    const { error } = await sb.auth.signInWithOtp({
      email: emailInput.trim(),
      options: { emailRedirectTo: window.location.origin },
    });
    setSending(false);
    if (error) {
      setErrorMsg(error.message);
    } else {
      setStatusMsg("Enlace enviado. Revisa tu bandeja de entrada.");
    }
  }

  async function handleSignOut() {
    const sb = getSupabase();
    if (!sb) return;
    await sb.auth.signOut();
    setModalOpen(false);
    window.location.reload();
  }

  async function handleExportJson() {
    if (exportingKind) return;
    setExportingKind("json");
    setBackupNotice(null);
    try {
      const repo = await resolveActiveRepository();
      const res = await exportFullBackup(repo);
      setBackupNotice(
        `Respaldo descargado: ${res.counts.notes} apuntes, ${res.counts.flashcards} flashcards, ${res.counts.exams} exámenes y ${res.counts.transactions} movimientos.`,
      );
    } catch (err) {
      setBackupNotice(err instanceof Error ? err.message : "No se pudo exportar el backup.");
    } finally {
      setExportingKind(null);
    }
  }

  async function handleExportMarkdown() {
    if (exportingKind) return;
    setExportingKind("md");
    setBackupNotice(null);
    try {
      const repo = await resolveActiveRepository();
      const res = await exportStudyMarkdownBundle(repo);
      setBackupNotice(`Compendio Markdown exportado (${res.noteCount} apuntes).`);
    } catch (err) {
      setBackupNotice(
        err instanceof Error ? err.message : "No se pudieron exportar los apuntes.",
      );
    } finally {
      setExportingKind(null);
    }
  }

  async function handleImportJsonFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || exportingKind) return;
    setExportingKind("import");
    setBackupNotice(null);
    try {
      const text = await file.text();
      const repo = await resolveActiveRepository();
      const { created } = await importFullBackup(repo, text);
      setBackupNotice(
        `Backup restaurado: +${created.subjects} asignaturas, +${created.notes} apuntes, +${created.flashcards} flashcards, +${created.exams} exámenes y +${created.transactions} movimientos.`,
      );
    } catch (err) {
      setBackupNotice(
        err instanceof Error ? err.message : "No se pudo restaurar el archivo de backup.",
      );
    } finally {
      setExportingKind(null);
    }
  }

  async function handleMigrateLocalToCloud() {
    if (exportingKind) return;
    setExportingKind("migrate");
    setBackupNotice(null);
    try {
      const repo = await resolveActiveRepository();
      const { created } = await migrateLocalToSupabase(repo);
      setBackupNotice(
        `Migración completada: +${created.subjects} asignaturas, +${created.notes} apuntes, +${created.pdfs} PDFs, +${created.pdfAnnotations} anotaciones PDF y +${created.flashcards} flashcards subidas a Supabase.`,
      );
    } catch (err) {
      setBackupNotice(
        err instanceof Error ? err.message : "No se pudieron subir los datos locales.",
      );
    } finally {
      setExportingKind(null);
    }
  }

  async function handleFlushOffline() {
    if (exportingKind) return;
    setExportingKind("migrate");
    setBackupNotice(null);
    try {
      const repo = await resolveActiveRepository();
      if (repo.kind !== "supabase") {
        setBackupNotice("Inicia sesión en Supabase para sincronizar cambios pendientes.");
        return;
      }
      const maybeSync = repo as unknown as {
        flushPending?: () => Promise<{ synced: number; remaining: number }>;
      };
      const res = maybeSync.flushPending
        ? await maybeSync.flushPending()
        : await flushOfflineQueue(repo);
      setBackupNotice(
        res.remaining === 0
          ? `Sincronizados ${res.synced} cambio(s) pendiente(s) con la nube.`
          : `Sincronizados ${res.synced}; aún quedan ${res.remaining} pendientes (revisa tu conexión).`,
      );
    } catch (err) {
      setBackupNotice(
        err instanceof Error ? err.message : "No se pudo sincronizar la cola offline.",
      );
    } finally {
      setExportingKind(null);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setModalOpen(true)}
        title={
          supabaseOn
            ? userEmail
              ? `Conectado como ${userEmail} · Respaldo y sincronización`
              : "Conectar cuenta de Supabase · Respaldo"
            : "Almacenamiento local (IndexedDB) · Exportar copia de seguridad"
        }
        className={cn(
          "w-full flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[12px] transition-colors",
          supabaseOn
            ? "text-label-2 hover:text-label hover:bg-white/[0.05]"
            : "text-label-3 hover:text-label hover:bg-white/[0.05]",
          collapsed && "justify-center px-0",
        )}
      >
        {supabaseOn ? (
          <Cloud className={cn("w-3.5 h-3.5 shrink-0", userEmail ? "text-label-2" : "text-label-3")} />
        ) : (
          <HardDrive className="w-3.5 h-3.5 shrink-0 text-label-3" />
        )}
        {!collapsed && (
          <span className="flex-1 flex items-center justify-between gap-1.5 min-w-0">
            <span className="truncate">
              {supabaseOn ? (userEmail ? userEmail : "Supabase") : "Local · Backup"}
            </span>
            {pendingOfflineCount > 0 && (
              <span
                title={`${pendingOfflineCount} cambio(s) pendiente(s) de sincronizar`}
                className="shrink-0 rounded-full bg-sys-orange/20 text-sys-orange px-1.5 py-0 text-[10px] font-mono tabular-nums"
              >
                {pendingOfflineCount}
              </span>
            )}
          </span>
        )}
      </button>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={supabaseOn ? "Datos, Nube y Backup" : "Datos Locales y Backup"}
        subtitle={
          supabaseOn
            ? userEmail
              ? `Sesión iniciada como ${userEmail}`
              : "Inicia sesión para sincronizar entre portátil y móvil o exporta tus datos locales."
            : "Tus datos viven en IndexedDB en este navegador. Exporta copias periódicas para no perder nada."
        }
      >
        <div className="space-y-5">
          {supabaseOn && (
            <div className="space-y-3">
              {userEmail ? (
                <div className="space-y-3">
                  <div className="rounded-lg bg-surface border border-white/[0.07] p-3.5 text-[13px] text-label-2">
                    Tus asignaturas, apuntes, flashcards, exámenes, anotaciones PDF y finanzas están
                    sincronizados con tu proyecto de Supabase.
                  </div>
                  {pendingOfflineCount > 0 && (
                    <button
                      type="button"
                      disabled={exportingKind !== null}
                      onClick={() => void handleFlushOffline()}
                      className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-sys-orange/15 hover:bg-sys-orange/25 border border-sys-orange/30 disabled:opacity-50 px-4 py-2 text-[12.5px] font-medium text-sys-orange transition-colors"
                    >
                      {exportingKind === "migrate" ? (
                        <LoaderCircle className="w-4 h-4 animate-spin" />
                      ) : (
                        <RefreshCw className="w-4 h-4" />
                      )}
                      <span>
                        Sincronizar {pendingOfflineCount} cambio{pendingOfflineCount === 1 ? "" : "s"}{" "}
                        offline pendiente{pendingOfflineCount === 1 ? "" : "s"}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={exportingKind !== null}
                    onClick={() => void handleMigrateLocalToCloud()}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-surface hover:bg-elevated border border-white/[0.09] disabled:opacity-50 px-4 py-2 text-[12.5px] font-medium text-label transition-colors"
                  >
                    {exportingKind === "migrate" ? (
                      <LoaderCircle className="w-4 h-4 animate-spin text-accent" />
                    ) : (
                      <CloudUpload className="w-4 h-4 text-accent" />
                    )}
                    <span>Subir datos locales (IndexedDB) a la nube</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSignOut}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-sys-red/15 hover:bg-sys-red/25 border border-sys-red/25 px-4 py-2 text-[13px] font-medium text-sys-red transition-colors"
                  >
                    <LogOut className="w-4 h-4" />
                    Cerrar sesión
                  </button>
                </div>
              ) : (
                <form onSubmit={handleSubmit} className="space-y-3.5">
                  <div className="grid grid-cols-2 gap-1 rounded-lg bg-surface p-1 border border-white/[0.07]">
                    <button
                      type="button"
                      onClick={() => {
                        setMode("password");
                        setErrorMsg(null);
                        setStatusMsg(null);
                      }}
                      className={cn(
                        "rounded-md py-1.5 text-[12.5px] font-medium transition-colors",
                        mode === "password"
                          ? "bg-white/[0.1] text-label"
                          : "text-label-3 hover:text-label-2",
                      )}
                    >
                      Contraseña
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMode("magic");
                        setErrorMsg(null);
                        setStatusMsg(null);
                      }}
                      className={cn(
                        "rounded-md py-1.5 text-[12.5px] font-medium transition-colors",
                        mode === "magic"
                          ? "bg-white/[0.1] text-label"
                          : "text-label-3 hover:text-label-2",
                      )}
                    >
                      Enlace mágico
                    </button>
                  </div>

                  <label className="block space-y-1.5">
                    <span className="text-[12px] font-medium text-label-2">Correo electrónico</span>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-label-3 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="email"
                        required
                        value={emailInput}
                        onChange={(e) => setEmailInput(e.target.value)}
                        placeholder="tu@correo.com"
                        className="w-full rounded-lg bg-surface border border-white/[0.09] pl-9 pr-3 py-2 text-[13.5px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent"
                      />
                    </div>
                  </label>

                  {mode === "password" && (
                    <label className="block space-y-1.5">
                      <span className="text-[12px] font-medium text-label-2">Contraseña</span>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-label-3 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="password"
                          required
                          value={passwordInput}
                          onChange={(e) => setPasswordInput(e.target.value)}
                          placeholder="••••••••"
                          className="w-full rounded-lg bg-surface border border-white/[0.09] pl-9 pr-3 py-2 text-[13.5px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent"
                        />
                      </div>
                    </label>
                  )}

                  {errorMsg && <p className="text-[12.5px] text-sys-red">{errorMsg}</p>}
                  {statusMsg && <p className="text-[12.5px] text-accent">{statusMsg}</p>}

                  <button
                    type="submit"
                    disabled={sending}
                    className="w-full rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-50 px-4 py-2 text-[13.5px] font-medium text-white transition-colors"
                  >
                    {sending
                      ? mode === "password"
                        ? "Entrando…"
                        : "Enviando enlace…"
                      : mode === "password"
                        ? "Iniciar sesión"
                        : "Enviar enlace mágico"}
                  </button>
                </form>
              )}
            </div>
          )}

          {/* Copia de seguridad y exportación (siempre disponible) */}
          <div className={cn("space-y-3", supabaseOn && "pt-4 border-t border-white/[0.07]")}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-mono uppercase tracking-[0.1em] text-label-3">
                Copia de seguridad y exportación
              </span>
              {lastBackupAt && (
                <span className="text-[11px] font-mono text-label-3">
                  Último: {formatRelative(lastBackupAt)}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                disabled={exportingKind !== null}
                onClick={() => void handleExportJson()}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-surface hover:bg-elevated border border-white/[0.09] disabled:opacity-50 px-3 py-2.5 text-[12px] font-medium text-label transition-colors"
              >
                {exportingKind === "json" ? (
                  <LoaderCircle className="w-4 h-4 animate-spin text-accent shrink-0" />
                ) : (
                  <Download className="w-4 h-4 text-accent shrink-0" />
                )}
                <span>Exportar (.json)</span>
              </button>

              <button
                type="button"
                disabled={exportingKind !== null}
                onClick={() => importInputRef.current?.click()}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-surface hover:bg-elevated border border-white/[0.09] disabled:opacity-50 px-3 py-2.5 text-[12px] font-medium text-label transition-colors"
              >
                {exportingKind === "import" ? (
                  <LoaderCircle className="w-4 h-4 animate-spin text-sys-green shrink-0" />
                ) : (
                  <Upload className="w-4 h-4 text-sys-green shrink-0" />
                )}
                <span>Restaurar (.json)</span>
              </button>

              <button
                type="button"
                disabled={exportingKind !== null}
                onClick={() => void handleExportMarkdown()}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-surface hover:bg-elevated border border-white/[0.09] disabled:opacity-50 px-3 py-2.5 text-[12px] font-medium text-label transition-colors"
              >
                {exportingKind === "md" ? (
                  <LoaderCircle className="w-4 h-4 animate-spin text-sys-purple shrink-0" />
                ) : (
                  <FileText className="w-4 h-4 text-sys-purple shrink-0" />
                )}
                <span>Apuntes (.md)</span>
              </button>
            </div>

            <input
              ref={importInputRef}
              type="file"
              accept=".json,application/json"
              onChange={(e) => void handleImportJsonFile(e)}
              className="hidden"
            />

            <p className="text-[11px] text-label-3 leading-relaxed">
              El respaldo JSON incluye apuntes, carpetas, flashcards, exámenes, anotaciones PDF,
              economía, memorias, chats y preferencias (los archivos PDF binarios e imágenes viven en
              Storage/IndexedDB y se migran con el botón de la nube).
            </p>

            {backupNotice && (
              <p className="text-[12px] text-label-2 leading-relaxed">{backupNotice}</p>
            )}
          </div>
        </div>
      </Modal>
    </>
  );
}

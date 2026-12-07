"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Cloud, Download, FileText, HardDrive, LoaderCircle, Lock, LogOut, Mail } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import {
  exportFullBackup,
  exportStudyMarkdownBundle,
  getLastBackupAt,
  LAST_BACKUP_EVENT,
  resolveActiveRepository,
} from "@/lib/backup";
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
  const [exportingKind, setExportingKind] = useState<"json" | "md" | null>(null);
  const [backupNotice, setBackupNotice] = useState<string | null>(null);

  const lastBackupAt = useSyncExternalStore(subscribeBackup, getLastBackupAt, () => null);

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
          <span className="truncate">
            {supabaseOn ? (userEmail ? userEmail : "Supabase") : "Local · Backup"}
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
                    Tus asignaturas, apuntes, flashcards, exámenes y finanzas están sincronizados con
                    tu proyecto de Supabase.
                  </div>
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

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                disabled={exportingKind !== null}
                onClick={() => void handleExportJson()}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-surface hover:bg-elevated border border-white/[0.09] disabled:opacity-50 px-3.5 py-2.5 text-[12.5px] font-medium text-label transition-colors"
              >
                {exportingKind === "json" ? (
                  <LoaderCircle className="w-4 h-4 animate-spin text-accent" />
                ) : (
                  <Download className="w-4 h-4 text-accent" />
                )}
                <span>Exportar backup (.json)</span>
              </button>

              <button
                type="button"
                disabled={exportingKind !== null}
                onClick={() => void handleExportMarkdown()}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-surface hover:bg-elevated border border-white/[0.09] disabled:opacity-50 px-3.5 py-2.5 text-[12.5px] font-medium text-label transition-colors"
              >
                {exportingKind === "md" ? (
                  <LoaderCircle className="w-4 h-4 animate-spin text-sys-purple" />
                ) : (
                  <FileText className="w-4 h-4 text-sys-purple" />
                )}
                <span>Apuntes en Markdown</span>
              </button>
            </div>

            {backupNotice && (
              <p className="text-[12px] text-label-2 leading-relaxed">{backupNotice}</p>
            )}
          </div>
        </div>
      </Modal>
    </>
  );
}

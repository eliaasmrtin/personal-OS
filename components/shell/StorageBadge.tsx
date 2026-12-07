cat << 'EOF' > components/shell/StorageBadge.tsx
"use client";

import { useEffect, useState } from "react";
import { Cloud, HardDrive, Lock, LogOut, Mail } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { isSupabaseConfigured } from "@/lib/storage";
import { getSupabase } from "@/lib/supabase-client";
import { cn } from "@/lib/utils";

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

  if (!supabaseOn) {
    return (
      <div
        title="Almacenamiento local (IndexedDB). Configura NEXT_PUBLIC_SUPABASE_URL y NEXT_PUBLIC_SUPABASE_ANON_KEY en .env.local para sincronizar en Supabase."
        className={cn(
          "flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[12px] text-label-3 select-none",
          collapsed && "justify-center px-0",
        )}
      >
        <HardDrive className="w-3.5 h-3.5 shrink-0 text-label-3" />
        {!collapsed && <span className="truncate">Almacenamiento local</span>}
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setModalOpen(true)}
        title={userEmail ? `Conectado como ${userEmail}` : "Conectar cuenta de Supabase"}
        className={cn(
          "w-full flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[12px] text-label-2 hover:text-label hover:bg-white/[0.05] transition-colors",
          collapsed && "justify-center px-0",
        )}
      >
        <Cloud className={cn("w-3.5 h-3.5 shrink-0", userEmail ? "text-label-2" : "text-label-3")} />
        {!collapsed && (
          <span className="truncate">{userEmail ? userEmail : "Supabase"}</span>
        )}
      </button>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Sincronización Supabase"
        subtitle={
          userEmail
            ? `Sesión iniciada como ${userEmail}`
            : "Inicia sesión para guardar y sincronizar tus datos entre portátil y móvil."
        }
      >
        {userEmail ? (
          <div className="space-y-4">
            <div className="rounded-lg bg-surface border border-white/[0.07] p-3.5 text-[13px] text-label-2">
              Tus asignaturas, apuntes y PDFs están sincronizados con tu proyecto de Supabase.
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
                onClick={() => { setMode("password"); setErrorMsg(null); setStatusMsg(null); }}
                className={cn(
                  "rounded-md py-1.5 text-[12.5px] font-medium transition-colors",
                  mode === "password" ? "bg-white/[0.1] text-label" : "text-label-3 hover:text-label-2",
                )}
              >
                Contraseña
              </button>
              <button
                type="button"
                onClick={() => { setMode("magic"); setErrorMsg(null); setStatusMsg(null); }}
                className={cn(
                  "rounded-md py-1.5 text-[12.5px] font-medium transition-colors",
                  mode === "magic" ? "bg-white/[0.1] text-label" : "text-label-3 hover:text-label-2",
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
      </Modal>
    </>
  );
}
EOF

npm run build && git add components/shell/StorageBadge.tsx && git commit -m "Auth Supabase: login con email y contraseña sin limite de correos" && git push

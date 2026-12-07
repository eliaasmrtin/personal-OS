"use client";

import { useState } from "react";
import { LoaderCircle, Lock } from "lucide-react";
import { sanitizeNextPath } from "@/lib/access-gate";

export default function LoginPage() {
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!password || submitting) return;

    setSubmitting(true);
    setError(null);

    try {
      const res = await fetch("/api/access/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });

      if (res.status === 503) {
        setError("Configura APP_ACCESS_PASSWORD en .env.local y reinicia el servidor.");
        return;
      }

      if (!res.ok) {
        const json = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(json?.error || "Contraseña incorrecta.");
        return;
      }

      const params = new URLSearchParams(window.location.search);
      const nextPath = sanitizeNextPath(params.get("next"));
      window.location.replace(nextPath);
    } catch {
      setError("No se pudo conectar con el servidor.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex-1 flex items-center justify-center p-6 bg-base">
      <div className="w-full max-w-sm rounded-xl bg-surface border border-white/[0.08] p-6 sm:p-7 space-y-5 shadow-2xl shadow-black/60 animate-scale-in">
        <div className="space-y-2 text-center">
          <div className="w-11 h-11 rounded-xl bg-elevated border border-white/[0.08] text-accent flex items-center justify-center mx-auto">
            <Lock className="w-5 h-5" />
          </div>
          <h1 className="font-display text-[20px] font-semibold tracking-tight text-label">
            Personal OS
          </h1>
          <p className="text-[13px] text-label-2">Introduce tu contraseña de acceso</p>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
          <label className="block space-y-1.5">
            <span className="sr-only">Contraseña</span>
            <input
              type="password"
              autoFocus
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Contraseña"
              className="w-full rounded-lg bg-canvas border border-white/[0.09] px-3.5 py-2.5 text-[14px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent transition-colors"
            />
          </label>

          {error && (
            <div className="rounded-lg bg-sys-red/10 border border-sys-red/25 px-3 py-2 text-[12.5px] text-sys-red leading-snug">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={!password || submitting}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-45 px-4 py-2.5 text-[13.5px] font-medium text-white transition-colors"
          >
            {submitting && <LoaderCircle className="w-4 h-4 animate-spin" />}
            <span>{submitting ? "Verificando…" : "Entrar"}</span>
          </button>
        </form>
      </div>
    </div>
  );
}

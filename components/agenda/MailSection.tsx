"use client";

import { useMemo, useState } from "react";
import {
  Archive,
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  LoaderCircle,
  Mail,
  MailOpen,
  PenSquare,
  Search,
  Send,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { MarkdownRenderer } from "@/components/markdown/MarkdownRenderer";
import { Modal } from "@/components/ui/Modal";
import { consumeAIStream, getAIRequestContext } from "@/lib/ai-client";
import { getStoredAIPreferences } from "@/lib/ai-preferences";
import type { EmailMessageItem, MailFilter, SendEmailInput } from "@/lib/types";
import { cn, formatRelative, getClientTimeZone, sanitizeExternalUrl } from "@/lib/utils";

interface MailSectionProps {
  emails: EmailMessageItem[];
  loading: boolean;
  filter: MailFilter;
  onChangeFilter: (f: MailFilter) => void;
  searchQuery: string;
  onChangeSearch: (q: string) => void;
  selectedEmailId: string | null;
  onSelectEmail: (email: EmailMessageItem | null) => void;
  onAction: (
    id: string,
    action: "mark_read" | "mark_unread" | "archive" | "trash",
  ) => Promise<void>;
  onSendEmail: (input: SendEmailInput) => Promise<void>;
}

const URL_REGEX = /(https?:\/\/[^\s<>()]+[^\s<>().,;:!?"'])/g;

function CleanEmailBody({ text }: { text: string }) {
  const lines = text.split("\n");
  return (
    <div className="space-y-2 text-[13.5px] text-label/90 leading-relaxed whitespace-pre-wrap break-words">
      {lines.map((line, i) => {
        if (!line.trim()) return <div key={i} className="h-2" />;
        const parts = line.split(URL_REGEX);
        return (
          <p key={i}>
            {parts.map((part, j) =>
              part.startsWith("http://") || part.startsWith("https://") ? (
                <a
                  key={j}
                  href={part}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-accent hover:underline break-all"
                >
                  {part}
                </a>
              ) : (
                <span key={j}>{part}</span>
              ),
            )}
          </p>
        );
      })}
    </div>
  );
}

export function MailSection({
  emails,
  loading,
  filter,
  onChangeFilter,
  searchQuery,
  onChangeSearch,
  selectedEmailId,
  onSelectEmail,
  onAction,
  onSendEmail,
}: MailSectionProps) {
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [summaryText, setSummaryText] = useState("");
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  const [draftForId, setDraftForId] = useState<string | null>(null);
  const [replyInstruction, setReplyInstruction] = useState("");
  const [draftText, setDraftText] = useState("");
  const [draftLoading, setDraftLoading] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [copiedDraft, setCopiedDraft] = useState(false);
  const [sendingDraft, setSendingDraft] = useState(false);

  const [composeOpen, setComposeOpen] = useState(false);
  const [composeTo, setComposeTo] = useState("");
  const [composeSubject, setComposeSubject] = useState("");
  const [composeBody, setComposeBody] = useState("");
  const [composeHint, setComposeHint] = useState("");
  const [composeDrafting, setComposeDrafting] = useState(false);
  const [composeSending, setComposeSending] = useState(false);
  const [composeError, setComposeError] = useState<string | null>(null);

  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [confirmTrashId, setConfirmTrashId] = useState<string | null>(null);

  const selectedEmail = useMemo(
    () => emails.find((e) => e.id === selectedEmailId) ?? emails[0] ?? null,
    [emails, selectedEmailId],
  );

  async function handleExecutiveSummary() {
    if (emails.length === 0 || summaryLoading) return;
    setSummaryOpen(true);
    setSummaryText("");
    setSummaryError(null);
    setSummaryLoading(true);

    try {
      const { headers, memories } = await getAIRequestContext();
      const prefs = getStoredAIPreferences();
      const res = await fetch("/api/ai/workspace", {
        method: "POST",
        headers,
        body: JSON.stringify({
          mode: "inbox_summary",
          emails: emails.slice(0, 20),
          timeZone: getClientTimeZone(),
          modelId: prefs.modelId || undefined,
          thinkingLevel: prefs.thinkingLevel,
          memories,
        }),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(j?.error || `Error ${res.status}`);
      }
      let errMsg: string | null = null;
      await consumeAIStream(res, {
        onText: (full) => setSummaryText(full),
        onError: (msg) => {
          errMsg = msg;
        },
      });
      if (errMsg) throw new Error(errMsg);
    } catch (err) {
      setSummaryError(err instanceof Error ? err.message : "No se pudo resumir la bandeja.");
    } finally {
      setSummaryLoading(false);
    }
  }

  async function handleGenerateDraft(email: EmailMessageItem) {
    if (draftLoading) return;
    setDraftForId(email.id);
    setDraftText("");
    setDraftError(null);
    setDraftLoading(true);

    try {
      const { headers, memories } = await getAIRequestContext();
      const prefs = getStoredAIPreferences();
      const res = await fetch("/api/ai/workspace", {
        method: "POST",
        headers,
        body: JSON.stringify({
          mode: "draft_reply",
          focusedEmail: email,
          replyInstruction: replyInstruction.trim() || undefined,
          timeZone: getClientTimeZone(),
          modelId: prefs.modelId || undefined,
          thinkingLevel: prefs.thinkingLevel,
          memories,
        }),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(j?.error || `Error ${res.status}`);
      }
      let errMsg: string | null = null;
      await consumeAIStream(res, {
        onText: (full) => setDraftText(full),
        onError: (msg) => {
          errMsg = msg;
        },
      });
      if (errMsg) throw new Error(errMsg);
    } catch (err) {
      setDraftError(err instanceof Error ? err.message : "No se pudo redactar el borrador.");
    } finally {
      setDraftLoading(false);
    }
  }

  async function handleSendDraftReply(email: EmailMessageItem) {
    if (!draftText.trim() || sendingDraft) return;
    setSendingDraft(true);
    setDraftError(null);
    try {
      const subject = /^re:/i.test(email.subject) ? email.subject : `Re: ${email.subject}`;
      await onSendEmail({
        to: email.fromEmail,
        subject,
        body: draftText.trim(),
        threadId: email.threadId,
      });
      setDraftForId(null);
      setDraftText("");
      setReplyInstruction("");
    } catch (err) {
      setDraftError(err instanceof Error ? err.message : "No se pudo enviar la respuesta.");
    } finally {
      setSendingDraft(false);
    }
  }

  async function handleComposeAiDraft() {
    if (!composeHint.trim() || composeDrafting) return;
    setComposeDrafting(true);
    setComposeError(null);
    setComposeBody("");

    try {
      const { headers, memories } = await getAIRequestContext();
      const prefs = getStoredAIPreferences();
      const res = await fetch("/api/ai/workspace", {
        method: "POST",
        headers,
        body: JSON.stringify({
          mode: "draft_reply",
          focusedEmail: {
            id: "compose",
            threadId: "",
            fromName: composeTo.trim() || "Destinatario",
            fromEmail: composeTo.trim(),
            to: "",
            subject: composeSubject.trim() || "Nuevo correo",
            snippet: "",
            bodyText: `Correo nuevo redactado desde cero. Destinatario: ${composeTo.trim() || "(por indicar)"}. Asunto: ${composeSubject.trim() || "(por indicar)"}.`,
            date: new Date().toISOString(),
            unread: false,
            important: false,
            starred: false,
            labels: [],
            gmailUrl: "",
          },
          replyInstruction: `Redacta un correo nuevo siguiendo exactamente esta indicación: ${composeHint.trim()}`,
          timeZone: getClientTimeZone(),
          modelId: prefs.modelId || undefined,
          thinkingLevel: prefs.thinkingLevel,
          memories,
        }),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(j?.error || `Error ${res.status}`);
      }
      let errMsg: string | null = null;
      await consumeAIStream(res, {
        onText: (full) => setComposeBody(full),
        onError: (msg) => {
          errMsg = msg;
        },
      });
      if (errMsg) throw new Error(errMsg);
    } catch (err) {
      setComposeError(err instanceof Error ? err.message : "No se pudo redactar con IA.");
    } finally {
      setComposeDrafting(false);
    }
  }

  async function handleComposeSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!composeTo.trim() || !composeBody.trim() || composeSending) return;
    setComposeSending(true);
    setComposeError(null);
    try {
      await onSendEmail({
        to: composeTo.trim(),
        subject: composeSubject.trim() || "(Sin asunto)",
        body: composeBody.trim(),
      });
      setComposeOpen(false);
      setComposeTo("");
      setComposeSubject("");
      setComposeBody("");
      setComposeHint("");
    } catch (err) {
      setComposeError(err instanceof Error ? err.message : "No se pudo enviar el correo.");
    } finally {
      setComposeSending(false);
    }
  }

  function handleCopyDraft() {
    if (!draftText.trim()) return;
    navigator.clipboard?.writeText(draftText);
    setCopiedDraft(true);
    setTimeout(() => setCopiedDraft(false), 1600);
  }

  async function runMailAction(
    id: string,
    action: "mark_read" | "mark_unread" | "archive" | "trash",
  ) {
    setBusyActionId(id);
    try {
      await onAction(id, action);
      setConfirmTrashId(null);
      if (action === "archive" || action === "trash") setMobileDetailOpen(false);
    } finally {
      setBusyActionId(null);
    }
  }

  return (
    <div className="space-y-4">
      {/* Barra superior: filtros + búsqueda + nuevo correo + botón estrella IA */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-lg bg-surface p-0.5 border border-white/[0.08]">
            {(
              [
                { id: "priority", label: "Prioritarios" },
                { id: "unread", label: "Sin leer" },
                { id: "all", label: "Todos" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChangeFilter(opt.id)}
                className={cn(
                  "rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors",
                  filter === opt.id
                    ? "bg-elevated-2 text-label"
                    : "text-label-2 hover:text-label",
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-label-3 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onChangeSearch(e.target.value)}
              placeholder="Buscar remitente o asunto…"
              className="w-48 sm:w-56 rounded-lg bg-surface border border-white/[0.08] pl-8 pr-3 py-1.5 text-[12.5px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setComposeError(null);
              setComposeOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-surface hover:bg-elevated border border-white/[0.08] px-3 py-1.5 text-[12.5px] font-medium text-label transition-colors"
          >
            <PenSquare className="w-3.5 h-3.5 text-label-2" />
            <span>Nuevo correo</span>
          </button>

          <button
            type="button"
            disabled={emails.length === 0 || summaryLoading}
            onClick={() => void handleExecutiveSummary()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-45 px-3.5 py-1.5 text-[12.5px] font-medium text-white transition-colors"
          >
            {summaryLoading ? (
              <LoaderCircle className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            <span>Resumen ejecutivo de mi bandeja (IA)</span>
          </button>
        </div>
      </div>

      {/* Tarjeta de Resumen Ejecutivo IA */}
      {summaryOpen && (
        <section className="rounded-xl bg-surface border border-accent/30 p-4 sm:p-5 space-y-3 animate-fade-in">
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-[0.1em] text-accent">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Resumen ejecutivo · 30 segundos</span>
            </div>
            <div className="flex items-center gap-2">
              {!summaryLoading && (
                <button
                  type="button"
                  onClick={() => void handleExecutiveSummary()}
                  className="text-[11.5px] text-label-3 hover:text-label"
                >
                  Actualizar
                </button>
              )}
              <button
                type="button"
                onClick={() => setSummaryOpen(false)}
                aria-label="Cerrar resumen"
                className="rounded p-1 text-label-3 hover:text-label hover:bg-white/[0.06]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {summaryError ? (
            <p className="text-[13px] text-sys-red">{summaryError}</p>
          ) : summaryText ? (
            <MarkdownRenderer content={summaryText} compact />
          ) : (
            <div className="flex items-center gap-2 text-[13px] text-label-2">
              <LoaderCircle className="w-4 h-4 animate-spin text-accent" />
              <span>Clasificando los últimos {Math.min(emails.length, 20)} correos…</span>
            </div>
          )}
        </section>
      )}

      {/* Maestro-Detalle de Correos */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Lista izquierda */}
        <div
          className={cn(
            "lg:col-span-5 rounded-xl bg-surface border border-white/[0.07] divide-y divide-white/[0.06] overflow-hidden",
            mobileDetailOpen && "hidden lg:block",
          )}
        >
          {loading && emails.length === 0 ? (
            <div className="p-8 text-center text-[13px] text-label-3">
              Cargando correos…
            </div>
          ) : emails.length === 0 ? (
            <div className="p-8 text-center text-[13px] text-label-3">
              No hay correos que coincidan con este filtro.
            </div>
          ) : (
            emails.map((mail) => {
              const active = selectedEmail?.id === mail.id;
              return (
                <button
                  key={mail.id}
                  type="button"
                  onClick={() => {
                    onSelectEmail(mail);
                    setConfirmTrashId(null);
                    setMobileDetailOpen(true);
                  }}
                  className={cn(
                    "w-full text-left px-4 py-3 transition-colors space-y-1",
                    active ? "bg-elevated" : "hover:bg-white/[0.03]",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={cn(
                          "w-2 h-2 rounded-full shrink-0",
                          mail.unread ? "bg-accent" : "bg-transparent",
                        )}
                      />
                      <span
                        className={cn(
                          "text-[13px] truncate",
                          mail.unread ? "font-semibold text-label" : "font-medium text-label-2",
                        )}
                      >
                        {mail.fromName}
                      </span>
                    </div>
                    <span className="text-[11px] font-mono text-label-3 shrink-0">
                      {formatRelative(mail.date)}
                    </span>
                  </div>

                  <div
                    className={cn(
                      "text-[13px] truncate pl-4",
                      mail.unread ? "font-medium text-label" : "text-label-2",
                    )}
                  >
                    {mail.subject}
                  </div>
                  <p className="text-[12px] text-label-3 line-clamp-1 pl-4">{mail.snippet}</p>
                </button>
              );
            })
          )}
        </div>

        {/* Lector limpio derecha */}
        <div
          className={cn(
            "lg:col-span-7 rounded-xl bg-surface border border-white/[0.07] p-4 sm:p-5 space-y-4 min-h-[360px]",
            !mobileDetailOpen && "hidden lg:block",
          )}
        >
          {!selectedEmail ? (
            <div className="h-full flex items-center justify-center py-16 text-[13px] text-label-3">
              Selecciona un correo para leerlo sin distracciones.
            </div>
          ) : (
            <>
              <div className="lg:hidden pb-2 border-b border-white/[0.06]">
                <button
                  type="button"
                  onClick={() => setMobileDetailOpen(false)}
                  className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-accent"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Volver a la bandeja</span>
                </button>
              </div>

              <header className="space-y-2 pb-3 border-b border-white/[0.06]">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h3 className="text-[16px] font-semibold tracking-tight text-label leading-snug">
                    {selectedEmail.subject}
                  </h3>
                  <span className="text-[11px] font-mono text-label-3 shrink-0">
                    {new Date(selectedEmail.date).toLocaleString("es-ES", {
                      day: "numeric",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </div>

                <div className="text-[12.5px] text-label-2">
                  <span className="font-medium text-label">{selectedEmail.fromName}</span>{" "}
                  <span className="font-mono text-[11.5px] text-label-3">
                    &lt;{selectedEmail.fromEmail}&gt;
                  </span>
                </div>

                {/* Acciones rápidas */}
                <div className="pt-2 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busyActionId === selectedEmail.id}
                    onClick={() =>
                      void runMailAction(
                        selectedEmail.id,
                        selectedEmail.unread ? "mark_read" : "mark_unread",
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-elevated hover:bg-elevated-2 border border-white/[0.08] px-2.5 py-1.5 text-[12px] font-medium text-label-2 hover:text-label transition-colors disabled:opacity-50"
                  >
                    {selectedEmail.unread ? (
                      <>
                        <MailOpen className="w-3.5 h-3.5" />
                        <span>Marcar leído</span>
                      </>
                    ) : (
                      <>
                        <Mail className="w-3.5 h-3.5" />
                        <span>Marcar no leído</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={busyActionId === selectedEmail.id}
                    onClick={() => void runMailAction(selectedEmail.id, "archive")}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-elevated hover:bg-elevated-2 border border-white/[0.08] px-2.5 py-1.5 text-[12px] font-medium text-label-2 hover:text-label transition-colors disabled:opacity-50"
                  >
                    <Archive className="w-3.5 h-3.5" />
                    <span>Archivar</span>
                  </button>

                  {confirmTrashId === selectedEmail.id ? (
                    <div className="inline-flex items-center gap-1.5 rounded-lg bg-sys-red/10 border border-sys-red/30 px-2 py-1">
                      <span className="text-[11.5px] text-sys-red">¿Eliminar?</span>
                      <button
                        type="button"
                        disabled={busyActionId === selectedEmail.id}
                        onClick={() => void runMailAction(selectedEmail.id, "trash")}
                        className="rounded bg-sys-red px-2 py-0.5 text-[11px] font-medium text-white hover:opacity-90 disabled:opacity-50"
                      >
                        {busyActionId === selectedEmail.id ? "…" : "Sí"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmTrashId(null)}
                        className="rounded px-1.5 py-0.5 text-[11px] text-label-3 hover:text-label"
                      >
                        No
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={busyActionId === selectedEmail.id}
                      onClick={() => setConfirmTrashId(selectedEmail.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-elevated hover:bg-sys-red/15 border border-white/[0.08] hover:border-sys-red/30 px-2.5 py-1.5 text-[12px] font-medium text-label-2 hover:text-sys-red transition-colors disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Eliminar</span>
                    </button>
                  )}

                  {(() => {
                    const safeGmailUrl = sanitizeExternalUrl(selectedEmail.gmailUrl);
                    return safeGmailUrl ? (
                      <a
                        href={safeGmailUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg bg-elevated hover:bg-elevated-2 border border-white/[0.08] px-2.5 py-1.5 text-[12px] font-medium text-label-2 hover:text-label transition-colors"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Abrir en Gmail</span>
                      </a>
                    ) : null;
                  })()}

                  <button
                    type="button"
                    onClick={() => void handleGenerateDraft(selectedEmail)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-accent/15 hover:bg-accent/25 border border-accent/30 px-2.5 py-1.5 text-[12px] font-medium text-accent transition-colors"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Redactar respuesta con IA</span>
                  </button>
                </div>
              </header>

              {/* Cuerpo limpio */}
              <div className="max-h-[420px] overflow-y-auto pr-1">
                <CleanEmailBody text={selectedEmail.bodyText || selectedEmail.snippet} />
              </div>

              {/* Borrador de respuesta IA */}
              {draftForId === selectedEmail.id && (
                <div className="rounded-xl bg-canvas border border-white/[0.08] p-3.5 space-y-2.5 animate-fade-in">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-[0.1em] text-accent">
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Borrador de respuesta</span>
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      {draftText && (
                        <>
                          <button
                            type="button"
                            onClick={handleCopyDraft}
                            className="inline-flex items-center gap-1 rounded-md bg-elevated hover:bg-elevated-2 border border-white/[0.08] px-2.5 py-1 text-[11.5px] font-medium text-label transition-colors"
                          >
                            {copiedDraft ? (
                              <Check className="w-3 h-3 text-sys-green" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            <span>{copiedDraft ? "Copiado" : "Copiar"}</span>
                          </button>
                          <button
                            type="button"
                            disabled={sendingDraft || draftLoading}
                            onClick={() => void handleSendDraftReply(selectedEmail)}
                            className="inline-flex items-center gap-1 rounded-md bg-accent hover:bg-accent-hover disabled:opacity-45 px-2.5 py-1 text-[11.5px] font-medium text-white transition-colors"
                          >
                            {sendingDraft ? (
                              <LoaderCircle className="w-3 h-3 animate-spin" />
                            ) : (
                              <Send className="w-3 h-3" />
                            )}
                            <span>{sendingDraft ? "Enviando…" : "Enviar por Gmail"}</span>
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => setDraftForId(null)}
                        className="rounded p-1 text-label-3 hover:text-label"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={replyInstruction}
                      onChange={(e) => setReplyInstruction(e.target.value)}
                      placeholder="Indicación opcional (ej. confirma que lo envío hoy a las 18:00)…"
                      className="flex-1 rounded-lg bg-surface border border-white/[0.08] px-2.5 py-1.5 text-[12px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent"
                    />
                    <button
                      type="button"
                      disabled={draftLoading}
                      onClick={() => void handleGenerateDraft(selectedEmail)}
                      className="rounded-lg bg-elevated hover:bg-elevated-2 border border-white/[0.08] px-2.5 py-1.5 text-[12px] font-medium text-label-2 hover:text-label disabled:opacity-50"
                    >
                      {draftLoading ? "Generando…" : "Regenerar"}
                    </button>
                  </div>

                  {draftError ? (
                    <p className="text-[12.5px] text-sys-red">{draftError}</p>
                  ) : (
                    <textarea
                      rows={5}
                      value={draftText}
                      onChange={(e) => setDraftText(e.target.value)}
                      placeholder={draftLoading ? "Redactando borrador…" : ""}
                      className="w-full rounded-lg bg-surface border border-white/[0.07] px-3 py-2 text-[13px] text-label leading-relaxed focus:outline-none focus:border-accent resize-y"
                    />
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Modal "+ Nuevo correo" */}
      <Modal
        open={composeOpen}
        onClose={() => setComposeOpen(false)}
        title="Nuevo correo"
        subtitle="Redacta manualmente o pídele a la IA un borrador antes de enviarlo por Gmail."
      >
        <form onSubmit={(e) => void handleComposeSubmit(e)} className="space-y-3.5">
          <label className="block space-y-1">
            <span className="text-[12px] font-medium text-label-2">Para</span>
            <input
              type="email"
              required
              value={composeTo}
              onChange={(e) => setComposeTo(e.target.value)}
              placeholder="destinatario@correo.com"
              className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-2 text-[13px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[12px] font-medium text-label-2">Asunto</span>
            <input
              type="text"
              value={composeSubject}
              onChange={(e) => setComposeSubject(e.target.value)}
              placeholder="Asunto del mensaje"
              className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-2 text-[13px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent"
            />
          </label>

          <div className="rounded-lg bg-surface border border-white/[0.07] p-2.5 space-y-2">
            <span className="text-[11px] font-mono uppercase tracking-[0.08em] text-label-3 flex items-center gap-1.5">
              <Sparkles className="w-3 h-3 text-accent" />
              <span>Ayuda de redacción IA (opcional)</span>
            </span>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={composeHint}
                onChange={(e) => setComposeHint(e.target.value)}
                placeholder="Ej. Pide tutoría al profesor el jueves por la mañana…"
                className="flex-1 rounded-md bg-canvas border border-white/[0.08] px-2.5 py-1.5 text-[12px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent"
              />
              <button
                type="button"
                disabled={!composeHint.trim() || composeDrafting}
                onClick={() => void handleComposeAiDraft()}
                className="rounded-md bg-elevated hover:bg-elevated-2 border border-white/[0.08] px-2.5 py-1.5 text-[12px] font-medium text-label disabled:opacity-45 shrink-0"
              >
                {composeDrafting ? "Redactando…" : "Redactar"}
              </button>
            </div>
          </div>

          <label className="block space-y-1">
            <span className="text-[12px] font-medium text-label-2">Mensaje</span>
            <textarea
              rows={6}
              required
              value={composeBody}
              onChange={(e) => setComposeBody(e.target.value)}
              placeholder="Escribe aquí tu correo…"
              className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-2 text-[13px] text-label leading-relaxed placeholder:text-label-3 focus:outline-none focus:border-accent resize-y"
            />
          </label>

          {composeError && (
            <div className="rounded-lg bg-sys-red/10 border border-sys-red/25 px-3 py-2 text-[12px] text-sys-red">
              {composeError}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setComposeOpen(false)}
              className="rounded-lg bg-surface hover:bg-elevated border border-white/[0.08] px-3.5 py-2 text-[13px] font-medium text-label-2 hover:text-label transition-colors"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={!composeTo.trim() || !composeBody.trim() || composeSending}
              className="inline-flex items-center gap-1.5 rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-45 px-4 py-2 text-[13px] font-medium text-white transition-colors"
            >
              {composeSending ? (
                <LoaderCircle className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span>{composeSending ? "Enviando…" : "Enviar correo"}</span>
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Bell,
  BellOff,
  BellRing,
  Check,
  Clock,
  Info,
  LoaderCircle,
  Monitor,
  Plus,
  Send,
  Smartphone,
  Tablet,
  Trash2,
  X,
} from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import {
  buildFlashcardNotificationPayload,
  DEFAULT_NOTIFICATION_PREFERENCES,
  isValidTimeZone,
  normalizeNotificationPreferences,
  type DevicePlatform,
  type NotificationPreferences,
  type PushSubscriptionSummary,
} from "@/lib/notification-schedule";
import {
  detectDeviceInfo,
  getCurrentPushSubscription,
  getSupabaseAccessToken,
  loadLocalNotificationPreferences,
  saveLocalNotificationPreferences,
  showLocalServiceWorkerNotification,
  subscribeDeviceToPush,
  unsubscribeDeviceFromPush,
  type DetectedDeviceInfo,
} from "@/lib/push-client";
import { cn, formatRelative } from "@/lib/utils";

interface FlashcardRemindersModalProps {
  open: boolean;
  onClose: () => void;
  dueCount: number;
  currentStreak: number;
  todayReviews: number;
  onStatusChange?: (active: boolean) => void;
}

const WEEK_DAYS: { value: number; short: string; label: string }[] = [
  { value: 1, short: "L", label: "Lunes" },
  { value: 2, short: "M", label: "Martes" },
  { value: 3, short: "X", label: "Miércoles" },
  { value: 4, short: "J", label: "Jueves" },
  { value: 5, short: "V", label: "Viernes" },
  { value: 6, short: "S", label: "Sábado" },
  { value: 0, short: "D", label: "Domingo" },
];

function PlatformIcon({ platform, className }: { platform: DevicePlatform; className?: string }) {
  if (platform === "mobile") return <Smartphone className={className} />;
  if (platform === "tablet") return <Tablet className={className} />;
  return <Monitor className={className} />;
}

export function FlashcardRemindersModal({
  open,
  onClose,
  dueCount,
  currentStreak,
  todayReviews,
  onStatusChange,
}: FlashcardRemindersModalProps) {
  const [device, setDevice] = useState<DetectedDeviceInfo>(() => detectDeviceInfo());
  const [permission, setPermission] = useState<NotificationPermission>(() =>
    typeof window !== "undefined" && "Notification" in window ? Notification.permission : "default",
  );
  const [hasSyncedState, setHasSyncedState] = useState(false);
  const [vapidConfigured, setVapidConfigured] = useState(false);
  const [vapidPublicKey, setVapidPublicKey] = useState<string | null>(null);
  const [currentEndpoint, setCurrentEndpoint] = useState<string | null>(null);
  const [hasSupabaseSession, setHasSupabaseSession] = useState(false);

  const [prefs, setPrefs] = useState<NotificationPreferences>(() =>
    loadLocalNotificationPreferences(),
  );
  const [newTime, setNewTime] = useState("18:00");
  const [subscriptions, setSubscriptions] = useState<PushSubscriptionSummary[]>([]);

  const [loading, setLoading] = useState(false);
  const [subscribing, setSubscribing] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [testing, setTesting] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const refreshState = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    const info = detectDeviceInfo();
    setDevice(info);
    if (typeof window !== "undefined" && "Notification" in window) {
      setPermission(Notification.permission);
    }

    try {
      const [vapidRes, currentSub, token] = await Promise.all([
        fetch("/api/notifications/vapid-key")
          .then((r) => (r.ok ? r.json() : { configured: false, publicKey: null }))
          .catch(() => ({ configured: false, publicKey: null })),
        getCurrentPushSubscription(),
        getSupabaseAccessToken(),
      ]);

      setVapidConfigured(Boolean(vapidRes?.configured && vapidRes?.publicKey));
      setVapidPublicKey(typeof vapidRes?.publicKey === "string" ? vapidRes.publicKey : null);
      setCurrentEndpoint(currentSub?.endpoint ?? null);
      setHasSupabaseSession(Boolean(token));

      const localPrefs = loadLocalNotificationPreferences();

      if (token) {
        const headers = { Authorization: `Bearer ${token}` };
        const [prefsRes, subsRes] = await Promise.all([
          fetch("/api/notifications/preferences", { headers }),
          fetch("/api/notifications/subscriptions", { headers }),
        ]);

        if (prefsRes.ok) {
          const data = (await prefsRes.json()) as { preferences?: NotificationPreferences };
          if (data.preferences) {
            const normalized = normalizeNotificationPreferences(data.preferences);
            setPrefs(normalized);
            saveLocalNotificationPreferences(normalized);
          }
        } else {
          setPrefs(localPrefs);
        }

        if (subsRes.ok) {
          const data = (await subsRes.json()) as { subscriptions?: PushSubscriptionSummary[] };
          let syncedSubs = Array.isArray(data.subscriptions) ? data.subscriptions : [];
          const hasCurrentPermission =
            typeof window !== "undefined" &&
            "Notification" in window &&
            Notification.permission === "granted";

          if (
            currentSub &&
            hasCurrentPermission &&
            !syncedSubs.some((item) => item.endpoint === currentSub.endpoint)
          ) {
            const syncRes = await fetch("/api/notifications/subscriptions", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                subscription: currentSub.toJSON(),
                deviceLabel: info.label,
                platform: info.platform,
              }),
            }).catch(() => null);

            if (syncRes?.ok) {
              const syncData = (await syncRes.json().catch(() => ({}))) as {
                subscription?: PushSubscriptionSummary;
              };
              if (syncData.subscription) {
                syncedSubs = [
                  syncData.subscription,
                  ...syncedSubs.filter(
                    (item) => item.endpoint !== syncData.subscription!.endpoint,
                  ),
                ];
              }
            }
          }

          setSubscriptions(syncedSubs);
        }
      } else {
        setPrefs(localPrefs);
        setSubscriptions([]);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "No se pudo cargar la configuración de avisos.",
      );
    } finally {
      setLoading(false);
      setHasSyncedState(true);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setNoticeMsg(null);
      void refreshState();
    });
    return () => {
      cancelled = true;
    };
  }, [open, refreshState]);

  useEffect(() => {
    if (!hasSyncedState) return;
    const isDeviceActive =
      permission === "granted" && (Boolean(currentEndpoint) || !vapidConfigured);
    onStatusChange?.(prefs.enabled && isDeviceActive);
  }, [
    hasSyncedState,
    permission,
    currentEndpoint,
    vapidConfigured,
    prefs.enabled,
    onStatusChange,
  ]);

  async function handleEnableDevice() {
    setSubscribing(true);
    setErrorMsg(null);
    setNoticeMsg(null);

    try {
      const token = await getSupabaseAccessToken();

      if (vapidConfigured && vapidPublicKey && device.supportsPush) {
        const sub = await subscribeDeviceToPush(vapidPublicKey);
        const subJson = sub.toJSON();
        setCurrentEndpoint(sub.endpoint);
        setPermission("granted");
        setHasSyncedState(true);

        if (token) {
          const res = await fetch("/api/notifications/subscriptions", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              subscription: subJson,
              deviceLabel: device.label,
              platform: device.platform,
            }),
          });
          if (!res.ok) {
            const data = (await res.json().catch(() => ({}))) as { error?: string };
            throw new Error(data.error || "No se pudo guardar la suscripción en la nube.");
          }
          const data = (await res.json()) as { subscription?: PushSubscriptionSummary };
          if (data.subscription) {
            setSubscriptions((prev) => [
              data.subscription!,
              ...prev.filter((item) => item.endpoint !== data.subscription!.endpoint),
            ]);
          }
        }

        setNoticeMsg(
          token
            ? `Notificaciones push activadas en ${device.label} y sincronizadas en tu cuenta.`
            : `Notificaciones push activadas en ${device.label} (modo local).`,
        );
      } else {
        if (!("Notification" in window)) {
          throw new Error("Este navegador no soporta notificaciones.");
        }
        const res = await Notification.requestPermission();
        setPermission(res);
        setHasSyncedState(true);
        if (res !== "granted") {
          throw new Error("Permiso de notificaciones denegado.");
        }
        setNoticeMsg("Permiso de notificaciones concedido para recordatorios con la app abierta.");
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "No se pudieron activar las notificaciones.");
    } finally {
      setSubscribing(false);
    }
  }

  async function handleDisableDevice() {
    setSubscribing(true);
    setErrorMsg(null);
    setNoticeMsg(null);

    try {
      const removedEndpoint = await unsubscribeDeviceFromPush();
      const targetEndpoint = removedEndpoint ?? currentEndpoint;
      setCurrentEndpoint(null);
      setHasSyncedState(true);

      const token = await getSupabaseAccessToken();
      if (token && targetEndpoint) {
        await fetch("/api/notifications/subscriptions", {
          method: "DELETE",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ endpoint: targetEndpoint }),
        });
        setSubscriptions((prev) => prev.filter((item) => item.endpoint !== targetEndpoint));
      }

      setNoticeMsg("Notificaciones desactivadas en este dispositivo.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "No se pudo desactivar el dispositivo.");
    } finally {
      setSubscribing(false);
    }
  }

  async function handleSendTest() {
    setTesting(true);
    setErrorMsg(null);
    setNoticeMsg(null);

    try {
      const token = await getSupabaseAccessToken();
      const currentSub = await getCurrentPushSubscription();

      if (vapidConfigured && (token || currentSub)) {
        const res = await fetch("/api/notifications/test", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify(
            token
              ? { endpoint: currentSub?.endpoint }
              : { subscription: currentSub?.toJSON(), dueCount },
          ),
        });
        const data = (await res.json().catch(() => ({}))) as {
          sent?: number;
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || "No se pudo enviar la notificación de prueba.");
        }
        setNoticeMsg(
          `Notificación push enviada a ${data.sent ?? 1} ${
            data.sent === 1 ? "dispositivo" : "dispositivos"
          }.`,
        );
        return;
      }

      const payload = buildFlashcardNotificationPayload({
        dueCount,
        currentStreak,
        todayReviews,
        isLastSlotOfDay: false,
        streakProtection: prefs.streakProtection,
        slotKey: `test-${Date.now()}`,
      });
      const shown = await showLocalServiceWorkerNotification(payload);
      if (!shown) {
        throw new Error("Activa primero el permiso de notificaciones en este navegador.");
      }
      setNoticeMsg("Notificación de prueba mostrada en este dispositivo.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Falló el envío de prueba.");
    } finally {
      setTesting(false);
    }
  }

  async function persistPreferences(next: NotificationPreferences) {
    const normalized = normalizeNotificationPreferences(next);
    setPrefs(normalized);
    saveLocalNotificationPreferences(normalized);

    const token = await getSupabaseAccessToken();
    if (!token) {
      setNoticeMsg("Horario guardado en este dispositivo.");
      return;
    }

    setSavingPrefs(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/notifications/preferences", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(normalized),
      });
      const data = (await res.json().catch(() => ({}))) as {
        preferences?: NotificationPreferences;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || "No se pudo guardar el horario en Supabase.");
      }
      if (data.preferences) {
        const synced = normalizeNotificationPreferences(data.preferences);
        setPrefs(synced);
        saveLocalNotificationPreferences(synced);
      }
      setNoticeMsg("Horario sincronizado para todos tus dispositivos.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Error guardando preferencias.");
    } finally {
      setSavingPrefs(false);
    }
  }

  function handleAddTime() {
    if (!newTime || prefs.reminderTimes.includes(newTime)) return;
    if (prefs.reminderTimes.length >= 6) {
      setErrorMsg("Máximo 6 recordatorios diarios.");
      return;
    }
    const next = {
      ...prefs,
      reminderTimes: [...prefs.reminderTimes, newTime].sort(),
    };
    void persistPreferences(next);
  }

  function handleRemoveTime(time: string) {
    if (prefs.reminderTimes.length <= 1) {
      setErrorMsg("Deja al menos una hora de recordatorio.");
      return;
    }
    const next = {
      ...prefs,
      reminderTimes: prefs.reminderTimes.filter((t) => t !== time),
    };
    void persistPreferences(next);
  }

  function toggleDay(day: number) {
    const exists = prefs.daysOfWeek.includes(day);
    const nextDays = exists
      ? prefs.daysOfWeek.filter((d) => d !== day)
      : [...prefs.daysOfWeek, day].sort((a, b) => a - b);
    void persistPreferences({ ...prefs, daysOfWeek: nextDays });
  }

  function detectBrowserTimezone() {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (tz && isValidTimeZone(tz)) {
        void persistPreferences({ ...prefs, timezone: tz });
      }
    } catch {
      void persistPreferences({ ...prefs, timezone: DEFAULT_NOTIFICATION_PREFERENCES.timezone });
    }
  }

  async function handleDeleteSubscription(sub: PushSubscriptionSummary) {
    setRemovingId(sub.id);
    setErrorMsg(null);
    try {
      const token = await getSupabaseAccessToken();
      if (!token) return;
      const res = await fetch("/api/notifications/subscriptions", {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ id: sub.id }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || "No se pudo eliminar el dispositivo.");
      }
      if (sub.endpoint === currentEndpoint) {
        await unsubscribeDeviceFromPush().catch(() => null);
        setCurrentEndpoint(null);
      }
      setSubscriptions((prev) => prev.filter((item) => item.id !== sub.id));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Error eliminando dispositivo.");
    } finally {
      setRemovingId(null);
    }
  }

  const isDeviceSubscribed = Boolean(currentEndpoint);
  const canSendTest =
    isDeviceSubscribed || permission === "granted" || subscriptions.length > 0;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Recordatorios de Flashcards"
      subtitle="Avisos Web Push en móvil (iOS/Android) y ordenador"
      maxWidthClass="max-w-xl"
    >
      <div className="space-y-5">
        {/* Alertas de estado */}
        {errorMsg && (
          <div className="rounded-xl bg-sys-red/10 border border-sys-red/25 px-3.5 py-2.5 text-[12.5px] text-sys-red">
            {errorMsg}
          </div>
        )}
        {noticeMsg && (
          <div className="rounded-xl bg-sys-green/10 border border-sys-green/25 px-3.5 py-2.5 text-[12.5px] text-sys-green flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" />
            <span>{noticeMsg}</span>
          </div>
        )}

        {/* Tarjeta de este dispositivo */}
        <section className="rounded-2xl bg-surface border border-white/[0.08] p-4 space-y-3.5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-accent/12 border border-accent/25 flex items-center justify-center text-accent shrink-0">
                <PlatformIcon platform={device.platform} className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-[13.5px] font-semibold text-label truncate">
                  Este dispositivo · {device.label}
                </div>
                <div className="text-[12px] text-label-2 mt-0.5 flex items-center gap-2 flex-wrap">
                  <span>
                    Permiso:{" "}
                    <strong
                      className={cn(
                        "font-medium",
                        permission === "granted"
                          ? "text-sys-green"
                          : permission === "denied"
                            ? "text-sys-red"
                            : "text-label",
                      )}
                    >
                      {permission === "granted"
                        ? "Concedido"
                        : permission === "denied"
                          ? "Bloqueado"
                          : "Pendiente"}
                    </strong>
                  </span>
                  <span className="text-label-3">·</span>
                  <span className={isDeviceSubscribed ? "text-sys-green" : "text-label-3"}>
                    {isDeviceSubscribed ? "Push activo" : "Push inactivo"}
                  </span>
                </div>
              </div>
            </div>

            {loading && <LoaderCircle className="w-4 h-4 text-label-3 animate-spin shrink-0" />}
          </div>

          {device.isIOS && !device.isStandalone && (
            <div className="rounded-xl bg-sys-orange/10 border border-sys-orange/25 px-3.5 py-2.5 text-[12px] text-label leading-relaxed">
              <strong className="text-sys-orange">iPhone / iPad:</strong> en iOS, Apple solo
              permite notificaciones web si añades la app a la pantalla de inicio: pulsa{" "}
              <strong>Compartir → Añadir a pantalla de inicio</strong> y ábrela desde ese icono.
            </div>
          )}

          {!device.supportsNotifications && !(device.isIOS && !device.isStandalone) && (
            <div className="rounded-xl bg-white/[0.04] border border-white/[0.08] px-3.5 py-2.5 text-[12px] text-label-2">
              Este navegador no expone la API de notificaciones Web Push.
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {isDeviceSubscribed ? (
              <button
                type="button"
                onClick={handleDisableDevice}
                disabled={subscribing}
                className="inline-flex items-center gap-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] px-3.5 py-2 text-[12.5px] font-medium text-label transition-colors disabled:opacity-50"
              >
                {subscribing ? (
                  <LoaderCircle className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <BellOff className="w-3.5 h-3.5 text-label-2" />
                )}
                <span>Desactivar en este dispositivo</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleEnableDevice}
                disabled={subscribing || !device.supportsNotifications}
                className="inline-flex items-center gap-1.5 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-40 px-3.5 py-2 text-[12.5px] font-semibold text-white transition-colors"
              >
                {subscribing ? (
                  <LoaderCircle className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <BellRing className="w-3.5 h-3.5" />
                )}
                <span>Activar en este dispositivo</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleSendTest}
              disabled={testing || !canSendTest}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.08] disabled:opacity-40 px-3.5 py-2 text-[12.5px] font-medium text-label transition-colors"
            >
              {testing ? (
                <LoaderCircle className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5 text-accent" />
              )}
              <span>Enviar prueba</span>
            </button>
          </div>
        </section>

        {/* Horario y reglas */}
        <section className="rounded-2xl bg-surface border border-white/[0.08] p-4 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-[13.5px] font-semibold text-label flex items-center gap-2">
                <Clock className="w-4 h-4 text-accent" />
                <span>Horario de recordatorios</span>
              </div>
              <p className="text-[12px] text-label-3 mt-0.5">
                Zona horaria: <span className="text-label-2">{prefs.timezone}</span>{" "}
                <button
                  type="button"
                  onClick={detectBrowserTimezone}
                  className="text-accent hover:underline ml-1"
                >
                  Detectar actual
                </button>
              </p>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={prefs.enabled}
              onClick={() => {
                void persistPreferences({ ...prefs, enabled: !prefs.enabled });
              }}
              className={cn(
                "relative inline-flex h-6 w-11 shrink-0 rounded-full border transition-colors",
                prefs.enabled
                  ? "bg-accent border-accent"
                  : "bg-white/[0.08] border-white/[0.12]",
              )}
              aria-label="Activar recordatorios automáticos"
            >
              <span
                className={cn(
                  "pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow transform transition-transform mt-px",
                  prefs.enabled ? "translate-x-5" : "translate-x-0.5",
                )}
              />
            </button>
          </div>

          {/* Horas */}
          <div className="space-y-2">
            <div className="text-[12px] font-medium text-label-2">Horas del día</div>
            <div className="flex flex-wrap items-center gap-2">
              {prefs.reminderTimes.map((time) => (
                <span
                  key={time}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-elevated border border-white/[0.09] px-2.5 py-1 text-[12.5px] font-medium text-label tabular-nums"
                >
                  <span>{time}</span>
                  <button
                    type="button"
                    onClick={() => handleRemoveTime(time)}
                    className="text-label-3 hover:text-sys-red transition-colors"
                    aria-label={`Quitar ${time}`}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </span>
              ))}

              <div className="inline-flex items-center gap-1.5">
                <input
                  type="time"
                  value={newTime}
                  onChange={(e) => setNewTime(e.target.value)}
                  className="rounded-lg bg-elevated border border-white/[0.1] px-2.5 py-1 text-[12.5px] text-label focus:outline-none focus:border-accent"
                  aria-label="Nueva hora de recordatorio"
                />
                <button
                  type="button"
                  onClick={handleAddTime}
                  className="inline-flex items-center gap-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] px-2.5 py-1 text-[12px] font-medium text-label transition-colors"
                >
                  <Plus className="w-3.5 h-3.5 text-accent" />
                  <span>Añadir</span>
                </button>
              </div>
            </div>
          </div>

          {/* Días de la semana */}
          <div className="space-y-2">
            <div className="text-[12px] font-medium text-label-2">Días de la semana</div>
            <div className="grid grid-cols-7 gap-1.5">
              {WEEK_DAYS.map((day) => {
                const active = prefs.daysOfWeek.includes(day.value);
                return (
                  <button
                    key={day.value}
                    type="button"
                    title={day.label}
                    onClick={() => toggleDay(day.value)}
                    className={cn(
                      "rounded-lg py-1.5 text-[12px] font-semibold border transition-colors",
                      active
                        ? "bg-accent/15 border-accent/40 text-accent"
                        : "bg-elevated border-white/[0.07] text-label-3 hover:text-label-2",
                    )}
                  >
                    {day.short}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Opciones inteligentes */}
          <div className="space-y-2.5 pt-1 border-t border-white/[0.06]">
            <label className="flex items-start justify-between gap-3 cursor-pointer">
              <div>
                <div className="text-[12.5px] font-medium text-label">
                  Solo avisar si hay flashcards pendientes
                </div>
                <div className="text-[11.5px] text-label-3">
                  Evita ruido cuando ya estás al día ({dueCount} pendientes ahora).
                </div>
              </div>
              <input
                type="checkbox"
                checked={prefs.onlyWhenDue}
                onChange={(e) => {
                  void persistPreferences({ ...prefs, onlyWhenDue: e.target.checked });
                }}
                className="mt-1 h-4 w-4 accent-[#0A84FF] rounded"
              />
            </label>

            <label className="flex items-start justify-between gap-3 cursor-pointer">
              <div>
                <div className="text-[12.5px] font-medium text-label">
                  Protección de racha
                </div>
                <div className="text-[11.5px] text-label-3">
                  En el último aviso del día te recuerda si llevas 0 repasos hoy.
                </div>
              </div>
              <input
                type="checkbox"
                checked={prefs.streakProtection}
                onChange={(e) => {
                  void persistPreferences({ ...prefs, streakProtection: e.target.checked });
                }}
                className="mt-1 h-4 w-4 accent-[#0A84FF] rounded"
              />
            </label>
          </div>

          <div className="flex items-center justify-end pt-1">
            <button
              type="button"
              onClick={() => persistPreferences(prefs)}
              disabled={savingPrefs}
              className="inline-flex items-center gap-1.5 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-50 px-4 py-2 text-[12.5px] font-semibold text-white transition-colors"
            >
              {savingPrefs ? (
                <LoaderCircle className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Bell className="w-3.5 h-3.5" />
              )}
              <span>Guardar horario</span>
            </button>
          </div>
        </section>

        {/* Dispositivos conectados en Supabase */}
        {hasSupabaseSession && (
          <section className="rounded-2xl bg-surface border border-white/[0.08] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-[13px] font-semibold text-label">
                Dispositivos conectados ({subscriptions.length})
              </h3>
              <span className="text-[11.5px] text-label-3">Reciben el mismo horario</span>
            </div>

            {subscriptions.length === 0 ? (
              <p className="text-[12px] text-label-3">
                Todavía no hay dispositivos registrados. Pulsa “Activar en este dispositivo” en tu
                móvil y en tu ordenador.
              </p>
            ) : (
              <ul className="space-y-2">
                {subscriptions.map((sub) => {
                  const isCurrent = sub.endpoint === currentEndpoint;
                  return (
                    <li
                      key={sub.id}
                      className="flex items-center justify-between gap-3 rounded-xl bg-elevated border border-white/[0.06] px-3 py-2.5"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <PlatformIcon
                          platform={sub.platform}
                          className="w-4 h-4 text-accent shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="text-[12.5px] font-medium text-label flex items-center gap-1.5 truncate">
                            <span className="truncate">{sub.deviceLabel}</span>
                            {isCurrent && (
                              <span className="rounded-md bg-accent/15 text-accent px-1.5 py-0.5 text-[10px] font-semibold shrink-0">
                                Actual
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-label-3">
                            Último uso {formatRelative(sub.lastUsedAt)}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteSubscription(sub)}
                        disabled={removingId === sub.id}
                        className="rounded-lg p-1.5 text-label-3 hover:text-sys-red hover:bg-sys-red/10 transition-colors shrink-0"
                        title="Eliminar dispositivo"
                        aria-label={`Eliminar ${sub.deviceLabel}`}
                      >
                        {removingId === sub.id ? (
                          <LoaderCircle className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}

        {/* Nota de segundo plano */}
        <div className="rounded-xl bg-white/[0.03] border border-white/[0.06] px-3.5 py-2.5 text-[11.5px] text-label-3 flex items-start gap-2 leading-relaxed">
          <Info className="w-4 h-4 text-label-2 shrink-0 mt-0.5" />
          <span>
            Con la app abierta, los recordatorios se disparan automáticamente en este dispositivo.
            Para recibir avisos con la app completamente cerrada en móvil y ordenador, programa un
            cron cada 15 min hacia <code className="text-label-2">/api/notifications/cron</code> con{" "}
            <code className="text-label-2">CRON_SECRET</code> y{" "}
            <code className="text-label-2">SUPABASE_SECRET_KEY</code>.
          </span>
        </div>
      </div>
    </Modal>
  );
}

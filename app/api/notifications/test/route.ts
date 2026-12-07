import { NextResponse } from "next/server";
import { buildFlashcardNotificationPayload, getZonedNowParts } from "@/lib/notification-schedule";
import { getAuthenticatedUser } from "@/lib/supabase-admin";
import {
  isWebPushConfigured,
  sendWebPush,
  validatePushSubscriptionInput,
} from "@/lib/web-push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface StoredSubRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  device_label: string;
}

export async function POST(req: Request) {
  if (!isWebPushConfigured()) {
    return NextResponse.json(
      { error: "Las claves VAPID no están configuradas en el servidor." },
      { status: 503 },
    );
  }

  let body: {
    endpoint?: unknown;
    subscription?: unknown;
    dueCount?: unknown;
  } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    body = {};
  }

  const hasAuthHeader = Boolean(req.headers.get("authorization"));
  if (hasAuthHeader) {
    const { user, admin, error } = await getAuthenticatedUser(req);
    if (!admin || !user) {
      return NextResponse.json({ error: error ?? "No autorizado." }, { status: 401 });
    }

    const now = new Date();
    const targetEndpoint = typeof body.endpoint === "string" ? body.endpoint.trim() : "";

    let subQuery = admin
      .from("push_subscriptions")
      .select("id, endpoint, p256dh, auth, device_label")
      .eq("user_id", user.id);
    if (targetEndpoint) {
      subQuery = subQuery.eq("endpoint", targetEndpoint);
    }

    const [{ data: subs, error: subsErr }, { count: dueCount }, { data: statsRow }] =
      await Promise.all([
        subQuery,
        admin
          .from("flashcards")
          .select("id", { count: "exact", head: true })
          .eq("user_id", user.id)
          .eq("archived", false)
          .lte("due_at", now.toISOString()),
        admin
          .from("study_stats")
          .select("current_streak, today_reviews, today_date")
          .eq("user_id", user.id)
          .maybeSingle(),
      ]);

    if (subsErr) {
      return NextResponse.json({ error: subsErr.message }, { status: 500 });
    }

    const list = (subs ?? []) as StoredSubRow[];
    if (list.length === 0) {
      return NextResponse.json(
        { error: "No hay dispositivos suscritos para recibir la prueba." },
        { status: 404 },
      );
    }

    const todayKey = getZonedNowParts(now, "Europe/Madrid").dateKey;
    const currentStreak = Number(statsRow?.current_streak ?? 0);
    const todayReviews =
      statsRow?.today_date === todayKey ? Number(statsRow?.today_reviews ?? 0) : 0;

    const payload = buildFlashcardNotificationPayload({
      dueCount: dueCount ?? 0,
      currentStreak,
      todayReviews,
      isLastSlotOfDay: false,
      streakProtection: false,
      slotKey: `test-${now.getTime()}`,
    });

    const results = await Promise.all(
      list.map(async (sub) => {
        const res = await sendWebPush(
          { endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth },
          payload,
        );
        return { sub, res };
      }),
    );

    const goneIds = results.filter((r) => !r.res.ok && r.res.gone).map((r) => r.sub.id);
    const okIds = results.filter((r) => r.res.ok).map((r) => r.sub.id);

    if (goneIds.length > 0) {
      await admin.from("push_subscriptions").delete().in("id", goneIds);
    }
    if (okIds.length > 0) {
      await admin
        .from("push_subscriptions")
        .update({ last_used_at: now.toISOString() })
        .in("id", okIds);
    }

    const sent = okIds.length;
    if (sent === 0) {
      const firstErr = results.find((r) => !r.res.ok);
      return NextResponse.json(
        {
          error:
            firstErr && !firstErr.res.ok
              ? firstErr.res.error
              : "No se pudo entregar la notificación de prueba.",
          removed: goneIds.length,
        },
        { status: 502 },
      );
    }

    return NextResponse.json({
      sent,
      removed: goneIds.length,
      dueCount: dueCount ?? 0,
    });
  }

  // Modo local (sin sesión Supabase): probar una suscripción Push directa
  const validated = validatePushSubscriptionInput(body.subscription);
  if (!validated.ok) {
    return NextResponse.json(
      { error: "Inicia sesión en Supabase o envía una suscripción válida del navegador." },
      { status: 400 },
    );
  }

  const dueCount =
    typeof body.dueCount === "number" && Number.isFinite(body.dueCount) && body.dueCount >= 0
      ? Math.floor(body.dueCount)
      : 0;

  const payload = buildFlashcardNotificationPayload({
    dueCount,
    currentStreak: 0,
    todayReviews: 0,
    isLastSlotOfDay: false,
    streakProtection: false,
    slotKey: `test-local-${Date.now()}`,
  });

  const result = await sendWebPush(validated.subscription, payload);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.gone ? 410 : 502 });
  }

  return NextResponse.json({ sent: 1, removed: 0, dueCount });
}

import { NextResponse } from "next/server";
import { extractBearerToken, safeEqualSecret } from "@/lib/access-gate";
import {
  buildFlashcardNotificationPayload,
  findMatchingReminderSlot,
  getZonedNowParts,
  normalizeNotificationPreferences,
} from "@/lib/notification-schedule";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isWebPushConfigured, sendWebPush } from "@/lib/web-push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface PrefRow {
  user_id: string;
  enabled: boolean;
  reminder_times: string[];
  days_of_week: number[];
  timezone: string;
  only_when_due: boolean;
  streak_protection: boolean;
  last_sent_slot: string | null;
  last_sent_at: string | null;
}

interface SubRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

async function authorizeCron(req: Request): Promise<NextResponse | null> {
  const expected = process.env.CRON_SECRET?.trim();
  if (!expected) {
    console.warn("[notifications/cron] CRON_SECRET missing on server");
    return NextResponse.json(
      { error: "CRON_SECRET no está configurado en el servidor." },
      { status: 503 },
    );
  }

  const headerSecret = req.headers.get("x-cron-secret")?.trim() ?? "";
  const bearer = extractBearerToken(req.headers.get("authorization"));

  const ok =
    (headerSecret && (await safeEqualSecret(headerSecret, expected))) ||
    (bearer && (await safeEqualSecret(bearer, expected)));

  if (!ok) {
    console.warn("[notifications/cron] unauthorized cron request");
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }

  return null;
}

async function runCronDispatch(force: boolean) {
  if (!isWebPushConfigured()) {
    return NextResponse.json(
      { error: "Claves VAPID no configuradas en el servidor." },
      { status: 503 },
    );
  }

  const admin = getSupabaseAdmin();
  if (!admin) {
    return NextResponse.json(
      { error: "Supabase del servidor no configurado (falta SUPABASE_SECRET_KEY)." },
      { status: 503 },
    );
  }

  const now = new Date();
  const { data: prefRows, error: prefErr } = await admin
    .from("notification_preferences")
    .select("*")
    .eq("enabled", true);

  if (prefErr) {
    return NextResponse.json({ error: prefErr.message }, { status: 500 });
  }

  const rows = (prefRows ?? []) as PrefRow[];
  let usersChecked = 0;
  let notificationsSent = 0;
  let subscriptionsRemoved = 0;
  let skippedNoSlot = 0;
  let skippedNoDue = 0;

  for (const row of rows) {
    usersChecked += 1;
    const prefs = normalizeNotificationPreferences({
      enabled: row.enabled,
      reminderTimes: row.reminder_times,
      daysOfWeek: row.days_of_week,
      timezone: row.timezone,
      onlyWhenDue: row.only_when_due,
      streakProtection: row.streak_protection,
      lastSentSlot: row.last_sent_slot,
      lastSentAt: row.last_sent_at,
    });

    const zoned = getZonedNowParts(now, prefs.timezone);
    const matched = force
      ? { slotKey: `${zoned.dateKey} manual`, slotTime: "manual", isLastSlotOfDay: false }
      : findMatchingReminderSlot(prefs, now, 30);

    if (!matched) {
      skippedNoSlot += 1;
      continue;
    }

    const [{ data: subs }, { count: dueCountRaw }, { data: statsRow }] = await Promise.all([
      admin
        .from("push_subscriptions")
        .select("id, endpoint, p256dh, auth")
        .eq("user_id", row.user_id),
      admin
        .from("flashcards")
        .select("id", { count: "exact", head: true })
        .eq("user_id", row.user_id)
        .eq("archived", false)
        .lte("due_at", now.toISOString()),
      admin
        .from("study_stats")
        .select("current_streak, today_reviews, today_date")
        .eq("user_id", row.user_id)
        .maybeSingle(),
    ]);

    const subscriptions = (subs ?? []) as SubRow[];
    if (subscriptions.length === 0) {
      continue;
    }

    const dueCount = dueCountRaw ?? 0;
    const currentStreak = Number(statsRow?.current_streak ?? 0);
    const todayReviews =
      statsRow?.today_date === zoned.dateKey ? Number(statsRow?.today_reviews ?? 0) : 0;

    const streakNeedsSave =
      prefs.streakProtection &&
      matched.isLastSlotOfDay &&
      currentStreak > 0 &&
      todayReviews === 0;

    if (prefs.onlyWhenDue && dueCount === 0 && !streakNeedsSave && !force) {
      skippedNoDue += 1;
      continue;
    }

    const payload = buildFlashcardNotificationPayload({
      dueCount,
      currentStreak,
      todayReviews,
      isLastSlotOfDay: matched.isLastSlotOfDay,
      streakProtection: prefs.streakProtection,
      slotKey: matched.slotKey,
    });

    const results = await Promise.all(
      subscriptions.map(async (sub) => ({
        sub,
        res: await sendWebPush(
          { endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth },
          payload,
        ),
      })),
    );

    const goneIds = results.filter((r) => !r.res.ok && r.res.gone).map((r) => r.sub.id);
    const okIds = results.filter((r) => r.res.ok).map((r) => r.sub.id);
    const failedResults = results.filter((r) => !r.res.ok);

    if (failedResults.length > 0) {
      console.error(
        "[notifications/cron] web-push delivery failures",
        failedResults.map((r) => ({
          subId: r.sub.id,
          statusCode: !r.res.ok ? r.res.statusCode : undefined,
          gone: !r.res.ok ? r.res.gone : false,
          error: !r.res.ok ? r.res.error : "",
        })),
      );
    }

    if (goneIds.length > 0) {
      await admin.from("push_subscriptions").delete().in("id", goneIds);
      subscriptionsRemoved += goneIds.length;
    }

    if (okIds.length > 0) {
      notificationsSent += okIds.length;
      await admin
        .from("push_subscriptions")
        .update({ last_used_at: now.toISOString() })
        .in("id", okIds);

      if (!force) {
        await admin
          .from("notification_preferences")
          .update({
            last_sent_slot: matched.slotKey,
            last_sent_at: now.toISOString(),
          })
          .eq("user_id", row.user_id);
      }
    }
  }

  const summary = {
    ok: true,
    checkedAt: now.toISOString(),
    force,
    usersChecked,
    notificationsSent,
    subscriptionsRemoved,
    skippedNoSlot,
    skippedNoDue,
  };
  console.log("[notifications/cron] dispatch summary", summary);

  return NextResponse.json(summary);
}

export async function GET(req: Request) {
  const denied = await authorizeCron(req);
  if (denied) return denied;
  const force = new URL(req.url).searchParams.get("force") === "1";
  return runCronDispatch(force);
}

export async function POST(req: Request) {
  const denied = await authorizeCron(req);
  if (denied) return denied;
  let force = new URL(req.url).searchParams.get("force") === "1";
  if (!force) {
    try {
      const body = (await req.json()) as { force?: unknown };
      force = body?.force === true;
    } catch {
      // empty body is valid
    }
  }
  return runCronDispatch(force);
}

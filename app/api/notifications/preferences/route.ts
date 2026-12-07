import { NextResponse } from "next/server";
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  normalizeNotificationPreferences,
  type NotificationPreferences,
} from "@/lib/notification-schedule";
import { getAuthenticatedUser } from "@/lib/supabase-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface NotificationPreferencesRow {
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

function mapRow(row: NotificationPreferencesRow): NotificationPreferences {
  return normalizeNotificationPreferences({
    enabled: row.enabled,
    reminderTimes: row.reminder_times,
    daysOfWeek: row.days_of_week,
    timezone: row.timezone,
    onlyWhenDue: row.only_when_due,
    streakProtection: row.streak_protection,
    lastSentSlot: row.last_sent_slot,
    lastSentAt: row.last_sent_at,
  });
}

export async function GET(req: Request) {
  const { user, admin, error } = await getAuthenticatedUser(req);
  if (!admin) {
    return NextResponse.json({ error: error ?? "Supabase no configurado." }, { status: 503 });
  }
  if (!user) {
    return NextResponse.json({ error: error ?? "No autorizado." }, { status: 401 });
  }

  const { data, error: dbErr } = await admin
    .from("notification_preferences")
    .select("*")
    .eq("user_id", user.id)
    .maybeSingle();

  if (dbErr) {
    return NextResponse.json({ error: dbErr.message }, { status: 500 });
  }

  if (!data) {
    return NextResponse.json({ preferences: DEFAULT_NOTIFICATION_PREFERENCES });
  }

  return NextResponse.json({
    preferences: mapRow(data as NotificationPreferencesRow),
  });
}

export async function PUT(req: Request) {
  const { user, admin, error } = await getAuthenticatedUser(req);
  if (!admin) {
    return NextResponse.json({ error: error ?? "Supabase no configurado." }, { status: 503 });
  }
  if (!user) {
    return NextResponse.json({ error: error ?? "No autorizado." }, { status: 401 });
  }

  let body: Partial<NotificationPreferences> = {};
  try {
    body = (await req.json()) as Partial<NotificationPreferences>;
  } catch {
    return NextResponse.json({ error: "Cuerpo JSON inválido." }, { status: 400 });
  }

  const normalized = normalizeNotificationPreferences(body);

  const { data, error: dbErr } = await admin
    .from("notification_preferences")
    .upsert(
      {
        user_id: user.id,
        enabled: normalized.enabled,
        reminder_times: normalized.reminderTimes,
        days_of_week: normalized.daysOfWeek,
        timezone: normalized.timezone,
        only_when_due: normalized.onlyWhenDue,
        streak_protection: normalized.streakProtection,
      },
      { onConflict: "user_id" },
    )
    .select("*")
    .single();

  if (dbErr) {
    return NextResponse.json({ error: dbErr.message }, { status: 500 });
  }

  return NextResponse.json({
    preferences: mapRow(data as NotificationPreferencesRow),
  });
}

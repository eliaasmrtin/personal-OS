import { NextResponse } from "next/server";
import type { DevicePlatform, PushSubscriptionSummary } from "@/lib/notification-schedule";
import { getAuthenticatedUser } from "@/lib/supabase-admin";
import { validatePushSubscriptionInput } from "@/lib/web-push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface PushSubscriptionRow {
  id: string;
  endpoint: string;
  device_label: string;
  platform: DevicePlatform;
  last_used_at: string;
  created_at: string;
}

function mapSummary(row: PushSubscriptionRow): PushSubscriptionSummary {
  return {
    id: row.id,
    endpoint: row.endpoint,
    deviceLabel: row.device_label,
    platform: row.platform,
    lastUsedAt: row.last_used_at,
    createdAt: row.created_at,
  };
}

function sanitizePlatform(raw: unknown): DevicePlatform {
  if (raw === "mobile" || raw === "tablet" || raw === "desktop") return raw;
  return "desktop";
}

function sanitizeDeviceLabel(raw: unknown): string {
  if (typeof raw !== "string") return "Dispositivo";
  const cleaned = raw.trim().slice(0, 80);
  return cleaned || "Dispositivo";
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
    .from("push_subscriptions")
    .select("id, endpoint, device_label, platform, last_used_at, created_at")
    .eq("user_id", user.id)
    .order("updated_at", { ascending: false });

  if (dbErr) {
    return NextResponse.json({ error: dbErr.message }, { status: 500 });
  }

  return NextResponse.json({
    subscriptions: ((data ?? []) as PushSubscriptionRow[]).map(mapSummary),
  });
}

export async function POST(req: Request) {
  const { user, admin, error } = await getAuthenticatedUser(req);
  if (!admin) {
    return NextResponse.json({ error: error ?? "Supabase no configurado." }, { status: 503 });
  }
  if (!user) {
    return NextResponse.json({ error: error ?? "No autorizado." }, { status: 401 });
  }

  let body: {
    subscription?: unknown;
    deviceLabel?: unknown;
    platform?: unknown;
  } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Cuerpo JSON inválido." }, { status: 400 });
  }

  const validated = validatePushSubscriptionInput(body.subscription ?? body);
  if (!validated.ok) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }

  const userAgent = (req.headers.get("user-agent") ?? "").slice(0, 300);
  const now = new Date().toISOString();

  const { data, error: dbErr } = await admin
    .from("push_subscriptions")
    .upsert(
      {
        user_id: user.id,
        endpoint: validated.subscription.endpoint,
        p256dh: validated.subscription.p256dh,
        auth: validated.subscription.auth,
        device_label: sanitizeDeviceLabel(body.deviceLabel),
        platform: sanitizePlatform(body.platform),
        user_agent: userAgent,
        last_used_at: now,
      },
      { onConflict: "user_id,endpoint" },
    )
    .select("id, endpoint, device_label, platform, last_used_at, created_at")
    .single();

  if (dbErr) {
    return NextResponse.json({ error: dbErr.message }, { status: 500 });
  }

  // Asegurar que exista fila de preferencias por defecto para el cron
  await admin
    .from("notification_preferences")
    .upsert({ user_id: user.id }, { onConflict: "user_id", ignoreDuplicates: true });

  return NextResponse.json({
    subscription: mapSummary(data as PushSubscriptionRow),
  });
}

export async function DELETE(req: Request) {
  const { user, admin, error } = await getAuthenticatedUser(req);
  if (!admin) {
    return NextResponse.json({ error: error ?? "Supabase no configurado." }, { status: 503 });
  }
  if (!user) {
    return NextResponse.json({ error: error ?? "No autorizado." }, { status: 401 });
  }

  let body: { id?: unknown; endpoint?: unknown } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    body = {};
  }

  const id = typeof body.id === "string" ? body.id.trim() : "";
  const endpoint = typeof body.endpoint === "string" ? body.endpoint.trim() : "";

  if (!id && !endpoint) {
    return NextResponse.json({ error: "Indica id o endpoint para eliminar." }, { status: 400 });
  }

  let query = admin.from("push_subscriptions").delete().eq("user_id", user.id);
  query = id ? query.eq("id", id) : query.eq("endpoint", endpoint);

  const { error: dbErr } = await query;
  if (dbErr) {
    return NextResponse.json({ error: dbErr.message }, { status: 500 });
  }

  return NextResponse.json({ deleted: true });
}

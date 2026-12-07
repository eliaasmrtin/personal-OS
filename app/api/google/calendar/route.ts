import { NextResponse } from "next/server";
import {
  createCalendarEvent,
  deleteCalendarEvent,
  listCalendarEvents,
  updateCalendarEvent,
} from "@/lib/google-api";
import { getValidGoogleAccessToken } from "@/lib/google-auth";
import type { CalendarEventInput } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const session = await getValidGoogleAccessToken();
  if (!session) {
    return NextResponse.json(
      { error: "No hay sesión de Google conectada.", needsAuth: true },
      { status: 401 },
    );
  }

  const url = new URL(req.url);
  const now = new Date();
  const defaultMin = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  const defaultMax = new Date(now.getFullYear(), now.getMonth() + 2, 0, 23, 59, 59).toISOString();

  const timeMin = url.searchParams.get("timeMin") || defaultMin;
  const timeMax = url.searchParams.get("timeMax") || defaultMax;

  try {
    const events = await listCalendarEvents(session.accessToken, { timeMin, timeMax });
    return NextResponse.json({ events });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Error al cargar Google Calendar." },
      { status: 500 },
    );
  }
}

export async function POST(req: Request) {
  const session = await getValidGoogleAccessToken();
  if (!session) {
    return NextResponse.json(
      { error: "No hay sesión de Google conectada.", needsAuth: true },
      { status: 401 },
    );
  }

  let body: CalendarEventInput & { timeZone?: string };
  try {
    body = (await req.json()) as CalendarEventInput & { timeZone?: string };
  } catch {
    return NextResponse.json({ error: "Cuerpo JSON inválido." }, { status: 400 });
  }

  if (!body.title?.trim() || !body.date?.trim()) {
    return NextResponse.json({ error: "Título y fecha son obligatorios." }, { status: 400 });
  }

  try {
    const event = await createCalendarEvent(
      session.accessToken,
      body,
      body.timeZone || "Europe/Madrid",
    );
    return NextResponse.json({ event });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Error al crear evento en Google Calendar." },
      { status: 500 },
    );
  }
}

export async function PATCH(req: Request) {
  const session = await getValidGoogleAccessToken();
  if (!session) {
    return NextResponse.json(
      { error: "No hay sesión de Google conectada.", needsAuth: true },
      { status: 401 },
    );
  }

  let body: Partial<CalendarEventInput> & { id?: string; timeZone?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Cuerpo JSON inválido." }, { status: 400 });
  }

  if (!body.id?.trim()) {
    return NextResponse.json({ error: "Falta el id del evento." }, { status: 400 });
  }

  try {
    const { id, timeZone, ...patch } = body;
    const event = await updateCalendarEvent(
      session.accessToken,
      id.trim(),
      patch,
      timeZone || "Europe/Madrid",
    );
    return NextResponse.json({ event });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Error al actualizar evento en Google Calendar." },
      { status: 500 },
    );
  }
}

export async function DELETE(req: Request) {
  const session = await getValidGoogleAccessToken();
  if (!session) {
    return NextResponse.json(
      { error: "No hay sesión de Google conectada.", needsAuth: true },
      { status: 401 },
    );
  }

  const url = new URL(req.url);
  let id = url.searchParams.get("id")?.trim() || "";
  if (!id) {
    try {
      const body = (await req.json()) as { id?: string };
      id = body.id?.trim() || "";
    } catch {
      id = "";
    }
  }

  if (!id) {
    return NextResponse.json({ error: "Falta el id del evento." }, { status: 400 });
  }

  try {
    await deleteCalendarEvent(session.accessToken, id);
    return NextResponse.json({ deleted: true, id });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Error al eliminar el evento." },
      { status: 500 },
    );
  }
}

import { NextResponse } from "next/server";
import {
  getGmailUnreadCount,
  listGmailMessages,
  modifyGmailMessage,
  sendGmailMessage,
  trashGmailMessage,
} from "@/lib/google-api";
import { getValidGoogleAccessToken } from "@/lib/google-auth";
import type { MailFilter } from "@/lib/types";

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
  const rawFilter = url.searchParams.get("filter") || "priority";
  const filter: MailFilter =
    rawFilter === "unread" || rawFilter === "all" ? rawFilter : "priority";
  const query = url.searchParams.get("q") || "";
  const maxResults = Math.min(30, Math.max(5, Number(url.searchParams.get("max")) || 20));

  try {
    const [messages, unreadCount] = await Promise.all([
      listGmailMessages(session.accessToken, { filter, query, maxResults }),
      getGmailUnreadCount(session.accessToken),
    ]);
    return NextResponse.json({ messages, unreadCount });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Error al leer Gmail." },
      { status: 500 },
    );
  }
}

type GmailModifyAction = "mark_read" | "mark_unread" | "archive" | "trash";

async function applyModify(
  accessToken: string,
  id: string,
  action: GmailModifyAction,
) {
  if (action === "trash") {
    await trashGmailMessage(accessToken, id);
  } else {
    await modifyGmailMessage(accessToken, id, action);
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

  let body: { id?: string; action?: GmailModifyAction };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Cuerpo JSON inválido." }, { status: 400 });
  }

  if (!body.id || !body.action) {
    return NextResponse.json({ error: "Faltan id y action." }, { status: 400 });
  }

  if (
    body.action !== "mark_read" &&
    body.action !== "mark_unread" &&
    body.action !== "archive" &&
    body.action !== "trash"
  ) {
    return NextResponse.json({ error: "Acción no soportada." }, { status: 400 });
  }

  try {
    await applyModify(session.accessToken, body.id, body.action);
    return NextResponse.json({ ok: true, id: body.id, action: body.action });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "No se pudo actualizar el correo." },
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

  let body: {
    id?: string;
    action?: GmailModifyAction | "send";
    to?: string;
    subject?: string;
    body?: string;
    threadId?: string;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Cuerpo JSON inválido." }, { status: 400 });
  }

  if (body.action === "send") {
    const to = body.to?.trim() || "";
    const subject = body.subject?.trim() || "";
    const text = body.body?.trim() || "";
    if (!to || !text) {
      return NextResponse.json(
        { error: "Destinatario y cuerpo del mensaje son obligatorios." },
        { status: 400 },
      );
    }

    try {
      const sent = await sendGmailMessage(session.accessToken, {
        to,
        subject: subject || "(Sin asunto)",
        body: text,
        threadId: body.threadId?.trim() || undefined,
      });
      return NextResponse.json({ ok: true, id: sent.id, threadId: sent.threadId });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : "No se pudo enviar el correo." },
        { status: 500 },
      );
    }
  }

  if (!body.id || !body.action) {
    return NextResponse.json({ error: "Faltan id y action." }, { status: 400 });
  }

  if (
    body.action !== "mark_read" &&
    body.action !== "mark_unread" &&
    body.action !== "archive" &&
    body.action !== "trash"
  ) {
    return NextResponse.json({ error: "Acción no soportada." }, { status: 400 });
  }

  try {
    await applyModify(session.accessToken, body.id, body.action);
    return NextResponse.json({ ok: true, id: body.id, action: body.action });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "No se pudo actualizar el correo." },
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
    return NextResponse.json({ error: "Falta el id del correo." }, { status: 400 });
  }

  try {
    await trashGmailMessage(session.accessToken, id);
    return NextResponse.json({ ok: true, id, action: "trash" });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "No se pudo eliminar el correo." },
      { status: 500 },
    );
  }
}

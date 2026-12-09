"use client";

import { applyGradeAIAction } from "./grades";
import type { Repository } from "./storage";
import type {
  CalendarEventItem,
  ClientAIAction,
  EmailMessageItem,
  GoogleConnectionStatus,
  Subject,
} from "./types";
import { DEFAULT_APP_TIMEZONE } from "./utils";

export interface GlobalActionResult {
  detail?: string;
  undo?: () => Promise<void>;
}

function formatEur(n: number): string {
  return new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(n);
}

function findSubject(subjects: Subject[], query?: string): Subject | undefined {
  if (!query) return subjects[0];
  const low = query.trim().toLowerCase();
  return (
    subjects.find((s) => s.id === query) ??
    subjects.find((s) => s.name.toLowerCase() === low) ??
    subjects.find((s) => s.name.toLowerCase().includes(low))
  );
}

async function executeStudyAction(
  repo: Repository,
  action: Extract<ClientAIAction, { domain: "study" }>,
): Promise<GlobalActionResult> {
  switch (action.kind) {
    case "study.create_subject": {
      const p = action.payload;
      const created = await repo.createSubject({
        name: p.name,
        color: p.color || "#0A84FF",
        icon: p.icon || "book-open",
      });
      if (p.initialNoteTitle || p.initialNoteContent) {
        await repo.createNote(created.id, {
          title: p.initialNoteTitle || `Apuntes de ${created.name}`,
          content: p.initialNoteContent || `# ${created.name}\n\n`,
        });
      }
      return {
        detail: `Asignatura "${created.name}" creada`,
        undo: async () => {
          await repo.deleteSubject(created.id);
        },
      };
    }

    case "study.rename_subject": {
      const p = action.payload;
      const subjects = await repo.listSubjects();
      const target = findSubject(subjects, p.subjectIdOrName);
      if (!target) throw new Error(`No se encontró la asignatura "${p.subjectIdOrName}".`);
      const prevSnap = { name: target.name, color: target.color, icon: target.icon };
      const updated = await repo.updateSubject(target.id, {
        name: p.newName,
        ...(p.color ? { color: p.color } : {}),
        ...(p.icon ? { icon: p.icon } : {}),
      });
      return {
        detail: `Asignatura renombrada a "${updated.name}"`,
        undo: async () => {
          await repo.updateSubject(target.id, prevSnap);
        },
      };
    }

    case "study.create_note": {
      const p = action.payload;
      const subjects = await repo.listSubjects();
      const subject = findSubject(subjects, p.subjectIdOrName);
      if (!subject) throw new Error("No existe ninguna asignatura donde crear el apunte.");
      const created = await repo.createNote(subject.id, {
        title: p.title,
        content: p.content,
      });
      return {
        detail: `Apunte "${created.title}" creado en ${subject.name}`,
        undo: async () => {
          await repo.deleteNote(created.id);
        },
      };
    }

    case "study.update_note": {
      const p = action.payload;
      const notes = await repo.listAllNotes();
      const low = p.noteIdOrTitle.toLowerCase();
      const target =
        notes.find((n) => n.id === p.noteIdOrTitle) ??
        notes.find((n) => n.title.toLowerCase() === low) ??
        notes.find((n) => n.title.toLowerCase().includes(low));
      if (!target) throw new Error(`No se encontró el apunte "${p.noteIdOrTitle}".`);

      const prevSnap = { title: target.title, content: target.content };
      const nextTitle = p.title ?? target.title;
      const nextContent =
        p.mode === "append"
          ? `${target.content}${target.content.endsWith("\n") ? "\n" : "\n\n"}${p.content}`
          : p.content;

      await repo.updateNote(target.id, { title: nextTitle, content: nextContent });
      return {
        detail: `Apunte "${nextTitle}" actualizado`,
        undo: async () => {
          await repo.updateNote(target.id, prevSnap);
        },
      };
    }

    case "study.delete_note": {
      const notes = await repo.listAllNotes();
      const low = action.payload.noteIdOrTitle.toLowerCase();
      const target =
        notes.find((n) => n.id === action.payload.noteIdOrTitle) ??
        notes.find((n) => n.title.toLowerCase() === low) ??
        notes.find((n) => n.title.toLowerCase().includes(low));
      if (!target) throw new Error(`No se encontró el apunte "${action.payload.noteIdOrTitle}".`);
      await repo.deleteNote(target.id);
      return { detail: `Apunte "${target.title}" eliminado` };
    }

    case "study.delete_subject": {
      const subjects = await repo.listSubjects();
      const target = findSubject(subjects, action.payload.subjectIdOrName);
      if (!target) {
        throw new Error(`No se encontró la asignatura "${action.payload.subjectIdOrName}".`);
      }
      await repo.deleteSubject(target.id);
      return { detail: `Asignatura "${target.name}" eliminada` };
    }

    case "study.create_flashcard": {
      const p = action.payload;
      const subjects = await repo.listSubjects();
      const subject = findSubject(subjects, p.subjectIdOrName);
      if (!subject) throw new Error("Crea al menos una asignatura antes de añadir flashcards.");
      const created = await repo.createFlashcard({
        subjectId: subject.id,
        cardType: "manual",
        front: p.front,
        back: p.back,
        parentContext: p.parentContext || "",
        tags: p.tags ?? [],
      });
      return {
        detail: `Flashcard añadida en ${subject.name}`,
        undo: async () => {
          await repo.deleteFlashcard(created.id);
        },
      };
    }

    case "study.create_exam": {
      const p = action.payload;
      const subjects = await repo.listSubjects();
      const subjectIds = (p.subjectNames ?? [])
        .map((name) => findSubject(subjects, name)?.id)
        .filter((id): id is string => Boolean(id));
      const created = await repo.createExam({
        title: p.title,
        examDate: p.examDate,
        examTime: p.examTime ?? null,
        modality: p.modality ?? "course",
        subjectIds,
        notes: p.notes ?? "",
      });
      return {
        detail: `Examen "${created.title}" registrado (${created.examDate})`,
        undo: async () => {
          await repo.deleteExam(created.id);
        },
      };
    }

    case "study.record_grade":
    case "study.update_pau_goal": {
      return applyGradeAIAction(action);
    }

    default:
      throw new Error("Acción de estudio disponible solo con un apunte/PDF abierto en Estudio.");
  }
}

async function executeFinanceAction(
  repo: Repository,
  action: Extract<ClientAIAction, { domain: "finance" }>,
): Promise<GlobalActionResult> {
  const [accounts, positions, transactions] = await Promise.all([
    repo.listAccounts(),
    repo.listPositions(),
    repo.listTransactions(),
  ]);

  const findAccount = (needle?: string) => {
    if (!needle) return accounts[0] ?? null;
    const low = needle.toLowerCase();
    return (
      accounts.find((a) => a.id === needle) ??
      accounts.find((a) => a.name.toLowerCase() === low) ??
      accounts.find((a) => a.name.toLowerCase().includes(low)) ??
      null
    );
  };

  switch (action.kind) {
    case "finance.create_transaction": {
      const p = action.payload;
      const acc = findAccount(p.accountNameOrId);
      const created = await repo.createTransaction({
        accountId: acc?.id ?? null,
        type: p.type,
        amount: p.amount,
        category: p.category,
        date: p.date,
        note: p.note ?? "",
      });
      let prevBalance: number | null = null;
      if (p.updateAccountBalance !== false && acc) {
        prevBalance = acc.balance;
        const delta = p.type === "income" ? p.amount : -p.amount;
        const nextBalance = Math.round((acc.balance + delta) * 100) / 100;
        await repo.updateAccount(acc.id, { balance: nextBalance });
      }
      return {
        detail: action.summary,
        undo: async () => {
          await repo.deleteTransaction(created.id);
          if (prevBalance !== null && acc) {
            await repo.updateAccount(acc.id, { balance: prevBalance });
          }
        },
      };
    }

    case "finance.update_transaction": {
      const p = action.payload;
      const existing = transactions.find((t) => t.id === p.transactionId);
      if (!existing) throw new Error(`Movimiento ${p.transactionId} no encontrado.`);
      const prevSnap = {
        type: existing.type,
        amount: existing.amount,
        category: existing.category,
        date: existing.date,
        note: existing.note,
      };
      const updated = await repo.updateTransaction(existing.id, {
        ...(p.type ? { type: p.type } : {}),
        ...(p.amount !== undefined ? { amount: p.amount } : {}),
        ...(p.category ? { category: p.category } : {}),
        ...(p.date ? { date: p.date } : {}),
        ...(p.note !== undefined ? { note: p.note } : {}),
      });
      return {
        detail: `Movimiento actualizado (${formatEur(updated.amount)} · ${updated.category})`,
        undo: async () => {
          await repo.updateTransaction(existing.id, prevSnap);
        },
      };
    }

    case "finance.upsert_account": {
      const p = action.payload;
      const existing =
        (p.accountId ? accounts.find((a) => a.id === p.accountId) : null) ??
        accounts.find((a) => a.name.toLowerCase() === p.name.toLowerCase()) ??
        accounts.find((a) => a.name.toLowerCase().includes(p.name.toLowerCase()));
      if (existing) {
        const prevSnap = { name: existing.name, type: existing.type, balance: existing.balance };
        const updated = await repo.updateAccount(existing.id, {
          name: p.name,
          ...(p.type ? { type: p.type } : {}),
          balance: p.balance,
        });
        return {
          detail: `${updated.name}: ${formatEur(updated.balance)}`,
          undo: async () => {
            await repo.updateAccount(existing.id, prevSnap);
          },
        };
      }
      const created = await repo.createAccount({
        name: p.name,
        type: p.type ?? "checking",
        balance: p.balance,
      });
      return {
        detail: `Cuenta "${created.name}" creada (${formatEur(created.balance)})`,
        undo: async () => {
          await repo.deleteAccount(created.id);
        },
      };
    }

    case "finance.upsert_position": {
      const p = action.payload;
      const existing =
        (p.positionId ? positions.find((x) => x.id === p.positionId) : null) ??
        positions.find((x) => x.ticker.toUpperCase() === p.ticker.toUpperCase());
      if (existing) {
        const prevSnap = {
          ticker: existing.ticker,
          name: existing.name,
          category: existing.category,
          shares: existing.shares,
          avgBuyPriceEur: existing.avgBuyPriceEur,
        };
        const updated = await repo.updatePosition(existing.id, {
          ticker: p.ticker,
          ...(p.name ? { name: p.name } : {}),
          ...(p.category ? { category: p.category } : {}),
          shares: p.shares,
          avgBuyPriceEur: p.avgBuyPriceEur,
        });
        return {
          detail: `${updated.ticker}: ${updated.shares} part. @ ${formatEur(updated.avgBuyPriceEur)}`,
          undo: async () => {
            await repo.updatePosition(existing.id, prevSnap);
          },
        };
      }
      const created = await repo.createPosition({
        ticker: p.ticker,
        name: p.name ?? p.ticker,
        category: p.category ?? "other",
        shares: p.shares,
        avgBuyPriceEur: p.avgBuyPriceEur,
      });
      return {
        detail: `Posición ${created.ticker} añadida (${created.shares} part.)`,
        undo: async () => {
          await repo.deletePosition(created.id);
        },
      };
    }

    case "finance.delete_transaction": {
      const target = transactions.find((t) => t.id === action.payload.transactionId);
      if (!target) throw new Error("Movimiento no encontrado.");
      await repo.deleteTransaction(target.id);
      return { detail: `Movimiento de ${formatEur(target.amount)} eliminado` };
    }

    case "finance.delete_position": {
      const needle = action.payload.positionIdOrTicker.toUpperCase();
      const target =
        positions.find((x) => x.id === action.payload.positionIdOrTicker) ??
        positions.find((x) => x.ticker.toUpperCase() === needle);
      if (!target) throw new Error(`Posición ${needle} no encontrada.`);
      await repo.deletePosition(target.id);
      return { detail: `Posición ${target.ticker} eliminada` };
    }

    case "finance.delete_account": {
      const needle = action.payload.accountIdOrName.toLowerCase();
      const target =
        accounts.find((a) => a.id === action.payload.accountIdOrName) ??
        accounts.find((a) => a.name.toLowerCase() === needle) ??
        accounts.find((a) => a.name.toLowerCase().includes(needle));
      if (!target) throw new Error(`Cuenta "${action.payload.accountIdOrName}" no encontrada.`);
      await repo.deleteAccount(target.id);
      return { detail: `Cuenta "${target.name}" eliminada` };
    }
  }
}

async function ensureGoogleConnected(): Promise<void> {
  const res = await fetch("/api/google/status", { cache: "no-store" });
  const st = (await res.json().catch(() => null)) as GoogleConnectionStatus | null;
  if (!st?.connected) {
    throw new Error("Conecta tu cuenta de Google en Agenda para modificar Calendar o Gmail.");
  }
}

async function fetchCalendarEventsWindow(): Promise<CalendarEventItem[]> {
  const now = new Date();
  const timeMin = new Date(now.getFullYear(), now.getMonth() - 1, 1).toISOString();
  const timeMax = new Date(now.getFullYear(), now.getMonth() + 3, 0, 23, 59, 59).toISOString();
  const res = await fetch(
    `/api/google/calendar?timeMin=${encodeURIComponent(timeMin)}&timeMax=${encodeURIComponent(timeMax)}`,
    { cache: "no-store" },
  );
  if (!res.ok) return [];
  const json = (await res.json().catch(() => null)) as { events?: CalendarEventItem[] } | null;
  return json?.events ?? [];
}

async function executeWorkspaceAction(
  action: Extract<ClientAIAction, { domain: "workspace" }>,
): Promise<GlobalActionResult> {
  await ensureGoogleConnected();
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || DEFAULT_APP_TIMEZONE;

  switch (action.kind) {
    case "workspace.create_event": {
      const res = await fetch("/api/google/calendar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...action.payload, timeZone: tz }),
      });
      const json = (await res.json().catch(() => null)) as { event?: CalendarEventItem; error?: string } | null;
      if (!res.ok || !json?.event) {
        throw new Error(json?.error || "No se pudo crear el evento en Google Calendar.");
      }
      const created = json.event;
      return {
        detail: `Cita creada: "${created.title}" (${created.start.slice(0, 10)})`,
        undo: async () => {
          await fetch(`/api/google/calendar?id=${encodeURIComponent(created.id)}`, { method: "DELETE" });
        },
      };
    }

    case "workspace.update_event": {
      const events = await fetchCalendarEventsWindow();
      const q = action.payload.eventIdOrTitle.trim().toLowerCase();
      const target =
        events.find((e) => e.id === action.payload.eventIdOrTitle) ??
        events.find((e) => e.title.toLowerCase() === q) ??
        events.find((e) => e.title.toLowerCase().includes(q));
      if (!target) throw new Error(`No se encontró la cita "${action.payload.eventIdOrTitle}".`);

      const prevDate = target.start.slice(0, 10);
      const prevStart = target.allDay
        ? "09:00"
        : new Date(target.start).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit", hour12: false });
      const prevEnd = target.allDay
        ? "10:00"
        : new Date(target.end).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit", hour12: false });

      const res = await fetch("/api/google/calendar", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: target.id,
          title: action.payload.title ?? target.title,
          date: action.payload.date ?? prevDate,
          allDay: action.payload.allDay ?? target.allDay,
          startTime: action.payload.startTime ?? prevStart,
          endTime: action.payload.endTime ?? prevEnd,
          location: action.payload.location ?? target.location,
          description: action.payload.description ?? target.description,
          timeZone: tz,
        }),
      });
      const json = (await res.json().catch(() => null)) as { event?: CalendarEventItem; error?: string } | null;
      if (!res.ok || !json?.event) {
        throw new Error(json?.error || "No se pudo actualizar el evento.");
      }
      return {
        detail: `Cita actualizada: "${json.event.title}"`,
        undo: async () => {
          await fetch("/api/google/calendar", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              id: target.id,
              title: target.title,
              date: prevDate,
              allDay: target.allDay,
              startTime: prevStart,
              endTime: prevEnd,
              location: target.location,
              description: target.description,
              timeZone: tz,
            }),
          });
        },
      };
    }

    case "workspace.delete_event": {
      const events = await fetchCalendarEventsWindow();
      const q = action.payload.eventIdOrTitle.trim().toLowerCase();
      const filtered = action.payload.eventDate
        ? events.filter((e) => e.start.slice(0, 10) === action.payload.eventDate)
        : events;
      const target =
        filtered.find((e) => e.id === action.payload.eventIdOrTitle) ??
        filtered.find((e) => e.title.toLowerCase() === q) ??
        events.find((e) => e.id === action.payload.eventIdOrTitle) ??
        events.find((e) => e.title.toLowerCase().includes(q));
      if (!target) throw new Error(`No se encontró la cita "${action.payload.eventIdOrTitle}".`);

      const res = await fetch(`/api/google/calendar?id=${encodeURIComponent(target.id)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("No se pudo eliminar el evento de Google Calendar.");
      return { detail: `Cita eliminada: "${target.title}"` };
    }

    case "workspace.send_email": {
      const res = await fetch("/api/google/gmail", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "send", ...action.payload }),
      });
      const json = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) throw new Error(json?.error || "No se pudo enviar el correo por Gmail.");
      return { detail: `Correo enviado a ${action.payload.to}` };
    }

    case "workspace.delete_email": {
      const listRes = await fetch("/api/google/gmail?filter=all&max=25", { cache: "no-store" });
      const listJson = (await listRes.json().catch(() => null)) as { messages?: EmailMessageItem[] } | null;
      const pool = listJson?.messages ?? [];
      const q = action.payload.emailIdOrSubject.trim().toLowerCase();
      const target =
        pool.find((m) => m.id === action.payload.emailIdOrSubject) ??
        pool.find((m) => m.subject.toLowerCase() === q) ??
        pool.find((m) => m.subject.toLowerCase().includes(q) || m.fromName.toLowerCase().includes(q));
      const targetId = target?.id ?? action.payload.emailIdOrSubject;

      const patchRes = await fetch("/api/google/gmail", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: targetId, action: "trash" }),
      });
      if (!patchRes.ok) throw new Error("No se pudo mover el correo a la papelera.");
      return { detail: `Movido a papelera: "${target?.subject ?? targetId}"` };
    }
  }
}

export async function executeGlobalClientAction(
  repo: Repository,
  action: ClientAIAction,
): Promise<GlobalActionResult> {
  if (action.domain === "study") {
    return executeStudyAction(repo, action);
  }
  if (action.domain === "finance") {
    return executeFinanceAction(repo, action);
  }
  return executeWorkspaceAction(action);
}

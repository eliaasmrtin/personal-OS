"use client";

import { isCardDue } from "./fsrs";
import { formatGradesSummaryForAI, loadGradesState } from "./grades";
import { loadDcaPlan } from "./portfolio-dca";
import type { Repository } from "./storage";
import type {
  CalendarEventItem,
  EmailMessageItem,
  GlobalChatContextToggles,
  GoogleSummaryResponse,
} from "./types";
import { formatBytes, getClientTimeZone, getZonedDateKey } from "./utils";

export function countAllEnabledContextToggles(toggles: GlobalChatContextToggles): number {
  return [
    toggles.includeNotes,
    toggles.includeFlashcards,
    toggles.includeExams,
    toggles.includeBriefing,
    toggles.includePortfolio,
    toggles.includeAgenda,
  ].filter(Boolean).length;
}

export async function buildFullAppContextSummary(
  repo: Repository,
  toggles: GlobalChatContextToggles,
): Promise<string | undefined> {
  if (countAllEnabledContextToggles(toggles) === 0) {
    return undefined;
  }

  const timeZone = getClientTimeZone();
  const now = new Date();
  const todayKey = getZonedDateKey(now, timeZone);
  const yesterdayKey = getZonedDateKey(new Date(now.getTime() - 86_400_000), timeZone);

  const sectionPromises: Array<Promise<string | null>> = [];

  if (toggles.includeNotes) {
    sectionPromises.push(
      (async () => {
        try {
          const [subjects, notes, pdfs, pdfAnns] = await Promise.all([
            repo.listSubjects(),
            repo.listAllNotes(),
            repo.listAllPdfs(),
            repo.listAllPdfAnnotations().catch(() => []),
          ]);
          const folderLists = await Promise.all(
            subjects.map((s) => repo.listFolders(s.id).catch(() => [])),
          );
          const allFolders = folderLists.flat();
          const subjectMap = new Map(subjects.map((s) => [s.id, s.name]));
          const annCountByPdf = new Map(
            pdfAnns.map((doc) => {
              const total = Object.values(doc.pages).reduce((acc, arr) => acc + arr.length, 0);
              return [doc.pdfId, total];
            }),
          );

          const recentNotes = [...notes]
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
            .slice(0, 20);
          const noteLines = recentNotes.map((n) => {
            const subj = subjectMap.get(n.subjectId) || "Sin asignatura";
            const snippet = n.content.replace(/\s+/g, " ").trim().slice(0, 480);
            return `- [id=${n.id}] [${subj}] "${n.title}" (act. ${n.updatedAt.slice(0, 10)}): ${snippet || "(vacío)"}`;
          });

          const pdfLines = [...pdfs]
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            .slice(0, 15)
            .map((p) => {
              const subj = subjectMap.get(p.subjectId) || "Sin asignatura";
              const annTotal = annCountByPdf.get(p.id) ?? 0;
              return `- [pdfId=${p.id}] [${subj}] "${p.name}" · ${formatBytes(p.size)}${annTotal > 0 ? ` · ${annTotal} anotaciones` : ""}`;
            });

          const folderSummary = allFolders.length
            ? allFolders
                .slice(0, 25)
                .map((f) => `${subjectMap.get(f.subjectId) || "?"}/${f.name}`)
                .join(", ")
            : "sin subcarpetas";

          return [
            `### Estudio: Apuntes, Carpetas y PDFs (${subjects.length} asignaturas · ${notes.length} apuntes · ${pdfs.length} PDFs)`,
            `Asignaturas: ${subjects.map((s) => s.name).join(", ") || "ninguna"}`,
            `Carpetas: ${folderSummary}`,
            `Últimos apuntes:\n${noteLines.join("\n") || "Sin apuntes todavía."}`,
            pdfs.length > 0 ? `PDFs:\n${pdfLines.join("\n")}` : "",
          ]
            .filter(Boolean)
            .join("\n");
        } catch {
          return null;
        }
      })(),
    );
  }

  if (toggles.includeFlashcards) {
    sectionPromises.push(
      (async () => {
        try {
          const [subjects, cards, stats] = await Promise.all([
            repo.listSubjects(),
            repo.listFlashcards(),
            repo.getStudyStats(),
          ]);
          const subjectMap = new Map(subjects.map((s) => [s.id, s.name]));
          const activeCards = cards.filter((c) => !c.archived);
          const dueCards = activeCards.filter((c) => isCardDue(c, now));

          const dueBySubject = new Map<string, number>();
          for (const card of dueCards) {
            const name = subjectMap.get(card.subjectId) || "General";
            dueBySubject.set(name, (dueBySubject.get(name) ?? 0) + 1);
          }
          const bySubjText = [...dueBySubject.entries()]
            .sort((a, b) => b[1] - a[1])
            .map(([name, count]) => `${name}: ${count}`)
            .join(", ");

          const sampleDue = dueCards.slice(0, 10).map((c) => {
            const subj = subjectMap.get(c.subjectId) || "General";
            const front = c.front.replace(/\s+/g, " ").trim().slice(0, 120);
            const back = c.back.replace(/\s+/g, " ").trim().slice(0, 120);
            return `- [${subj}] ${front} → ${back}`;
          });

          return [
            `### Flashcards FSRS-5 (${activeCards.length} activas · ${dueCards.length} pendientes hoy)`,
            `Racha: ${stats.currentStreak} días (récord ${stats.longestStreak}) · Repasos hoy: ${stats.todayDate === todayKey ? stats.todayReviews : 0} · Totales: ${stats.totalReviews}`,
            dueBySubject.size > 0
              ? `Pendientes por asignatura: ${bySubjText}`
              : "Sin tarjetas vencidas ahora mismo.",
            sampleDue.length > 0 ? `Muestra de tarjetas pendientes:\n${sampleDue.join("\n")}` : "",
          ]
            .filter(Boolean)
            .join("\n");
        } catch {
          return null;
        }
      })(),
    );
  }

  if (toggles.includeExams) {
    sectionPromises.push(
      (async () => {
        try {
          const [exams, subjects] = await Promise.all([repo.listExams(), repo.listSubjects()]);
          const subjectMap = new Map(subjects.map((s) => [s.id, s.name]));
          const upcoming = exams
            .filter((e) => e.examDate >= todayKey)
            .sort((a, b) => a.examDate.localeCompare(b.examDate))
            .slice(0, 20);
          const lines = upcoming.map((e) => {
            const subjs = e.subjectIds.map((id) => subjectMap.get(id)).filter(Boolean).join(", ");
            const daysLeft = Math.ceil(
              (new Date(`${e.examDate}T00:00:00`).getTime() -
                new Date(`${todayKey}T00:00:00`).getTime()) /
                86_400_000,
            );
            return `- [id=${e.id}] ${e.examDate}${e.examTime ? ` ${e.examTime}` : ""} (en ${daysLeft} días) · [${e.modality.toUpperCase()}] ${e.title}${subjs ? ` (${subjs})` : ""}${e.notes ? ` — ${e.notes.slice(0, 200)}` : ""}`;
          });
          return `### Próximos exámenes\n${lines.join("\n") || "No hay exámenes futuros registrados."}`;
        } catch {
          return null;
        }
      })(),
    );
  }

  if (toggles.includeExams || toggles.includeNotes) {
    try {
      const gradesSummary = formatGradesSummaryForAI(loadGradesState());
      if (gradesSummary) {
        sectionPromises.push(Promise.resolve(gradesSummary));
      }
    } catch {
      // ignore localStorage read issues
    }
  }

  if (toggles.includeBriefing) {
    sectionPromises.push(
      (async () => {
        try {
          const [todayBriefing, prefs] = await Promise.all([
            repo.getDailyBriefing(todayKey),
            repo.getBriefingPreferences().catch(() => null),
          ]);
          const briefing = todayBriefing ?? (await repo.getDailyBriefing(yesterdayKey));
          const cats = prefs?.enabledCategories?.join(", ") || "todas";
          if (!briefing) {
            return `### Morning Briefing\nCategorías configuradas: ${cats}\nTodavía no se ha generado ningún briefing para hoy (${todayKey}) ni ayer.`;
          }
          const headlines = briefing.items.slice(0, 10).map(
            (item) =>
              `- [${item.categoria}] ${item.titulo} (${item.fuente}): ${item.ideaClave || item.resumen.slice(0, 160)}`,
          );
          return [
            `### Morning Briefing (${briefing.date})`,
            `Categorías activas: ${cats}`,
            briefing.executiveSummary
              ? `Resumen ejecutivo: ${briefing.executiveSummary.slice(0, 900)}`
              : "",
            headlines.length > 0 ? `Titulares clave:\n${headlines.join("\n")}` : "",
          ]
            .filter(Boolean)
            .join("\n");
        } catch {
          return null;
        }
      })(),
    );
  }

  if (toggles.includePortfolio) {
    sectionPromises.push(
      (async () => {
        try {
          const [accounts, positions, txs] = await Promise.all([
            repo.listAccounts(),
            repo.listPositions(),
            repo.listTransactions(),
          ]);
          const dca = loadDcaPlan();
          const cashTotal = accounts.reduce((sum, a) => sum + a.balance, 0);
          const accLines = accounts.map(
            (a) => `- [id=${a.id}] ${a.name} (${a.type}): ${a.balance.toFixed(2)} EUR`,
          );
          const posLines = positions.map(
            (p) =>
              `- [id=${p.id}] ${p.ticker} (${p.name}) · ${p.shares} acc. @ ${p.avgBuyPriceEur.toFixed(2)} EUR [${p.category}]`,
          );
          const recentTx = [...txs]
            .sort((a, b) => b.date.localeCompare(a.date))
            .slice(0, 15)
            .map(
              (t) =>
                `- [id=${t.id}] ${t.date} · ${t.type === "income" ? "+" : "-"}${t.amount.toFixed(2)} EUR [${t.category}] ${t.note}`,
            );
          const dcaLine = `Plan DCA: ${dca.monthlyAmountEur.toFixed(2)} EUR/mes el día ${dca.dayOfMonth} (último mes ejecutado: ${dca.lastExecutedMonth || "ninguno"})`;
          return [
            `### Economía, Portfolio y DCA`,
            `Liquidez total en cuentas: ${cashTotal.toFixed(2)} EUR`,
            dcaLine,
            `Cuentas:\n${accLines.join("\n") || "Sin cuentas"}`,
            `Posiciones en cartera:\n${posLines.join("\n") || "Sin posiciones"}`,
            `Últimos movimientos:\n${recentTx.join("\n") || "Sin movimientos"}`,
          ].join("\n");
        } catch {
          return null;
        }
      })(),
    );
  }

  if (toggles.includeAgenda) {
    sectionPromises.push(
      (async () => {
        try {
          const sumRes = await fetch(`/api/google/summary?tz=${encodeURIComponent(timeZone)}`, {
            cache: "no-store",
          });
          if (!sumRes.ok) return null;
          const summary = (await sumRes.json()) as GoogleSummaryResponse;
          if (!summary.connected) {
            return "### Agenda y Correo (Google Calendar + Gmail)\nCuenta de Google no conectada actualmente (el usuario puede conectarla desde /agenda).";
          }

          const timeMin = new Date(now.getTime() - 86_400_000).toISOString();
          const timeMax = new Date(now.getTime() + 14 * 86_400_000).toISOString();
          const [calRes, mailRes] = await Promise.all([
            fetch(
              `/api/google/calendar?timeMin=${encodeURIComponent(timeMin)}&timeMax=${encodeURIComponent(timeMax)}`,
              { cache: "no-store" },
            ).catch(() => null),
            fetch("/api/google/gmail?filter=all&max=12", { cache: "no-store" }).catch(() => null),
          ]);

          const calJson = calRes?.ok
            ? ((await calRes.json().catch(() => null)) as { events?: CalendarEventItem[] } | null)
            : null;
          const mailJson = mailRes?.ok
            ? ((await mailRes.json().catch(() => null)) as {
                messages?: EmailMessageItem[];
                unreadCount?: number;
              } | null)
            : null;

          const events = calJson?.events ?? summary.todayEvents ?? [];
          const emails = mailJson?.messages ?? summary.highlightedEmails ?? [];
          const unreadCount = mailJson?.unreadCount ?? summary.unreadCount ?? 0;

          const eventLines = events.slice(0, 25).map((ev) => {
            const when = ev.allDay ? `${ev.start.slice(0, 10)} (todo el día)` : `${ev.start} -> ${ev.end}`;
            return `- [id=${ev.id}] ${when} | ${ev.title}${ev.location ? ` (${ev.location})` : ""}`;
          });
          const mailLines = emails.slice(0, 12).map((m) => {
            const flags = [m.unread ? "NO LEÍDO" : "leído", m.important ? "importante" : ""]
              .filter(Boolean)
              .join(", ");
            return `- [id=${m.id}, threadId=${m.threadId}] [${flags}] ${m.date.slice(0, 16)} | De: ${m.fromName} <${m.fromEmail}> | Asunto: ${m.subject} — ${m.snippet.slice(0, 160)}`;
          });

          return [
            `### Agenda y Correo (Google: ${summary.email || "conectado"} · ${unreadCount} no leídos)`,
            `Eventos próximos (hoy y 14 días):\n${eventLines.join("\n") || "Sin eventos próximos."}`,
            `Correos recientes:\n${mailLines.join("\n") || "Sin correos recientes."}`,
          ].join("\n");
        } catch {
          return null;
        }
      })(),
    );
  }

  const settled = await Promise.all(sectionPromises);
  const valid = settled.filter((s): s is string => Boolean(s));
  return valid.length > 0 ? valid.join("\n\n") : undefined;
}

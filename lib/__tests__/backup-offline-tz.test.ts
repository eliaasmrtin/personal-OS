import { describe, expect, it } from "vitest";
import { parseAndValidateBackup } from "@/lib/backup";
import {
  buildDedupeKey,
  isNetworkOfflineError,
  mergeQueuedMutation,
} from "@/lib/offline-queue";
import {
  formatZonedDateTimeContext,
  getZonedDateKey,
  getZonedDayBounds,
  getZonedTimeParts,
  isValidIanaTimeZone,
  sanitizeExternalUrl,
} from "@/lib/utils";

describe("backup validation", () => {
  it("valida respaldos v1 y v2 e inicializa secciones opcionales", () => {
    const parsed = parseAndValidateBackup(
      JSON.stringify({
        schemaVersion: 2,
        exportedAt: "2026-06-15T10:00:00.000Z",
        study: {
          subjects: [{ id: "s1", name: "Física", color: "#fff", createdAt: "2026-06-15T10:00:00.000Z" }],
          notes: [],
        },
      }),
    );

    expect(parsed.schemaVersion).toBe(2);
    expect(parsed.study.subjects).toHaveLength(1);
    expect(parsed.study.folders).toEqual([]);
    expect(parsed.study.pdfAnnotations).toEqual([]);
    expect(parsed.ai?.conversations).toEqual([]);
    expect(parsed.finance?.transactions).toEqual([]);
  });

  it("rechaza JSON corrupto, versión inválida o estructura incompleta", () => {
    expect(() => parseAndValidateBackup("{malformed")).toThrow(/JSON válido/i);
    expect(() => parseAndValidateBackup([])).toThrow(/inválido/i);
    expect(() => parseAndValidateBackup({ schemaVersion: 99, study: { subjects: [], notes: [] } })).toThrow(/Versión/i);
    expect(() => parseAndValidateBackup({ schemaVersion: 2, study: {} })).toThrow(/estudio/i);
  });
});

describe("offline-queue deduplication & error detection", () => {
  it("consolida parches consecutivos sobre el mismo recurso", () => {
    let queue = mergeQueuedMutation([], {
      kind: "updateNote",
      payload: { id: "n1", patch: { title: "Título 1" } },
    });
    queue = mergeQueuedMutation(queue, {
      kind: "updateNote",
      payload: { id: "n1", patch: { content: "Cuerpo actualizado" } },
    });

    expect(queue).toHaveLength(1);
    expect(queue[0].kind).toBe("updateNote");
    if (queue[0].kind === "updateNote") {
      expect(queue[0].payload.patch).toEqual({
        title: "Título 1",
        content: "Cuerpo actualizado",
      });
    }
  });

  it("no fusiona acciones append-only como reviewFlashcard ni createTransaction", () => {
    let queue = mergeQueuedMutation([], {
      kind: "reviewFlashcard",
      payload: { id: "c1", rating: 3 },
    });
    queue = mergeQueuedMutation(queue, {
      kind: "reviewFlashcard",
      payload: { id: "c1", rating: 4 },
    });
    expect(queue).toHaveLength(2);

    const k1 = buildDedupeKey({
      kind: "savePdfAnnotations",
      payload: { pdfId: "p1", doc: { pdfId: "p1", pages: {}, updatedAt: "" } },
    });
    expect(k1).toBe("savePdfAnnotations:p1");
  });

  it("detecta errores de red offline habituales", () => {
    expect(isNetworkOfflineError(new Error("Failed to fetch"))).toBe(true);
    expect(isNetworkOfflineError(new Error("NetworkError when attempting to fetch resource"))).toBe(true);
    expect(isNetworkOfflineError(new Error("Row-level security violation"))).toBe(false);
  });
});

describe("zoned time & URL sanitization helpers", () => {
  it("sanitiza enlaces externos bloqueando javascript: y data:", () => {
    expect(sanitizeExternalUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizeExternalUrl("data:text/html,<script>1</script>")).toBeNull();
    expect(sanitizeExternalUrl("vbscript:msgbox(1)")).toBeNull();
    expect(sanitizeExternalUrl("https://example.com/path?a=1")).toBe("https://example.com/path?a=1");
    expect(sanitizeExternalUrl("mailto:test@example.com")).toBe("mailto:test@example.com");
  });

  it("calcula límites de día respetando DST en Europe/Madrid", () => {
    expect(isValidIanaTimeZone("Europe/Madrid")).toBe(true);
    expect(isValidIanaTimeZone("Mars/Olympus")).toBe(false);

    // 2026-06-15 22:30 UTC es 2026-06-16 00:30 en Madrid (CEST = UTC+2)
    const summerMidnightPlus = new Date("2026-06-15T22:30:00.000Z");
    expect(getZonedDateKey(summerMidnightPlus, "Europe/Madrid")).toBe("2026-06-16");

    const summerBounds = getZonedDayBounds(summerMidnightPlus, "Europe/Madrid");
    expect(summerBounds.dateKey).toBe("2026-06-16");
    expect(summerBounds.timeMin).toBe("2026-06-15T22:00:00.000Z");
    expect(summerBounds.timeMax).toBe("2026-06-16T21:59:59.999Z");

    // 2026-01-15 23:30 UTC es 2026-01-16 00:30 en Madrid (CET = UTC+1)
    const winterMidnightPlus = new Date("2026-01-15T23:30:00.000Z");
    const winterBounds = getZonedDayBounds(winterMidnightPlus, "Europe/Madrid");
    expect(winterBounds.dateKey).toBe("2026-01-16");
    expect(winterBounds.timeMin).toBe("2026-01-15T23:00:00.000Z");
    expect(winterBounds.timeMax).toBe("2026-01-16T22:59:59.999Z");

    const midnightParts = getZonedTimeParts(winterMidnightPlus, "Europe/Madrid");
    expect(midnightParts.time24).toBe("00:30");
    expect(midnightParts.dayPeriod).toBe("madrugada");

    const afternoonInstant = new Date("2026-12-09T15:06:48.000Z"); // 16:06 CET en Madrid
    const formattedCtx = formatZonedDateTimeContext(afternoonInstant, "Europe/Madrid");
    expect(formattedCtx).toContain("2026-12-09");
    expect(formattedCtx).toContain("16:06");
    expect(formattedCtx).toContain("tarde");
    expect(formattedCtx).toContain("Europe/Madrid");
  });
});

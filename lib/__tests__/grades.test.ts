import { describe, expect, it } from "vitest";
import {
  applyScienceBach2Preset,
  calculatePauProjection,
  computeSubjectSummary,
  DEFAULT_GRADES_STATE,
  formatGradesSummaryForAI,
  mergeStudySubjectsIntoGrades,
  sanitizeGradesState,
} from "@/lib/grades";
import type { AcademicGradesState, GradeEntry, GradeSubject } from "@/lib/types";

function makeSubject(overrides: Partial<GradeSubject> & { id: string; name: string }): GradeSubject {
  return {
    color: "#0A84FF",
    stage: "2bach",
    inPauAcceso: false,
    pauWeight: 0,
    includeInAverage: true,
    pauSimulatedScore: null,
    linkedSubjectId: null,
    position: 0,
    ...overrides,
  };
}

function makeEntry(
  overrides: Partial<GradeEntry> & { id: string; subjectId: string; score: number },
): GradeEntry {
  return {
    title: "Examen",
    weight: 1,
    term: "1ev",
    date: "2026-12-09",
    createdAt: "2026-12-09T10:00:00.000Z",
    updatedAt: "2026-12-09T10:00:00.000Z",
    ...overrides,
  };
}

describe("academic grades & PAU calculator", () => {
  it("calcula medias ponderadas por evaluación y prioridad de nota final", () => {
    const subj = makeSubject({ id: "math", name: "Matemáticas II" });
    const entries: GradeEntry[] = [
      makeEntry({ id: "e1", subjectId: "math", score: 8.0, weight: 30, term: "1ev" }),
      makeEntry({ id: "e2", subjectId: "math", score: 9.0, weight: 70, term: "1ev" }),
      makeEntry({ id: "e3", subjectId: "math", score: 9.5, weight: 1, term: "2ev" }),
    ];

    const summary = computeSubjectSummary(subj, entries);
    expect(summary.termAverages["1ev"]).toBeCloseTo(8.7, 5);
    expect(summary.termAverages["2ev"]).toBeCloseTo(9.5, 5);
    // Media entre 1.ª Ev (8.7) y 2.ª Ev (9.5)
    expect(summary.courseAverage).toBeCloseTo(9.1, 5);

    const withFinal = computeSubjectSummary(subj, [
      ...entries,
      makeEntry({ id: "e4", subjectId: "math", score: 9.4, weight: 1, term: "final" }),
    ]);
    expect(withFinal.courseAverage).toBeCloseTo(9.4, 5);
  });

  it("aplica la fórmula PAU sobre 14 con meta 13.00, top-2 específicas y mínimo >= 5.0", () => {
    const subjects: GradeSubject[] = [
      makeSubject({ id: "mat", name: "Matemáticas II", inPauAcceso: true, pauWeight: 0.2 }),
      makeSubject({ id: "fis", name: "Física", inPauAcceso: false, pauWeight: 0.2 }),
      makeSubject({ id: "tic", name: "TIC II", inPauAcceso: false, pauWeight: 0.1 }),
      makeSubject({ id: "len", name: "Lengua II", inPauAcceso: true, pauWeight: 0 }),
      makeSubject({ id: "his", name: "Historia de España", inPauAcceso: true, pauWeight: 0 }),
      makeSubject({ id: "ing", name: "Inglés II", inPauAcceso: true, pauWeight: 0 }),
    ];

    const entries: GradeEntry[] = [
      makeEntry({ id: "m1", subjectId: "mat", score: 9.5, term: "1ev" }),
      makeEntry({ id: "f1", subjectId: "fis", score: 9.0, term: "1ev" }),
      makeEntry({ id: "t1", subjectId: "tic", score: 9.8, term: "1ev" }), // 9.8*0.1 = 0.98 < 1.80 -> no entra en top-2
      makeEntry({ id: "l1", subjectId: "len", score: 8.5, term: "1ev" }),
      makeEntry({ id: "h1", subjectId: "his", score: 9.0, term: "1ev" }),
      makeEntry({ id: "i1", subjectId: "ing", score: 9.4, term: "1ev" }),
    ];

    const state: AcademicGradesState = {
      subjects,
      entries,
      pau: {
        ...DEFAULT_GRADES_STATE.pau,
        targetScore: 13,
        bach1Average: 9.2,
      },
      updatedAt: "2026-12-09T12:00:00.000Z",
    };

    const proj = calculatePauProjection(state);
    // Media 2º Bach = (9.5 + 9.0 + 9.8 + 8.5 + 9.0 + 9.4) / 6 = 55.2 / 6 = 9.2
    expect(proj.bach2Average).toBeCloseTo(9.2, 4);
    expect(proj.nmbProjected).toBeCloseTo(9.2, 4);
    expect(proj.bachContribution).toBeCloseTo(5.52, 4);

    // Fase Acceso = (9.5 + 8.5 + 9.0 + 9.4) / 4 = 36.4 / 4 = 9.1
    expect(proj.accesoAverage).toBeCloseTo(9.1, 4);
    expect(proj.accesoContribution).toBeCloseTo(3.64, 4);

    // Top 2 específicas: Mat (9.5*0.2 = 1.90) + Fis (9.0*0.2 = 1.80) = 3.70
    expect(proj.bestSpecifics.map((b) => b.subject.id)).toEqual(["mat", "fis"]);
    expect(proj.specificContribution).toBeCloseTo(3.7, 4);

    // Total = 5.52 + 3.64 + 3.70 = 12.86
    expect(proj.projectedTotal).toBeCloseTo(12.86, 4);
    expect(proj.deltaToTarget).toBeCloseTo(-0.14, 4);
    expect(proj.status).toBe("close");
    // Con NMB 9.2 (5.52 pts) y pendiente PAU 0.8 (0.4 + 0.2 + 0.2), para 13.00: (13 - 5.52)/0.8 = 9.35
    expect(proj.requiredPauAvgWithCurrentNmb).toBeCloseTo(9.35, 4);
  });

  it("excluye específicas por debajo de 5.0 y avisa si el techo NMB no alcanza el objetivo", () => {
    const state: AcademicGradesState = {
      subjects: [
        makeSubject({ id: "mat", name: "Matemáticas II", inPauAcceso: true, pauWeight: 0.2 }),
        makeSubject({ id: "fis", name: "Física", inPauAcceso: false, pauWeight: 0.2 }),
      ],
      entries: [
        makeEntry({ id: "m1", subjectId: "mat", score: 8.0, term: "1ev" }),
        makeEntry({ id: "f1", subjectId: "fis", score: 4.5, term: "1ev" }), // < 5.0 no pondera
      ],
      pau: {
        ...DEFAULT_GRADES_STATE.pau,
        targetScore: 13,
        bach1Average: 8.0,
      },
      updatedAt: "",
    };

    const proj = calculatePauProjection(state);
    expect(proj.bestSpecifics.map((s) => s.subject.id)).toEqual(["mat"]);
    expect(proj.specificContribution).toBeCloseTo(1.6, 4);
    // NMB = (8.0 + (8.0+4.5)/2)/2 = (8.0 + 6.25)/2 = 7.125 -> 0.6*7.125 = 4.275
    // Max con 0.8*10 = 8 -> 4.275 + 8 = 12.275 < 13.00
    expect(proj.maxReachableWithCurrentNmb).toBeLessThan(13);
    expect(proj.status).toBe("needs_push");
  });

  it("da prioridad a simulación manual PAU sobre simulacros y curso", () => {
    const subj = makeSubject({
      id: "mat",
      name: "Matemáticas II",
      inPauAcceso: true,
      pauWeight: 0.2,
      pauSimulatedScore: 9.75,
    });
    const summary = computeSubjectSummary(subj, [
      makeEntry({ id: "e1", subjectId: "mat", score: 8.5, term: "1ev" }),
      makeEntry({ id: "e2", subjectId: "mat", score: 9.1, term: "pau_sim" }),
    ]);
    expect(summary.courseAverage).toBeCloseTo(8.5, 4);
    expect(summary.pauSimAverage).toBeCloseTo(9.1, 4);
    expect(summary.effectivePauScore).toBeCloseTo(9.75, 4);
    expect(summary.effectivePauSource).toBe("manual");
  });

  it("crea plantilla Ciencias e importa asignaturas desde Estudio sin duplicados", () => {
    const withPreset = applyScienceBach2Preset(DEFAULT_GRADES_STATE);
    expect(withPreset.subjects.length).toBeGreaterThanOrEqual(8);
    expect(withPreset.pau.targetScore).toBe(13);

    const merged = mergeStudySubjectsIntoGrades(withPreset, [
      {
        id: "s-math",
        name: "Matemáticas II",
        color: "#0A84FF",
        icon: "sigma",
        position: 0,
        createdAt: "",
        updatedAt: "",
      },
      {
        id: "s-chem",
        name: "Química",
        color: "#30D158",
        icon: "flask-conical",
        position: 1,
        createdAt: "",
        updatedAt: "",
      },
    ]);

    expect(merged.subjects).toHaveLength(withPreset.subjects.length + 1);
    const chem = merged.subjects.find((s) => s.name === "Química");
    expect(chem?.pauWeight).toBe(0.2);

    const summaryText = formatGradesSummaryForAI(merged);
    expect(summaryText).toContain("Meta: 13.00 / 14");
    expect(summaryText).toContain("Química");
  });

  it("sanea estados corruptos devolviendo valores seguros", () => {
    const clean = sanitizeGradesState({
      subjects: [{ id: "s1", name: "Física", pauWeight: 0.2, inPauAcceso: false }],
      entries: [
        { id: "e1", subjectId: "s1", score: 15, weight: -2, term: "invalid", date: "bad" },
        { id: "e2", subjectId: "missing", score: 8 },
      ],
      pau: { targetScore: 99, bach1Average: -3 },
    });

    expect(clean.subjects).toHaveLength(1);
    expect(clean.entries).toHaveLength(1);
    expect(clean.entries[0].score).toBe(10);
    expect(clean.entries[0].weight).toBe(1);
    expect(clean.pau.targetScore).toBe(14);
    expect(clean.pau.bach1Average).toBe(0);
  });
});

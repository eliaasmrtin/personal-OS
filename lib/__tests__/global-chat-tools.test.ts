import { describe, expect, it } from "vitest";
import { GLOBAL_APP_DATA_TOOLS, tryHandleGlobalAppDataTool } from "@/lib/ai-action-tools";

describe("global app AI tools", () => {
  it("expone herramientas de Estudio, Economía y Agenda sin herramientas exclusivas del visor activo", () => {
    const names = new Set(GLOBAL_APP_DATA_TOOLS.map((t) => t.name));

    // Estudio + Flashcards + Exámenes
    expect(names.has("create_subject")).toBe(true);
    expect(names.has("create_note")).toBe(true);
    expect(names.has("update_note")).toBe(true);
    expect(names.has("create_flashcard")).toBe(true);
    expect(names.has("create_exam")).toBe(true);
    expect(names.has("record_grade")).toBe(true);
    expect(names.has("update_pau_goal")).toBe(true);
    // Economía
    expect(names.has("create_transaction")).toBe(true);
    expect(names.has("upsert_position")).toBe(true);
    // Agenda
    expect(names.has("create_calendar_event")).toBe(true);
    expect(names.has("send_email")).toBe(true);

    // Excluye herramientas que requieren editor o PDF visor montado en /estudio
    expect(names.has("update_active_note")).toBe(false);
    expect(names.has("pdf_add_annotations")).toBe(false);
  });

  it("construye ClientAIAction válidos para Estudio, Flashcards, Exámenes, Economía y Agenda", () => {
    const noteUpdate = tryHandleGlobalAppDataTool("update_note", {
      noteIdOrTitle: "Integrales",
      mode: "append",
      content: "## Nueva sección",
    });
    expect(noteUpdate?.clientAction).toMatchObject({
      domain: "study",
      mode: "auto",
      kind: "study.update_note",
      payload: { noteIdOrTitle: "Integrales", mode: "append", content: "## Nueva sección" },
    });

    const flashcard = tryHandleGlobalAppDataTool("create_flashcard", {
      subjectIdOrName: "Matemáticas",
      front: "$\\int e^x dx$",
      back: "$e^x + C$",
      tags: ["cálculo"],
    });
    expect(flashcard?.clientAction).toMatchObject({
      domain: "study",
      mode: "auto",
      kind: "study.create_flashcard",
    });

    const exam = tryHandleGlobalAppDataTool("create_exam", {
      title: "Parcial Física",
      examDate: "2026-06-20",
      modality: "pau",
      subjectNames: ["Física"],
    });
    expect(exam?.clientAction).toMatchObject({
      domain: "study",
      mode: "auto",
      kind: "study.create_exam",
    });

    const tx = tryHandleGlobalAppDataTool("create_transaction", {
      type: "expense",
      amount: 18.5,
      category: "Comida",
      note: "Almuerzo",
    });
    expect(tx?.clientAction).toMatchObject({
      domain: "finance",
      mode: "auto",
      kind: "finance.create_transaction",
    });

    const mail = tryHandleGlobalAppDataTool("send_email", {
      to: "profe@example.com",
      subject: "Duda tutoría",
      body: "Hola, ¿podemos revisar el ejercicio 3?",
    });
    expect(mail?.clientAction).toMatchObject({
      domain: "workspace",
      mode: "confirm",
      kind: "workspace.send_email",
    });

    const grade = tryHandleGlobalAppDataTool("record_grade", {
      subjectName: "Física",
      title: "Parcial Ondas",
      score: 9.25,
      term: "1ev",
    });
    expect(grade?.clientAction).toMatchObject({
      domain: "study",
      mode: "auto",
      kind: "study.record_grade",
      payload: { subjectName: "Física", title: "Parcial Ondas", score: 9.25, term: "1ev" },
    });

    const pauGoal = tryHandleGlobalAppDataTool("update_pau_goal", {
      targetScore: 13,
      bach1Average: 9.15,
    });
    expect(pauGoal?.clientAction).toMatchObject({
      domain: "study",
      mode: "auto",
      kind: "study.update_pau_goal",
      payload: { targetScore: 13, bach1Average: 9.15 },
    });
  });

  it("rechaza argumentos incompletos con error descriptivo", () => {
    const missingCard = tryHandleGlobalAppDataTool("create_flashcard", { front: "Solo pregunta" });
    expect(missingCard?.clientAction).toBeUndefined();
    expect(missingCard?.result).toHaveProperty("error");

    expect(tryHandleGlobalAppDataTool("unknown_tool", {})).toBeNull();
  });
});

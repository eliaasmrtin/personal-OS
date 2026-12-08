import { describe, expect, it } from "vitest";
import { flashcardTypeLabel, parseRemNoteMarkdown } from "@/lib/remnote-parser";

describe("parseRemNoteMarkdown", () => {
  it("devuelve lista vacía con entradas vacías", () => {
    expect(parseRemNoteMarkdown("")).toEqual([]);
    expect(parseRemNoteMarkdown("   \n\n  ")).toEqual([]);
  });

  it("extrae operadores en línea >>, <<, <>, :: y ;;", () => {
    const md = [
      "# Biología",
      "- Mitocondria >> Central energética celular",
      "- ATP << Adenosín trifosfato",
      "- Osmosis <> Paso de agua por membrana semipermeable",
      "- Homeostasis :: Equilibrio interno dinámico",
      "- Célula eucariota:",
      "  - Núcleo ;; Contiene el material genético",
    ].join("\n");

    const cards = parseRemNoteMarkdown(md, "note-1");

    const fwd = cards.find((c) => c.cardType === "basic_forward");
    expect(fwd).toMatchObject({
      front: "Mitocondria",
      back: "Central energética celular",
      parentContext: "Biología",
    });

    const rev = cards.find((c) => c.cardType === "basic_reverse");
    expect(rev).toMatchObject({
      front: "Adenosín trifosfato",
      back: "ATP",
    });

    const bi = cards.filter((c) => c.cardType === "bidirectional");
    expect(bi).toHaveLength(2);
    expect(bi[0].front).toBe("Osmosis");
    expect(bi[1].front).toBe("Paso de agua por membrana semipermeable");

    const concepts = cards.filter((c) => c.cardType === "concept");
    expect(concepts).toHaveLength(2);
    expect(concepts[0].front).toBe("**Homeostasis**");
    expect(concepts[1].back).toBe("**Homeostasis**");

    const desc = cards.find((c) => c.cardType === "descriptor");
    expect(desc).toMatchObject({
      front: "**Célula eucariota** → Núcleo",
      back: "Contiene el material genético",
      parentContext: "Biología › Célula eucariota",
    });
  });

  it("extrae tarjetas multi-línea con >>> y :::", () => {
    const md = [
      "# Cálculo",
      "- Criterios de convergencia >>>",
      "  - Comparación directa",
      "  - Cociente de d'Alembert",
      "",
      "- Derivada :::",
      "  - Límite del cociente incremental",
    ].join("\n");

    const cards = parseRemNoteMarkdown(md, "note-ml");
    const mlFwd = cards.find((c) => c.front === "Criterios de convergencia");
    expect(mlFwd).toBeDefined();
    expect(mlFwd?.cardType).toBe("multiline");
    expect(mlFwd?.back).toContain("Comparación directa");
    expect(mlFwd?.back).toContain("d'Alembert");

    const conceptMl = cards.filter((c) => c.cardType === "multiline" && c.front === "**Derivada**");
    expect(conceptMl).toHaveLength(1);
    const reverseConcept = cards.find((c) => c.back === "**Derivada**");
    expect(reverseConcept?.front).toContain("Límite del cociente incremental");
  });

  it("extrae clozes simples y agrupados {{c1::...}}", () => {
    const md = [
      "La {{mitocondria}} produce ATP.",
      "En {{c1::Madrid}} el huso base es {{c2::CET}} y otra referencia es {{c1::España}}.",
    ].join("\n");

    const cards = parseRemNoteMarkdown(md, "note-cloze");
    expect(cards).toHaveLength(3);

    expect(cards[0].cardType).toBe("cloze");
    expect(cards[0].front).not.toContain("mitocondria");
    expect(cards[0].back).toContain("**mitocondria**");

    const c1 = cards[1];
    expect(c1.front).toContain("CET");
    expect(c1.front).not.toContain("Madrid");
    expect(c1.front).not.toContain("España");
    expect(c1.back).toContain("**Madrid**");
    expect(c1.back).toContain("**España**");

    const c2 = cards[2];
    expect(c2.front).toContain("Madrid");
    expect(c2.front).not.toContain("CET");
    expect(c2.back).toContain("**CET**");
  });

  it("ignora operadores dentro de bloques de código y LaTeX", () => {
    const md = [
      "```ts",
      "const shift = a >> b;",
      "```",
      "",
      "Ecuación $x >> y$ con operador matemático.",
      "",
      "$$",
      "f(x) :: g(x)",
      "$$",
      "",
      "Real >> Tarjeta válida",
    ].join("\n");

    const cards = parseRemNoteMarkdown(md, "note-math");
    expect(cards).toHaveLength(1);
    expect(cards[0].front).toBe("Real");
    expect(cards[0].back).toBe("Tarjeta válida");
  });

  it("genera sourceHash determinista y etiquetas en español", () => {
    const md = "# Tema\nPregunta >> Respuesta";
    const first = parseRemNoteMarkdown(md, "n1");
    const second = parseRemNoteMarkdown(md, "n1");
    expect(first[0].sourceHash).toBe(second[0].sourceHash);
    expect(first[0].sourceHash.startsWith("rn_")).toBe(true);

    expect(flashcardTypeLabel("basic_forward")).toBe("Básica (>>)");
    expect(flashcardTypeLabel("cloze")).toBe("Huecos ({{}})");
    expect(flashcardTypeLabel("image_occlusion")).toBe("Oclusión de imagen");
  });
});

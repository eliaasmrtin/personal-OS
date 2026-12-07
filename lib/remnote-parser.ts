/**
 * Parser exacto de sintaxis RemNote con soporte completo de Markdown + LaTeX ($...$ y $$...$$).
 *
 * Sintaxis soportada:
 *   1. Básicas direccionales e inversas:
 *      - `Pregunta >> Respuesta`        (solo adelante)
 *      - `Pregunta << Respuesta`        (solo inversa: pregunta el lado derecho)
 *      - `Concepto <> Definición`       (bidireccional: A→B y B→A)
 *   2. Concepto y Descriptor (clásicos RemNote):
 *      - `Concepto :: Definición`       (concepto en negrita; bidireccional A→B y B→A)
 *      - `Descriptor ;; Valor`          (toma el encabezado/padre como contexto: "Padre → Descriptor")
 *   3. Multi-línea:
 *      - Líneas terminadas en `>>>`, `<<<`, `<->` o `:::`
 *      - Captura líneas/viñetas hijas indentadas o del bloque siguiente hasta línea en blanco
 *   4. Cloze / Rellenar huecos:
 *      - `{{texto}}` y `{{c1::texto}}` (soporta LaTeX con llaves anidadas dentro, ej. `{{$\frac{a}{b}$}}`)
 *      - Genera 1 tarjeta por grupo de hueco; oculta solo ese grupo con `{{CLOZE_BLANK}}`
 */

import type { FlashcardType } from "./types";

/** Marcador especial para renderizar el hueco `[ ... ]` con estilo propio en el anverso. */
export const CLOZE_BLANK_TOKEN = "⟦ … ⟧";

export interface ParsedFlashcard {
  /** Hash determinista para sincronizar sin perder el historial FSRS. */
  sourceHash: string;
  cardType: FlashcardType;
  front: string;
  back: string;
  /** Ruta jerárquica de encabezados/padres (ej. "Célula › Mitocondria"). */
  parentContext: string;
  /** Línea aproximada en el apunte (1-indexed). */
  lineNumber: number;
}

/** Hash FNV-1a 32-bit determinista (puro JS, funciona en cliente y servidor). */
function fnv1a(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function normalizeForHash(text: string): string {
  return text.trim().replace(/\s+/g, " ").toLowerCase();
}

/** Quita prefijo de viñeta o lista numerada (`- `, `* `, `+ `, `1. `). */
function stripListPrefix(line: string): string {
  return line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "").trim();
}

function getIndent(line: string): number {
  let count = 0;
  for (const ch of line) {
    if (ch === " ") count += 1;
    else if (ch === "\t") count += 2;
    else break;
  }
  return count;
}

/**
 * Busca el primer operador fuera de fórmulas LaTeX (`$...$`, `$$...$$`) y código inline (`` `...` ``).
 * Devuelve el índice y el operador encontrado, o `null`.
 */
function findOperatorOutsideMath(
  text: string,
  operators: readonly string[],
): { index: number; op: string } | null {
  let inInlineCode = false;
  let inDisplayMath = false;
  let inInlineMath = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    // Escape con barra invertida (fuera de código)
    if (!inInlineCode && ch === "\\" && i + 1 < text.length) {
      i += 1;
      continue;
    }

    if (!inInlineMath && !inDisplayMath && ch === "`") {
      inInlineCode = !inInlineCode;
      continue;
    }

    if (!inInlineCode && ch === "$") {
      if (next === "$") {
        if (!inInlineMath) {
          inDisplayMath = !inDisplayMath;
          i += 1;
          continue;
        }
      } else if (!inDisplayMath) {
        inInlineMath = !inInlineMath;
        continue;
      }
    }

    if (inInlineCode || inInlineMath || inDisplayMath) continue;

    for (const op of operators) {
      if (text.startsWith(op, i)) {
        // Evitar que `::` dentro de `{{c1::texto}}` sea tratado como operador Concepto
        if (op === "::") {
          const before = text.slice(0, i);
          const openCloze = before.lastIndexOf("{{");
          const closeCloze = before.lastIndexOf("}}");
          if (openCloze > closeCloze) {
            continue;
          }
        }
        // Evitar que `>>` o `<<` coincida con `>>>` o `<<<` (los multi-línea se detectan antes, pero por seguridad)
        if ((op === ">>" && text.startsWith(">>>", i)) || (op === "<<" && text.startsWith("<<<", i))) {
          continue;
        }
        if (op === "::" && text.startsWith(":::", i)) {
          continue;
        }
        // Evitar URLs tipo https://...
        if (op === "::" && text[i - 1] === ":") continue;

        return { index: i, op };
      }
    }
  }

  return null;
}

interface ClozeMatch {
  start: number;
  end: number;
  groupId: string;
  answer: string;
  raw: string;
}

/**
 * Extrae todos los huecos `{{...}}` y `{{c1::...}}` respetando llaves anidadas de LaTeX (`\frac{a}{b}`, `e^{x}`).
 */
function extractClozes(text: string): ClozeMatch[] {
  const matches: ClozeMatch[] = [];
  let inInlineCode = false;
  let autoGroup = 0;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "`") {
      inInlineCode = !inInlineCode;
      continue;
    }
    if (inInlineCode) continue;

    if (ch === "{" && text[i + 1] === "{") {
      // Buscar el cierre `}}` correspondiente contando profundidad de `{` y `}`
      let depth = 0;
      let j = i + 2;
      let foundEnd = -1;

      while (j < text.length) {
        if (text[j] === "\\" && j + 1 < text.length) {
          j += 2;
          continue;
        }
        if (text[j] === "{") {
          depth += 1;
          j += 1;
          continue;
        }
        if (text[j] === "}") {
          if (depth === 0 && text[j + 1] === "}") {
            foundEnd = j + 2;
            break;
          }
          if (depth > 0) depth -= 1;
          j += 1;
          continue;
        }
        j += 1;
      }

      if (foundEnd !== -1) {
        const inner = text.slice(i + 2, foundEnd - 2);
        if (inner.trim().length > 0) {
          const numbered = inner.match(/^c(\d+)::([\s\S]+)$/);
          let groupId: string;
          let answer: string;
          if (numbered) {
            groupId = `c${numbered[1]}`;
            answer = numbered[2].trim();
          } else {
            autoGroup += 1;
            groupId = `auto${autoGroup}`;
            answer = inner.trim();
          }
          if (answer.length > 0) {
            matches.push({
              start: i,
              end: foundEnd,
              groupId,
              answer,
              raw: text.slice(i, foundEnd),
            });
          }
        }
        i = foundEnd - 1;
      }
    }
  }

  return matches;
}

/**
 * Cuenta los delimitadores `$$` no escapados fuera de código inline en una línea.
 */
function countUnescapedDisplayMath(line: string): number {
  let count = 0;
  let inInlineCode = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (!inInlineCode && ch === "\\" && i + 1 < line.length) {
      i += 1;
      continue;
    }
    if (ch === "`") {
      inInlineCode = !inInlineCode;
      continue;
    }
    if (!inInlineCode && ch === "$" && line[i + 1] === "$") {
      count += 1;
      i += 1;
    }
  }
  return count;
}

/**
 * Indica si la posición `targetIndex` cae dentro de `$...$` o `$$...$$`.
 */
function isInsideMathAt(text: string, targetIndex: number): boolean {
  let inInlineCode = false;
  let inDisplayMath = false;
  let inInlineMath = false;

  for (let i = 0; i < targetIndex && i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (!inInlineCode && ch === "\\" && i + 1 < text.length) {
      i += 1;
      continue;
    }
    if (!inInlineMath && !inDisplayMath && ch === "`") {
      inInlineCode = !inInlineCode;
      continue;
    }
    if (!inInlineCode && ch === "$") {
      if (next === "$") {
        if (!inInlineMath) {
          inDisplayMath = !inDisplayMath;
          i += 1;
          continue;
        }
      } else if (!inDisplayMath) {
        inInlineMath = !inInlineMath;
        continue;
      }
    }
  }

  return inDisplayMath || inInlineMath;
}

/** Construye anverso y reverso para un grupo concreto de Cloze. */
function buildClozeCard(
  text: string,
  matches: ClozeMatch[],
  targetGroupId: string,
): { front: string; back: string } {
  let front = "";
  let back = "";
  let cursor = 0;

  for (const m of matches) {
    front += text.slice(cursor, m.start);
    back += text.slice(cursor, m.start);

    if (m.groupId === targetGroupId) {
      const inMath = isInsideMathAt(text, m.start);
      if (inMath) {
        front += `\\text{${CLOZE_BLANK_TOKEN}}`;
        back += m.answer;
      } else {
        front += `\`${CLOZE_BLANK_TOKEN}\``;
        // En el reverso destacamos la respuesta; si contiene $ o $$ no envolvemos en ** para no romper KaTeX
        const hasMath = m.answer.includes("$");
        back += hasMath ? m.answer : `**${m.answer}**`;
      }
    } else {
      front += m.answer;
      back += m.answer;
    }

    cursor = m.end;
  }

  front += text.slice(cursor);
  back += text.slice(cursor);

  return { front: front.trim(), back: back.trim() };
}

/** Elimina marcadores `{{...}}` / `{{c1::...}}` dejando el texto limpio para usarlo como contexto padre. */
function stripClozeMarkers(text: string): string {
  const matches = extractClozes(text);
  if (matches.length === 0) return text;
  let out = "";
  let cursor = 0;
  for (const m of matches) {
    out += text.slice(cursor, m.start) + m.answer;
    cursor = m.end;
  }
  out += text.slice(cursor);
  return out;
}

/** Formatea un concepto en negrita sin romper fórmulas LaTeX ni doble negrita. */
function formatConceptBold(concept: string): string {
  const trimmed = concept.trim();
  if (!trimmed) return trimmed;
  if (trimmed.startsWith("**") && trimmed.endsWith("**")) return trimmed;
  if (trimmed.includes("$$")) return trimmed;
  return `**${trimmed}**`;
}

/**
 * Parsea el contenido Markdown de un apunte y devuelve todas las flashcards RemNote detectadas.
 */
export function parseRemNoteMarkdown(markdown: string, noteId = "note"): ParsedFlashcard[] {
  if (!markdown || !markdown.trim()) return [];

  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const cards: ParsedFlashcard[] = [];
  const hashCounts = new Map<string, number>();

  // Pila de encabezados (# .. ######) para construir contexto jerárquico
  const headingStack: { level: number; text: string }[] = [];
  // Pila de viñetas padre (indent -> texto) para descriptores anidados
  const bulletStack: { indent: number; text: string }[] = [];

  let inFence = false;
  let inDisplayMathBlock = false;

  function currentContext(includeBullet = true): string {
    const parts = headingStack.map((h) => h.text);
    if (includeBullet && bulletStack.length > 0) {
      parts.push(...bulletStack.map((b) => b.text));
    }
    return parts.join(" › ");
  }

  function pushCard(
    cardType: FlashcardType,
    front: string,
    back: string,
    parentContext: string,
    lineNumber: number,
    variantKey: string,
  ) {
    const cleanFront = front.trim();
    const cleanBack = back.trim();
    if (!cleanFront || !cleanBack) return;

    const baseKey = `${noteId}|${cardType}|${variantKey}|${normalizeForHash(parentContext)}|${normalizeForHash(cleanFront)}`;
    const seen = hashCounts.get(baseKey) ?? 0;
    hashCounts.set(baseKey, seen + 1);
    const sourceHash = `rn_${fnv1a(`${baseKey}#${seen}`)}`;

    cards.push({
      sourceHash,
      cardType,
      front: cleanFront,
      back: cleanBack,
      parentContext,
      lineNumber,
    });
  }

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    // Control de bloques de código ```
    if (/^```/.test(trimmed)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    // Control de bloques LaTeX multilínea $$ ... $$ (soporta delimitadores solos o con contenido)
    const displayMathTokens = countUnescapedDisplayMath(rawLine);
    if (inDisplayMathBlock) {
      if (trimmed === "$$" || displayMathTokens % 2 === 1) {
        inDisplayMathBlock = false;
      }
      continue;
    }
    if (trimmed === "$$" || displayMathTokens % 2 === 1) {
      inDisplayMathBlock = true;
      continue;
    }

    // Línea vacía: limpia pila de viñetas
    if (!trimmed) {
      bulletStack.length = 0;
      continue;
    }

    // Encabezados Markdown (# ... ######)
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const headingText = stripClozeMarkers(headingMatch[2].trim().replace(/\s+#+$/, ""));
      while (headingStack.length > 0 && headingStack[headingStack.length - 1].level >= level) {
        headingStack.pop();
      }
      headingStack.push({ level, text: headingText });
      bulletStack.length = 0;
      // Si el propio encabezado contiene Cloze, también lo generamos
      const headingClozes = extractClozes(headingMatch[2].trim());
      if (headingClozes.length > 0) {
        const parentCtx = headingStack.slice(0, -1).map((h) => h.text).join(" › ");
        const seenGroups = new Set<string>();
        for (const m of headingClozes) {
          if (seenGroups.has(m.groupId)) continue;
          seenGroups.add(m.groupId);
          const { front, back } = buildClozeCard(headingMatch[2].trim(), headingClozes, m.groupId);
          pushCard("cloze", front, back, parentCtx, i + 1, `cloze:${m.groupId}`);
        }
      }
      continue;
    }

    // Ignorar reglas horizontales y filas de tabla Markdown
    if (/^[-*_]{3,}$/.test(trimmed) || (trimmed.startsWith("|") && trimmed.endsWith("|"))) {
      continue;
    }

    const indent = getIndent(rawLine);
    while (bulletStack.length > 0 && bulletStack[bulletStack.length - 1].indent >= indent) {
      bulletStack.pop();
    }

    const content = stripListPrefix(rawLine);
    const lineNum = i + 1;

    // -------------------------------------------------------------------------
    // 1. Multi-línea: línea acabada en `>>>`, `<<<`, `<->` o `:::`
    // -------------------------------------------------------------------------
    const multilineMatch = content.match(/^(.+?)\s*(>>>|<<<|<->|:::)\s*$/);
    if (multilineMatch) {
      const promptRaw = multilineMatch[1].trim();
      const op = multilineMatch[2];
      const childLines: string[] = [];

      let j = i + 1;
      while (j < lines.length) {
        const nextRaw = lines[j];
        const nextTrimmed = nextRaw.trim();
        if (!nextTrimmed) break;
        if (/^#{1,6}\s+/.test(nextTrimmed)) break;
        if (/^[-*_]{3,}$/.test(nextTrimmed)) break;

        const nextIndent = getIndent(nextRaw);
        const isListItem = /^\s*(?:[-*+]|\d+[.)])\s+/.test(nextRaw);

        // Si el padre está indentado, capturamos hijos más indentados; si el padre está a nivel 0,
        // capturamos líneas indentadas o viñetas consecutivas hasta línea en blanco.
        if (indent > 0 && nextIndent <= indent) break;
        if (indent === 0 && nextIndent === 0 && !isListItem && childLines.length > 0) {
          // Permitimos bloques de continuación (como $$...$$ o texto del mismo bloque) si no tienen operador RemNote
          const hasOwnOp = findOperatorOutsideMath(nextTrimmed, [">>", "<<", "<>", "::", ";;"]);
          if (hasOwnOp) break;
        }

        // Normalizamos indentación relativa para que MarkdownRenderer renderice listas limpias
        const normalized =
          indent > 0 ? nextRaw.slice(Math.min(nextIndent, indent + 2)) : nextRaw.trimStart();
        childLines.push(normalized);
        j += 1;
      }

      if (childLines.length > 0) {
        const ctx = currentContext(true);
        const bodyMd = childLines.join("\n").trim();

        if (op === ">>>") {
          pushCard("multiline", promptRaw, bodyMd, ctx, lineNum, "ml:fwd");
        } else if (op === "<<<") {
          pushCard("multiline", bodyMd, promptRaw, ctx, lineNum, "ml:rev");
        } else if (op === "<->") {
          pushCard("multiline", promptRaw, bodyMd, ctx, lineNum, "ml:bi:fwd");
          pushCard("multiline", bodyMd, promptRaw, ctx, lineNum, "ml:bi:rev");
        } else if (op === ":::") {
          const boldPrompt = formatConceptBold(promptRaw);
          pushCard("multiline", boldPrompt, bodyMd, ctx, lineNum, "ml:concept:fwd");
          pushCard("multiline", bodyMd, boldPrompt, ctx, lineNum, "ml:concept:rev");
        }

        // Avanzamos el cursor saltando las líneas ya capturadas como respuesta
        i = j - 1;
        continue;
      }
    }

    // -------------------------------------------------------------------------
    // 2. Operadores en línea: `>>`, `<<`, `<>`, `::`, `;;`
    // -------------------------------------------------------------------------
    const opMatch = findOperatorOutsideMath(content, ["<>", ">>", "<<", "::", ";;"]);
    if (opMatch) {
      const left = content.slice(0, opMatch.index).trim();
      const right = content.slice(opMatch.index + opMatch.op.length).trim();

      if (left && right) {
        const ctx = currentContext(true);

        if (opMatch.op === ">>") {
          pushCard("basic_forward", left, right, ctx, lineNum, "fwd");
        } else if (opMatch.op === "<<") {
          pushCard("basic_reverse", right, left, ctx, lineNum, "rev");
        } else if (opMatch.op === "<>") {
          pushCard("bidirectional", left, right, ctx, lineNum, "bi:fwd");
          pushCard("bidirectional", right, left, ctx, lineNum, "bi:rev");
        } else if (opMatch.op === "::") {
          const boldLeft = formatConceptBold(left);
          pushCard("concept", boldLeft, right, ctx, lineNum, "concept:fwd");
          pushCard("concept", right, boldLeft, ctx, lineNum, "concept:rev");
        } else if (opMatch.op === ";;") {
          const parentName =
            bulletStack.at(-1)?.text ?? headingStack.at(-1)?.text ?? "";
          const prompt = parentName ? `**${parentName}** → ${left}` : `**${left}**`;
          pushCard("descriptor", prompt, right, ctx, lineNum, "desc");
        }

        // También extraemos Cloze si hubiera huecos en el lado derecho o izquierdo
        const inlineClozes = extractClozes(content);
        if (inlineClozes.length > 0) {
          const cleanStatement = `${left} — ${right}`;
          const clozesInStatement = extractClozes(cleanStatement);
          const seenGroups = new Set<string>();
          for (const m of clozesInStatement) {
            if (seenGroups.has(m.groupId)) continue;
            seenGroups.add(m.groupId);
            const { front, back } = buildClozeCard(cleanStatement, clozesInStatement, m.groupId);
            pushCard("cloze", front, back, ctx, lineNum, `cloze:${m.groupId}`);
          }
        }

        continue;
      }
    }

    // -------------------------------------------------------------------------
    // 3. Cloze independiente (`{{texto}}` o `{{c1::texto}}`)
    // -------------------------------------------------------------------------
    const clozes = extractClozes(content);
    if (clozes.length > 0) {
      const ctx = currentContext(true);
      const seenGroups = new Set<string>();
      for (const m of clozes) {
        if (seenGroups.has(m.groupId)) continue;
        seenGroups.add(m.groupId);
        const { front, back } = buildClozeCard(content, clozes, m.groupId);
        pushCard("cloze", front, back, ctx, lineNum, `cloze:${m.groupId}`);
      }
      continue;
    }

    // Si es una línea de viñeta o texto padre sin operador, la guardamos como posible contexto para descriptores hijos
    if (/^\s*(?:[-*+]|\d+[.)])\s+/.test(rawLine) || trimmed.endsWith(":")) {
      const cleanLabel = stripClozeMarkers(content).replace(/:$/, "").trim();
      if (cleanLabel.length > 0 && cleanLabel.length <= 120) {
        bulletStack.push({ indent, text: cleanLabel });
      }
    }
  }

  return cards;
}

/** Etiqueta corta en español para cada tipo de tarjeta RemNote. */
export function flashcardTypeLabel(type: FlashcardType): string {
  switch (type) {
    case "basic_forward":
      return "Básica (>>)";
    case "basic_reverse":
      return "Inversa (<<)";
    case "bidirectional":
      return "Bidireccional (<>)";
    case "concept":
      return "Concepto (::)";
    case "descriptor":
      return "Descriptor (;;)";
    case "multiline":
      return "Multi-línea (>>>)";
    case "cloze":
      return "Huecos ({{}})";
    case "image_occlusion":
      return "Oclusión de imagen";
    case "manual":
      return "Manual";
  }
}

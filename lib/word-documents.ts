/**
 * Utilidades de importación, edición visual y exportación de documentos Word (.docx),
 * texto plano (.txt), RTF (.rtf) y Markdown (.md) en Modo Estudio.
 */

export type NoteEditorMode = "visual" | "write" | "split" | "read";

export interface ParsedWordOrTextDocument {
  title: string;
  markdown: string;
  format: "docx" | "txt" | "md" | "rtf" | "html";
}

const NOTE_MODE_PREFIX = "pos:note-editor-mode:";

export function getNoteEditorModePref(noteId: string): NoteEditorMode | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(`${NOTE_MODE_PREFIX}${noteId}`);
    if (raw === "visual" || raw === "write" || raw === "split" || raw === "read") {
      return raw;
    }
    return null;
  } catch {
    return null;
  }
}

export function setNoteEditorModePref(noteId: string, mode: NoteEditorMode): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(`${NOTE_MODE_PREFIX}${noteId}`, mode);
  } catch {
    // ignore storage errors
  }
}

export function isWordOrTextFilename(name: string, mimeType = ""): boolean {
  const lower = name.toLowerCase();
  const type = mimeType.toLowerCase();
  return (
    lower.endsWith(".docx") ||
    lower.endsWith(".doc") ||
    lower.endsWith(".rtf") ||
    lower.endsWith(".txt") ||
    lower.endsWith(".md") ||
    lower.endsWith(".markdown") ||
    type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    type === "application/msword" ||
    type === "application/rtf" ||
    type === "text/rtf" ||
    type === "text/plain" ||
    type === "text/markdown"
  );
}

// =============================================================================
// HTML / DOM -> Markdown
// =============================================================================

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function serializeInlineChildren(el: Element | DocumentFragment): string {
  let out = "";
  for (const child of Array.from(el.childNodes)) {
    out += serializeInlineNode(child);
  }
  return out;
}

function wrapInline(marker: string, inner: string): string {
  const leading = inner.match(/^\s*/)?.[0] ?? "";
  const trailing = inner.match(/\s*$/)?.[0] ?? "";
  const core = inner.slice(leading.length, inner.length - trailing.length);
  if (!core) return inner;
  return `${leading}${marker}${core}${marker}${trailing}`;
}

function serializeInlineNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.textContent ?? "").replace(/\u00a0/g, " ");
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  const el = node as Element;
  const tag = el.tagName.toLowerCase();

  if (tag === "br") return "\n";
  if (tag === "code") {
    const text = (el.textContent ?? "").replace(/\u00a0/g, " ");
    if (!text) return "";
    const fence = text.includes("`") ? "``" : "`";
    return `${fence}${text}${fence}`;
  }
  if (tag === "strong" || tag === "b") {
    return wrapInline("**", serializeInlineChildren(el));
  }
  if (tag === "em" || tag === "i") {
    return wrapInline("*", serializeInlineChildren(el));
  }
  if (tag === "del" || tag === "s" || tag === "strike") {
    return wrapInline("~~", serializeInlineChildren(el));
  }
  if (tag === "a") {
    const href = (el.getAttribute("href") || "").trim();
    const label = serializeInlineChildren(el).trim() || href;
    if (!href || /^javascript:/i.test(href)) return label;
    return `[${label}](${href})`;
  }
  if (tag === "img") {
    const src = (el.getAttribute("src") || "").trim();
    const alt = (el.getAttribute("alt") || "Imagen").replace(/[\[\]]/g, "").trim();
    if (!src) return "";
    return `![${alt}](${src})`;
  }
  if (tag === "span") {
    let inner = serializeInlineChildren(el);
    const style = (el.getAttribute("style") || "").toLowerCase();
    if (/font-weight\s*:\s*(bold|[6-9]00)/.test(style)) {
      inner = wrapInline("**", inner);
    }
    if (/font-style\s*:\s*italic/.test(style)) {
      inner = wrapInline("*", inner);
    }
    if (/text-decoration[^;]*line-through/.test(style)) {
      inner = wrapInline("~~", inner);
    }
    return inner;
  }
  return serializeInlineChildren(el);
}

function serializeList(listEl: Element, ordered: boolean, depth: number): string {
  const indent = "  ".repeat(depth);
  const lines: string[] = [];
  let index = 1;

  for (const child of Array.from(listEl.children)) {
    if (child.tagName.toLowerCase() !== "li") continue;
    const inlineParts: string[] = [];
    const nestedParts: string[] = [];

    for (const liChild of Array.from(child.childNodes)) {
      if (liChild.nodeType === Node.ELEMENT_NODE) {
        const subTag = (liChild as Element).tagName.toLowerCase();
        if (subTag === "ul") {
          nestedParts.push(serializeList(liChild as Element, false, depth + 1));
          continue;
        }
        if (subTag === "ol") {
          nestedParts.push(serializeList(liChild as Element, true, depth + 1));
          continue;
        }
      }
      inlineParts.push(serializeInlineNode(liChild));
    }

    const prefix = ordered ? `${index}. ` : "- ";
    const textLine = inlineParts.join("").replace(/\s*\n\s*/g, " ").trim();
    if (textLine || nestedParts.length > 0) {
      lines.push(`${indent}${prefix}${textLine}`);
      for (const nested of nestedParts) {
        if (nested.trim()) lines.push(nested);
      }
    }
    index += 1;
  }

  return lines.join("\n");
}

function serializeTable(tableEl: Element): string {
  const rows = Array.from(tableEl.querySelectorAll("tr"));
  if (rows.length === 0) return "";

  const matrix: string[][] = rows.map((tr) =>
    Array.from(tr.children)
      .filter((c) => c.tagName.toLowerCase() === "th" || c.tagName.toLowerCase() === "td")
      .map((cell) =>
        serializeInlineChildren(cell)
          .replace(/\n+/g, " ")
          .replace(/\|/g, "\\|")
          .replace(/\s+/g, " ")
          .trim(),
      ),
  );

  const colCount = matrix.reduce((max, r) => Math.max(max, r.length), 0);
  if (colCount === 0) return "";

  const normalizeRow = (cells: string[]) => {
    const padded = [...cells];
    while (padded.length < colCount) padded.push("");
    return `| ${padded.join(" | ")} |`;
  };

  const header = normalizeRow(matrix[0]);
  const separator = `| ${Array.from({ length: colCount }, () => "---").join(" | ")} |`;
  const body = matrix.slice(1).map(normalizeRow);

  return [header, separator, ...body].join("\n");
}

function serializeBlockChildren(container: Element): string[] {
  const blocks: string[] = [];
  let inlineBuffer = "";

  const flushInlineBuffer = () => {
    const cleaned = inlineBuffer
      .split("\n")
      .map((l) => l.trimEnd())
      .join("\n")
      .trim();
    inlineBuffer = "";
    if (cleaned) blocks.push(cleaned);
  };

  for (const node of Array.from(container.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) {
      inlineBuffer += (node.textContent ?? "").replace(/\u00a0/g, " ");
      continue;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) continue;
    const el = node as Element;
    const tag = el.tagName.toLowerCase();

    if (/^h[1-6]$/.test(tag)) {
      flushInlineBuffer();
      const level = Number(tag[1]);
      const text = serializeInlineChildren(el).replace(/\n+/g, " ").trim();
      if (text) blocks.push(`${"#".repeat(level)} ${text}`);
      continue;
    }

    if (tag === "p") {
      flushInlineBuffer();
      const text = serializeInlineChildren(el)
        .split("\n")
        .map((l) => l.trim())
        .join("\n")
        .trim();
      if (text) blocks.push(text);
      continue;
    }

    if (tag === "div" || tag === "section" || tag === "article" || tag === "main") {
      flushInlineBuffer();
      const hasBlockChild = Array.from(el.children).some((ch) =>
        /^(h[1-6]|p|div|ul|ol|blockquote|pre|table|hr)$/i.test(ch.tagName),
      );
      if (hasBlockChild) {
        blocks.push(...serializeBlockChildren(el));
      } else {
        const text = serializeInlineChildren(el).trim();
        if (text) blocks.push(text);
      }
      continue;
    }

    if (tag === "ul") {
      flushInlineBuffer();
      const listMd = serializeList(el, false, 0);
      if (listMd) blocks.push(listMd);
      continue;
    }

    if (tag === "ol") {
      flushInlineBuffer();
      const listMd = serializeList(el, true, 0);
      if (listMd) blocks.push(listMd);
      continue;
    }

    if (tag === "blockquote") {
      flushInlineBuffer();
      const innerBlocks = serializeBlockChildren(el);
      const text = innerBlocks.join("\n\n") || serializeInlineChildren(el).trim();
      if (text) {
        blocks.push(
          text
            .split("\n")
            .map((line) => `> ${line}`)
            .join("\n"),
        );
      }
      continue;
    }

    if (tag === "pre") {
      flushInlineBuffer();
      const codeEl = el.querySelector("code");
      const classAttr = codeEl?.getAttribute("class") || el.getAttribute("class") || "";
      const langMatch = classAttr.match(/language-([a-z0-9_-]+)/i);
      const lang = langMatch?.[1] ?? "";
      const raw = (codeEl?.textContent ?? el.textContent ?? "").replace(/\n$/, "");
      blocks.push(`\`\`\`${lang}\n${raw}\n\`\`\``);
      continue;
    }

    if (tag === "table") {
      flushInlineBuffer();
      const tableMd = serializeTable(el);
      if (tableMd) blocks.push(tableMd);
      continue;
    }

    if (tag === "hr") {
      flushInlineBuffer();
      blocks.push("---");
      continue;
    }

    inlineBuffer += serializeInlineNode(el);
  }

  flushInlineBuffer();
  return blocks;
}

export function editorDomToMarkdown(root: HTMLElement): string {
  const blocks = serializeBlockChildren(root);
  return blocks.join("\n\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function htmlStringToMarkdown(html: string): string {
  if (typeof DOMParser === "undefined") {
    return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, "text/html");
  doc.querySelectorAll("script, style, meta, link").forEach((el) => el.remove());
  return editorDomToMarkdown(doc.body);
}

// =============================================================================
// Markdown -> HTML seguro para VisualWordEditor
// =============================================================================

function formatInlineMarkdownToHtml(rawText: string): string {
  // Extraemos primero bloques de código inline `...` para no transformar dentro
  const codeSegments: string[] = [];
  let text = rawText.replace(/`([^`\n]+)`/g, (_, code: string) => {
    const idx = codeSegments.length;
    codeSegments.push(`<code>${escapeHtml(code)}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });

  // Escapar HTML del resto del texto
  text = escapeHtml(text);

  // Imágenes ![alt](url)
  text = text.replace(
    /!\[([^\]]*)\]\(([^)\s]+)\)/g,
    (_, alt: string, url: string) => {
      const cleanUrl = url.replace(/&amp;/g, "&");
      if (!/^(https?:\/\/|data:image\/)/i.test(cleanUrl)) return escapeHtml(alt);
      return `<img src="${escapeHtml(cleanUrl)}" alt="${alt}" />`;
    },
  );

  // Enlaces [label](url)
  text = text.replace(
    /\[([^\]]+)\]\(([^)\s]+)\)/g,
    (_, label: string, url: string) => {
      const cleanUrl = url.replace(/&amp;/g, "&");
      if (/^javascript:/i.test(cleanUrl)) return label;
      return `<a href="${escapeHtml(cleanUrl)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    },
  );

  // Negrita + cursiva
  text = text.replace(/\*\*\*([^*\n]+)\*\*\*/g, "<strong><em>$1</em></strong>");
  text = text.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  text = text.replace(/__([^_\n]+)__/g, "<strong>$1</strong>");
  text = text.replace(/~~([^~\n]+)~~/g, "<del>$1</del>");
  text = text.replace(/(^|[^\w*])\*([^*\n]+)\*(?=[^\w*]|$)/g, "$1<em>$2</em>");
  text = text.replace(/(^|[^\w_])_([^_\n]+)_(?=[^\w_]|$)/g, "$1<em>$2</em>");

  // Restaurar código inline
  text = text.replace(/\u0000CODE(\d+)\u0000/g, (_, idxStr: string) => {
    return codeSegments[Number(idxStr)] ?? "";
  });

  return text;
}

function isTableSeparatorLine(line: string): boolean {
  return /^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*(?:\s*:?-{2,}:?\s*\|?)?\s*$/.test(line);
}

function splitTableRowCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, "|").trim());
}

export function markdownToEditorHtml(markdown: string): string {
  const normalized = markdown.replace(/\r\n/g, "\n");
  if (!normalized.trim()) {
    return "<p><br></p>";
  }

  const lines = normalized.split("\n");
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Línea vacía
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Bloque de código con ```
    const fenceMatch = line.match(/^\s*```([a-zA-Z0-9_-]*)\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1];
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      const cls = lang ? ` class="language-${escapeHtml(lang)}"` : "";
      out.push(`<pre><code${cls}>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
      continue;
    }

    // Separador horizontal
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      out.push("<hr />");
      i += 1;
      continue;
    }

    // Encabezados # .. ######
    const headingMatch = line.match(/^\s*(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const lvl = Math.min(6, headingMatch[1].length);
      out.push(`<h${lvl}>${formatInlineMarkdownToHtml(headingMatch[2].trim())}</h${lvl}>`);
      i += 1;
      continue;
    }

    // Tabla GFM
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      isTableSeparatorLine(lines[i + 1])
    ) {
      const headers = splitTableRowCells(line);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
        bodyRows.push(splitTableRowCells(lines[i]));
        i += 1;
      }
      const thead = `<thead><tr>${headers
        .map((h) => `<th>${formatInlineMarkdownToHtml(h)}</th>`)
        .join("")}</tr></thead>`;
      const tbody = bodyRows.length
        ? `<tbody>${bodyRows
            .map(
              (r) =>
                `<tr>${headers
                  .map((_, cIdx) => `<td>${formatInlineMarkdownToHtml(r[cIdx] ?? "")}</td>`)
                  .join("")}</tr>`,
            )
            .join("")}</tbody>`
        : "";
      out.push(`<table>${thead}${tbody}</table>`);
      continue;
    }

    // Cita >
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i += 1;
      }
      out.push(
        `<blockquote><p>${quoteLines.map(formatInlineMarkdownToHtml).join("<br />")}</p></blockquote>`,
      );
      continue;
    }

    // Lista no ordenada
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(`<li>${formatInlineMarkdownToHtml(lines[i].replace(/^\s*[-*+]\s+/, ""))}</li>`);
        i += 1;
      }
      out.push(`<ul>${items.join("")}</ul>`);
      continue;
    }

    // Lista ordenada
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(
          `<li>${formatInlineMarkdownToHtml(lines[i].replace(/^\s*\d+[.)]\s+/, ""))}</li>`,
        );
        i += 1;
      }
      out.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    // Párrafo normal
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*(?:#{1,6}\s|```|>\s?|[-*+]\s|\d+[.)]\s|(?:-{3,}|\*{3,}|_{3,})\s*$)/.test(lines[i]) &&
      !(lines[i].includes("|") && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]))
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    if (paraLines.length > 0) {
      out.push(`<p>${paraLines.map(formatInlineMarkdownToHtml).join("<br />")}</p>`);
    }
  }

  return out.length > 0 ? out.join("") : "<p><br></p>";
}

// =============================================================================
// Parseo de archivos Word (.docx / .rtf / .txt / .md)
// =============================================================================

async function downscaleDataUriIfLarge(dataUri: string, maxChars = 110_000): Promise<string | null> {
  if (dataUri.length <= maxChars) return dataUri;
  if (typeof window === "undefined" || typeof document === "undefined") return null;

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        const scale = Math.min(1, 900 / Math.max(w, h));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const compressed = canvas.toDataURL("image/jpeg", 0.72);
        resolve(compressed.length <= 160_000 ? compressed : null);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = dataUri;
  });
}

function rtfToPlainText(rtf: string): string {
  const skipGroups = new Set([
    "fonttbl",
    "colortbl",
    "stylesheet",
    "info",
    "pict",
    "object",
    "header",
    "footer",
    "headerl",
    "headerr",
    "headerf",
    "footerl",
    "footerr",
    "footerf",
    "listtable",
    "listoverridetable",
    "revtbl",
    "rsidtbl",
    "fldinst",
  ]);

  const stack: Array<{ uc: number; skip: boolean }> = [{ uc: 1, skip: false }];
  let out = "";
  let i = 0;

  const current = () => stack[stack.length - 1] ?? { uc: 1, skip: false };

  while (i < rtf.length) {
    const ch = rtf[i];
    if (ch === "{") {
      stack.push({ ...current() });
      i += 1;
      continue;
    }
    if (ch === "}") {
      if (stack.length > 1) stack.pop();
      i += 1;
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      i += 1;
      continue;
    }
    if (ch === "\\") {
      i += 1;
      if (i >= rtf.length) break;
      const next = rtf[i];
      if (next === "\\" || next === "{" || next === "}") {
        if (!current().skip) out += next;
        i += 1;
        continue;
      }
      if (next === "*") {
        stack[stack.length - 1].skip = true;
        i += 1;
        continue;
      }
      if (next === "'") {
        const hex = rtf.slice(i + 1, i + 3);
        const code = Number.parseInt(hex, 16);
        if (!current().skip && Number.isFinite(code)) {
          out += String.fromCharCode(code);
        }
        i += 3;
        continue;
      }
      if (next === "~") {
        if (!current().skip) out += " ";
        i += 1;
        continue;
      }
      if (next === "-" || next === "_") {
        if (!current().skip && next === "_") out += "-";
        i += 1;
        continue;
      }

      const wordMatch = rtf.slice(i).match(/^([a-zA-Z]+)(-?\d+)? ?/);
      if (wordMatch) {
        const word = wordMatch[1];
        const param = wordMatch[2] ? Number.parseInt(wordMatch[2], 10) : undefined;
        i += wordMatch[0].length;

        if (skipGroups.has(word)) {
          stack[stack.length - 1].skip = true;
        } else if (word === "uc" && typeof param === "number") {
          stack[stack.length - 1].uc = Math.max(0, param);
        } else if (word === "u" && typeof param === "number") {
          const codePoint = param < 0 ? param + 65536 : param;
          if (!current().skip) out += String.fromCharCode(codePoint);
          // Saltar caracteres de reemplazo `uc`
          let skipCount = current().uc;
          while (skipCount > 0 && i < rtf.length && rtf[i] !== "{" && rtf[i] !== "}") {
            if (rtf[i] === "\\" && rtf[i + 1] === "'") {
              i += 4;
            } else {
              i += 1;
            }
            skipCount -= 1;
          }
        } else if (!current().skip) {
          if (word === "par" || word === "line") out += "\n";
          else if (word === "tab") out += "\t";
          else if (word === "emdash") out += "—";
          else if (word === "endash") out += "–";
          else if (word === "bullet") out += "- ";
        }
        continue;
      }
      i += 1;
      continue;
    }

    if (!current().skip) out += ch;
    i += 1;
  }

  return out.replace(/\n{3,}/g, "\n\n").trim();
}

export async function parseWordOrTextFile(file: File): Promise<ParsedWordOrTextDocument> {
  const lower = file.name.toLowerCase();
  const baseTitle =
    file.name.replace(/\.(docx|doc|rtf|txt|md|markdown|html|htm)$/i, "").trim() || file.name;

  if (lower.endsWith(".md") || lower.endsWith(".markdown")) {
    const raw = (await file.text()).replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
    return { title: baseTitle, markdown: raw, format: "md" };
  }

  if (lower.endsWith(".txt")) {
    const raw = (await file.text()).replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
    return { title: baseTitle, markdown: raw, format: "txt" };
  }

  if (lower.endsWith(".html") || lower.endsWith(".htm")) {
    const raw = await file.text();
    return { title: baseTitle, markdown: htmlStringToMarkdown(raw), format: "html" };
  }

  if (lower.endsWith(".rtf")) {
    const raw = await file.text();
    return { title: baseTitle, markdown: rtfToPlainText(raw), format: "rtf" };
  }

  const buffer = await file.arrayBuffer();
  const headerBytes = new Uint8Array(buffer.slice(0, 16));
  const asciiHead = String.fromCharCode(...headerBytes);

  // Detectar si un archivo .doc es en realidad RTF, HTML o DOCX (ZIP PK)
  if (asciiHead.startsWith("{\\rtf")) {
    const raw = new TextDecoder("utf-8").decode(buffer);
    return { title: baseTitle, markdown: rtfToPlainText(raw), format: "rtf" };
  }
  if (/^\s*<(?:!doctype|html|head|body)/i.test(asciiHead)) {
    const raw = new TextDecoder("utf-8").decode(buffer);
    return { title: baseTitle, markdown: htmlStringToMarkdown(raw), format: "html" };
  }
  if (lower.endsWith(".doc") && !(headerBytes[0] === 0x50 && headerBytes[1] === 0x4b)) {
    throw new Error(
      `"${file.name}" usa el formato binario antiguo .doc (Word 97-2003). Guárdalo como .docx desde Word o Google Docs para importarlo y editarlo aquí.`,
    );
  }

  // Archivo .docx
  const mammothMod = await import("mammoth");
  const mammoth = (mammothMod.default ?? mammothMod) as typeof mammothMod;

  const result = await mammoth.convertToHtml(
    { arrayBuffer: buffer },
    {
      convertImage: mammoth.images.imgElement(async (image) => {
        try {
          const base64 = await image.readAsBase64String();
          const mime = image.contentType || "image/png";
          const rawDataUrl = `data:${mime};base64,${base64}`;
          const safeSrc = await downscaleDataUriIfLarge(rawDataUrl);
          return safeSrc ? { src: safeSrc } : { src: "" };
        } catch {
          return { src: "" };
        }
      }),
    },
  );

  const markdown = htmlStringToMarkdown(result.value);
  return {
    title: baseTitle,
    markdown,
    format: "docx",
  };
}

// =============================================================================
// Exportación a Word (.docx) y Texto (.txt)
// =============================================================================

export function exportMarkdownToPlainText(title: string, markdown: string): string {
  const clean = markdown
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\*\*\*([^*]+)\*\*\*/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^>\s?/gm, "")
    .trim();
  const hasTitleAtStart =
    title.trim() && clean.toLowerCase().startsWith(title.trim().toLowerCase());
  return hasTitleAtStart || !title.trim() ? clean : `${title.trim()}\n\n${clean}`;
}

export async function exportMarkdownToDocxBlob(title: string, markdown: string): Promise<Blob> {
  const {
    BorderStyle,
    Document,
    ExternalHyperlink,
    HeadingLevel,
    Packer,
    Paragraph,
    ShadingType,
    Table,
    TableCell,
    TableRow,
    TextRun,
    WidthType,
  } = await import("docx");

  type ParagraphChildType = InstanceType<typeof TextRun> | InstanceType<typeof ExternalHyperlink>;

  function parseInlineRuns(raw: string): ParagraphChildType[] {
    const runs: ParagraphChildType[] = [];
    const tokenRe =
      /(\[[^\]]+\]\([^)\s]+\)|\*\*\*[^*]+\*\*\*|\*\*[^*]+\*\*|~~[^~]+~~|`[^`]+`|\*[^*]+\*)/g;
    let lastIndex = 0;

    for (const match of raw.matchAll(tokenRe)) {
      const idx = match.index ?? 0;
      if (idx > lastIndex) {
        runs.push(new TextRun({ text: raw.slice(lastIndex, idx) }));
      }
      const token = match[0];
      if (token.startsWith("[")) {
        const linkMatch = token.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
        if (linkMatch) {
          runs.push(
            new ExternalHyperlink({
              link: linkMatch[2],
              children: [
                new TextRun({
                  text: linkMatch[1],
                  style: "Hyperlink",
                  color: "0A84FF",
                  underline: {},
                }),
              ],
            }),
          );
        }
      } else if (token.startsWith("***") && token.endsWith("***")) {
        runs.push(new TextRun({ text: token.slice(3, -3), bold: true, italics: true }));
      } else if (token.startsWith("**") && token.endsWith("**")) {
        runs.push(new TextRun({ text: token.slice(2, -2), bold: true }));
      } else if (token.startsWith("~~") && token.endsWith("~~")) {
        runs.push(new TextRun({ text: token.slice(2, -2), strike: true }));
      } else if (token.startsWith("`") && token.endsWith("`")) {
        runs.push(
          new TextRun({
            text: token.slice(1, -1),
            font: "Consolas",
          }),
        );
      } else if (token.startsWith("*") && token.endsWith("*")) {
        runs.push(new TextRun({ text: token.slice(1, -1), italics: true }));
      }
      lastIndex = idx + token.length;
    }

    if (lastIndex < raw.length) {
      runs.push(new TextRun({ text: raw.slice(lastIndex) }));
    }
    if (runs.length === 0) {
      runs.push(new TextRun({ text: "" }));
    }
    return runs;
  }

  const children: Array<InstanceType<typeof Paragraph> | InstanceType<typeof Table>> = [];
  const normalized = markdown.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const cleanTitle = title.trim();
  const startsWithHeading = /^\s*#\s+/.test(normalized);

  if (cleanTitle && !startsWithHeading) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        spacing: { after: 200 },
        children: [new TextRun({ text: cleanTitle, bold: true })],
      }),
    );
  }

  const HEADING_MAP = [
    HeadingLevel.HEADING_1,
    HeadingLevel.HEADING_2,
    HeadingLevel.HEADING_3,
    HeadingLevel.HEADING_4,
    HeadingLevel.HEADING_5,
    HeadingLevel.HEADING_6,
  ];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Bloque de código
    if (/^\s*```/.test(line)) {
      i += 1;
      const codeLines: string[] = [];
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      for (const cl of codeLines) {
        children.push(
          new Paragraph({
            spacing: { before: 40, after: 40 },
            shading: { type: ShadingType.CLEAR, color: "auto", fill: "F3F4F6" },
            children: [new TextRun({ text: cl || " ", font: "Consolas", size: 20 })],
          }),
        );
      }
      continue;
    }

    // Separador horizontal
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      children.push(
        new Paragraph({
          border: {
            bottom: { style: BorderStyle.SINGLE, size: 6, color: "D1D5DB" },
          },
          spacing: { before: 120, after: 120 },
        }),
      );
      i += 1;
      continue;
    }

    // Encabezado
    const hMatch = line.match(/^\s*(#{1,6})\s+(.+)$/);
    if (hMatch) {
      const lvl = Math.min(6, hMatch[1].length);
      children.push(
        new Paragraph({
          heading: HEADING_MAP[lvl - 1],
          spacing: { before: 180, after: 100 },
          children: parseInlineRuns(hMatch[2].trim()),
        }),
      );
      i += 1;
      continue;
    }

    // Tabla GFM
    if (line.includes("|") && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) {
      const headerCells = splitTableRowCells(line);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
        bodyRows.push(splitTableRowCells(lines[i]));
        i += 1;
      }
      const allRows = [headerCells, ...bodyRows];
      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: allRows.map(
            (row, rIdx) =>
              new TableRow({
                tableHeader: rIdx === 0,
                children: headerCells.map(
                  (_, cIdx) =>
                    new TableCell({
                      shading:
                        rIdx === 0
                          ? { type: ShadingType.CLEAR, color: "auto", fill: "EEF2FF" }
                          : undefined,
                      children: [
                        new Paragraph({
                          children: parseInlineRuns(row[cIdx] ?? ""),
                        }),
                      ],
                    }),
                ),
              }),
          ),
        }),
      );
      continue;
    }

    // Cita >
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i += 1;
      }
      children.push(
        new Paragraph({
          indent: { left: 420 },
          border: {
            left: { style: BorderStyle.SINGLE, size: 12, color: "3B82F6" },
          },
          spacing: { before: 100, after: 100 },
          children: parseInlineRuns(quoteLines.join(" ")),
        }),
      );
      continue;
    }

    // Lista con viñetas
    const bulletMatch = line.match(/^(\s*)[-*+]\s+(.+)$/);
    if (bulletMatch) {
      const level = Math.min(4, Math.floor(bulletMatch[1].length / 2));
      children.push(
        new Paragraph({
          bullet: { level },
          spacing: { before: 40, after: 40 },
          children: parseInlineRuns(bulletMatch[2]),
        }),
      );
      i += 1;
      continue;
    }

    // Lista numerada
    const numMatch = line.match(/^(\s*)(\d+)[.)]\s+(.+)$/);
    if (numMatch) {
      const level = Math.min(4, Math.floor(numMatch[1].length / 2));
      children.push(
        new Paragraph({
          indent: { left: (level + 1) * 360 },
          spacing: { before: 40, after: 40 },
          children: [
            new TextRun({ text: `${numMatch[2]}. `, bold: true }),
            ...parseInlineRuns(numMatch[3]),
          ],
        }),
      );
      i += 1;
      continue;
    }

    // Párrafo normal
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*(?:#{1,6}\s|```|>\s?|[-*+]\s|\d+[.)]\s|(?:-{3,}|\*{3,}|_{3,})\s*$)/.test(lines[i]) &&
      !(lines[i].includes("|") && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]))
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    if (paraLines.length > 0) {
      children.push(
        new Paragraph({
          spacing: { before: 80, after: 120 },
          children: parseInlineRuns(paraLines.join(" ")),
        }),
      );
    }
  }

  const doc = new Document({
    sections: [
      {
        properties: {},
        children:
          children.length > 0
            ? children
            : [new Paragraph({ children: [new TextRun({ text: "" })] })],
      },
    ],
  });

  return Packer.toBlob(doc);
}

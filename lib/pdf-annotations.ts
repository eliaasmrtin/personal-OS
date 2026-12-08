/**
 * Motor de anotaciones sobre PDFs (trazos con presión de lápiz/Wacom, subrayado,
 * esquemas vectoriales, notas de texto, persistencia en IndexedDB y exportación a PDF).
 */
import type {
  AIPdfAnnotationDraft,
  AIPdfAnnotationUpdate,
  PdfAnnotation,
  PdfAnnotationsDoc,
  PdfAnnotationSummary,
  PdfShapeAnnotation,
  PdfStrokeAnnotation,
  PdfStrokePoint,
  PdfTextAnnotation,
} from "./types";
import { nowIso, uid } from "./utils";

export type {
  PdfAnnotation,
  PdfAnnotationsDoc,
  PdfShapeAnnotation,
  PdfStrokeAnnotation,
  PdfTextAnnotation,
};
export type StrokePoint = PdfStrokePoint;

export type PdfTool =
  | "hand"
  | "pen"
  | "highlighter"
  | "line"
  | "arrow"
  | "rect"
  | "ellipse"
  | "text"
  | "eraser";

export const PEN_COLORS = [
  "#111827",
  "#0A84FF",
  "#EF4444",
  "#10B981",
  "#8B5CF6",
  "#F59E0B",
  "#FFFFFF",
] as const;

export const HIGHLIGHTER_COLORS = [
  "#FDE047",
  "#86EFAC",
  "#F9A8D4",
  "#93C5FD",
  "#FDBA74",
] as const;

// -----------------------------------------------------------------------------
// Persistencia en IndexedDB
// -----------------------------------------------------------------------------

const ANNOTATIONS_DB = "personal-os-pdf-annotations";
const ANNOTATIONS_DB_VERSION = 1;
const ANNOTATIONS_STORE = "annotations";

function emptyAnnotationsDoc(pdfId: string): PdfAnnotationsDoc {
  return { pdfId, pages: {}, updatedAt: nowIso() };
}

function openAnnotationsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB no disponible."));
      return;
    }
    const req = indexedDB.open(ANNOTATIONS_DB, ANNOTATIONS_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(ANNOTATIONS_STORE)) {
        db.createObjectStore(ANNOTATIONS_STORE, { keyPath: "pdfId" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Error abriendo IndexedDB."));
  });
}

export async function loadPdfAnnotations(pdfId: string): Promise<PdfAnnotationsDoc> {
  try {
    const db = await openAnnotationsDb();
    return await new Promise<PdfAnnotationsDoc>((resolve) => {
      const tx = db.transaction(ANNOTATIONS_STORE, "readonly");
      const req = tx.objectStore(ANNOTATIONS_STORE).get(pdfId);
      req.onsuccess = () => {
        const res = req.result as PdfAnnotationsDoc | undefined;
        resolve(res && res.pages ? res : emptyAnnotationsDoc(pdfId));
      };
      req.onerror = () => resolve(emptyAnnotationsDoc(pdfId));
      tx.oncomplete = () => db.close();
    });
  } catch {
    return emptyAnnotationsDoc(pdfId);
  }
}

export async function savePdfAnnotations(doc: PdfAnnotationsDoc): Promise<void> {
  try {
    const db = await openAnnotationsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(ANNOTATIONS_STORE, "readwrite");
      tx.objectStore(ANNOTATIONS_STORE).put({
        ...doc,
        updatedAt: nowIso(),
      });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error("No se pudieron guardar las anotaciones."));
      };
    });
  } catch {
    // Silencioso si IndexedDB no está disponible
  }
}

export async function deletePdfAnnotations(pdfId: string): Promise<void> {
  try {
    const db = await openAnnotationsDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(ANNOTATIONS_STORE, "readwrite");
      tx.objectStore(ANNOTATIONS_STORE).delete(pdfId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // ignore
  }
}

export async function listAllLocalPdfAnnotations(): Promise<PdfAnnotationsDoc[]> {
  try {
    const db = await openAnnotationsDb();
    return await new Promise<PdfAnnotationsDoc[]>((resolve) => {
      const tx = db.transaction(ANNOTATIONS_STORE, "readonly");
      const req = tx.objectStore(ANNOTATIONS_STORE).getAll();
      req.onsuccess = () => {
        const list = Array.isArray(req.result) ? (req.result as PdfAnnotationsDoc[]) : [];
        resolve(list.filter((d) => d && typeof d.pdfId === "string" && d.pages));
      };
      req.onerror = () => resolve([]);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return [];
  }
}

export function mergePdfAnnotationsDocs(
  localDoc: PdfAnnotationsDoc,
  remoteDoc: PdfAnnotationsDoc | null,
): { doc: PdfAnnotationsDoc; source: "local" | "remote" } {
  if (!remoteDoc) return { doc: localDoc, source: "local" };
  const localCount = countTotalAnnotations(localDoc);
  const remoteCount = countTotalAnnotations(remoteDoc);
  if (localCount === 0 && remoteCount > 0) return { doc: remoteDoc, source: "remote" };
  if (remoteCount === 0 && localCount > 0) return { doc: localDoc, source: "local" };
  const localMs = Date.parse(localDoc.updatedAt || "0") || 0;
  const remoteMs = Date.parse(remoteDoc.updatedAt || "0") || 0;
  if (remoteMs > localMs) return { doc: remoteDoc, source: "remote" };
  return { doc: localDoc, source: "local" };
}

export function countTotalAnnotations(doc: PdfAnnotationsDoc): number {
  let total = 0;
  for (const list of Object.values(doc.pages)) {
    total += list.length;
  }
  return total;
}

// -----------------------------------------------------------------------------
// Renderizado en Canvas 2D
// -----------------------------------------------------------------------------

function drawSmoothPath(
  ctx: CanvasRenderingContext2D,
  points: StrokePoint[],
  width: number,
  height: number,
) {
  if (points.length === 0) return;
  ctx.beginPath();
  ctx.moveTo(points[0].x * width, points[0].y * height);
  if (points.length === 1) {
    ctx.lineTo(points[0].x * width + 0.01, points[0].y * height + 0.01);
  } else if (points.length === 2) {
    ctx.lineTo(points[1].x * width, points[1].y * height);
  } else {
    for (let i = 1; i < points.length - 1; i++) {
      const xc = ((points[i].x + points[i + 1].x) / 2) * width;
      const yc = ((points[i].y + points[i + 1].y) / 2) * height;
      ctx.quadraticCurveTo(points[i].x * width, points[i].y * height, xc, yc);
    }
    const last = points[points.length - 1];
    ctx.lineTo(last.x * width, last.y * height);
  }
  ctx.stroke();
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxInnerWidth: number | null,
): string[] {
  const paragraphs = text.split("\n");
  if (!maxInnerWidth || maxInnerWidth <= 20) return paragraphs;

  const lines: string[] = [];
  for (const para of paragraphs) {
    if (!para) {
      lines.push("");
      continue;
    }
    const words = para.split(/(\s+)/);
    let current = "";
    for (const token of words) {
      const candidate = current + token;
      if (ctx.measureText(candidate).width <= maxInnerWidth) {
        current = candidate;
      } else {
        if (current.trimEnd()) {
          lines.push(current.trimEnd());
          current = token.trimStart();
        } else {
          // Palabra más larga que el ancho del cuadro: dividir por caracteres
          let chunk = "";
          for (const ch of token) {
            if (ctx.measureText(chunk + ch).width > maxInnerWidth && chunk) {
              lines.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          current = chunk;
        }
      }
    }
    if (current.trimEnd() || lines.length === 0) {
      lines.push(current.trimEnd());
    }
  }
  return lines;
}

export function renderAnnotation(
  ctx: CanvasRenderingContext2D,
  ann: PdfAnnotation,
  width: number,
  height: number,
  opts?: { exportMode?: boolean },
): void {
  ctx.save();

  if (ann.kind === "stroke") {
    const baseW = Math.max(1, (ann.size / 1000) * width);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = ann.color;
    ctx.fillStyle = ann.color;

    if (ann.tool === "highlighter") {
      ctx.globalCompositeOperation = opts?.exportMode ? "source-over" : "multiply";
      ctx.globalAlpha = opts?.exportMode ? Math.min(ann.opacity, 0.35) : ann.opacity;
      ctx.lineWidth = baseW;
      drawSmoothPath(ctx, ann.points, width, height);
    } else {
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = ann.opacity;

      if (ann.points.length === 1) {
        const pt = ann.points[0];
        const r = Math.max(0.75, (baseW * (ann.pressureEnabled ? 0.35 + 1.15 * pt.p : 1)) / 2);
        ctx.beginPath();
        ctx.arc(pt.x * width, pt.y * height, r, 0, Math.PI * 2);
        ctx.fill();
      } else if (ann.pressureEnabled && ann.points.length >= 2) {
        let prevMidX = ann.points[0].x * width;
        let prevMidY = ann.points[0].y * height;

        for (let i = 1; i < ann.points.length; i++) {
          const prev = ann.points[i - 1];
          const curr = ann.points[i];
          const midX =
            i === ann.points.length - 1 ? curr.x * width : ((prev.x + curr.x) / 2) * width;
          const midY =
            i === ann.points.length - 1 ? curr.y * height : ((prev.y + curr.y) / 2) * height;
          const avgP = (prev.p + curr.p) / 2;

          ctx.lineWidth = Math.max(0.75, baseW * (0.35 + 1.15 * avgP));
          ctx.beginPath();
          ctx.moveTo(prevMidX, prevMidY);
          if (i === ann.points.length - 1) {
            ctx.lineTo(midX, midY);
          } else {
            ctx.quadraticCurveTo(prev.x * width, prev.y * height, midX, midY);
          }
          ctx.stroke();

          prevMidX = midX;
          prevMidY = midY;
        }
      } else {
        ctx.lineWidth = baseW;
        drawSmoothPath(ctx, ann.points, width, height);
      }
    }

    ctx.restore();
    return;
  }

  if (ann.kind === "shape") {
    const lineW = Math.max(1, (ann.size / 1000) * width);
    const x1 = ann.x1 * width;
    const y1 = ann.y1 * height;
    const x2 = ann.x2 * width;
    const y2 = ann.y2 * height;

    ctx.strokeStyle = ann.color;
    ctx.fillStyle = ann.color;
    ctx.lineWidth = lineW;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (ann.shape === "line") {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    } else if (ann.shape === "arrow") {
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len = Math.hypot(dx, dy);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      if (len > 4) {
        const angle = Math.atan2(dy, dx);
        const headLen = Math.min(len * 0.45, Math.max(10, lineW * 4.2));
        const spread = (28 * Math.PI) / 180;
        ctx.beginPath();
        ctx.moveTo(x2, y2);
        ctx.lineTo(
          x2 - headLen * Math.cos(angle - spread),
          y2 - headLen * Math.sin(angle - spread),
        );
        ctx.lineTo(
          x2 - headLen * Math.cos(angle + spread),
          y2 - headLen * Math.sin(angle + spread),
        );
        ctx.closePath();
        ctx.fill();
      }
    } else if (ann.shape === "rect") {
      const rx = Math.min(x1, x2);
      const ry = Math.min(y1, y2);
      const rw = Math.abs(x2 - x1);
      const rh = Math.abs(y2 - y1);
      if (ann.fill) {
        ctx.save();
        ctx.globalAlpha = 0.12;
        ctx.fillRect(rx, ry, rw, rh);
        ctx.restore();
      }
      ctx.strokeRect(rx, ry, rw, rh);
    } else if (ann.shape === "ellipse") {
      const cx = (x1 + x2) / 2;
      const cy = (y1 + y2) / 2;
      const rx = Math.abs(x2 - x1) / 2;
      const ry = Math.abs(y2 - y1) / 2;
      ctx.beginPath();
      ctx.ellipse(cx, cy, Math.max(0.5, rx), Math.max(0.5, ry), 0, 0, Math.PI * 2);
      if (ann.fill) {
        ctx.save();
        ctx.globalAlpha = 0.12;
        ctx.fill();
        ctx.restore();
      }
      ctx.stroke();
    }

    ctx.restore();
    return;
  }

  if (ann.kind === "text") {
    const fontPx = Math.max(11, (ann.fontSize / 1000) * width);
    const lineHeight = fontPx * 1.32;
    const padX = 10;
    const padY = 7;
    ctx.font = `500 ${fontPx}px -apple-system, BlinkMacSystemFont, "Inter", sans-serif`;
    ctx.textBaseline = "top";

    let lines: string[];
    let boxW: number;
    if (ann.width && ann.width > 0) {
      const targetBoxW = Math.max(72, ann.width * width);
      lines = wrapTextLines(ctx, ann.text, targetBoxW - padX * 2);
      boxW = targetBoxW;
    } else {
      lines = ann.text.split("\n");
      const maxLineW = lines.reduce(
        (acc, line) => Math.max(acc, ctx.measureText(line || " ").width),
        0,
      );
      boxW = maxLineW + padX * 2;
    }

    const boxH = Math.max(1, lines.length) * lineHeight + padY * 2;
    const tx = ann.x * width;
    const ty = ann.y * height;

    if (ann.bg !== false) {
      const isWhiteText = ann.color.toLowerCase() === "#ffffff";
      drawRoundedRectPath(ctx, tx, ty, boxW, boxH, 7);
      ctx.fillStyle = isWhiteText ? "rgba(24, 24, 28, 0.92)" : "rgba(255, 255, 255, 0.94)";
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = isWhiteText ? "rgba(255, 255, 255, 0.18)" : "rgba(17, 24, 39, 0.16)";
      ctx.stroke();
    }

    ctx.fillStyle = ann.color;
    lines.forEach((line, idx) => {
      ctx.fillText(line, tx + padX, ty + padY + idx * lineHeight);
    });

    ctx.restore();
  }
}

export function renderAnnotationsToCanvas(
  ctx: CanvasRenderingContext2D,
  annotations: PdfAnnotation[],
  width: number,
  height: number,
  opts?: { exportMode?: boolean },
): void {
  for (const ann of annotations) {
    renderAnnotation(ctx, ann, width, height, opts);
  }
}

// -----------------------------------------------------------------------------
// Hit-Testing para borrador y edición de texto
// -----------------------------------------------------------------------------

function distToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export function hitTestAnnotation(
  ann: PdfAnnotation,
  nx: number,
  ny: number,
  tolerance: number,
): boolean {
  if (ann.kind === "stroke") {
    const tol = Math.max(tolerance, (ann.size / 1000) * 0.7);
    if (ann.points.length === 1) {
      return Math.hypot(nx - ann.points[0].x, ny - ann.points[0].y) <= tol;
    }
    for (let i = 1; i < ann.points.length; i++) {
      const a = ann.points[i - 1];
      const b = ann.points[i];
      if (distToSegment(nx, ny, a.x, a.y, b.x, b.y) <= tol) {
        return true;
      }
    }
    return false;
  }

  if (ann.kind === "shape") {
    const tol = Math.max(tolerance, (ann.size / 1000) * 0.8);
    if (ann.shape === "line" || ann.shape === "arrow") {
      return distToSegment(nx, ny, ann.x1, ann.y1, ann.x2, ann.y2) <= tol;
    }
    const minX = Math.min(ann.x1, ann.x2);
    const maxX = Math.max(ann.x1, ann.x2);
    const minY = Math.min(ann.y1, ann.y2);
    const maxY = Math.max(ann.y1, ann.y2);

    if (ann.shape === "rect") {
      if (ann.fill && nx >= minX && nx <= maxX && ny >= minY && ny <= maxY) {
        return true;
      }
      return (
        distToSegment(nx, ny, minX, minY, maxX, minY) <= tol ||
        distToSegment(nx, ny, maxX, minY, maxX, maxY) <= tol ||
        distToSegment(nx, ny, maxX, maxY, minX, maxY) <= tol ||
        distToSegment(nx, ny, minX, maxY, minX, minY) <= tol
      );
    }

    if (ann.shape === "ellipse") {
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      const rx = Math.max(0.005, (maxX - minX) / 2);
      const ry = Math.max(0.005, (maxY - minY) / 2);
      const normDist = Math.hypot((nx - cx) / rx, (ny - cy) / ry);
      if (ann.fill && normDist <= 1) return true;
      const tolNorm = tol / Math.min(rx, ry);
      return Math.abs(normDist - 1) <= Math.max(0.15, tolNorm);
    }
  }

  if (ann.kind === "text") {
    const paragraphs = ann.text.split("\n");
    const longest = paragraphs.reduce((m, l) => Math.max(m, l.length), 1);
    const estCharW = (ann.fontSize / 1000) * 0.6;
    const estW =
      ann.width && ann.width > 0
        ? Math.max(0.08, ann.width)
        : Math.max(0.06, longest * estCharW + 0.025);
    let estLineCount = paragraphs.length;
    if (ann.width && ann.width > 0) {
      const charsPerLine = Math.max(6, Math.floor((ann.width - 0.02) / estCharW));
      estLineCount = paragraphs.reduce(
        (sum, line) => sum + Math.max(1, Math.ceil(line.length / charsPerLine)),
        0,
      );
    }
    const estH = Math.max(0.03, estLineCount * (ann.fontSize / 1000) * 1.45 + 0.02);
    return (
      nx >= ann.x - tolerance &&
      nx <= ann.x + estW + tolerance &&
      ny >= ann.y - tolerance &&
      ny <= ann.y + estH + tolerance
    );
  }

  return false;
}

export function getSingleAnnotationBounds(ann: PdfAnnotation): {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
} {
  if (ann.kind === "stroke") {
    if (ann.points.length === 0) return { x1: 0, y1: 0, x2: 0, y2: 0 };
    let minX = ann.points[0].x;
    let maxX = ann.points[0].x;
    let minY = ann.points[0].y;
    let maxY = ann.points[0].y;
    for (const pt of ann.points) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }
    return {
      x1: Number(minX.toFixed(3)),
      y1: Number(minY.toFixed(3)),
      x2: Number(maxX.toFixed(3)),
      y2: Number(maxY.toFixed(3)),
    };
  }

  if (ann.kind === "shape") {
    return {
      x1: Number(Math.min(ann.x1, ann.x2).toFixed(3)),
      y1: Number(Math.min(ann.y1, ann.y2).toFixed(3)),
      x2: Number(Math.max(ann.x1, ann.x2).toFixed(3)),
      y2: Number(Math.max(ann.y1, ann.y2).toFixed(3)),
    };
  }

  const paragraphs = ann.text.split("\n");
  const longest = paragraphs.reduce((m, l) => Math.max(m, l.length), 1);
  const estCharW = (ann.fontSize / 1000) * 0.6;
  const estW =
    ann.width && ann.width > 0
      ? Math.max(0.08, ann.width)
      : Math.max(0.08, longest * estCharW + 0.03);
  let estLineCount = paragraphs.length;
  if (ann.width && ann.width > 0) {
    const charsPerLine = Math.max(6, Math.floor((ann.width - 0.02) / estCharW));
    estLineCount = paragraphs.reduce(
      (sum, line) => sum + Math.max(1, Math.ceil(line.length / charsPerLine)),
      0,
    );
  }
  const estH = Math.max(0.04, estLineCount * (ann.fontSize / 1000) * 1.45 + 0.02);
  return {
    x1: Number(ann.x.toFixed(3)),
    y1: Number(ann.y.toFixed(3)),
    x2: Number((ann.x + estW).toFixed(3)),
    y2: Number((ann.y + estH).toFixed(3)),
  };
}

export function summarizePageAnnotations(
  annotations: PdfAnnotation[],
): PdfAnnotationSummary[] {
  return annotations.map((ann) => {
    const bounds = getSingleAnnotationBounds(ann);
    if (ann.kind === "stroke") {
      return {
        id: ann.id,
        kind: "stroke",
        tool: ann.tool,
        color: ann.color,
        bounds,
      };
    }
    if (ann.kind === "shape") {
      return {
        id: ann.id,
        kind: "shape",
        shape: ann.shape,
        color: ann.color,
        bounds,
      };
    }
    return {
      id: ann.id,
      kind: "text",
      color: ann.color,
      text: ann.text.slice(0, 140),
      bounds,
    };
  });
}

function clampCoord(n: number, min = -0.6, max = 1.6): number {
  return Math.max(min, Math.min(max, n));
}

export function buildPdfAnnotationFromDraft(
  draft: AIPdfAnnotationDraft,
): PdfAnnotation | null {
  if (!draft || typeof draft !== "object") return null;

  if (draft.kind === "shape") {
    const validShapes = new Set(["line", "arrow", "rect", "ellipse"]);
    if (!validShapes.has(draft.shape)) return null;
    if (
      ![draft.x1, draft.y1, draft.x2, draft.y2].every(
        (v) => typeof v === "number" && Number.isFinite(v),
      )
    ) {
      return null;
    }
    const size =
      typeof draft.size === "number" && Number.isFinite(draft.size)
        ? Math.max(1, Math.min(18, draft.size))
        : 3;
    return {
      id: uid(),
      kind: "shape",
      shape: draft.shape,
      color: typeof draft.color === "string" && draft.color.trim() ? draft.color.trim() : "#0A84FF",
      size,
      fill: typeof draft.fill === "boolean" ? draft.fill : false,
      x1: clampCoord(draft.x1),
      y1: clampCoord(draft.y1),
      x2: clampCoord(draft.x2),
      y2: clampCoord(draft.y2),
    };
  }

  if (draft.kind === "text") {
    if (
      typeof draft.x !== "number" ||
      !Number.isFinite(draft.x) ||
      typeof draft.y !== "number" ||
      !Number.isFinite(draft.y) ||
      typeof draft.text !== "string" ||
      !draft.text.trim()
    ) {
      return null;
    }
    const fontSize =
      typeof draft.fontSize === "number" && Number.isFinite(draft.fontSize)
        ? Math.max(10, Math.min(40, draft.fontSize))
        : 16;
    const width =
      typeof draft.width === "number" && Number.isFinite(draft.width) && draft.width > 0
        ? Math.max(0.08, Math.min(0.95, draft.width))
        : undefined;
    return {
      id: uid(),
      kind: "text",
      color: typeof draft.color === "string" && draft.color.trim() ? draft.color.trim() : "#111827",
      fontSize,
      x: clampCoord(draft.x),
      y: clampCoord(draft.y),
      width,
      text: draft.text.trim(),
      bg: draft.bg !== undefined ? Boolean(draft.bg) : true,
    };
  }

  if (draft.kind === "stroke") {
    if (!Array.isArray(draft.points) || draft.points.length === 0) return null;
    const tool = draft.tool === "highlighter" ? "highlighter" : "pen";
    const points: StrokePoint[] = draft.points
      .filter(
        (pt) =>
          pt &&
          typeof pt.x === "number" &&
          Number.isFinite(pt.x) &&
          typeof pt.y === "number" &&
          Number.isFinite(pt.y),
      )
      .map((pt) => ({
        x: clampCoord(pt.x),
        y: clampCoord(pt.y),
        p:
          typeof pt.p === "number" && Number.isFinite(pt.p)
            ? Math.max(0.1, Math.min(1, pt.p))
            : 0.6,
      }));
    if (points.length === 0) return null;
    const defaultSize = tool === "highlighter" ? 22 : 3;
    const size =
      typeof draft.size === "number" && Number.isFinite(draft.size)
        ? Math.max(1, Math.min(45, draft.size))
        : defaultSize;
    const opacity =
      typeof draft.opacity === "number" && Number.isFinite(draft.opacity)
        ? Math.max(0.1, Math.min(1, draft.opacity))
        : tool === "highlighter"
          ? 0.35
          : 1;
    return {
      id: uid(),
      kind: "stroke",
      tool,
      color:
        typeof draft.color === "string" && draft.color.trim()
          ? draft.color.trim()
          : tool === "highlighter"
            ? "#FDE047"
            : "#0A84FF",
      size,
      opacity,
      pressureEnabled: false,
      points,
    };
  }

  return null;
}

export function applyPdfAnnotationUpdate(
  ann: PdfAnnotation,
  patch: AIPdfAnnotationUpdate,
): PdfAnnotation {
  const dx = typeof patch.dx === "number" && Number.isFinite(patch.dx) ? patch.dx : 0;
  const dy = typeof patch.dy === "number" && Number.isFinite(patch.dy) ? patch.dy : 0;
  const nextColor =
    typeof patch.color === "string" && patch.color.trim() ? patch.color.trim() : ann.color;

  if (ann.kind === "stroke") {
    const nextSize =
      typeof patch.size === "number" && Number.isFinite(patch.size)
        ? Math.max(1, Math.min(45, patch.size))
        : ann.size;
    const points =
      dx !== 0 || dy !== 0
        ? ann.points.map((pt) => ({
            ...pt,
            x: clampCoord(pt.x + dx),
            y: clampCoord(pt.y + dy),
          }))
        : ann.points;
    return { ...ann, color: nextColor, size: nextSize, points };
  }

  if (ann.kind === "shape") {
    const nextSize =
      typeof patch.size === "number" && Number.isFinite(patch.size)
        ? Math.max(1, Math.min(18, patch.size))
        : ann.size;
    const x1 =
      typeof patch.x1 === "number" && Number.isFinite(patch.x1)
        ? clampCoord(patch.x1)
        : clampCoord(ann.x1 + dx);
    const y1 =
      typeof patch.y1 === "number" && Number.isFinite(patch.y1)
        ? clampCoord(patch.y1)
        : clampCoord(ann.y1 + dy);
    const x2 =
      typeof patch.x2 === "number" && Number.isFinite(patch.x2)
        ? clampCoord(patch.x2)
        : clampCoord(ann.x2 + dx);
    const y2 =
      typeof patch.y2 === "number" && Number.isFinite(patch.y2)
        ? clampCoord(patch.y2)
        : clampCoord(ann.y2 + dy);
    return {
      ...ann,
      color: nextColor,
      size: nextSize,
      fill: typeof patch.fill === "boolean" ? patch.fill : ann.fill,
      x1,
      y1,
      x2,
      y2,
    };
  }

  // kind === "text"
  const fontSize =
    typeof patch.fontSize === "number" && Number.isFinite(patch.fontSize)
      ? Math.max(10, Math.min(40, patch.fontSize))
      : ann.fontSize;
  const x =
    typeof patch.x === "number" && Number.isFinite(patch.x)
      ? clampCoord(patch.x)
      : clampCoord(ann.x + dx);
  const y =
    typeof patch.y === "number" && Number.isFinite(patch.y)
      ? clampCoord(patch.y)
      : clampCoord(ann.y + dy);
  const width =
    typeof patch.width === "number" && Number.isFinite(patch.width) && patch.width > 0
      ? Math.max(0.08, Math.min(0.95, patch.width))
      : ann.width;
  return {
    ...ann,
    color: nextColor,
    fontSize,
    text: typeof patch.text === "string" && patch.text.trim() ? patch.text.trim() : ann.text,
    bg: typeof patch.bg === "boolean" ? patch.bg : ann.bg,
    x,
    y,
    width,
  };
}

export type PdfAnnotationActionPayload =
  | {
      kind: "study.pdf_add_annotations";
      payload: { pdfId?: string; page: number; annotations: AIPdfAnnotationDraft[] };
    }
  | {
      kind: "study.pdf_update_annotations";
      payload: { pdfId?: string; page: number; updates: AIPdfAnnotationUpdate[] };
    }
  | {
      kind: "study.pdf_replace_annotations";
      payload: {
        pdfId?: string;
        page: number;
        removeIds: string[];
        add: AIPdfAnnotationDraft[];
      };
    }
  | {
      kind: "study.pdf_delete_annotations";
      payload: { pdfId?: string; page: number; ids?: string[]; clearPage?: boolean };
    };

export function mutatePdfAnnotationsPages(
  pages: Record<string, PdfAnnotation[]>,
  action: PdfAnnotationActionPayload,
): { nextPages: Record<string, PdfAnnotation[]>; detail: string; changed: boolean } {
  const pageNum = Math.max(1, Math.round(action.payload.page || 1));
  const key = String(pageNum);
  const current = pages[key] ?? [];

  if (action.kind === "study.pdf_add_annotations") {
    const built = action.payload.annotations
      .map(buildPdfAnnotationFromDraft)
      .filter((a): a is PdfAnnotation => a !== null);
    if (built.length === 0) {
      return { nextPages: pages, detail: "Sin anotaciones válidas que añadir", changed: false };
    }
    return {
      nextPages: { ...pages, [key]: [...current, ...built] },
      detail: `Añadidas ${built.length} anotaciones en página ${pageNum}`,
      changed: true,
    };
  }

  if (action.kind === "study.pdf_update_annotations") {
    const patchMap = new Map(action.payload.updates.map((u) => [u.id, u]));
    let updatedCount = 0;
    const nextList = current.map((ann) => {
      const patch = patchMap.get(ann.id);
      if (!patch) return ann;
      updatedCount++;
      return applyPdfAnnotationUpdate(ann, patch);
    });
    if (updatedCount === 0) {
      return {
        nextPages: pages,
        detail: `No se encontraron anotaciones para actualizar en página ${pageNum}`,
        changed: false,
      };
    }
    return {
      nextPages: { ...pages, [key]: nextList },
      detail: `Actualizadas ${updatedCount} anotaciones en página ${pageNum}`,
      changed: true,
    };
  }

  if (action.kind === "study.pdf_replace_annotations") {
    const removeSet = new Set(action.payload.removeIds);
    const kept = current.filter((ann) => !removeSet.has(ann.id));
    const added = action.payload.add
      .map(buildPdfAnnotationFromDraft)
      .filter((a): a is PdfAnnotation => a !== null);
    if (kept.length === current.length && added.length === 0) {
      return { nextPages: pages, detail: "Sin cambios que aplicar", changed: false };
    }
    return {
      nextPages: { ...pages, [key]: [...kept, ...added] },
      detail: `Editadas anotaciones en página ${pageNum} (${current.length - kept.length} sustituidas, ${added.length} añadidas)`,
      changed: true,
    };
  }

  // study.pdf_delete_annotations
  if (action.payload.clearPage) {
    if (current.length === 0) {
      return { nextPages: pages, detail: `La página ${pageNum} ya estaba limpia`, changed: false };
    }
    const next = { ...pages };
    delete next[key];
    return {
      nextPages: next,
      detail: `Eliminadas todas las anotaciones de la página ${pageNum}`,
      changed: true,
    };
  }

  const delSet = new Set(action.payload.ids ?? []);
  const filtered = current.filter((ann) => !delSet.has(ann.id));
  const removed = current.length - filtered.length;
  if (removed === 0) {
    return {
      nextPages: pages,
      detail: `No se encontraron anotaciones a eliminar en página ${pageNum}`,
      changed: false,
    };
  }
  return {
    nextPages: { ...pages, [key]: filtered },
    detail: `Eliminadas ${removed} anotaciones de la página ${pageNum}`,
    changed: true,
  };
}

export function getAnnotationsBounds(annotations: PdfAnnotation[]): {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
} {
  let minX = 0;
  let maxX = 1;
  let minY = 0;
  let maxY = 1;

  for (const ann of annotations) {
    if (ann.kind === "stroke") {
      for (const pt of ann.points) {
        if (pt.x < minX) minX = pt.x;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.y < minY) minY = pt.y;
        if (pt.y > maxY) maxY = pt.y;
      }
    } else if (ann.kind === "shape") {
      minX = Math.min(minX, ann.x1, ann.x2);
      maxX = Math.max(maxX, ann.x1, ann.x2);
      minY = Math.min(minY, ann.y1, ann.y2);
      maxY = Math.max(maxY, ann.y1, ann.y2);
    } else if (ann.kind === "text") {
      const paragraphs = ann.text.split("\n");
      const longest = paragraphs.reduce((m, l) => Math.max(m, l.length), 1);
      const estCharW = (ann.fontSize / 1000) * 0.6;
      const estW =
        ann.width && ann.width > 0
          ? Math.max(0.08, ann.width)
          : Math.max(0.08, longest * estCharW + 0.03);
      let estLineCount = paragraphs.length;
      if (ann.width && ann.width > 0) {
        const charsPerLine = Math.max(6, Math.floor((ann.width - 0.02) / estCharW));
        estLineCount = paragraphs.reduce(
          (sum, line) => sum + Math.max(1, Math.ceil(line.length / charsPerLine)),
          0,
        );
      }
      const estH = Math.max(0.04, estLineCount * (ann.fontSize / 1000) * 1.45 + 0.02);
      minX = Math.min(minX, ann.x);
      maxX = Math.max(maxX, ann.x + estW);
      minY = Math.min(minY, ann.y);
      maxY = Math.max(maxY, ann.y + estH);
    }
  }

  return { minX, maxX, minY, maxY };
}

// -----------------------------------------------------------------------------
// Exportación de PDF con anotaciones incrustadas
// -----------------------------------------------------------------------------

export async function exportAnnotatedPdf(
  originalBlob: Blob,
  doc: PdfAnnotationsDoc,
): Promise<Blob> {
  const { PDFDocument } = await import("pdf-lib");
  const originalBytes = await originalBlob.arrayBuffer();
  const pdfDoc = await PDFDocument.load(originalBytes);
  const pages = pdfDoc.getPages();

  const hasExtendedMargins = pages.some((_, idx) => {
    const anns = doc.pages[String(idx + 1)];
    if (!anns || anns.length === 0) return false;
    const b = getAnnotationsBounds(anns);
    return b.minX < 0 || b.maxX > 1 || b.minY < 0 || b.maxY > 1;
  });

  if (!hasExtendedMargins) {
    for (let i = 0; i < pages.length; i++) {
      const pageKey = String(i + 1);
      const anns = doc.pages[pageKey];
      if (!anns || anns.length === 0) continue;

      const page = pages[i];
      const { width, height } = page.getSize();
      const scale = Math.min(2, 2200 / Math.max(width, height));

      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) continue;

      renderAnnotationsToCanvas(ctx, anns, canvas.width, canvas.height, { exportMode: true });

      const pngBlob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob((b) => resolve(b), "image/png");
      });
      if (!pngBlob) continue;

      const pngBytes = await pngBlob.arrayBuffer();
      const pngImage = await pdfDoc.embedPng(pngBytes);
      page.drawImage(pngImage, {
        x: 0,
        y: 0,
        width,
        height,
      });
    }

    const savedBytes = await pdfDoc.save();
    return new Blob([new Uint8Array(savedBytes)], { type: "application/pdf" });
  }

  const outDoc = await PDFDocument.create();

  for (let i = 0; i < pages.length; i++) {
    const pageKey = String(i + 1);
    const anns = doc.pages[pageKey];
    const origPage = pages[i];
    const { width, height } = origPage.getSize();

    const bounds = anns && anns.length > 0 ? getAnnotationsBounds(anns) : null;
    const extraLeft = bounds && bounds.minX < 0 ? (-bounds.minX + 0.03) * width : 0;
    const extraRight = bounds && bounds.maxX > 1 ? (bounds.maxX - 1 + 0.03) * width : 0;
    const extraTop = bounds && bounds.minY < 0 ? (-bounds.minY + 0.03) * height : 0;
    const extraBottom = bounds && bounds.maxY > 1 ? (bounds.maxY - 1 + 0.03) * height : 0;

    if (extraLeft === 0 && extraRight === 0 && extraTop === 0 && extraBottom === 0) {
      const [copied] = await outDoc.copyPages(pdfDoc, [i]);
      outDoc.addPage(copied);

      if (anns && anns.length > 0) {
        const scale = Math.min(2, 2200 / Math.max(width, height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        const ctx = canvas.getContext("2d");
        if (ctx) {
          renderAnnotationsToCanvas(ctx, anns, canvas.width, canvas.height, { exportMode: true });
          const pngBlob = await new Promise<Blob | null>((resolve) => {
            canvas.toBlob((b) => resolve(b), "image/png");
          });
          if (pngBlob) {
            const pngBytes = await pngBlob.arrayBuffer();
            const pngImage = await outDoc.embedPng(pngBytes);
            copied.drawImage(pngImage, { x: 0, y: 0, width, height });
          }
        }
      }
    } else {
      const fullW = width + extraLeft + extraRight;
      const fullH = height + extraTop + extraBottom;
      const outPage = outDoc.addPage([fullW, fullH]);
      const [embedded] = await outDoc.embedPdf(pdfDoc, [i]);
      outPage.drawPage(embedded, {
        x: extraLeft,
        y: extraBottom,
        width,
        height,
      });

      if (anns && anns.length > 0) {
        const scale = Math.min(2, 2200 / Math.max(fullW, fullH));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(fullW * scale));
        canvas.height = Math.max(1, Math.round(fullH * scale));
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.save();
          ctx.translate(extraLeft * scale, extraTop * scale);
          renderAnnotationsToCanvas(ctx, anns, width * scale, height * scale, { exportMode: true });
          ctx.restore();

          const pngBlob = await new Promise<Blob | null>((resolve) => {
            canvas.toBlob((b) => resolve(b), "image/png");
          });
          if (pngBlob) {
            const pngBytes = await pngBlob.arrayBuffer();
            const pngImage = await outDoc.embedPng(pngBytes);
            outPage.drawImage(pngImage, { x: 0, y: 0, width: fullW, height: fullH });
          }
        }
      }
    }
  }

  const savedBytes = await outDoc.save();
  return new Blob([new Uint8Array(savedBytes)], { type: "application/pdf" });
}

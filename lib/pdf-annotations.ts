/**
 * Motor de anotaciones sobre PDFs (trazos con presión de lápiz/Wacom, subrayado,
 * esquemas vectoriales, notas de texto, persistencia en IndexedDB y exportación a PDF).
 */
import { nowIso } from "./utils";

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

export interface StrokePoint {
  /** Coordenada X normalizada (0..1) respecto al ancho de la página. */
  x: number;
  /** Coordenada Y normalizada (0..1) respecto al alto de la página. */
  y: number;
  /** Presión del lápiz (0..1). */
  p: number;
}

export interface PdfStrokeAnnotation {
  id: string;
  kind: "stroke";
  tool: "pen" | "highlighter";
  color: string;
  /** Grosor en milésimas (1/1000) del ancho de página. */
  size: number;
  opacity: number;
  pressureEnabled: boolean;
  points: StrokePoint[];
}

export interface PdfShapeAnnotation {
  id: string;
  kind: "shape";
  shape: "line" | "arrow" | "rect" | "ellipse";
  color: string;
  /** Grosor en milésimas (1/1000) del ancho de página. */
  size: number;
  fill?: boolean;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface PdfTextAnnotation {
  id: string;
  kind: "text";
  color: string;
  /** Tamaño tipográfico en milésimas (1/1000) del ancho de página. */
  fontSize: number;
  x: number;
  y: number;
  text: string;
  bg?: boolean;
}

export type PdfAnnotation = PdfStrokeAnnotation | PdfShapeAnnotation | PdfTextAnnotation;

export interface PdfAnnotationsDoc {
  pdfId: string;
  /** Claves 1-based ("1", "2", ...). */
  pages: Record<string, PdfAnnotation[]>;
  updatedAt: string;
}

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
    const lines = ann.text.split("\n");
    ctx.font = `600 ${fontPx}px -apple-system, BlinkMacSystemFont, "Inter", sans-serif`;
    ctx.textBaseline = "top";

    const maxLineW = lines.reduce((acc, line) => Math.max(acc, ctx.measureText(line || " ").width), 0);
    const padX = 8;
    const padY = 6;
    const boxW = maxLineW + padX * 2;
    const boxH = lines.length * lineHeight + padY * 2;
    const tx = ann.x * width;
    const ty = ann.y * height;

    if (ann.bg !== false) {
      drawRoundedRectPath(ctx, tx, ty, boxW, boxH, 6);
      ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = "rgba(17, 24, 39, 0.14)";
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
    const lines = ann.text.split("\n");
    const longest = lines.reduce((m, l) => Math.max(m, l.length), 1);
    const estCharW = (ann.fontSize / 1000) * 0.6;
    const estW = Math.max(0.06, longest * estCharW + 0.025);
    const estH = Math.max(0.03, lines.length * (ann.fontSize / 1000) * 1.45 + 0.02);
    return (
      nx >= ann.x - tolerance &&
      nx <= ann.x + estW + tolerance &&
      ny >= ann.y - tolerance &&
      ny <= ann.y + estH + tolerance
    );
  }

  return false;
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

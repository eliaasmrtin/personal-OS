"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist";
import { Check, GripHorizontal, PaintBucket, Trash2, X } from "lucide-react";
import {
  getAnnotationsBounds,
  hitTestAnnotation,
  renderAnnotation,
  renderAnnotationsToCanvas,
  type PdfAnnotation,
  type PdfShapeAnnotation,
  type PdfStrokeAnnotation,
  type PdfTextAnnotation,
  type PdfTool,
} from "@/lib/pdf-annotations";
import { cn, uid } from "@/lib/utils";

interface PdfAnnotatedPageProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  viewerWidth: number;
  expandedMargins: boolean;
  defaultAspectRatio: number;
  annotations: PdfAnnotation[];
  tool: PdfTool;
  color: string;
  size: number;
  textFontSize: number;
  textBg: boolean;
  shapeFill: boolean;
  pressureEnabled: boolean;
  penOnly: boolean;
  onCommitAnnotation: (pageNumber: number, ann: PdfAnnotation) => void;
  onUpdateAnnotation: (pageNumber: number, ann: PdfAnnotation) => void;
  onEraseAnnotations: (pageNumber: number, ids: string[]) => void;
  onStylusDetected: () => void;
  onVisible?: (pageNumber: number, ratio: number) => void;
  registerPageRef?: (pageNumber: number, el: HTMLDivElement | null) => void;
}

type DraftState =
  | {
      mode: "stroke";
      pointerId: number;
      ann: PdfStrokeAnnotation;
      startX: number;
      startY: number;
    }
  | {
      mode: "shape";
      pointerId: number;
      ann: PdfShapeAnnotation;
    }
  | {
      mode: "textbox";
      pointerId: number;
      startX: number;
      startY: number;
      currentX: number;
      currentY: number;
    }
  | {
      mode: "eraser";
      pointerId: number;
      erasedIds: Set<string>;
    };

interface TextEditorState {
  id: string | null;
  nx: number;
  ny: number;
  width: number;
  value: string;
  color: string;
  fontSize: number;
  bg: boolean;
}

const FALLBACK_PAGE_WIDTH_PTS = 595;

export function PdfAnnotatedPage({
  pdfDoc,
  pageNumber,
  scale,
  viewerWidth,
  expandedMargins,
  defaultAspectRatio,
  annotations,
  tool,
  color,
  size,
  textFontSize,
  textBg,
  shapeFill,
  pressureEnabled,
  penOnly,
  onCommitAnnotation,
  onUpdateAnnotation,
  onEraseAnnotations,
  onStylusDetected,
  onVisible,
  registerPageRef,
}: PdfAnnotatedPageProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const pdfCanvasRef = useRef<HTMLCanvasElement>(null);
  const annCanvasRef = useRef<HTMLCanvasElement>(null);
  const textEditorContainerRef = useRef<HTMLDivElement>(null);

  const [isNearViewport, setIsNearViewport] = useState(false);
  const [baseSize, setBaseSize] = useState<{ width: number; height: number } | null>(null);
  const [textEditor, setTextEditor] = useState<TextEditorState | null>(null);

  const pageProxyRef = useRef<PDFPageProxy | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const draftRef = useRef<DraftState | null>(null);
  const annotationsRef = useRef(annotations);
  const textEditorIdRef = useRef<string | null>(null);
  const textEditorRef = useRef<TextEditorState | null>(null);
  const textBoxInteractionRef = useRef<{
    mode: "move" | "resize";
    pointerId: number;
    startClientX: number;
    startClientY: number;
    origNx: number;
    origNy: number;
    origWidth: number;
  } | null>(null);

  useEffect(() => {
    annotationsRef.current = annotations;
  }, [annotations]);

  useEffect(() => {
    textEditorIdRef.current = textEditor?.id ?? null;
    textEditorRef.current = textEditor;
  }, [textEditor]);

  // Registrar nodo para navegación de páginas
  useEffect(() => {
    registerPageRef?.(pageNumber, containerRef.current);
    return () => registerPageRef?.(pageNumber, null);
  }, [pageNumber, registerPageRef]);

  // Observer de proximidad (lazy render) + visibilidad actual
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const nearObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setIsNearViewport(true);
          }
        }
      },
      { rootMargin: "700px 0px" },
    );
    nearObserver.observe(el);

    let visObserver: IntersectionObserver | null = null;
    if (onVisible) {
      visObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            onVisible(pageNumber, entry.isIntersecting ? entry.intersectionRatio : 0);
          }
        },
        { threshold: [0, 0.25, 0.5, 0.75, 1] },
      );
      visObserver.observe(el);
    }

    return () => {
      nearObserver.disconnect();
      visObserver?.disconnect();
    };
  }, [pageNumber, onVisible]);

  const cssWidth = Math.round((baseSize?.width ?? FALLBACK_PAGE_WIDTH_PTS) * scale);
  const cssHeight = Math.round(
    baseSize ? baseSize.height * scale : FALLBACK_PAGE_WIDTH_PTS * defaultAspectRatio * scale,
  );

  // Dimensiones extendidas del lienzo incluyendo la zona gris lateral y márgenes de anotaciones
  const bounds = useMemo(() => getAnnotationsBounds(annotations), [annotations]);
  const extraHalf =
    viewerWidth > 0 ? Math.max(0, Math.floor((viewerWidth - 48 - cssWidth) / 2)) : 0;
  const minExpanded = expandedMargins ? Math.round(cssWidth * 0.45) : 0;
  const needLeft = bounds.minX < 0 ? Math.ceil((-bounds.minX + 0.06) * cssWidth) : 0;
  const needRight = bounds.maxX > 1 ? Math.ceil((bounds.maxX - 1 + 0.06) * cssWidth) : 0;
  const needTop = bounds.minY < 0 ? Math.ceil((-bounds.minY + 0.05) * cssHeight) : 0;
  const needBottom = bounds.maxY > 1 ? Math.ceil((bounds.maxY - 1 + 0.05) * cssHeight) : 0;

  const marginLeftPx = Math.max(extraHalf, minExpanded, needLeft);
  const marginRightPx = Math.max(extraHalf, minExpanded, needRight);
  const marginTopPx = Math.max(8, needTop);
  const marginBottomPx = Math.max(8, needBottom);

  const totalWidth = marginLeftPx + cssWidth + marginRightPx;
  const totalHeight = marginTopPx + cssHeight + marginBottomPx;

  const minNormX = cssWidth > 0 ? -marginLeftPx / cssWidth : 0;
  const maxNormX = cssWidth > 0 ? 1 + marginRightPx / cssWidth : 1;
  const minNormY = cssHeight > 0 ? -marginTopPx / cssHeight : 0;
  const maxNormY = cssHeight > 0 ? 1 + marginBottomPx / cssHeight : 1;

  // Cargar página y renderizar capa PDF
  useEffect(() => {
    if (!isNearViewport) return;
    let active = true;

    async function renderPage() {
      let page = pageProxyRef.current;
      if (!page) {
        page = await pdfDoc.getPage(pageNumber);
        if (!active) return;
        pageProxyRef.current = page;
        const unitVp = page.getViewport({ scale: 1 });
        setBaseSize({ width: unitVp.width, height: unitVp.height });
        return; // el siguiente render usará baseSize actualizado
      }

      const canvas = pdfCanvasRef.current;
      if (!canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = page.getViewport({ scale: scale * dpr });

      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));

      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // ignore
        }
        renderTaskRef.current = null;
      }

      const task = page.render({
        canvasContext: ctx,
        viewport,
        canvas,
      });
      renderTaskRef.current = task;

      try {
        await task.promise;
      } catch (err) {
        if (err && typeof err === "object" && "name" in err && err.name === "RenderingCancelledException") {
          return;
        }
      } finally {
        if (renderTaskRef.current === task) {
          renderTaskRef.current = null;
        }
      }
    }

    void renderPage();

    return () => {
      active = false;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // ignore
        }
        renderTaskRef.current = null;
      }
    };
  }, [isNearViewport, pdfDoc, pageNumber, scale, baseSize]);

  // Función imperativa de redibujado de anotaciones (120Hz sin re-renders)
  const redrawOverlay = useCallback(() => {
    const canvas = annCanvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.max(1, Math.round(totalWidth * dpr));
    const targetH = Math.max(1, Math.round(totalHeight * dpr));

    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    ctx.save();
    ctx.translate(marginLeftPx * dpr, marginTopPx * dpr);

    const draft = draftRef.current;
    const hiddenId = textEditorIdRef.current;
    const list = annotationsRef.current.filter((a) => {
      if (hiddenId && a.id === hiddenId) return false;
      if (draft?.mode === "eraser" && draft.erasedIds.has(a.id)) return false;
      return true;
    });

    const pageRenderW = cssWidth * dpr;
    const pageRenderH = cssHeight * dpr;
    renderAnnotationsToCanvas(ctx, list, pageRenderW, pageRenderH);

    if (draft?.mode === "textbox") {
      const rx = Math.min(draft.startX, draft.currentX) * pageRenderW;
      const ry = Math.min(draft.startY, draft.currentY) * pageRenderH;
      const rw = Math.abs(draft.currentX - draft.startX) * pageRenderW;
      const rh = Math.abs(draft.currentY - draft.startY) * pageRenderH;
      ctx.save();
      ctx.setLineDash([6 * dpr, 4 * dpr]);
      ctx.strokeStyle = "#0A84FF";
      ctx.lineWidth = 1.5 * dpr;
      ctx.fillStyle = "rgba(10, 132, 255, 0.08)";
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.restore();
    } else if (draft && draft.mode !== "eraser") {
      renderAnnotation(ctx, draft.ann, pageRenderW, pageRenderH);
    }

    ctx.restore();
  }, [cssWidth, cssHeight, totalWidth, totalHeight, marginLeftPx, marginTopPx]);

  useEffect(() => {
    redrawOverlay();
  }, [redrawOverlay, annotations, textEditor]);

  function getNormalizedPoint(
    clientX: number,
    clientY: number,
    rect: DOMRect,
  ): { nx: number; ny: number } {
    const rawX = clientX - rect.left - marginLeftPx;
    const rawY = clientY - rect.top - marginTopPx;
    const nx = cssWidth > 0 ? rawX / cssWidth : 0;
    const ny = cssHeight > 0 ? rawY / cssHeight : 0;
    return {
      nx: Math.max(minNormX, Math.min(maxNormX, nx)),
      ny: Math.max(minNormY, Math.min(maxNormY, ny)),
    };
  }

  function getPointerPressure(ev: PointerEvent): number {
    if (ev.pointerType === "pen") {
      return ev.pressure > 0 ? Math.max(0.1, Math.min(1, ev.pressure)) : 0.5;
    }
    return 0.5;
  }

  const commitTextEditor = useCallback(() => {
    const current = textEditorRef.current;
    if (!current) return;
    const trimmed = current.value.trim();
    if (current.id) {
      const existing = annotationsRef.current.find((a) => a.id === current.id);
      if (existing && existing.kind === "text") {
        if (!trimmed) {
          onEraseAnnotations(pageNumber, [existing.id]);
        } else {
          onUpdateAnnotation(pageNumber, {
            ...existing,
            x: current.nx,
            y: current.ny,
            width: current.width,
            text: trimmed,
            color: current.color,
            fontSize: current.fontSize,
            bg: current.bg,
          });
        }
      }
    } else if (trimmed) {
      const created: PdfTextAnnotation = {
        id: uid(),
        kind: "text",
        color: current.color,
        fontSize: current.fontSize,
        x: current.nx,
        y: current.ny,
        width: current.width,
        text: trimmed,
        bg: current.bg,
      };
      onCommitAnnotation(pageNumber, created);
    }
    textEditorRef.current = null;
    setTextEditor(null);
  }, [pageNumber, onCommitAnnotation, onEraseAnnotations, onUpdateAnnotation]);

  // Guardar el cuadro de texto al pulsar fuera de él (sin interferir con arrastrar o botones internos)
  useEffect(() => {
    if (!textEditor) return;
    function handleOutsidePointerDown(e: PointerEvent) {
      const container = textEditorContainerRef.current;
      if (container && container.contains(e.target as Node)) return;
      if (e.target === annCanvasRef.current && tool === "text") return;
      commitTextEditor();
    }
    window.addEventListener("pointerdown", handleOutsidePointerDown);
    return () => window.removeEventListener("pointerdown", handleOutsidePointerDown);
  }, [textEditor, tool, commitTextEditor]);

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    if (e.pointerType === "pen") {
      onStylusDetected();
    }

    if (tool === "hand") return;
    if (penOnly && e.pointerType !== "pen") return;
    if (e.button !== 0 && e.pointerType !== "pen") return;

    const canvas = annCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const { nx, ny } = getNormalizedPoint(e.clientX, e.clientY, rect);

    // Detección automática del botón borrador en stylus Wacom (bit 32 = eraser)
    const effectiveTool: PdfTool =
      e.pointerType === "pen" && (e.buttons & 32) !== 0 ? "eraser" : tool;

    if (effectiveTool === "text") {
      e.preventDefault();
      if (textEditorRef.current) {
        commitTextEditor();
      }
      // Si pulsa sobre un cuadro de texto existente, abrir para editarlo/moverlo
      const hitText = [...annotations]
        .reverse()
        .find((a): a is PdfTextAnnotation => a.kind === "text" && hitTestAnnotation(a, nx, ny, 0.015));

      if (hitText) {
        setTextEditor({
          id: hitText.id,
          nx: hitText.x,
          ny: hitText.y,
          width: hitText.width ?? 0.28,
          value: hitText.text,
          color: hitText.color,
          fontSize: hitText.fontSize,
          bg: hitText.bg !== false,
        });
      } else {
        try {
          canvas.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
        draftRef.current = {
          mode: "textbox",
          pointerId: e.pointerId,
          startX: nx,
          startY: ny,
          currentX: nx,
          currentY: ny,
        };
        redrawOverlay();
      }
      return;
    }

    e.preventDefault();
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    if (effectiveTool === "eraser") {
      const tol = Math.max(0.014, (size / 1000) * 1.4);
      const erased = new Set<string>();
      for (const ann of annotationsRef.current) {
        if (hitTestAnnotation(ann, nx, ny, tol)) {
          erased.add(ann.id);
        }
      }
      draftRef.current = { mode: "eraser", pointerId: e.pointerId, erasedIds: erased };
      redrawOverlay();
      return;
    }

    if (effectiveTool === "pen" || effectiveTool === "highlighter") {
      const p = getPointerPressure(e.nativeEvent);
      const ann: PdfStrokeAnnotation = {
        id: uid(),
        kind: "stroke",
        tool: effectiveTool,
        color,
        size,
        opacity: effectiveTool === "highlighter" ? 0.42 : 1,
        pressureEnabled: effectiveTool === "pen" ? pressureEnabled : false,
        points: [{ x: nx, y: ny, p }],
      };
      draftRef.current = {
        mode: "stroke",
        pointerId: e.pointerId,
        ann,
        startX: nx,
        startY: ny,
      };
      redrawOverlay();
      return;
    }

    if (
      effectiveTool === "line" ||
      effectiveTool === "arrow" ||
      effectiveTool === "rect" ||
      effectiveTool === "ellipse"
    ) {
      const ann: PdfShapeAnnotation = {
        id: uid(),
        kind: "shape",
        shape: effectiveTool,
        color,
        size,
        fill: (effectiveTool === "rect" || effectiveTool === "ellipse") && shapeFill,
        x1: nx,
        y1: ny,
        x2: nx,
        y2: ny,
      };
      draftRef.current = { mode: "shape", pointerId: e.pointerId, ann };
      redrawOverlay();
    }
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    const draft = draftRef.current;
    if (!draft || draft.pointerId !== e.pointerId) return;

    const canvas = annCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();

    const coalesced =
      typeof e.nativeEvent.getCoalescedEvents === "function"
        ? e.nativeEvent.getCoalescedEvents()
        : [e.nativeEvent];
    const events = coalesced.length > 0 ? coalesced : [e.nativeEvent];

    if (draft.mode === "stroke") {
      if (e.shiftKey) {
        const lastEv = events[events.length - 1];
        const { nx, ny } = getNormalizedPoint(lastEv.clientX, lastEv.clientY, rect);
        const p = getPointerPressure(lastEv);
        draft.ann.points = [
          { x: draft.startX, y: draft.startY, p: draft.ann.points[0]?.p ?? p },
          { x: nx, y: ny, p },
        ];
      } else {
        for (const ev of events) {
          const { nx, ny } = getNormalizedPoint(ev.clientX, ev.clientY, rect);
          const p = getPointerPressure(ev);
          const pts = draft.ann.points;
          const prev = pts[pts.length - 1];
          if (!prev || Math.hypot(nx - prev.x, ny - prev.y) >= 0.0008) {
            pts.push({ x: nx, y: ny, p });
          }
        }
      }
      redrawOverlay();
      return;
    }

    if (draft.mode === "textbox") {
      const lastEv = events[events.length - 1];
      const { nx, ny } = getNormalizedPoint(lastEv.clientX, lastEv.clientY, rect);
      draft.currentX = nx;
      draft.currentY = ny;
      redrawOverlay();
      return;
    }

    if (draft.mode === "shape") {
      const lastEv = events[events.length - 1];
      let { nx, ny } = getNormalizedPoint(lastEv.clientX, lastEv.clientY, rect);

      if (e.shiftKey) {
        const dx = nx - draft.ann.x1;
        const dy = ny - draft.ann.y1;
        if (draft.ann.shape === "rect" || draft.ann.shape === "ellipse") {
          const aspect = cssHeight > 0 ? cssWidth / cssHeight : 1;
          const side = Math.max(Math.abs(dx), Math.abs(dy) / aspect);
          nx = Math.max(minNormX, Math.min(maxNormX, draft.ann.x1 + Math.sign(dx || 1) * side));
          ny = Math.max(
            minNormY,
            Math.min(maxNormY, draft.ann.y1 + Math.sign(dy || 1) * side * aspect),
          );
        } else {
          // Snap a ángulos de 45° para líneas y flechas
          const pxDx = dx * cssWidth;
          const pxDy = dy * cssHeight;
          const len = Math.hypot(pxDx, pxDy);
          const angle = Math.round(Math.atan2(pxDy, pxDx) / (Math.PI / 4)) * (Math.PI / 4);
          nx = Math.max(
            minNormX,
            Math.min(maxNormX, draft.ann.x1 + (Math.cos(angle) * len) / cssWidth),
          );
          ny = Math.max(
            minNormY,
            Math.min(maxNormY, draft.ann.y1 + (Math.sin(angle) * len) / cssHeight),
          );
        }
      }

      draft.ann.x2 = nx;
      draft.ann.y2 = ny;
      redrawOverlay();
      return;
    }

    if (draft.mode === "eraser") {
      const tol = Math.max(0.014, (size / 1000) * 1.4);
      let changed = false;
      for (const ev of events) {
        const { nx, ny } = getNormalizedPoint(ev.clientX, ev.clientY, rect);
        for (const ann of annotationsRef.current) {
          if (!draft.erasedIds.has(ann.id) && hitTestAnnotation(ann, nx, ny, tol)) {
            draft.erasedIds.add(ann.id);
            changed = true;
          }
        }
      }
      if (changed) redrawOverlay();
    }
  }

  function finishPointer(e: React.PointerEvent<HTMLCanvasElement>) {
    const draft = draftRef.current;
    if (!draft || draft.pointerId !== e.pointerId) return;

    const canvas = annCanvasRef.current;
    if (canvas) {
      try {
        canvas.releasePointerCapture(draft.pointerId);
      } catch {
        // ignore
      }
    }

    draftRef.current = null;

    if (draft.mode === "stroke") {
      if (draft.ann.points.length > 0) {
        onCommitAnnotation(pageNumber, draft.ann);
      }
    } else if (draft.mode === "textbox") {
      const minX = Math.min(draft.startX, draft.currentX);
      const minY = Math.min(draft.startY, draft.currentY);
      const draggedW = Math.abs(draft.currentX - draft.startX);
      const draggedPxW = draggedW * cssWidth;
      const boxWidth = draggedPxW >= 60 ? Math.max(0.18, Math.min(0.85, draggedW)) : 0.28;
      setTextEditor({
        id: null,
        nx: Math.max(minNormX, Math.min(maxNormX - 0.14, minX)),
        ny: Math.max(minNormY, Math.min(maxNormY - 0.06, minY)),
        width: boxWidth,
        value: "",
        color,
        fontSize: textFontSize,
        bg: textBg,
      });
    } else if (draft.mode === "shape") {
      if (
        Math.hypot((draft.ann.x2 - draft.ann.x1) * cssWidth, (draft.ann.y2 - draft.ann.y1) * cssHeight) >=
        4
      ) {
        onCommitAnnotation(pageNumber, draft.ann);
      }
    } else if (draft.mode === "eraser") {
      if (draft.erasedIds.size > 0) {
        onEraseAnnotations(pageNumber, Array.from(draft.erasedIds));
      }
    }

    redrawOverlay();
  }

  const cursorClass =
    tool === "hand"
      ? "pointer-events-none"
      : tool === "text"
        ? "cursor-text"
        : tool === "eraser"
          ? "cursor-cell"
          : "cursor-crosshair";

  const editorPxW = textEditor
    ? Math.max(180, Math.round(textEditor.width * cssWidth))
    : 220;
  const editorLeftPx = textEditor
    ? Math.max(4, Math.min(totalWidth - editorPxW - 4, marginLeftPx + textEditor.nx * cssWidth))
    : 0;
  const editorTopPx = textEditor
    ? Math.max(4, Math.min(totalHeight - 108, marginTopPx + textEditor.ny * cssHeight))
    : 0;

  return (
    <div ref={containerRef} className="flex flex-col items-center gap-1.5">
      {/* Hoja extendida: incluye tanto el PDF blanco como la zona gris alrededor */}
      <div
        style={{
          width: `${totalWidth}px`,
          height: `${totalHeight}px`,
          backgroundImage:
            "radial-gradient(rgba(255, 255, 255, 0.07) 1px, transparent 1px)",
          backgroundSize: "20px 20px",
        }}
        className="relative rounded-lg bg-[#151519] ring-1 ring-white/[0.05] select-none"
      >
        {/* Página blanca del PDF centrada dentro del lienzo */}
        <div
          style={{
            left: `${marginLeftPx}px`,
            top: `${marginTopPx}px`,
            width: `${cssWidth}px`,
            height: `${cssHeight}px`,
          }}
          className="absolute rounded-[4px] bg-white shadow-xl shadow-black/50 ring-1 ring-white/15 overflow-hidden pointer-events-none"
        >
          <canvas
            ref={pdfCanvasRef}
            className="block w-full h-full pointer-events-none"
          />
        </div>

        {/* Capa de dibujo, esquemas y cuadros de texto cubriendo PDF + zona gris */}
        <canvas
          ref={annCanvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishPointer}
          onPointerCancel={finishPointer}
          className={cn(
            "absolute inset-0 w-full h-full z-10 touch-none",
            cursorClass,
          )}
        />

        {/* Editor interactivo de cuadro de texto (movible y redimensionable) */}
        {textEditor && (
          <div
            ref={textEditorContainerRef}
            style={{
              left: `${editorLeftPx}px`,
              top: `${editorTopPx}px`,
              width: `${editorPxW}px`,
            }}
            className="absolute z-20 rounded-xl bg-elevated/95 backdrop-blur-md border border-accent/45 shadow-2xl p-2 space-y-1.5"
          >
            {/* Cabecera movible y controles rápidos del cuadro */}
            <div className="flex items-center justify-between gap-1 text-[11px] text-label-2">
              <div
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const el = e.currentTarget;
                  el.setPointerCapture(e.pointerId);
                  textBoxInteractionRef.current = {
                    mode: "move",
                    pointerId: e.pointerId,
                    startClientX: e.clientX,
                    startClientY: e.clientY,
                    origNx: textEditor.nx,
                    origNy: textEditor.ny,
                    origWidth: textEditor.width,
                  };
                }}
                onPointerMove={(e) => {
                  const act = textBoxInteractionRef.current;
                  if (!act || act.mode !== "move" || act.pointerId !== e.pointerId) return;
                  const dxNorm = cssWidth > 0 ? (e.clientX - act.startClientX) / cssWidth : 0;
                  const dyNorm = cssHeight > 0 ? (e.clientY - act.startClientY) / cssHeight : 0;
                  setTextEditor((prev) =>
                    prev
                      ? {
                          ...prev,
                          nx: Math.max(minNormX, Math.min(maxNormX - 0.12, act.origNx + dxNorm)),
                          ny: Math.max(minNormY, Math.min(maxNormY - 0.05, act.origNy + dyNorm)),
                        }
                      : null,
                  );
                }}
                onPointerUp={(e) => {
                  if (textBoxInteractionRef.current?.pointerId === e.pointerId) {
                    textBoxInteractionRef.current = null;
                    try {
                      e.currentTarget.releasePointerCapture(e.pointerId);
                    } catch {
                      // ignore
                    }
                  }
                }}
                title="Arrastra para mover el cuadro de texto"
                className="flex items-center gap-1 px-1.5 py-0.5 rounded-md cursor-move hover:bg-white/[0.08] text-label-3 hover:text-label transition-colors"
              >
                <GripHorizontal className="w-3.5 h-3.5" />
                <span>Mover</span>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() =>
                    setTextEditor((prev) =>
                      prev ? { ...prev, fontSize: Math.max(11, prev.fontSize - 2) } : null,
                    )
                  }
                  title="Reducir tamaño de texto"
                  className="px-1.5 py-0.5 rounded hover:bg-white/[0.08] text-label-2 hover:text-label font-mono"
                >
                  A-
                </button>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() =>
                    setTextEditor((prev) =>
                      prev ? { ...prev, fontSize: Math.min(38, prev.fontSize + 2) } : null,
                    )
                  }
                  title="Aumentar tamaño de texto"
                  className="px-1.5 py-0.5 rounded hover:bg-white/[0.08] text-label-2 hover:text-label font-mono"
                >
                  A+
                </button>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() =>
                    setTextEditor((prev) => (prev ? { ...prev, bg: !prev.bg } : null))
                  }
                  title="Alternar fondo del cuadro"
                  className={cn(
                    "p-1 rounded transition-colors",
                    textEditor.bg
                      ? "bg-accent/20 text-accent"
                      : "text-label-3 hover:text-label hover:bg-white/[0.08]",
                  )}
                >
                  <PaintBucket className="w-3 h-3" />
                </button>
              </div>
            </div>

            <textarea
              autoFocus
              rows={3}
              value={textEditor.value}
              onChange={(e) =>
                setTextEditor((prev) => (prev ? { ...prev, value: e.target.value } : null))
              }
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                  e.preventDefault();
                  commitTextEditor();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  textEditorRef.current = null;
                  setTextEditor(null);
                }
              }}
              placeholder="Escribe dentro del cuadro… (Ctrl+Enter)"
              style={{
                fontSize: `${Math.max(12, Math.min(20, (textEditor.fontSize / 1000) * cssWidth))}px`,
              }}
              className="w-full resize-y rounded-lg bg-canvas border border-white/[0.1] px-2.5 py-1.5 text-label placeholder:text-label-3 focus:outline-none focus:border-accent"
            />

            <div className="flex items-center justify-between gap-1">
              {textEditor.id ? (
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    const id = textEditor.id!;
                    textEditorRef.current = null;
                    setTextEditor(null);
                    onEraseAnnotations(pageNumber, [id]);
                  }}
                  title="Eliminar cuadro de texto"
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-sys-red hover:bg-sys-red/15"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Borrar</span>
                </button>
              ) : (
                <span className="text-[10.5px] text-label-3 px-1">Ctrl+Enter</span>
              )}
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    textEditorRef.current = null;
                    setTextEditor(null);
                  }}
                  className="rounded-md p-1 text-label-3 hover:text-label hover:bg-white/[0.08]"
                  title="Cancelar"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => commitTextEditor()}
                  className="inline-flex items-center gap-1 rounded-md bg-accent hover:bg-accent-hover px-2 py-1 text-[11px] font-medium text-white"
                >
                  <Check className="w-3 h-3" />
                  <span>Guardar</span>
                </button>
              </div>
            </div>

            {/* Asa derecha para redimensionar el ancho del cuadro de texto */}
            <div
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                textBoxInteractionRef.current = {
                  mode: "resize",
                  pointerId: e.pointerId,
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  origNx: textEditor.nx,
                  origNy: textEditor.ny,
                  origWidth: textEditor.width,
                };
              }}
              onPointerMove={(e) => {
                const act = textBoxInteractionRef.current;
                if (!act || act.mode !== "resize" || act.pointerId !== e.pointerId) return;
                const dxNorm = cssWidth > 0 ? (e.clientX - act.startClientX) / cssWidth : 0;
                setTextEditor((prev) =>
                  prev
                    ? {
                        ...prev,
                        width: Math.max(0.14, Math.min(0.95, act.origWidth + dxNorm)),
                      }
                    : null,
                );
              }}
              onPointerUp={(e) => {
                if (textBoxInteractionRef.current?.pointerId === e.pointerId) {
                  textBoxInteractionRef.current = null;
                  try {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  } catch {
                    // ignore
                  }
                }
              }}
              title="Arrastra para ajustar el ancho del cuadro"
              className="absolute top-3 bottom-3 -right-1.5 w-3 cursor-ew-resize flex items-center justify-center group"
            >
              <span className="w-1 h-7 rounded-full bg-white/25 group-hover:bg-accent transition-colors" />
            </div>
          </div>
        )}
      </div>
      <div className="text-[11px] font-mono text-label-3 tabular-nums">
        Pág. {pageNumber}
      </div>
    </div>
  );
}

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist";
import { Check, Trash2, X } from "lucide-react";
import {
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
  defaultAspectRatio: number;
  annotations: PdfAnnotation[];
  tool: PdfTool;
  color: string;
  size: number;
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
      mode: "eraser";
      pointerId: number;
      erasedIds: Set<string>;
    };

interface TextEditorState {
  id: string | null;
  nx: number;
  ny: number;
  value: string;
  color: string;
  fontSize: number;
}

const FALLBACK_PAGE_WIDTH_PTS = 595;

export function PdfAnnotatedPage({
  pdfDoc,
  pageNumber,
  scale,
  defaultAspectRatio,
  annotations,
  tool,
  color,
  size,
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

  const [isNearViewport, setIsNearViewport] = useState(false);
  const [baseSize, setBaseSize] = useState<{ width: number; height: number } | null>(null);
  const [textEditor, setTextEditor] = useState<TextEditorState | null>(null);

  const pageProxyRef = useRef<PDFPageProxy | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const draftRef = useRef<DraftState | null>(null);
  const annotationsRef = useRef(annotations);
  const textEditorIdRef = useRef<string | null>(null);

  useEffect(() => {
    annotationsRef.current = annotations;
  }, [annotations]);

  useEffect(() => {
    textEditorIdRef.current = textEditor?.id ?? null;
  }, [textEditor?.id]);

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
    const targetW = Math.max(1, Math.round(cssWidth * dpr));
    const targetH = Math.max(1, Math.round(cssHeight * dpr));

    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const draft = draftRef.current;
    const hiddenId = textEditorIdRef.current;
    const list = annotationsRef.current.filter((a) => {
      if (hiddenId && a.id === hiddenId) return false;
      if (draft?.mode === "eraser" && draft.erasedIds.has(a.id)) return false;
      return true;
    });

    renderAnnotationsToCanvas(ctx, list, canvas.width, canvas.height);

    if (draft && draft.mode !== "eraser") {
      renderAnnotation(ctx, draft.ann, canvas.width, canvas.height);
    }
  }, [cssWidth, cssHeight]);

  useEffect(() => {
    redrawOverlay();
  }, [redrawOverlay, annotations, textEditor]);

  function getNormalizedPoint(
    clientX: number,
    clientY: number,
    rect: DOMRect,
  ): { nx: number; ny: number } {
    const nx = rect.width > 0 ? (clientX - rect.left) / rect.width : 0;
    const ny = rect.height > 0 ? (clientY - rect.top) / rect.height : 0;
    return {
      nx: Math.max(0, Math.min(1, nx)),
      ny: Math.max(0, Math.min(1, ny)),
    };
  }

  function getPointerPressure(ev: PointerEvent): number {
    if (ev.pointerType === "pen") {
      return ev.pressure > 0 ? Math.max(0.1, Math.min(1, ev.pressure)) : 0.5;
    }
    return 0.5;
  }

  function commitTextEditor() {
    if (!textEditor) return;
    const trimmed = textEditor.value.trim();
    if (textEditor.id) {
      const existing = annotations.find((a) => a.id === textEditor.id);
      if (existing && existing.kind === "text") {
        if (!trimmed) {
          onEraseAnnotations(pageNumber, [existing.id]);
        } else {
          onUpdateAnnotation(pageNumber, {
            ...existing,
            text: trimmed,
            color: textEditor.color,
            fontSize: textEditor.fontSize,
          });
        }
      }
    } else if (trimmed) {
      const created: PdfTextAnnotation = {
        id: uid(),
        kind: "text",
        color: textEditor.color,
        fontSize: textEditor.fontSize,
        x: textEditor.nx,
        y: textEditor.ny,
        text: trimmed,
        bg: true,
      };
      onCommitAnnotation(pageNumber, created);
    }
    setTextEditor(null);
  }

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
      // Si pulsa sobre una nota existente, abrir para editarla
      const hitText = [...annotations]
        .reverse()
        .find((a): a is PdfTextAnnotation => a.kind === "text" && hitTestAnnotation(a, nx, ny, 0.015));

      if (hitText) {
        setTextEditor({
          id: hitText.id,
          nx: hitText.x,
          ny: hitText.y,
          value: hitText.text,
          color: hitText.color,
          fontSize: hitText.fontSize,
        });
      } else {
        setTextEditor({
          id: null,
          nx: Math.min(0.85, nx),
          ny: Math.min(0.92, ny),
          value: "",
          color,
          fontSize: Math.max(14, Math.min(28, size * 4.2)),
        });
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

    if (draft.mode === "shape") {
      const lastEv = events[events.length - 1];
      let { nx, ny } = getNormalizedPoint(lastEv.clientX, lastEv.clientY, rect);

      if (e.shiftKey) {
        const dx = nx - draft.ann.x1;
        const dy = ny - draft.ann.y1;
        if (draft.ann.shape === "rect" || draft.ann.shape === "ellipse") {
          const aspect = cssHeight > 0 ? cssWidth / cssHeight : 1;
          const side = Math.max(Math.abs(dx), Math.abs(dy) / aspect);
          nx = Math.max(0, Math.min(1, draft.ann.x1 + Math.sign(dx || 1) * side));
          ny = Math.max(0, Math.min(1, draft.ann.y1 + Math.sign(dy || 1) * side * aspect));
        } else {
          // Snap a ángulos de 45° para líneas y flechas
          const pxDx = dx * cssWidth;
          const pxDy = dy * cssHeight;
          const len = Math.hypot(pxDx, pxDy);
          const angle = Math.round(Math.atan2(pxDy, pxDx) / (Math.PI / 4)) * (Math.PI / 4);
          nx = Math.max(0, Math.min(1, draft.ann.x1 + (Math.cos(angle) * len) / cssWidth));
          ny = Math.max(0, Math.min(1, draft.ann.y1 + (Math.sin(angle) * len) / cssHeight));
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

  return (
    <div ref={containerRef} className="flex flex-col items-center gap-1.5">
      <div
        style={{ width: `${cssWidth}px`, height: `${cssHeight}px` }}
        className="relative rounded-md bg-white shadow-xl shadow-black/50 ring-1 ring-white/10 overflow-hidden select-none"
      >
        <canvas
          ref={pdfCanvasRef}
          className="block w-full h-full pointer-events-none"
        />

        <canvas
          ref={annCanvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishPointer}
          onPointerCancel={finishPointer}
          className={cn(
            "absolute inset-0 w-full h-full touch-none",
            cursorClass,
          )}
        />

        {textEditor && (
          <div
            style={{
              left: `${Math.min(72, Math.max(2, textEditor.nx * 100))}%`,
              top: `${Math.min(82, Math.max(2, textEditor.ny * 100))}%`,
            }}
            className="absolute z-20 w-56 rounded-xl bg-elevated/95 backdrop-blur-md border border-white/[0.16] shadow-2xl p-2 space-y-1.5"
          >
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
                  setTextEditor(null);
                }
              }}
              onBlur={() => commitTextEditor()}
              placeholder="Escribe una nota… (Ctrl+Enter)"
              className="w-full resize-none rounded-lg bg-canvas border border-white/[0.1] px-2.5 py-1.5 text-[12.5px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent"
            />
            <div className="flex items-center justify-between gap-1">
              {textEditor.id ? (
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    const id = textEditor.id!;
                    setTextEditor(null);
                    onEraseAnnotations(pageNumber, [id]);
                  }}
                  title="Eliminar texto"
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
                  onClick={() => setTextEditor(null)}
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
          </div>
        )}
      </div>
      <div className="text-[11px] font-mono text-label-3 tabular-nums">
        Pág. {pageNumber}
      </div>
    </div>
  );
}

"use client";

import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Circle,
  Columns2,
  Download,
  Eraser,
  ExternalLink,
  FileText,
  Gauge,
  Hand,
  Highlighter,
  LoaderCircle,
  MessageSquare,
  Minus,
  PaintBucket,
  Pen,
  PenTool,
  Redo2,
  Sparkles,
  Square,
  Trash2,
  Type,
  Undo2,
  Wand2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  countTotalAnnotations,
  exportAnnotatedPdf,
  HIGHLIGHTER_COLORS,
  loadPdfAnnotations,
  mutatePdfAnnotationsPages,
  PEN_COLORS,
  renderAnnotationsToCanvas,
  summarizePageAnnotations,
  type PdfAnnotation,
  type PdfAnnotationActionPayload,
  type PdfAnnotationsDoc,
  type PdfTool,
} from "@/lib/pdf-annotations";
import {
  PDF_VIEW_PREFIX,
  readStoredState,
  writeStoredState,
  type PersistedPdfView,
} from "@/lib/session-state";
import type { Repository } from "@/lib/storage";
import type { PdfAnnotationsContext, PdfDocument } from "@/lib/types";
import { cn, downloadBlob, formatBytes, nowIso } from "@/lib/utils";
import { PdfAnnotatedPage } from "./PdfAnnotatedPage";

export interface PdfViewerHandle {
  getPdfId: () => string;
  getCurrentPage: () => number;
  getAnnotationsContext: () => PdfAnnotationsContext;
  captureCurrentPageImage: () => Promise<{
    pageNumber: number;
    base64: string;
    mimeType: "image/jpeg";
  } | null>;
  applyAiAnnotationAction: (
    action: PdfAnnotationActionPayload,
  ) => Promise<{ detail: string; undo?: () => Promise<void> }>;
}

interface PdfViewerProps {
  repo: Repository;
  pdf: PdfDocument;
  onClose: () => void;
  onAskAi: (pdf: PdfDocument) => void;
  onEditWithAi?: (pdf: PdfDocument) => void;
  onGenerateFlashcards?: (pdf: PdfDocument) => void;
}

const TOOL_BUTTONS: {
  id: PdfTool;
  label: string;
  shortcut: string;
  Icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: "hand", label: "Mover / Scroll", shortcut: "H", Icon: Hand },
  { id: "pen", label: "Lápiz (Wacom)", shortcut: "P", Icon: Pen },
  { id: "highlighter", label: "Subrayador", shortcut: "M", Icon: Highlighter },
  { id: "arrow", label: "Flecha", shortcut: "A", Icon: ArrowUpRight },
  { id: "line", label: "Línea", shortcut: "L", Icon: Minus },
  { id: "rect", label: "Rectángulo", shortcut: "R", Icon: Square },
  { id: "ellipse", label: "Elipse / Círculo", shortcut: "O", Icon: Circle },
  { id: "text", label: "Cuadro de texto", shortcut: "T", Icon: Type },
  { id: "eraser", label: "Borrador de trazos", shortcut: "E", Icon: Eraser },
];

const PEN_PRESETS = [2, 3.5, 6] as const;
const HIGHLIGHTER_PRESETS = [14, 22, 32] as const;
const TEXT_FONT_PRESETS = [14, 18, 24] as const;

export const PdfViewer = forwardRef<PdfViewerHandle, PdfViewerProps>(function PdfViewer(
  props,
  ref,
) {
  return <PdfViewerInner key={props.pdf.id} {...props} forwardedRef={ref} />;
});

function PdfViewerInner({
  repo,
  pdf,
  onClose,
  onAskAi,
  onEditWithAi,
  onGenerateFlashcards,
  forwardedRef,
}: PdfViewerProps & { forwardedRef: React.ForwardedRef<PdfViewerHandle> }) {
  const [blob, setBlob] = useState<Blob | null>(null);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [defaultAspectRatio, setDefaultAspectRatio] = useState(1.414);
  const [basePageWidth, setBasePageWidth] = useState(595);
  const [error, setError] = useState<string | null>(null);

  // Estado de herramientas de dibujo / Wacom
  const [tool, setTool] = useState<PdfTool>("pen");
  const [penColor, setPenColor] = useState<string>(PEN_COLORS[1]);
  const [highlighterColor, setHighlighterColor] = useState<string>(HIGHLIGHTER_COLORS[0]);
  const [penSize, setPenSize] = useState(3.2);
  const [highlighterSize, setHighlighterSize] = useState(22);
  const [shapeSize, setShapeSize] = useState(3);
  const [shapeFill, setShapeFill] = useState(false);
  const [textFontSize, setTextFontSize] = useState(18);
  const [textBg, setTextBg] = useState(true);
  const [expandedMargins, setExpandedMargins] = useState(false);
  const [viewerWidth, setViewerWidth] = useState(0);
  const [pressureEnabled, setPressureEnabled] = useState(true);
  const [penOnly, setPenOnly] = useState(false);
  const [stylusDetected, setStylusDetected] = useState(false);

  // Zoom y navegación
  const [initialView] = useState(() =>
    readStoredState<PersistedPdfView>(`${PDF_VIEW_PREFIX}${pdf.id}`),
  );
  const [scale, setScale] = useState(() =>
    initialView && typeof initialView.scale === "number" && initialView.scale >= 0.5 && initialView.scale <= 2.75
      ? initialView.scale
      : 1.1,
  );
  const [currentPage, setCurrentPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  const initialPageRestoredRef = useRef(false);

  // Anotaciones e historial Undo/Redo
  const [annDoc, setAnnDoc] = useState<PdfAnnotationsDoc>(() => ({
    pdfId: pdf.id,
    pages: {},
    updatedAt: nowIso(),
  }));
  const [undoStack, setUndoStack] = useState<Record<string, PdfAnnotation[]>[]>([]);
  const [redoStack, setRedoStack] = useState<Record<string, PdfAnnotation[]>[]>([]);
  const [saveState, setSaveState] = useState<"saved" | "saving">("saved");

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const pageRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const visibilityMapRef = useRef<Map<number, number>>(new Map());
  const initialFitDoneRef = useRef(false);
  const latestAnnDocRef = useRef(annDoc);
  const dirtyRef = useRef(false);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const panStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
  } | null>(null);

  useEffect(() => {
    latestAnnDocRef.current = annDoc;
  }, [annDoc]);

  // Cargar PDF + anotaciones guardadas
  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    let loadingTask: PDFDocumentLoadingTask | null = null;

    async function load() {
      try {
        const [b, savedAnns] = await Promise.all([
          repo.getPdfBlob(pdf),
          repo.getPdfAnnotations(pdf.id).catch(() => loadPdfAnnotations(pdf.id)),
        ]);
        if (!active) return;

        createdUrl = URL.createObjectURL(b);
        setBlob(b);
        setObjectUrl(createdUrl);
        if (savedAnns) {
          setAnnDoc(savedAnns);
        }

        const pdfjs = await import("pdfjs-dist");
        if (!active) return;
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

        const bytes = await b.arrayBuffer();
        loadingTask = pdfjs.getDocument({ data: bytes });
        const doc = await loadingTask.promise;
        if (!active) {
          await loadingTask.destroy();
          return;
        }
        setPdfDoc(doc);
        setNumPages(doc.numPages);

        if (doc.numPages > 0) {
          const firstPage = await doc.getPage(1);
          if (!active) return;
          const vp = firstPage.getViewport({ scale: 1 });
          setBasePageWidth(vp.width);
          setDefaultAspectRatio(vp.width > 0 ? vp.height / vp.width : 1.414);
        }
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : "No se pudo renderizar el PDF.");
      }
    }

    void load();

    return () => {
      active = false;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      if (dirtyRef.current) {
        dirtyRef.current = false;
        void repo.savePdfAnnotations(pdf.id, latestAnnDocRef.current).catch(() => undefined);
      }
      if (createdUrl) URL.revokeObjectURL(createdUrl);
      if (loadingTask) {
        void loadingTask.destroy();
      }
    };
  }, [repo, pdf]);

  // Ajuste inicial al ancho disponible
  const fitToWidth = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container || basePageWidth <= 0) return;
    const avail = Math.max(260, container.clientWidth - 48);
    const ideal = Math.max(0.65, Math.min(1.5, avail / basePageWidth));
    setScale(Math.round(ideal * 20) / 20);
  }, [basePageWidth]);

  useEffect(() => {
    if (!pdfDoc || initialFitDoneRef.current) return;
    initialFitDoneRef.current = true;
    const hasSavedScale = Boolean(
      initialView &&
        typeof initialView.scale === "number" &&
        initialView.scale >= 0.5 &&
        initialView.scale <= 2.75,
    );
    if (!hasSavedScale) {
      fitToWidth();
    }
  }, [pdfDoc, fitToWidth, initialView]);

  // Restaurar la última página vista al volver al PDF y guardar página/zoom/trazos al pasar a segundo plano
  useEffect(() => {
    if (!pdfDoc || numPages <= 0 || initialPageRestoredRef.current) return;
    initialPageRestoredRef.current = true;
    const savedPage = initialView?.page;
    if (typeof savedPage === "number" && savedPage > 1) {
      const clamped = Math.max(1, Math.min(numPages, savedPage));
      const timer = window.setTimeout(() => {
        setCurrentPage(clamped);
        pageRefs.current.get(clamped)?.scrollIntoView({ behavior: "auto", block: "start" });
      }, 90);
      return () => window.clearTimeout(timer);
    }
  }, [pdfDoc, numPages, initialView]);

  useEffect(() => {
    if (!pdfDoc) return;
    writeStoredState<PersistedPdfView>(`${PDF_VIEW_PREFIX}${pdf.id}`, {
      page: currentPage,
      scale,
    });
  }, [pdfDoc, pdf.id, currentPage, scale]);

  useEffect(() => {
    const flushNow = () => {
      if (dirtyRef.current) {
        dirtyRef.current = false;
        void repo.savePdfAnnotations(pdf.id, latestAnnDocRef.current).catch(() => undefined);
      }
      writeStoredState<PersistedPdfView>(`${PDF_VIEW_PREFIX}${pdf.id}`, {
        page: currentPage,
        scale,
      });
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushNow();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flushNow);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flushNow);
    };
  }, [repo, pdf.id, currentPage, scale]);

  // Medir el ancho visible del visor para expandir el lienzo a toda la zona gris
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    setViewerWidth(el.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const obs = new ResizeObserver(() => {
      setViewerWidth(el.clientWidth);
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // Debounce de autoguardado (local + Supabase)
  const scheduleSave = useCallback(
    (nextDoc: PdfAnnotationsDoc) => {
      latestAnnDocRef.current = nextDoc;
      dirtyRef.current = true;
      setSaveState("saving");
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(async () => {
        dirtyRef.current = false;
        await repo.savePdfAnnotations(pdf.id, latestAnnDocRef.current).catch(() => undefined);
        setSaveState("saved");
      }, 400);
    },
    [repo, pdf.id],
  );

  const applyPagesMutation = useCallback(
    (mutator: (prevPages: Record<string, PdfAnnotation[]>) => Record<string, PdfAnnotation[]>) => {
      setAnnDoc((prev) => {
        const nextPages = mutator(prev.pages);
        if (nextPages === prev.pages) return prev;
        setUndoStack((u) => [...u.slice(-59), prev.pages]);
        setRedoStack([]);
        const nextDoc: PdfAnnotationsDoc = {
          pdfId: prev.pdfId,
          pages: nextPages,
          updatedAt: nowIso(),
        };
        scheduleSave(nextDoc);
        return nextDoc;
      });
    },
    [scheduleSave],
  );

  const handleCommitAnnotation = useCallback(
    (pageNumber: number, ann: PdfAnnotation) => {
      const key = String(pageNumber);
      applyPagesMutation((pages) => ({
        ...pages,
        [key]: [...(pages[key] ?? []), ann],
      }));
    },
    [applyPagesMutation],
  );

  const handleUpdateAnnotation = useCallback(
    (pageNumber: number, ann: PdfAnnotation) => {
      const key = String(pageNumber);
      applyPagesMutation((pages) => ({
        ...pages,
        [key]: (pages[key] ?? []).map((item) => (item.id === ann.id ? ann : item)),
      }));
    },
    [applyPagesMutation],
  );

  const handleEraseAnnotations = useCallback(
    (pageNumber: number, ids: string[]) => {
      if (ids.length === 0) return;
      const key = String(pageNumber);
      const idSet = new Set(ids);
      applyPagesMutation((pages) => {
        const current = pages[key] ?? [];
        const filtered = current.filter((item) => !idSet.has(item.id));
        if (filtered.length === current.length) return pages;
        return { ...pages, [key]: filtered };
      });
    },
    [applyPagesMutation],
  );

  const handleClearCurrentPage = useCallback(() => {
    const key = String(currentPage);
    applyPagesMutation((pages) => {
      if (!pages[key]?.length) return pages;
      const next = { ...pages };
      delete next[key];
      return next;
    });
  }, [currentPage, applyPagesMutation]);

  const handleUndo = useCallback(() => {
    setUndoStack((prevUndo) => {
      if (prevUndo.length === 0) return prevUndo;
      const previousPages = prevUndo[prevUndo.length - 1];
      setAnnDoc((curr) => {
        setRedoStack((r) => [...r.slice(-59), curr.pages]);
        const nextDoc: PdfAnnotationsDoc = {
          pdfId: curr.pdfId,
          pages: previousPages,
          updatedAt: nowIso(),
        };
        scheduleSave(nextDoc);
        return nextDoc;
      });
      return prevUndo.slice(0, -1);
    });
  }, [scheduleSave]);

  const handleRedo = useCallback(() => {
    setRedoStack((prevRedo) => {
      if (prevRedo.length === 0) return prevRedo;
      const nextPages = prevRedo[prevRedo.length - 1];
      setAnnDoc((curr) => {
        setUndoStack((u) => [...u.slice(-59), curr.pages]);
        const nextDoc: PdfAnnotationsDoc = {
          pdfId: curr.pdfId,
          pages: nextPages,
          updatedAt: nowIso(),
        };
        scheduleSave(nextDoc);
        return nextDoc;
      });
      return prevRedo.slice(0, -1);
    });
  }, [scheduleSave]);

  // Atajos de teclado (herramientas + Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y)
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.isContentEditable;
      if (isTyping) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedo();
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      const matched = TOOL_BUTTONS.find((b) => b.shortcut.toLowerCase() === k);
      if (matched) {
        e.preventDefault();
        setTool(matched.id);
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleUndo, handleRedo]);

  // Zoom con Ctrl + Rueda
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    function onWheel(e: WheelEvent) {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.1 : -0.1;
      setScale((s) => Math.round(Math.max(0.5, Math.min(2.75, s + delta)) * 100) / 100);
    }
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const registerPageRef = useCallback((pageNumber: number, el: HTMLDivElement | null) => {
    if (el) pageRefs.current.set(pageNumber, el);
    else pageRefs.current.delete(pageNumber);
  }, []);

  const handlePageVisible = useCallback((pageNumber: number, ratio: number) => {
    visibilityMapRef.current.set(pageNumber, ratio);
    let bestPage = pageNumber;
    let bestRatio = -1;
    for (const [p, r] of visibilityMapRef.current.entries()) {
      if (r > bestRatio) {
        bestRatio = r;
        bestPage = p;
      }
    }
    if (bestRatio > 0) setCurrentPage(bestPage);
  }, []);

  const scrollToPage = useCallback(
    (pageNumber: number) => {
      const clamped = Math.max(1, Math.min(numPages || 1, pageNumber));
      setCurrentPage(clamped);
      const el = pageRefs.current.get(clamped);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    },
    [numPages],
  );

  useImperativeHandle(
    forwardedRef,
    () => ({
      getPdfId: () => pdf.id,
      getCurrentPage: () => currentPage,
      getAnnotationsContext: (): PdfAnnotationsContext => {
        const pages = latestAnnDocRef.current.pages;
        const currentList = pages[String(currentPage)] ?? [];
        const pagesWithAnnotations = Object.entries(pages)
          .filter(([, list]) => list.length > 0)
          .map(([k, list]) => ({ page: Number(k), count: list.length }))
          .filter((entry) => Number.isFinite(entry.page))
          .sort((a, b) => a.page - b.page);

        return {
          pdfId: pdf.id,
          pdfName: pdf.name,
          currentPage,
          totalPages: numPages || 1,
          currentPageAnnotations: summarizePageAnnotations(currentList),
          pagesWithAnnotations,
        };
      },
      captureCurrentPageImage: async () => {
        if (!pdfDoc) return null;
        const pageNum = Math.max(1, Math.min(numPages || 1, currentPage));
        const pageEl = pageRefs.current.get(pageNum);
        const anns = latestAnnDocRef.current.pages[String(pageNum)] ?? [];

        try {
          // 1. Intentar componer directamente desde los canvas ya renderizados en pantalla (cero conflictos con pdfjs)
          if (pageEl) {
            const canvases = pageEl.querySelectorAll("canvas");
            const pdfCanvas = canvases[0];
            const annCanvas = canvases[1];
            if (pdfCanvas && annCanvas && pdfCanvas.width > 0 && annCanvas.width > 0) {
              const annRect = annCanvas.getBoundingClientRect();
              const pdfRect = pdfCanvas.getBoundingClientRect();
              const srcW = Math.max(1, annRect.width);
              const srcH = Math.max(1, annRect.height);
              const maxSide = 1400;
              const ratio = Math.min(1, maxSide / Math.max(srcW, srcH));
              const outW = Math.max(1, Math.round(srcW * ratio));
              const outH = Math.max(1, Math.round(srcH * ratio));

              const outCanvas = document.createElement("canvas");
              outCanvas.width = outW;
              outCanvas.height = outH;
              const ctx = outCanvas.getContext("2d");
              if (ctx) {
                ctx.fillStyle = "#18181c";
                ctx.fillRect(0, 0, outW, outH);
                const pdfX = (pdfRect.left - annRect.left) * ratio;
                const pdfY = (pdfRect.top - annRect.top) * ratio;
                const pdfW = pdfRect.width * ratio;
                const pdfH = pdfRect.height * ratio;
                ctx.fillStyle = "#ffffff";
                ctx.fillRect(pdfX, pdfY, pdfW, pdfH);
                ctx.drawImage(pdfCanvas, pdfX, pdfY, pdfW, pdfH);
                ctx.drawImage(annCanvas, 0, 0, outW, outH);
                const dataUrl = outCanvas.toDataURL("image/jpeg", 0.85);
                const base64 = dataUrl.split(",")[1] ?? "";
                if (base64) {
                  return { pageNumber: pageNum, base64, mimeType: "image/jpeg" };
                }
              }
            }
          }

          // 2. Fallback offscreen si la página aún no estaba pintada en DOM
          const page = await pdfDoc.getPage(pageNum);
          const unitVp = page.getViewport({ scale: 1 });
          const renderScale = Math.min(2, 1300 / Math.max(unitVp.width, unitVp.height));
          const vp = page.getViewport({ scale: renderScale });

          const offscreen = document.createElement("canvas");
          offscreen.width = Math.max(1, Math.round(vp.width));
          offscreen.height = Math.max(1, Math.round(vp.height));
          const ctx = offscreen.getContext("2d");
          if (!ctx) return null;

          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, offscreen.width, offscreen.height);
          await page.render({ canvasContext: ctx, viewport: vp, canvas: offscreen }).promise;
          if (anns.length > 0) {
            renderAnnotationsToCanvas(ctx, anns, offscreen.width, offscreen.height);
          }
          const dataUrl = offscreen.toDataURL("image/jpeg", 0.85);
          const base64 = dataUrl.split(",")[1] ?? "";
          if (!base64) return null;
          return { pageNumber: pageNum, base64, mimeType: "image/jpeg" };
        } catch {
          return null;
        }
      },
      applyAiAnnotationAction: async (action) => {
        const prevSnapshot = latestAnnDocRef.current.pages;
        const result = mutatePdfAnnotationsPages(prevSnapshot, action);
        if (!result.changed) {
          return { detail: result.detail };
        }
        applyPagesMutation(() => result.nextPages);
        if (action.payload.page && action.payload.page !== currentPage) {
          scrollToPage(action.payload.page);
        }
        return {
          detail: result.detail,
          undo: async () => {
            applyPagesMutation(() => prevSnapshot);
          },
        };
      },
    }),
    [pdf.id, pdf.name, currentPage, numPages, pdfDoc, applyPagesMutation, scrollToPage],
  );

  async function handleDownloadPdf() {
    if (!blob) return;
    const total = countTotalAnnotations(annDoc);
    if (total === 0) {
      downloadBlob(blob, pdf.name);
      return;
    }
    setExporting(true);
    try {
      const exported = await exportAnnotatedPdf(blob, annDoc);
      const outName = pdf.name.replace(/\.pdf$/i, "") + " (anotado).pdf";
      downloadBlob(exported, outName);
    } catch {
      downloadBlob(blob, pdf.name);
    } finally {
      setExporting(false);
    }
  }

  const totalAnnotations = useMemo(() => countTotalAnnotations(annDoc), [annDoc]);
  const currentPageAnnCount = annDoc.pages[String(currentPage)]?.length ?? 0;

  const isHighlighter = tool === "highlighter";
  const activeColor = isHighlighter ? highlighterColor : penColor;
  const activePalette = isHighlighter ? HIGHLIGHTER_COLORS : PEN_COLORS;
  const activeSize = isHighlighter
    ? highlighterSize
    : tool === "pen"
      ? penSize
      : shapeSize;

  function setActiveColor(c: string) {
    if (isHighlighter) setHighlighterColor(c);
    else setPenColor(c);
  }

  function setActiveSize(v: number) {
    if (isHighlighter) setHighlighterSize(v);
    else if (tool === "pen") setPenSize(v);
    else setShapeSize(v);
  }

  const sizePresets = isHighlighter ? HIGHLIGHTER_PRESETS : PEN_PRESETS;
  const sizeMin = isHighlighter ? 10 : 1.5;
  const sizeMax = isHighlighter ? 42 : 12;
  const sizeStep = isHighlighter ? 2 : 0.5;
  const showShapeFill = tool === "rect" || tool === "ellipse";

  return (
    <div className="flex flex-col h-full min-h-0 bg-base">
      {/* Cabecera del visor */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-white/[0.06] bg-canvas/80">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 rounded-lg bg-surface border border-white/[0.07] px-2.5 py-1.5 text-[12px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06] transition-colors shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Volver al apunte</span>
          </button>
          <FileText className="w-4 h-4 text-label-3 shrink-0" />
          <div className="min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-[13.5px] font-medium text-label truncate">{pdf.name}</span>
              {totalAnnotations > 0 && (
                <span className="rounded-full bg-accent/15 border border-accent/30 px-2 py-0.2 text-[10.5px] font-mono text-accent tabular-nums shrink-0">
                  {totalAnnotations} {totalAnnotations === 1 ? "anotación" : "anotaciones"}
                </span>
              )}
            </div>
            <div className="text-[11px] text-label-3">{formatBytes(pdf.size)}</div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {onGenerateFlashcards && (
            <button
              type="button"
              onClick={() => onGenerateFlashcards(pdf)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-accent/14 hover:bg-accent/22 border border-accent/30 px-3 py-1.5 text-[12px] font-medium text-accent transition-colors"
            >
              <Wand2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Generar flashcards con IA</span>
              <span className="sm:hidden">IA Cards</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => (onEditWithAi ? onEditWithAi(pdf) : onAskAi(pdf))}
            title="La IA ve lo que has pintado en la página actual y puede editarlo o mejorarlo"
            className="inline-flex items-center gap-1.5 rounded-lg bg-sys-purple/14 hover:bg-sys-purple/22 border border-sys-purple/30 px-3 py-1.5 text-[12px] font-medium text-label transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5 text-sys-purple" />
            <span className="hidden sm:inline">Editar con IA</span>
            <span className="sm:hidden">IA Dibujo</span>
          </button>
          <button
            type="button"
            onClick={() => onAskAi(pdf)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-surface hover:bg-elevated border border-white/[0.09] px-3 py-1.5 text-[12px] font-medium text-label transition-colors"
          >
            <MessageSquare className="w-3.5 h-3.5 text-label-2" />
            <span>Consultar PDF</span>
          </button>
          {objectUrl && (
            <a
              href={objectUrl}
              target="_blank"
              rel="noopener noreferrer"
              title="Abrir PDF original en pestaña nueva"
              className="inline-flex items-center gap-1.5 rounded-lg bg-surface border border-white/[0.07] px-2.5 py-1.5 text-[12px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06] transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
          {blob && (
            <button
              type="button"
              disabled={exporting}
              onClick={() => void handleDownloadPdf()}
              title={
                totalAnnotations > 0
                  ? "Descargar PDF con tus anotaciones y esquemas"
                  : "Descargar PDF"
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-surface border border-white/[0.07] px-2.5 py-1.5 text-[12px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06] disabled:opacity-50 transition-colors"
            >
              {exporting ? (
                <LoaderCircle className="w-3.5 h-3.5 animate-spin text-accent" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              {totalAnnotations > 0 && <span className="hidden xl:inline">Exportar</span>}
            </button>
          )}
        </div>
      </div>

      {/* Barra de herramientas de dibujo, esquemas y Wacom */}
      {pdfDoc && !error && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b border-white/[0.06] bg-surface/80 select-none">
          {/* Herramientas principales */}
          <div className="flex flex-wrap items-center gap-1">
            <div className="inline-flex items-center rounded-lg bg-canvas p-0.5 border border-white/[0.07]">
              {TOOL_BUTTONS.map(({ id, label, shortcut, Icon }) => {
                const active = tool === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setTool(id)}
                    title={`${label} (${shortcut})`}
                    aria-label={label}
                    aria-pressed={active}
                    className={cn(
                      "rounded-md p-1.5 transition-colors",
                      active
                        ? "bg-accent text-white shadow-sm"
                        : "text-label-2 hover:text-label hover:bg-white/[0.06]",
                    )}
                  >
                    <Icon className="w-3.5 h-3.5" />
                  </button>
                );
              })}
            </div>

            {/* Paleta de colores */}
            {tool !== "hand" && tool !== "eraser" && (
              <div className="inline-flex items-center gap-1 rounded-lg bg-canvas px-2 py-1 border border-white/[0.07]">
                {activePalette.map((c) => {
                  const selected = activeColor === c;
                  return (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setActiveColor(c)}
                      title={`Color ${c}`}
                      aria-label={`Color ${c}`}
                      className={cn(
                        "w-4 h-4 rounded-full border transition-transform",
                        selected
                          ? "scale-115 ring-2 ring-accent ring-offset-1 ring-offset-canvas border-white"
                          : "border-white/25 hover:scale-110",
                      )}
                      style={{ backgroundColor: c }}
                    />
                  );
                })}
              </div>
            )}

            {/* Grosor */}
            {tool !== "hand" && tool !== "text" && (
              <div className="inline-flex items-center gap-1.5 rounded-lg bg-canvas px-2 py-1 border border-white/[0.07]">
                {sizePresets.map((preset) => {
                  const active = Math.abs(activeSize - preset) < 0.6;
                  const dotPx = isHighlighter
                    ? Math.round(preset * 0.35)
                    : Math.max(4, Math.round(preset * 1.8));
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setActiveSize(preset)}
                      title={`Grosor ${preset}`}
                      className={cn(
                        "w-5 h-5 rounded flex items-center justify-center transition-colors",
                        active ? "bg-white/[0.12]" : "hover:bg-white/[0.06]",
                      )}
                    >
                      <span
                        className="rounded-full bg-label"
                        style={{ width: `${dotPx}px`, height: `${dotPx}px` }}
                      />
                    </button>
                  );
                })}
                <input
                  type="range"
                  min={sizeMin}
                  max={sizeMax}
                  step={sizeStep}
                  value={activeSize}
                  onChange={(e) => setActiveSize(Number(e.target.value))}
                  aria-label="Grosor del trazo"
                  className="w-14 accent-accent cursor-pointer"
                />
              </div>
            )}

            {/* Controles para Cuadro de texto */}
            {tool === "text" && (
              <>
                <div className="inline-flex items-center gap-1.5 rounded-lg bg-canvas px-2 py-1 border border-white/[0.07]">
                  {TEXT_FONT_PRESETS.map((preset) => {
                    const active = Math.abs(textFontSize - preset) <= 1.5;
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setTextFontSize(preset)}
                        title={`Tamaño de texto ${preset}`}
                        className={cn(
                          "px-1.5 py-0.5 rounded text-[11px] font-mono tabular-nums transition-colors",
                          active
                            ? "bg-white/[0.14] text-label"
                            : "text-label-3 hover:text-label hover:bg-white/[0.06]",
                        )}
                      >
                        {preset}
                      </button>
                    );
                  })}
                  <input
                    type="range"
                    min={11}
                    max={38}
                    step={1}
                    value={textFontSize}
                    onChange={(e) => setTextFontSize(Number(e.target.value))}
                    aria-label="Tamaño de fuente del cuadro de texto"
                    className="w-14 accent-accent cursor-pointer"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => setTextBg((v) => !v)}
                  title="Fondo del cuadro de texto"
                  className={cn(
                    "inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] font-medium border transition-colors",
                    textBg
                      ? "bg-accent/15 border-accent/40 text-accent"
                      : "bg-canvas border-white/[0.07] text-label-2 hover:text-label",
                  )}
                >
                  <PaintBucket className="w-3.5 h-3.5" />
                  <span className="hidden lg:inline">Fondo</span>
                </button>
              </>
            )}

            {/* Relleno suave para rectángulos / elipses */}
            {showShapeFill && (
              <button
                type="button"
                onClick={() => setShapeFill((v) => !v)}
                title="Relleno translúcido en formas"
                className={cn(
                  "inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] font-medium border transition-colors",
                  shapeFill
                    ? "bg-accent/15 border-accent/40 text-accent"
                    : "bg-canvas border-white/[0.07] text-label-2 hover:text-label",
                )}
              >
                <PaintBucket className="w-3.5 h-3.5" />
                <span className="hidden lg:inline">Relleno</span>
              </button>
            )}

            {/* Márgenes ampliados para escribir fuera del PDF */}
            <button
              type="button"
              onClick={() => setExpandedMargins((v) => !v)}
              title="Ampliar márgenes laterales para escribir fuera del PDF"
              className={cn(
                "inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] font-medium border transition-colors",
                expandedMargins
                  ? "bg-accent/15 border-accent/40 text-accent"
                  : "bg-canvas border-white/[0.07] text-label-2 hover:text-label",
              )}
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Márgenes</span>
            </button>

            {/* Controles Wacom Intuos */}
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={() => setPressureEnabled((v) => !v)}
                title="Sensibilidad a la presión (Wacom Intuos M)"
                className={cn(
                  "inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] font-medium border transition-colors",
                  pressureEnabled
                    ? "bg-white/[0.08] border-white/[0.15] text-label"
                    : "bg-canvas border-white/[0.07] text-label-3 hover:text-label",
                )}
              >
                <Gauge className="w-3.5 h-3.5 text-accent" />
                <span className="hidden lg:inline">Presión</span>
              </button>

              <button
                type="button"
                onClick={() => setPenOnly((v) => !v)}
                title="Solo lápiz (ignora ratón/mano para apoyar la palma)"
                className={cn(
                  "inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] font-medium border transition-colors",
                  penOnly
                    ? "bg-sys-green/15 border-sys-green/35 text-sys-green"
                    : "bg-canvas border-white/[0.07] text-label-2 hover:text-label",
                )}
              >
                <PenTool className="w-3.5 h-3.5" />
                <span className="hidden lg:inline">Solo lápiz</span>
              </button>

              {stylusDetected && (
                <span className="hidden xl:inline-flex items-center gap-1 rounded-full bg-sys-green/12 border border-sys-green/30 px-2 py-0.5 text-[10.5px] font-medium text-sys-green">
                  <span className="w-1.5 h-1.5 rounded-full bg-sys-green" />
                  Wacom / Lápiz
                </span>
              )}
            </div>
          </div>

          {/* Historial, Zoom y Paginación */}
          <div className="flex flex-wrap items-center gap-1.5">
            {/* Deshacer / Rehacer / Limpiar página */}
            <div className="inline-flex items-center rounded-lg bg-canvas p-0.5 border border-white/[0.07]">
              <button
                type="button"
                disabled={undoStack.length === 0}
                onClick={handleUndo}
                title="Deshacer (Ctrl+Z)"
                className="rounded-md p-1.5 text-label-2 hover:text-label hover:bg-white/[0.06] disabled:opacity-35 disabled:pointer-events-none transition-colors"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={redoStack.length === 0}
                onClick={handleRedo}
                title="Rehacer (Ctrl+Shift+Z)"
                className="rounded-md p-1.5 text-label-2 hover:text-label hover:bg-white/[0.06] disabled:opacity-35 disabled:pointer-events-none transition-colors"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={currentPageAnnCount === 0}
                onClick={handleClearCurrentPage}
                title={`Borrar anotaciones de la página ${currentPage}`}
                className="rounded-md p-1.5 text-label-2 hover:text-sys-red hover:bg-sys-red/15 disabled:opacity-35 disabled:pointer-events-none transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Zoom */}
            <div className="inline-flex items-center rounded-lg bg-canvas p-0.5 border border-white/[0.07]">
              <button
                type="button"
                onClick={() =>
                  setScale((s) => Math.round(Math.max(0.5, s - 0.15) * 100) / 100)
                }
                title="Alejar"
                className="rounded-md p-1.5 text-label-2 hover:text-label hover:bg-white/[0.06] transition-colors"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={fitToWidth}
                title="Ajustar al ancho"
                className="px-1.5 py-1 text-[11px] font-mono tabular-nums text-label-2 hover:text-label transition-colors"
              >
                {Math.round(scale * 100)}%
              </button>
              <button
                type="button"
                onClick={() =>
                  setScale((s) => Math.round(Math.min(2.75, s + 0.15) * 100) / 100)
                }
                title="Acercar"
                className="rounded-md p-1.5 text-label-2 hover:text-label hover:bg-white/[0.06] transition-colors"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Navegación de páginas */}
            {numPages > 1 && (
              <div className="inline-flex items-center rounded-lg bg-canvas p-0.5 border border-white/[0.07]">
                <button
                  type="button"
                  disabled={currentPage <= 1}
                  onClick={() => scrollToPage(currentPage - 1)}
                  title="Página anterior"
                  className="rounded-md p-1 text-label-2 hover:text-label disabled:opacity-35 transition-colors"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="px-1.5 text-[11px] font-mono tabular-nums text-label-2">
                  {currentPage}/{numPages}
                </span>
                <button
                  type="button"
                  disabled={currentPage >= numPages}
                  onClick={() => scrollToPage(currentPage + 1)}
                  title="Página siguiente"
                  className="rounded-md p-1 text-label-2 hover:text-label disabled:opacity-35 transition-colors"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Estado de autoguardado */}
            <span className="hidden sm:inline-flex items-center gap-1 text-[11px] text-label-3 pl-1">
              {saveState === "saving" ? (
                <>
                  <LoaderCircle className="w-3 h-3 animate-spin text-accent" />
                  <span>Guardando…</span>
                </>
              ) : (
                <>
                  <Check className="w-3 h-3 text-label-3" />
                  <span>Guardado</span>
                </>
              )}
            </span>
          </div>
        </div>
      )}

      {/* Área de páginas */}
      <div
        ref={scrollContainerRef}
        onPointerDown={(e) => {
          if (tool !== "hand" || e.button !== 0) return;
          const el = scrollContainerRef.current;
          if (!el) return;
          panStateRef.current = {
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            scrollLeft: el.scrollLeft,
            scrollTop: el.scrollTop,
          };
          el.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const pan = panStateRef.current;
          const el = scrollContainerRef.current;
          if (!pan || !el || pan.pointerId !== e.pointerId) return;
          el.scrollLeft = pan.scrollLeft - (e.clientX - pan.startX);
          el.scrollTop = pan.scrollTop - (e.clientY - pan.startY);
        }}
        onPointerUp={(e) => {
          const pan = panStateRef.current;
          const el = scrollContainerRef.current;
          if (!pan || pan.pointerId !== e.pointerId) return;
          panStateRef.current = null;
          if (el) {
            try {
              el.releasePointerCapture(e.pointerId);
            } catch {
              // ignore
            }
          }
        }}
        onPointerCancel={() => {
          panStateRef.current = null;
        }}
        className={cn(
          "flex-1 min-h-0 overflow-auto bg-[#111114] p-4 sm:p-6",
          tool === "hand" && "cursor-grab active:cursor-grabbing",
        )}
      >
        {error ? (
          <div className="h-full flex items-center justify-center">
            <div className="max-w-md text-center p-6 space-y-3 rounded-2xl bg-surface border border-white/[0.08]">
              <p className="text-[14px] text-sys-red font-medium">Error al abrir el PDF</p>
              <p className="text-[13px] text-label-2">{error}</p>
              {objectUrl && (
                <a
                  href={objectUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-accent hover:bg-accent-hover px-4 py-2 text-[12.5px] font-medium text-white transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Abrir PDF original</span>
                </a>
              )}
            </div>
          </div>
        ) : !pdfDoc ? (
          <div className="h-full flex items-center justify-center gap-2 text-[13px] text-label-2">
            <LoaderCircle className="w-4 h-4 animate-spin text-accent" />
            <span>Cargando documento y capa de dibujo…</span>
          </div>
        ) : (
          <div className="w-max min-w-full flex flex-col items-center gap-5 pb-8">
            {Array.from({ length: numPages }, (_, idx) => {
              const pageNumber = idx + 1;
              return (
                <PdfAnnotatedPage
                  key={pageNumber}
                  pdfDoc={pdfDoc}
                  pageNumber={pageNumber}
                  scale={scale}
                  viewerWidth={viewerWidth}
                  expandedMargins={expandedMargins}
                  defaultAspectRatio={defaultAspectRatio}
                  annotations={annDoc.pages[String(pageNumber)] ?? []}
                  tool={tool}
                  color={activeColor}
                  size={activeSize}
                  textFontSize={textFontSize}
                  textBg={textBg}
                  shapeFill={shapeFill}
                  pressureEnabled={pressureEnabled}
                  penOnly={penOnly}
                  onCommitAnnotation={handleCommitAnnotation}
                  onUpdateAnnotation={handleUpdateAnnotation}
                  onEraseAnnotations={handleEraseAnnotations}
                  onStylusDetected={() => setStylusDetected(true)}
                  onVisible={handlePageVisible}
                  registerPageRef={registerPageRef}
                />
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

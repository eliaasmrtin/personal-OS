"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  LoaderCircle,
  Maximize2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { cn, downloadBlob } from "@/lib/utils";

interface MermaidDiagramProps {
  code: string;
}

let mermaidInitialized = false;

async function renderMermaidSvg(id: string, code: string): Promise<string> {
  const mod = await import("mermaid");
  const mermaid = mod.default;
  if (!mermaidInitialized) {
    mermaid.initialize({
      startOnLoad: false,
      theme: "dark",
      securityLevel: "strict",
      fontFamily: "Inter, -apple-system, BlinkMacSystemFont, sans-serif",
      themeVariables: {
        darkMode: true,
        background: "#111216",
        primaryColor: "#1c2434",
        primaryTextColor: "#f2f4f8",
        primaryBorderColor: "#3b82f6",
        lineColor: "#6b7280",
        secondaryColor: "#181a20",
        tertiaryColor: "#13151a",
        noteBkgColor: "#1f2430",
        noteTextColor: "#e5e7eb",
        edgeLabelBackground: "#111216",
      },
    });
    mermaidInitialized = true;
  }
  const { svg } = await mermaid.render(id, code);
  return svg;
}

export function MermaidDiagram({ code }: MermaidDiagramProps) {
  const rawId = useId();
  const safeDomId = `mmd_${rawId.replace(/[^a-zA-Z0-9_]/g, "")}`;
  const renderCountRef = useRef(0);

  const [renderResult, setRenderResult] = useState<{
    settledCode: string;
    svg: string;
    error: string | null;
  }>({ settledCode: "", svg: "", error: null });
  const [viewMode, setViewMode] = useState<"visual" | "code">("visual");
  const [copied, setCopied] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [zoom, setZoom] = useState(1);

  const trimmedCode = code.trim();
  const svg = trimmedCode ? renderResult.svg : "";
  const error = trimmedCode ? renderResult.error : null;
  const rendering = Boolean(trimmedCode) && renderResult.settledCode !== trimmedCode;

  useEffect(() => {
    if (!trimmedCode) return;

    let active = true;

    const timer = setTimeout(async () => {
      renderCountRef.current += 1;
      const renderId = `${safeDomId}_${renderCountRef.current}`;
      try {
        const renderedSvg = await renderMermaidSvg(renderId, trimmedCode);
        if (!active) return;
        setRenderResult({ settledCode: trimmedCode, svg: renderedSvg, error: null });
      } catch (err) {
        if (!active) return;
        const msg = err instanceof Error ? err.message : "No se pudo renderizar el esquema.";
        setRenderResult((prev) => ({
          settledCode: trimmedCode,
          svg: prev.svg,
          error: msg,
        }));
      }
    }, 200);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [trimmedCode, safeDomId]);

  function handleCopy() {
    navigator.clipboard?.writeText(code.trim());
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  function handleDownloadSvg() {
    if (!svg) return;
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    downloadBlob(blob, "esquema.svg");
  }

  function handleDownloadPng() {
    if (!svg) return;
    const svgBlob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      try {
        const w = Math.max(800, img.naturalWidth * 2 || 1200);
        const h = Math.max(500, img.naturalHeight * 2 || 800);
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.fillStyle = "#111216";
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          canvas.toBlob((pngBlob) => {
            if (pngBlob) downloadBlob(pngBlob, "esquema.png");
          }, "image/png");
        }
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => URL.revokeObjectURL(url);
    img.src = url;
  }

  return (
    <>
      <div className="my-3 rounded-xl border border-white/[0.09] bg-[#111216] overflow-hidden">
        <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-white/[0.06] bg-surface/60">
          <span className="text-[10.5px] font-mono uppercase tracking-[0.08em] text-label-3">
            Esquema
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setViewMode((v) => (v === "visual" ? "code" : "visual"))}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-label-2 hover:text-label hover:bg-white/[0.06] transition-colors"
              title={viewMode === "visual" ? "Ver código Mermaid" : "Ver esquema visual"}
            >
              {viewMode === "visual" ? (
                <>
                  <Code2 className="w-3 h-3" />
                  <span>Código</span>
                </>
              ) : (
                <>
                  <Eye className="w-3 h-3" />
                  <span>Visual</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-label-2 hover:text-label hover:bg-white/[0.06] transition-colors"
              title="Copiar código Mermaid"
            >
              {copied ? <Check className="w-3 h-3 text-sys-green" /> : <Copy className="w-3 h-3" />}
            </button>
            {svg && (
              <>
                <button
                  type="button"
                  onClick={handleDownloadSvg}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-label-2 hover:text-label hover:bg-white/[0.06] transition-colors"
                  title="Descargar SVG"
                >
                  <Download className="w-3 h-3" />
                  <span className="hidden sm:inline">SVG</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadPng}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-label-2 hover:text-label hover:bg-white/[0.06] transition-colors"
                  title="Descargar PNG"
                >
                  <span className="text-[10.5px] font-mono">PNG</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setZoom(1);
                    setLightboxOpen(true);
                  }}
                  className="inline-flex items-center rounded p-1 text-label-2 hover:text-label hover:bg-white/[0.06] transition-colors"
                  title="Ampliar esquema"
                  aria-label="Ampliar esquema"
                >
                  <Maximize2 className="w-3 h-3" />
                </button>
              </>
            )}
          </div>
        </div>

        {viewMode === "code" ? (
          <pre className="!m-0 !rounded-none !border-0 !bg-transparent p-3 text-[12px] overflow-x-auto">
            <code>{code}</code>
          </pre>
        ) : rendering && !svg ? (
          <div className="flex items-center justify-center gap-2 py-8 text-[12px] text-label-3">
            <LoaderCircle className="w-3.5 h-3.5 animate-spin text-accent" />
            <span>Generando esquema…</span>
          </div>
        ) : svg && (!error || rendering) ? (
          <div
            onClick={() => {
              setZoom(1);
              setLightboxOpen(true);
            }}
            title="Clic para ampliar"
            className={cn(
              "p-3 overflow-x-auto cursor-zoom-in flex justify-center [&_svg]:max-w-full [&_svg]:h-auto",
            )}
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        ) : (
          <div className="p-3 space-y-2">
            {error && (
              <div className="text-[11.5px] text-label-3">
                Vista de código (sintaxis de esquema no válida):
              </div>
            )}
            <pre className="!m-0 !rounded-lg p-2.5 text-[12px] overflow-x-auto">
              <code>{code}</code>
            </pre>
          </div>
        )}
      </div>

      {lightboxOpen && svg && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-fade-in"
          onClick={() => setLightboxOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Esquema ampliado"
        >
          <div
            className="relative w-full max-w-5xl max-h-[90vh] flex flex-col rounded-2xl bg-[#111216] border border-white/[0.12] overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-white/[0.08] bg-surface/80">
              <span className="text-[12px] font-medium text-label">Esquema</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                  className="rounded-md p-1.5 text-label-2 hover:text-label hover:bg-white/[0.07]"
                  aria-label="Alejar"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <span className="text-[11px] font-mono text-label-2 w-11 text-center tabular-nums">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                  className="rounded-md p-1.5 text-label-2 hover:text-label hover:bg-white/[0.07]"
                  aria-label="Acercar"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleDownloadSvg}
                  className="rounded-md px-2 py-1 text-[11px] font-medium text-label-2 hover:text-label hover:bg-white/[0.07]"
                >
                  SVG
                </button>
                <button
                  type="button"
                  onClick={handleDownloadPng}
                  className="rounded-md px-2 py-1 text-[11px] font-medium text-label-2 hover:text-label hover:bg-white/[0.07]"
                >
                  PNG
                </button>
                <button
                  type="button"
                  onClick={() => setLightboxOpen(false)}
                  className="rounded-md p-1.5 text-label-2 hover:text-label hover:bg-white/[0.07]"
                  aria-label="Cerrar"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto p-6 flex items-center justify-center">
              <div
                style={{ transform: `scale(${zoom})`, transformOrigin: "center center" }}
                className="transition-transform [&_svg]:max-w-full [&_svg]:h-auto"
                dangerouslySetInnerHTML={{ __html: svg }}
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}

"use client";

import { useEffect, useState } from "react";
import {
  ArrowLeft,
  Download,
  ExternalLink,
  FileText,
  LoaderCircle,
  MessageSquare,
  Wand2,
} from "lucide-react";
import type { Repository } from "@/lib/storage";
import type { PdfDocument } from "@/lib/types";
import { downloadBlob, formatBytes } from "@/lib/utils";

interface PdfViewerProps {
  repo: Repository;
  pdf: PdfDocument;
  onClose: () => void;
  onAskAi: (pdf: PdfDocument) => void;
  onGenerateFlashcards?: (pdf: PdfDocument) => void;
}

type PdfLoadState =
  | { pdfId: string; url: string; blob: Blob; error: null }
  | { pdfId: string; url: null; blob: null; error: string }
  | null;

export function PdfViewer({ repo, pdf, onClose, onAskAi, onGenerateFlashcards }: PdfViewerProps) {
  const [state, setState] = useState<PdfLoadState>(null);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;

    repo
      .getPdfBlob(pdf)
      .then((b) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(b);
        setState({ pdfId: pdf.id, url: objectUrl, blob: b, error: null });
      })
      .catch((err) => {
        if (!active) return;
        setState({
          pdfId: pdf.id,
          url: null,
          blob: null,
          error: err instanceof Error ? err.message : "No se pudo cargar el PDF.",
        });
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [repo, pdf]);

  const current = state?.pdfId === pdf.id ? state : null;
  const url = current?.url ?? null;
  const blob = current?.blob ?? null;
  const error = current?.error ?? null;

  return (
    <div className="flex flex-col h-full min-h-0 bg-base">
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
            <div className="text-[13.5px] font-medium text-label truncate">{pdf.name}</div>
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
            onClick={() => onAskAi(pdf)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-surface hover:bg-elevated border border-white/[0.09] px-3 py-1.5 text-[12px] font-medium text-label transition-colors"
          >
            <MessageSquare className="w-3.5 h-3.5 text-label-2" />
            <span>Consultar PDF</span>
          </button>
          {url && (
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              title="Abrir en pestaña nueva"
              className="inline-flex items-center gap-1.5 rounded-lg bg-surface border border-white/[0.07] px-2.5 py-1.5 text-[12px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06] transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
          {blob && (
            <button
              type="button"
              onClick={() => downloadBlob(blob, pdf.name)}
              title="Descargar PDF"
              className="inline-flex items-center gap-1.5 rounded-lg bg-surface border border-white/[0.07] px-2.5 py-1.5 text-[12px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06] transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 min-h-0 flex items-center justify-center bg-surface">
        {error ? (
          <div className="max-w-md text-center p-6 space-y-2">
            <p className="text-[14px] text-sys-red font-medium">Error al abrir el PDF</p>
            <p className="text-[13px] text-label-2">{error}</p>
          </div>
        ) : !url ? (
          <div className="flex items-center gap-2 text-[13px] text-label-2">
            <LoaderCircle className="w-4 h-4 animate-spin text-accent" />
            <span>Cargando documento…</span>
          </div>
        ) : (
          <iframe src={url} title={pdf.name} className="w-full h-full border-0 bg-surface" />
        )}
      </div>
    </div>
  );
}

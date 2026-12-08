"use client";

import { useState } from "react";
import { ExternalLink, FileCode, FileText, LoaderCircle, X } from "lucide-react";
import type { Repository } from "@/lib/storage";
import type { ChatAttachmentMeta } from "@/lib/types";
import { cn, formatBytes } from "@/lib/utils";

interface ChatMessageAttachmentsProps {
  attachments?: ChatAttachmentMeta[];
  repo?: Repository | null;
}

export function ChatMessageAttachments({ attachments, repo }: ChatMessageAttachmentsProps) {
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{
    url: string;
    name: string;
    externalUrl?: string;
  } | null>(null);

  if (!attachments || attachments.length === 0) return null;

  async function resolveUrl(att: ChatAttachmentMeta): Promise<string | null> {
    if (att.storagePath && repo) {
      try {
        return await repo.getChatAttachmentUrl(att.storagePath);
      } catch {
        if (att.externalUrl) return att.externalUrl;
      }
    }
    if (att.kind === "image" && att.previewDataUrl) {
      return att.previewDataUrl;
    }
    return att.externalUrl ?? att.previewDataUrl ?? null;
  }

  async function handleOpen(att: ChatAttachmentMeta) {
    setOpeningId(att.id);
    try {
      const url = await resolveUrl(att);
      if (!url) return;
      if (att.kind === "image") {
        setLightbox({ url, name: att.name, externalUrl: att.externalUrl });
      } else {
        window.open(url, "_blank", "noopener,noreferrer");
      }
    } catch {
      if (att.kind === "image" && att.previewDataUrl) {
        setLightbox({ url: att.previewDataUrl, name: att.name, externalUrl: att.externalUrl });
      }
    } finally {
      setOpeningId(null);
    }
  }

  return (
    <>
      <div className="flex flex-wrap gap-1.5 mt-1.5 justify-end">
        {attachments.map((att) => {
          const isOpening = openingId === att.id;
          if (att.kind === "image") {
            return (
              <button
                key={att.id}
                type="button"
                onClick={() => void handleOpen(att)}
                title={`${att.name} (${formatBytes(att.size)})`}
                className="group relative overflow-hidden rounded-lg border border-white/[0.12] bg-surface hover:border-accent/50 transition-colors"
              >
                {att.previewDataUrl ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={att.previewDataUrl}
                    alt={att.name}
                    className="w-20 h-20 object-cover"
                  />
                ) : (
                  <div className="w-20 h-20 flex flex-col items-center justify-center gap-1 px-1.5 text-[10px] text-label-2">
                    <span className="truncate w-full text-center">{att.name}</span>
                  </div>
                )}
                {isOpening && (
                  <span className="absolute inset-0 bg-black/50 flex items-center justify-center">
                    <LoaderCircle className="w-4 h-4 animate-spin text-white" />
                  </span>
                )}
              </button>
            );
          }

          const canOpen = Boolean((att.storagePath && repo) || att.externalUrl);
          return (
            <button
              key={att.id}
              type="button"
              disabled={!canOpen || isOpening}
              onClick={() => void handleOpen(att)}
              title={
                att.externalUrl
                  ? `Abrir ${att.name} en Google Drive`
                  : att.storagePath
                    ? `Abrir ${att.name}`
                    : att.name
              }
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg bg-surface/90 border border-white/[0.1] px-2 py-1 text-[11px] text-label-2 max-w-[210px] transition-colors",
                canOpen && "hover:border-accent/50 hover:text-label",
              )}
            >
              {isOpening ? (
                <LoaderCircle className="w-3.5 h-3.5 animate-spin text-accent shrink-0" />
              ) : att.kind === "pdf" ? (
                <FileText className="w-3.5 h-3.5 text-sys-orange shrink-0" />
              ) : (
                <FileCode className="w-3.5 h-3.5 text-accent shrink-0" />
              )}
              <span className="truncate">{att.name}</span>
              <span className="text-[10px] text-label-3 shrink-0 tabular-nums">
                {formatBytes(att.size)}
              </span>
              {canOpen && <ExternalLink className="w-2.5 h-2.5 text-label-3 shrink-0" />}
            </button>
          );
        })}
      </div>

      {lightbox && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-fade-in"
          onClick={() => setLightbox(null)}
          role="dialog"
          aria-modal="true"
          aria-label={lightbox.name}
        >
          <div
            className="relative max-w-4xl max-h-[88vh] flex flex-col items-center gap-2"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setLightbox(null)}
              className="self-end rounded-full bg-elevated border border-white/[0.12] p-1.5 text-label-2 hover:text-label transition-colors"
              aria-label="Cerrar vista previa"
            >
              <X className="w-4 h-4" />
            </button>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={lightbox.url}
              alt={lightbox.name}
              className="max-w-full max-h-[80vh] rounded-xl border border-white/[0.1] object-contain shadow-2xl"
            />
            <div className="flex items-center gap-3">
              <span className="text-[12px] text-label-2">{lightbox.name}</span>
              {lightbox.externalUrl && (
                <a
                  href={lightbox.externalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11.5px] font-medium text-accent hover:text-accent-hover transition-colors"
                >
                  <span>Abrir en Google Drive</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

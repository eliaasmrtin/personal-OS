"use client";

import { useRef, useState } from "react";
import {
  FileCode,
  FileText,
  LoaderCircle,
  Paperclip,
  Send,
  Square,
  X,
} from "lucide-react";
import {
  CHAT_FILE_ACCEPT,
  processDraftFile,
  type DraftAttachment,
} from "@/lib/ai-attachments";
import {
  GoogleDriveIcon,
  GoogleDrivePickerModal,
} from "@/components/ui/GoogleDrivePickerModal";
import { cn, formatBytes } from "@/lib/utils";

interface ChatComposerProps {
  value: string;
  onChange: (value: string) => void;
  drafts: DraftAttachment[];
  onDraftsChange: (updater: (prev: DraftAttachment[]) => DraftAttachment[]) => void;
  onSend: () => void;
  onStop?: () => void;
  streaming?: boolean;
  disabled?: boolean;
  placeholder?: string;
  maxFiles?: number;
  rows?: number;
  error?: string | null;
  onError?: (msg: string | null) => void;
  className?: string;
}

export function ChatComposer({
  value,
  onChange,
  drafts,
  onDraftsChange,
  onSend,
  onStop,
  streaming = false,
  disabled = false,
  placeholder = "Escribe tu mensaje o pega/arrastra imágenes o archivos…",
  maxFiles = 6,
  rows = 2,
  error,
  onError,
  className,
}: ChatComposerProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [driveOpen, setDriveOpen] = useState(false);

  async function ingestFiles(files: File[]) {
    if (files.length === 0) return;
    onError?.(null);
    setProcessing(true);
    try {
      const remaining = Math.max(0, maxFiles - drafts.length);
      if (remaining === 0) {
        onError?.(`Máximo ${maxFiles} archivos por mensaje.`);
        return;
      }
      const slice = files.slice(0, remaining);
      const processed: DraftAttachment[] = [];
      for (const file of slice) {
        const item = await processDraftFile(file);
        processed.push(item);
      }
      onDraftsChange((prev) => [...prev, ...processed]);
    } catch (err) {
      onError?.(err instanceof Error ? err.message : "No se pudo adjuntar el archivo.");
    } finally {
      setProcessing(false);
    }
  }

  function handleFileInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    void ingestFiles(files);
  }

  function handlePaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const items = Array.from(e.clipboardData?.items ?? []);
    const pastedFiles: File[] = [];
    for (const item of items) {
      if (item.kind === "file") {
        const file = item.getAsFile();
        if (file) pastedFiles.push(file);
      }
    }
    if (pastedFiles.length > 0) {
      e.preventDefault();
      void ingestFiles(pastedFiles);
    }
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    setDragging(false);
    if (disabled || streaming) return;
    const files = Array.from(e.dataTransfer?.files ?? []);
    void ingestFiles(files);
  }

  function removeDraft(id: string) {
    onDraftsChange((prev) => prev.filter((d) => d.id !== id));
    onError?.(null);
  }

  const canSend = (value.trim().length > 0 || drafts.length > 0) && !streaming && !disabled && !processing;

  return (
    <div
      onDragOver={(e) => {
        if (disabled || streaming) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        setDragging(false);
      }}
      onDrop={handleDrop}
      className={cn(
        "rounded-xl bg-surface border transition-all",
        dragging
          ? "border-accent ring-1 ring-accent/50 bg-accent/[0.04]"
          : "border-white/[0.08] focus-within:border-accent/60",
        className,
      )}
    >
      {/* Previsualización de adjuntos */}
      {drafts.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 px-2.5 pt-2.5 pb-1">
          {drafts.map((draft) => (
            <div
              key={draft.id}
              className="group relative flex items-center gap-2 rounded-lg bg-elevated border border-white/[0.08] p-1 pr-6 max-w-[200px]"
            >
              {draft.kind === "image" && draft.previewDataUrl ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={draft.previewDataUrl}
                  alt={draft.name}
                  className="w-10 h-10 rounded-md object-cover shrink-0 border border-white/[0.06]"
                />
              ) : (
                <div
                  className={cn(
                    "w-9 h-9 rounded-md flex items-center justify-center shrink-0",
                    draft.kind === "pdf"
                      ? "bg-sys-orange/15 text-sys-orange"
                      : "bg-accent/15 text-accent",
                  )}
                >
                  {draft.kind === "pdf" ? (
                    <FileText className="w-4 h-4" />
                  ) : (
                    <FileCode className="w-4 h-4" />
                  )}
                </div>
              )}

              <div className="min-w-0">
                <div className="text-[11px] font-medium text-label truncate">{draft.name}</div>
                <div className="text-[10px] text-label-3 tabular-nums truncate">
                  {formatBytes(draft.size)}
                  {draft.source === "google_drive" ? " · Drive" : ""}
                </div>
              </div>

              <button
                type="button"
                onClick={() => removeDraft(draft.id)}
                aria-label={`Quitar ${draft.name}`}
                className="absolute top-1 right-1 rounded-full bg-surface/90 hover:bg-sys-red/85 text-label-3 hover:text-white p-0.5 transition-colors"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {error && (
        <div className="px-3 pt-2 text-[11px] text-sys-red leading-snug">{error}</div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (canSend) onSend();
        }}
        className="flex items-end gap-1.5 p-2"
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={CHAT_FILE_ACCEPT}
          onChange={handleFileInputChange}
          className="hidden"
        />

        <button
          type="button"
          disabled={disabled || streaming || processing}
          onClick={() => fileInputRef.current?.click()}
          title="Adjuntar desde el dispositivo (imágenes, PDF, Word, texto)"
          aria-label="Adjuntar archivo"
          className="shrink-0 w-8 h-8 rounded-lg flex items-center justify-center text-label-3 hover:text-label hover:bg-white/[0.06] disabled:opacity-40 transition-colors"
        >
          {processing ? (
            <LoaderCircle className="w-4 h-4 animate-spin text-accent" />
          ) : (
            <Paperclip className="w-4 h-4" />
          )}
        </button>

        <button
          type="button"
          disabled={disabled || streaming || processing}
          onClick={() => {
            onError?.(null);
            if (drafts.length >= maxFiles) {
              onError?.(`Máximo ${maxFiles} archivos por mensaje.`);
              return;
            }
            setDriveOpen(true);
          }}
          title="Agregar fotos o archivos de Google Drive"
          aria-label="Agregar desde Google Drive"
          className="shrink-0 w-8 h-8 rounded-lg flex items-center justify-center text-label-3 hover:text-label hover:bg-white/[0.06] disabled:opacity-40 transition-colors"
        >
          <GoogleDriveIcon className="w-4 h-4" />
        </button>

        <textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onPaste={handlePaste}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              if (canSend) onSend();
            }
          }}
          rows={rows}
          disabled={disabled}
          placeholder={dragging ? "Suelta los archivos aquí…" : placeholder}
          className="flex-1 min-w-0 resize-none bg-transparent text-[13px] text-label placeholder:text-label-3 px-1.5 py-1.5 focus:outline-none leading-relaxed"
        />

        {streaming && onStop ? (
          <button
            type="button"
            onClick={onStop}
            className="shrink-0 w-8 h-8 rounded-lg bg-sys-red/20 text-sys-red hover:bg-sys-red/30 flex items-center justify-center transition-colors"
            title="Detener"
            aria-label="Detener generación"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
          </button>
        ) : (
          <button
            type="submit"
            disabled={!canSend}
            className="shrink-0 w-8 h-8 rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-35 text-white flex items-center justify-center transition-colors"
            title="Enviar (Enter)"
            aria-label="Enviar mensaje"
          >
            <Send className="w-3.5 h-3.5" />
          </button>
        )}
      </form>

      <GoogleDrivePickerModal
        open={driveOpen}
        onClose={() => setDriveOpen(false)}
        maxSelect={Math.max(1, maxFiles - drafts.length)}
        onImport={(imported) => {
          onError?.(null);
          onDraftsChange((prev) => [...prev, ...imported].slice(0, maxFiles));
        }}
      />
    </div>
  );
}

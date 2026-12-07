"use client";

import { useMemo, useState } from "react";
import {
  Check,
  CheckSquare,
  FileText,
  Layers,
  LoaderCircle,
  Sparkles,
  Square,
  Wand2,
} from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { parseRemNoteMarkdown } from "@/lib/remnote-parser";
import { MAX_AI_PDF_BYTES, type Repository } from "@/lib/storage";
import type {
  FlashcardInput,
  FlashcardsAIResponse,
  GeneratedFlashcardBlock,
  Note,
  PdfDocument,
  Subject,
} from "@/lib/types";
import { blobToBase64, cn, formatBytes } from "@/lib/utils";
import { FlashcardContent } from "./FlashcardContent";

interface AIFlashcardsModalProps {
  open: boolean;
  repo: Repository;
  subject: Subject | null;
  note?: Note | null;
  pdf?: PdfDocument | null;
  onClose: () => void;
  /** Inserta los bloques seleccionados en sintaxis RemNote dentro del apunte actual. */
  onInsertIntoNote?: (remnoteMarkdown: string) => void;
  /** Guarda las flashcards parseadas directamente en el mazo de la asignatura. */
  onSaveToDeck: (cards: FlashcardInput[]) => Promise<void>;
}

export function AIFlashcardsModal({
  open,
  repo,
  subject,
  note,
  pdf,
  onClose,
  onInsertIntoNote,
  onSaveToDeck,
}: AIFlashcardsModalProps) {
  const sourceLabel = pdf
    ? `PDF: ${pdf.name}`
    : note
      ? `Apunte: ${note.title}`
      : "Material seleccionado";

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Generar flashcards RemNote con IA"
      subtitle={sourceLabel}
      maxWidthClass="max-w-2xl"
    >
      {open && (
        <AIFlashcardsModalBody
          key={`${note?.id ?? ""}:${pdf?.id ?? ""}`}
          repo={repo}
          subject={subject}
          note={note}
          pdf={pdf}
          onClose={onClose}
          onInsertIntoNote={onInsertIntoNote}
          onSaveToDeck={onSaveToDeck}
        />
      )}
    </Modal>
  );
}

function AIFlashcardsModalBody({
  repo,
  subject,
  note,
  pdf,
  onClose,
  onInsertIntoNote,
  onSaveToDeck,
}: Omit<AIFlashcardsModalProps, "open">) {
  const [count, setCount] = useState(10);
  const [focus, setFocus] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blocks, setBlocks] = useState<GeneratedFlashcardBlock[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [providerMeta, setProviderMeta] = useState<string | null>(null);

  const parsedByBlock = useMemo(() => {
    const map = new Map<string, ReturnType<typeof parseRemNoteMarkdown>>();
    for (const b of blocks) {
      map.set(b.id, parseRemNoteMarkdown(b.syntax, b.id));
    }
    return map;
  }, [blocks]);

  const selectedBlocks = useMemo(
    () => blocks.filter((b) => selectedIds.has(b.id)),
    [blocks, selectedIds],
  );

  const selectedCardCount = useMemo(
    () =>
      selectedBlocks.reduce((sum, b) => sum + (parsedByBlock.get(b.id)?.length ?? 0), 0),
    [selectedBlocks, parsedByBlock],
  );

  async function handleGenerate() {
    setLoading(true);
    setError(null);
    setBlocks([]);
    setSelectedIds(new Set());

    try {
      let pdfPayload: { name: string; base64: string } | null = null;
      if (pdf) {
        if (pdf.size > MAX_AI_PDF_BYTES) {
          throw new Error(
            `"${pdf.name}" (${formatBytes(pdf.size)}) supera el límite de 3 MB para análisis directo en servidor (límite de 4,5 MB en Vercel). Prueba a copiar los fragmentos clave en un apunte.`,
          );
        }
        const blob = await repo.getPdfBlob(pdf);
        if (blob.size > MAX_AI_PDF_BYTES) {
          throw new Error(
            `"${pdf.name}" (${formatBytes(blob.size)}) supera el límite de 3 MB para análisis directo en servidor (límite de 4,5 MB en Vercel).`,
          );
        }
        const base64 = await blobToBase64(blob);
        pdfPayload = { name: pdf.name, base64 };
      }

      const res = await fetch("/api/ai/flashcards", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subjectName: subject?.name,
          note: note ? { title: note.title, content: note.content } : null,
          pdf: pdfPayload,
          count,
          focus: focus.trim() || undefined,
        }),
      });

      if (res.status === 413) {
        throw new Error(
          "El PDF supera el límite de 4,5 MB por petición en Vercel (máximo ~3 MB sin codificar). Copia el texto relevante en un apunte.",
        );
      }
      const data = (await res.json()) as FlashcardsAIResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || "No se pudieron generar las flashcards.");
      }

      setBlocks(data.blocks);
      setSelectedIds(new Set(data.blocks.map((b) => b.id)));
      if (data.providerLabel) {
        setProviderMeta(`${data.providerLabel}${data.model ? ` · ${data.model}` : ""}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al generar flashcards con IA.");
    } finally {
      setLoading(false);
    }
  }

  function toggleBlock(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    if (selectedIds.size === blocks.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(blocks.map((b) => b.id)));
    }
  }

  function handleInsertInNote() {
    if (!onInsertIntoNote || selectedBlocks.length === 0) return;
    const grouped = selectedBlocks.map((b) => b.syntax.trim()).join("\n\n");
    const section = `## Flashcards generadas\n\n${grouped}`;
    onInsertIntoNote(section);
    onClose();
  }

  async function handleSaveDeck() {
    if (!subject || selectedBlocks.length === 0) return;
    setSaving(true);
    setError(null);
    try {
      const inputs: FlashcardInput[] = [];
      for (const block of selectedBlocks) {
        const parsed = parsedByBlock.get(block.id) ?? [];
        for (const p of parsed) {
          inputs.push({
            subjectId: subject.id,
            noteId: null,
            cardType: p.cardType,
            front: p.front,
            back: p.back,
            parentContext: block.context || p.parentContext || pdf?.name || note?.title || "",
            tags: block.tags ?? [],
          });
        }
      }
      await onSaveToDeck(inputs);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudieron guardar las tarjetas.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
        {/* Configuración de generación */}
        <div className="rounded-xl bg-surface border border-white/[0.07] p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[12px] text-label-2">
              {pdf ? (
                <FileText className="w-3.5 h-3.5 text-accent" />
              ) : (
                <Sparkles className="w-3.5 h-3.5 text-accent" />
              )}
              <span>Cantidad objetivo:</span>
              <div className="inline-flex items-center rounded-lg bg-elevated p-0.5 border border-white/[0.07]">
                {[6, 10, 15].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setCount(n)}
                    className={cn(
                      "rounded-md px-2.5 py-0.5 text-[11.5px] font-medium transition-colors",
                      count === n ? "bg-accent text-white" : "text-label-2 hover:text-label",
                    )}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              disabled={loading}
              onClick={() => void handleGenerate()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-50 px-3.5 py-1.5 text-[12.5px] font-medium text-white transition-colors"
            >
              {loading ? (
                <>
                  <LoaderCircle className="w-3.5 h-3.5 animate-spin" />
                  <span>Generando…</span>
                </>
              ) : (
                <>
                  <Wand2 className="w-3.5 h-3.5" />
                  <span>{blocks.length > 0 ? "Regenerar" : "Generar flashcards"}</span>
                </>
              )}
            </button>
          </div>

          <input
            type="text"
            value={focus}
            onChange={(e) => setFocus(e.target.value)}
            placeholder="Enfoque opcional (ej. solo fórmulas y teoremas, o nivel PAU)…"
            className="w-full rounded-lg bg-elevated border border-white/[0.07] px-3 py-1.5 text-[12.5px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent/60"
          />
        </div>

        {error && (
          <div className="rounded-xl bg-sys-red/10 border border-sys-red/25 px-3.5 py-2.5 text-[12.5px] text-sys-red">
            {error}
          </div>
        )}

        {/* Lista previsualizable de bloques generados */}
        {blocks.length > 0 && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-[12px] text-label-2">
              <button
                type="button"
                onClick={toggleAll}
                className="inline-flex items-center gap-1.5 hover:text-label transition-colors"
              >
                {selectedIds.size === blocks.length ? (
                  <CheckSquare className="w-3.5 h-3.5 text-accent" />
                ) : (
                  <Square className="w-3.5 h-3.5 text-label-3" />
                )}
                <span>
                  {selectedBlocks.length} de {blocks.length} bloques ({selectedCardCount} tarjetas)
                </span>
              </button>
              {providerMeta && <span className="text-[11px] text-label-3">{providerMeta}</span>}
            </div>

            <div className="max-h-[46vh] overflow-y-auto space-y-2 pr-1">
              {blocks.map((block) => {
                const checked = selectedIds.has(block.id);
                const parsed = parsedByBlock.get(block.id) ?? [];
                const first = parsed[0];
                return (
                  <div
                    key={block.id}
                    onClick={() => toggleBlock(block.id)}
                    className={cn(
                      "rounded-xl border p-3 cursor-pointer transition-colors space-y-2",
                      checked
                        ? "bg-surface border-accent/35"
                        : "bg-canvas/60 border-white/[0.06] opacity-55 hover:opacity-80",
                    )}
                  >
                    <div className="flex items-start gap-2.5">
                      <span
                        className={cn(
                          "mt-0.5 w-4 h-4 rounded flex items-center justify-center shrink-0 border transition-colors",
                          checked
                            ? "bg-accent border-accent text-white"
                            : "border-white/[0.2] bg-transparent",
                        )}
                      >
                        {checked && <Check className="w-3 h-3" />}
                      </span>
                      <div className="min-w-0 flex-1 space-y-1.5">
                        {block.context && (
                          <div className="text-[11px] text-label-3">{block.context}</div>
                        )}
                        <pre className="text-[12px] font-mono text-label-2 bg-canvas/80 border border-white/[0.06] rounded-lg px-2.5 py-1.5 whitespace-pre-wrap break-words">
                          {block.syntax}
                        </pre>
                        {first && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                            <div className="rounded-lg bg-elevated/55 px-2.5 py-1.5 border border-white/[0.05]">
                              <div className="text-[10px] uppercase tracking-wider text-label-3 mb-0.5">
                                Anverso
                              </div>
                              <FlashcardContent content={first.front} compact />
                            </div>
                            <div className="rounded-lg bg-elevated/55 px-2.5 py-1.5 border border-white/[0.05]">
                              <div className="text-[10px] uppercase tracking-wider text-label-3 mb-0.5">
                                Reverso {parsed.length > 1 ? `(+${parsed.length - 1})` : ""}
                              </div>
                              <FlashcardContent content={first.back} compact />
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Acciones finales */}
        {blocks.length > 0 && (
          <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-white/[0.07]">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl px-3.5 py-2 text-[12.5px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06] transition-colors"
            >
              Cancelar
            </button>

            {onInsertIntoNote && note && (
              <button
                type="button"
                disabled={selectedBlocks.length === 0 || saving}
                onClick={handleInsertInNote}
                className="inline-flex items-center gap-1.5 rounded-xl bg-elevated hover:bg-elevated-2 border border-white/[0.1] disabled:opacity-40 px-3.5 py-2 text-[12.5px] font-medium text-label transition-colors"
              >
                <FileText className="w-3.5 h-3.5 text-accent" />
                <span>Insertar en el apunte</span>
              </button>
            )}

            <button
              type="button"
              disabled={selectedBlocks.length === 0 || saving || !subject}
              onClick={() => void handleSaveDeck()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-40 px-4 py-2 text-[12.5px] font-medium text-white transition-colors"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>
                {saving
                  ? "Guardando…"
                  : `Guardar en el mazo (${selectedCardCount})`}
              </span>
            </button>
          </div>
        )}
      </div>
  );
}

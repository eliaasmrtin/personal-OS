"use client";

import { useMemo, useState } from "react";
import {
  Check,
  CheckSquare,
  FilePlus2,
  FileText,
  LoaderCircle,
  Sparkles,
  Square,
  Wand2,
} from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { ModelSelector } from "@/components/ui/ModelSelector";
import { getAIRequestContext } from "@/lib/ai-client";
import { useAIPreferences } from "@/lib/ai-preferences";
import { parseRemNoteMarkdown } from "@/lib/remnote-parser";
import { MAX_AI_PDF_BYTES, type Repository } from "@/lib/storage";
import type {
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
  /** Crea un nuevo apunte con las flashcards en sintaxis RemNote y las sincroniza con el mazo. */
  onCreateNoteWithFlashcards: (params: {
    title: string;
    content: string;
    folderId?: string | null;
  }) => Promise<void>;
}

function formatBlocksAsRemNoteMarkdown(
  blocks: GeneratedFlashcardBlock[],
  headingLevel: "##" | "###",
): string {
  const groups: { context: string; syntaxes: string[] }[] = [];
  const indexByContext = new Map<string, number>();

  for (const b of blocks) {
    const ctx = b.context?.trim() || "";
    const syntax = b.syntax.trim();
    if (!syntax) continue;
    const existingIdx = indexByContext.get(ctx);
    if (existingIdx !== undefined) {
      groups[existingIdx].syntaxes.push(syntax);
    } else {
      indexByContext.set(ctx, groups.length);
      groups.push({ context: ctx, syntaxes: [syntax] });
    }
  }

  return groups
    .map((g) =>
      g.context ? `${headingLevel} ${g.context}\n\n${g.syntaxes.join("\n\n")}` : g.syntaxes.join("\n\n"),
    )
    .join("\n\n");
}

export function AIFlashcardsModal({
  open,
  repo,
  subject,
  note,
  pdf,
  onClose,
  onInsertIntoNote,
  onCreateNoteWithFlashcards,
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
          onCreateNoteWithFlashcards={onCreateNoteWithFlashcards}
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
  onCreateNoteWithFlashcards,
}: Omit<AIFlashcardsModalProps, "open">) {
  const canInsertIntoCurrentNote = Boolean(note && onInsertIntoNote);
  const defaultTitle = pdf
    ? `Flashcards · ${pdf.name.replace(/\.pdf$/i, "")}`
    : note
      ? `Flashcards · ${note.title || "Apunte"}`
      : "Flashcards IA";

  const {
    models,
    modelId,
    selectedModel,
    thinkingLevel,
    reasoning,
    setModelId,
    setThinkingLevel,
  } = useAIPreferences();
  const [countMode, setCountMode] = useState<"auto" | "manual">("auto");
  const [manualCount, setManualCount] = useState("10");
  const [focus, setFocus] = useState("");
  const [saveMode, setSaveMode] = useState<"new_note" | "current_note">("new_note");
  const [noteTitle, setNoteTitle] = useState(defaultTitle);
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
    let countPayload: number | null = null;
    if (countMode === "manual") {
      const parsed = Number.parseInt(manualCount.trim(), 10);
      if (!Number.isFinite(parsed) || parsed < 1 || parsed > 60) {
        setError("Introduce un número válido de flashcards (entre 1 y 60) o usa Predeterminado.");
        return;
      }
      countPayload = parsed;
    }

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

      const { headers, memories } = await getAIRequestContext();

      const res = await fetch("/api/ai/flashcards", {
        method: "POST",
        headers,
        body: JSON.stringify({
          subjectName: subject?.name,
          note: note ? { title: note.title, content: note.content } : null,
          pdf: pdfPayload,
          count: countPayload,
          focus: focus.trim() || undefined,
          reasoning: reasoning === "fast" ? "deep" : reasoning,
          modelId,
          thinkingLevel,
          memories,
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

  async function handleSaveToNote() {
    if (selectedBlocks.length === 0) return;

    if (saveMode === "current_note" && canInsertIntoCurrentNote && onInsertIntoNote) {
      const body = formatBlocksAsRemNoteMarkdown(selectedBlocks, "###");
      onInsertIntoNote(`## Flashcards generadas\n\n${body}`);
      onClose();
      return;
    }

    if (!subject) return;
    setSaving(true);
    setError(null);
    try {
      const finalTitle = noteTitle.trim() || defaultTitle;
      const body = formatBlocksAsRemNoteMarkdown(selectedBlocks, "##");
      const content = `# ${finalTitle}\n\n${body}\n`;
      await onCreateNoteWithFlashcards({
        title: finalTitle,
        content,
        folderId: pdf?.folderId ?? note?.folderId ?? null,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo crear el apunte con flashcards.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
        {/* Configuración de generación */}
        <div className="rounded-xl bg-surface border border-white/[0.07] p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-[12px] text-label-2">
              {pdf ? (
                <FileText className="w-3.5 h-3.5 text-accent" />
              ) : (
                <Sparkles className="w-3.5 h-3.5 text-accent" />
              )}
              <span>Cantidad estimada:</span>
              <div className="inline-flex items-center rounded-lg bg-elevated p-0.5 border border-white/[0.07]">
                <button
                  type="button"
                  onClick={() => setCountMode("auto")}
                  className={cn(
                    "rounded-md px-2.5 py-0.5 text-[11.5px] font-medium transition-colors",
                    countMode === "auto" ? "bg-accent text-white" : "text-label-2 hover:text-label",
                  )}
                  title="La IA decide cuántas flashcards generar según el contenido"
                >
                  Predeterminado
                </button>
                <button
                  type="button"
                  onClick={() => setCountMode("manual")}
                  className={cn(
                    "rounded-md px-2.5 py-0.5 text-[11.5px] font-medium transition-colors",
                    countMode === "manual" ? "bg-accent text-white" : "text-label-2 hover:text-label",
                  )}
                >
                  A mano
                </button>
              </div>
              {countMode === "manual" && (
                <div className="inline-flex items-center gap-1.5">
                  <input
                    type="number"
                    min={1}
                    max={60}
                    step={1}
                    autoFocus
                    value={manualCount}
                    onChange={(e) => setManualCount(e.target.value)}
                    placeholder="10"
                    aria-label="Número estimado de flashcards"
                    className="w-16 rounded-lg bg-elevated border border-white/[0.07] px-2 py-0.5 text-[12px] text-label text-center tabular-nums focus:outline-none focus:border-accent/60"
                  />
                  <span className="text-[11px] text-label-3">aprox.</span>
                </div>
              )}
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

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-label-3">
              {countMode === "auto"
                ? `Predeterminado: ${selectedModel?.label ?? "la IA"} decidirá cuántas flashcards crear según el contenido.`
                : `La IA usará este número como referencia aproximada (${selectedModel?.label ?? "IA"}).`}
            </p>
            <ModelSelector
              variant="pill"
              align="right"
              models={models}
              modelId={modelId}
              thinkingLevel={thinkingLevel}
              onSelectModel={setModelId}
              onSelectThinking={setThinkingLevel}
              disabled={loading}
            />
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

        {/* Destino en apuntes y acciones finales */}
        {blocks.length > 0 && (
          <div className="space-y-3 pt-3 border-t border-white/[0.07]">
            <div className="rounded-xl bg-surface border border-white/[0.07] p-3 space-y-2.5">
              {canInsertIntoCurrentNote && (
                <div className="inline-flex items-center rounded-lg bg-elevated p-0.5 border border-white/[0.07]">
                  <button
                    type="button"
                    onClick={() => setSaveMode("new_note")}
                    className={cn(
                      "rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                      saveMode === "new_note"
                        ? "bg-accent text-white"
                        : "text-label-2 hover:text-label",
                    )}
                  >
                    Nuevo apunte
                  </button>
                  <button
                    type="button"
                    onClick={() => setSaveMode("current_note")}
                    className={cn(
                      "rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                      saveMode === "current_note"
                        ? "bg-accent text-white"
                        : "text-label-2 hover:text-label",
                    )}
                  >
                    Añadir a este apunte
                  </button>
                </div>
              )}

              {saveMode === "new_note" && (
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-label-2">
                    Título del apunte
                  </label>
                  <input
                    type="text"
                    value={noteTitle}
                    onChange={(e) => setNoteTitle(e.target.value)}
                    placeholder="Título del apunte de flashcards…"
                    className="w-full rounded-lg bg-elevated border border-white/[0.07] px-3 py-1.5 text-[12.5px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent/60"
                  />
                </div>
              )}

              <p className="text-[11px] text-label-3">
                Se guardarán en sintaxis RemNote dentro del apunte y se sincronizarán automáticamente
                con tus flashcards.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl px-3.5 py-2 text-[12.5px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06] transition-colors"
              >
                Cancelar
              </button>

              <button
                type="button"
                disabled={
                  selectedBlocks.length === 0 ||
                  saving ||
                  (saveMode === "new_note" && !subject)
                }
                onClick={() => void handleSaveToNote()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-40 px-4 py-2 text-[12.5px] font-medium text-white transition-colors"
              >
                {saveMode === "current_note" ? (
                  <>
                    <FileText className="w-3.5 h-3.5" />
                    <span>Añadir al apunte ({selectedCardCount})</span>
                  </>
                ) : (
                  <>
                    <FilePlus2 className="w-3.5 h-3.5" />
                    <span>
                      {saving
                        ? "Creando apunte…"
                        : `Crear apunte (${selectedCardCount} tarjetas)`}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
  );
}

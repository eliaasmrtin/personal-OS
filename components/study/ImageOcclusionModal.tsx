"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ClipboardPaste,
  Eye,
  EyeOff,
  ImagePlus,
  Layers,
  LoaderCircle,
  Trash2,
  Upload,
} from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { MAX_IMAGE_BYTES, type Repository } from "@/lib/storage";
import type {
  FlashcardInput,
  OcclusionBox,
  OcclusionMode,
  Subject,
} from "@/lib/types";
import { cn, formatBytes, uid } from "@/lib/utils";

interface ImageOcclusionModalProps {
  open: boolean;
  repo: Repository;
  subjects: Subject[];
  defaultSubjectId: string | null;
  onClose: () => void;
  onCreateCards: (inputs: FlashcardInput[]) => Promise<void>;
}

type DragAction =
  | {
      kind: "draw";
      startX: number;
      startY: number;
      curX: number;
      curY: number;
    }
  | {
      kind: "move";
      boxId: string;
      startX: number;
      startY: number;
      origX: number;
      origY: number;
    }
  | {
      kind: "resize";
      boxId: string;
      startX: number;
      startY: number;
      origW: number;
      origH: number;
    };

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function ImageOcclusionModal({
  open,
  repo,
  subjects,
  defaultSubjectId,
  onClose,
  onCreateCards,
}: ImageOcclusionModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Crear flashcards de Oclusión de Imagen"
      subtitle="Sube o pega (Ctrl+V) un esquema, mapa o fórmula y dibuja cajas encima."
      maxWidthClass="max-w-3xl"
    >
      {open && (
        <ImageOcclusionModalBody
          key={defaultSubjectId ?? "new"}
          repo={repo}
          subjects={subjects}
          defaultSubjectId={defaultSubjectId}
          onClose={onClose}
          onCreateCards={onCreateCards}
        />
      )}
    </Modal>
  );
}

function ImageOcclusionModalBody({
  repo,
  subjects,
  defaultSubjectId,
  onClose,
  onCreateCards,
}: Omit<ImageOcclusionModalProps, "open">) {
  const [subjectId, setSubjectId] = useState(defaultSubjectId ?? subjects[0]?.id ?? "");
  const [caption, setCaption] = useState("");
  const [tagsRaw, setTagsRaw] = useState("");
  const [mode, setMode] = useState<OcclusionMode>("hide_all_guess_one");

  const [imageFile, setImageFile] = useState<File | Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [boxes, setBoxes] = useState<OcclusionBox[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drag, setDrag] = useState<DragAction | null>(null);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewUrlRef = useRef<string | null>(null);

  const loadImageFile = useCallback((file: File | Blob) => {
    if (!file.type.startsWith("image/")) {
      setError("El archivo seleccionado no es una imagen válida.");
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setError(
        `La imagen (${formatBytes(file.size)}) supera el límite de 15 MB.`,
      );
      return;
    }
    setError(null);
    setImageFile(file);
    setBoxes([]);
    setSelectedId(null);
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      const next = URL.createObjectURL(file);
      previewUrlRef.current = next;
      return next;
    });
  }, []);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, []);

  // Pegar imagen con Ctrl+V / Cmd+V mientras el modal está abierto
  useEffect(() => {
    function onPaste(e: ClipboardEvent) {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            loadImageFile(blob);
            return;
          }
        }
      }
    }
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [loadImageFile]);

  // Borrar caja seleccionada con Supr / Backspace (cuando no escribe en un input)
  useEffect(() => {
    if (!selectedId) return;
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")
      ) {
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        setBoxes((prev) => prev.filter((b) => b.id !== selectedId));
        setSelectedId(null);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedId]);

  function getRelativePct(clientX: number, clientY: number): { x: number; y: number } {
    const el = stageRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    const x = clamp(((clientX - rect.left) / Math.max(1, rect.width)) * 100, 0, 100);
    const y = clamp(((clientY - rect.top) / Math.max(1, rect.height)) * 100, 0, 100);
    return { x, y };
  }

  function handleStagePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || !previewUrl) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getRelativePct(e.clientX, e.clientY);
    setSelectedId(null);
    setDrag({ kind: "draw", startX: pt.x, startY: pt.y, curX: pt.x, curY: pt.y });
  }

  function handleBoxPointerDown(e: React.PointerEvent<HTMLDivElement>, box: OcclusionBox) {
    e.stopPropagation();
    if (e.button !== 0) return;
    stageRef.current?.setPointerCapture(e.pointerId);
    const pt = getRelativePct(e.clientX, e.clientY);
    setSelectedId(box.id);
    setDrag({
      kind: "move",
      boxId: box.id,
      startX: pt.x,
      startY: pt.y,
      origX: box.x,
      origY: box.y,
    });
  }

  function handleResizePointerDown(e: React.PointerEvent<HTMLDivElement>, box: OcclusionBox) {
    e.stopPropagation();
    if (e.button !== 0) return;
    stageRef.current?.setPointerCapture(e.pointerId);
    const pt = getRelativePct(e.clientX, e.clientY);
    setSelectedId(box.id);
    setDrag({
      kind: "resize",
      boxId: box.id,
      startX: pt.x,
      startY: pt.y,
      origW: box.w,
      origH: box.h,
    });
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!drag) return;
    const pt = getRelativePct(e.clientX, e.clientY);

    if (drag.kind === "draw") {
      setDrag({ ...drag, curX: pt.x, curY: pt.y });
      return;
    }

    if (drag.kind === "move") {
      const dx = pt.x - drag.startX;
      const dy = pt.y - drag.startY;
      setBoxes((prev) =>
        prev.map((b) =>
          b.id === drag.boxId
            ? {
                ...b,
                x: clamp(drag.origX + dx, 0, 100 - b.w),
                y: clamp(drag.origY + dy, 0, 100 - b.h),
              }
            : b,
        ),
      );
      return;
    }

    if (drag.kind === "resize") {
      const dx = pt.x - drag.startX;
      const dy = pt.y - drag.startY;
      setBoxes((prev) =>
        prev.map((b) =>
          b.id === drag.boxId
            ? {
                ...b,
                w: clamp(drag.origW + dx, 3, 100 - b.x),
                h: clamp(drag.origH + dy, 3, 100 - b.y),
              }
            : b,
        ),
      );
    }
  }

  function handlePointerUp() {
    if (!drag) return;
    if (drag.kind === "draw") {
      const x = Math.min(drag.startX, drag.curX);
      const y = Math.min(drag.startY, drag.curY);
      const w = Math.abs(drag.curX - drag.startX);
      const h = Math.abs(drag.curY - drag.startY);
      if (w >= 2.5 && h >= 2.5) {
        const nextGroup =
          boxes.length > 0 ? Math.max(...boxes.map((b) => b.group)) + 1 : 1;
        const newBox: OcclusionBox = {
          id: uid(),
          group: nextGroup,
          x: Math.round(x * 100) / 100,
          y: Math.round(y * 100) / 100,
          w: Math.round(w * 100) / 100,
          h: Math.round(h * 100) / 100,
        };
        setBoxes((prev) => [...prev, newBox]);
        setSelectedId(newBox.id);
      }
    }
    setDrag(null);
  }

  const distinctGroups = useMemo(() => {
    const groups = new Set<number>();
    for (const b of boxes) groups.add(b.group);
    return [...groups].sort((a, b) => a - b);
  }, [boxes]);

  const selectedBox = useMemo(
    () => boxes.find((b) => b.id === selectedId) ?? null,
    [boxes, selectedId],
  );

  async function handleSave() {
    if (!subjectId) {
      setError("Selecciona una asignatura.");
      return;
    }
    if (!imageFile) {
      setError("Sube o pega (Ctrl+V) una imagen primero.");
      return;
    }
    if (distinctGroups.length === 0) {
      setError("Dibuja al menos un rectángulo sobre la zona que quieras ocultar.");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const imageRef = await repo.uploadFlashcardImage(subjectId, imageFile);
      const tags = tagsRaw
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      const cleanCaption = caption.trim();

      const inputs: FlashcardInput[] = distinctGroups.map((group) => {
        const labelPrefix = cleanCaption ? `${cleanCaption} — ` : "";
        return {
          subjectId,
          noteId: null,
          cardType: "image_occlusion",
          front: `${labelPrefix}Identifica la zona oculta #${group}`,
          back: `${labelPrefix}Zona revelada #${group}`,
          parentContext: cleanCaption || "Oclusión de imagen",
          tags,
          imageOcclusion: {
            imageRef,
            imageWidth: naturalSize?.w,
            imageHeight: naturalSize?.h,
            mode,
            boxes,
            targetGroup: group,
            caption: cleanCaption || undefined,
          },
        };
      });

      await onCreateCards(inputs);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudieron guardar las tarjetas.");
    } finally {
      setSaving(false);
    }
  }

  const draftRect =
    drag?.kind === "draw"
      ? {
          x: Math.min(drag.startX, drag.curX),
          y: Math.min(drag.startY, drag.curY),
          w: Math.abs(drag.curX - drag.startX),
          h: Math.abs(drag.curY - drag.startY),
        }
      : null;

  return (
    <div className="space-y-4">
        {/* Configuración superior */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-[11.5px] font-medium text-label-2 mb-1">Asignatura</label>
            <select
              value={subjectId}
              onChange={(e) => setSubjectId(e.target.value)}
              className="w-full rounded-xl bg-surface border border-white/[0.09] px-3 py-2 text-[12.5px] text-label focus:outline-none focus:border-accent/60"
            >
              {subjects.map((s) => (
                <option key={s.id} value={s.id} className="bg-elevated">
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11.5px] font-medium text-label-2 mb-1">
              Título / contexto (opcional)
            </label>
            <input
              type="text"
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Ej. Ciclo de Krebs / Gráfica IS-LM"
              className="w-full rounded-xl bg-surface border border-white/[0.09] px-3 py-2 text-[12.5px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent/60"
            />
          </div>
          <div>
            <label className="block text-[11.5px] font-medium text-label-2 mb-1">
              Etiquetas (comas)
            </label>
            <input
              type="text"
              value={tagsRaw}
              onChange={(e) => setTagsRaw(e.target.value)}
              placeholder="esquema, examen"
              className="w-full rounded-xl bg-surface border border-white/[0.09] px-3 py-2 text-[12.5px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent/60"
            />
          </div>
        </div>

        {/* Selector de modo */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface border border-white/[0.07] p-2.5">
          <div className="inline-flex items-center rounded-lg bg-elevated p-0.5 border border-white/[0.07]">
            <button
              type="button"
              onClick={() => setMode("hide_all_guess_one")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors",
                mode === "hide_all_guess_one"
                  ? "bg-accent text-white"
                  : "text-label-2 hover:text-label",
              )}
            >
              <EyeOff className="w-3.5 h-3.5" />
              <span>Ocultar todas y preguntar una</span>
            </button>
            <button
              type="button"
              onClick={() => setMode("hide_one")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors",
                mode === "hide_one"
                  ? "bg-accent text-white"
                  : "text-label-2 hover:text-label",
              )}
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Ocultar solo la que se pregunta</span>
            </button>
          </div>

          {previewUrl && (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-elevated hover:bg-elevated-2 border border-white/[0.08] px-2.5 py-1 text-[12px] font-medium text-label-2 hover:text-label transition-colors"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Cambiar imagen</span>
            </button>
          )}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) loadImageFile(f);
            e.target.value = "";
          }}
        />

        {/* Área de dibujo o dropzone */}
        {!previewUrl ? (
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer.files?.[0];
              if (f) loadImageFile(f);
            }}
            onClick={() => fileInputRef.current?.click()}
            className="rounded-2xl border-2 border-dashed border-white/[0.14] hover:border-accent/60 bg-surface/60 hover:bg-surface p-10 text-center cursor-pointer transition-colors space-y-3"
          >
            <div className="w-12 h-12 rounded-2xl bg-elevated border border-white/[0.08] flex items-center justify-center text-accent mx-auto">
              <ImagePlus className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <div className="text-[14px] font-medium text-label">
                Arrastra una imagen, haz clic para subir o pega con Ctrl+V
              </div>
              <p className="text-[12.5px] text-label-3 inline-flex items-center gap-1.5 justify-center">
                <ClipboardPaste className="w-3.5 h-3.5" />
                <span>PNG, JPG o WebP · ideal para anatomía, mapas, gráficas o fórmulas</span>
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-label-2">
              <span>
                Arrastra sobre la imagen para crear cajas. Haz clic en una caja para moverla,
                redimensionarla o agruparla.
              </span>

              {selectedBox && (
                <div className="inline-flex items-center gap-2 rounded-lg bg-elevated border border-white/[0.1] px-2.5 py-1">
                  <span className="text-[11.5px] text-label-2">Grupo #:</span>
                  <input
                    type="number"
                    min={1}
                    max={99}
                    value={selectedBox.group}
                    onChange={(e) => {
                      const val = Math.max(1, Number(e.target.value) || 1);
                      setBoxes((prev) =>
                        prev.map((b) => (b.id === selectedBox.id ? { ...b, group: val } : b)),
                      );
                    }}
                    className="w-12 rounded bg-surface border border-white/[0.1] px-1.5 py-0.5 text-[12px] text-label text-center focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setBoxes((prev) => prev.filter((b) => b.id !== selectedBox.id));
                      setSelectedId(null);
                    }}
                    title="Eliminar caja seleccionada"
                    className="text-sys-red hover:text-sys-red/80 p-0.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            <div className="rounded-xl bg-canvas border border-white/[0.08] p-2 flex justify-center overflow-hidden">
              <div
                ref={stageRef}
                onPointerDown={handleStagePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                className="relative inline-block select-none touch-none cursor-crosshair max-w-full"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={previewUrl}
                  alt="Editor de oclusión"
                  onLoad={(e) =>
                    setNaturalSize({
                      w: e.currentTarget.naturalWidth,
                      h: e.currentTarget.naturalHeight,
                    })
                  }
                  className="max-h-[42vh] w-auto max-w-full block rounded-lg pointer-events-none"
                  draggable={false}
                />

                {boxes.map((box) => {
                  const selected = box.id === selectedId;
                  return (
                    <div
                      key={box.id}
                      onPointerDown={(e) => handleBoxPointerDown(e, box)}
                      style={{
                        left: `${box.x}%`,
                        top: `${box.y}%`,
                        width: `${box.w}%`,
                        height: `${box.h}%`,
                      }}
                      className={cn(
                        "absolute rounded-[4px] flex items-center justify-center cursor-move transition-colors",
                        selected
                          ? "bg-accent/75 border-2 border-white shadow-lg"
                          : "bg-accent/55 hover:bg-accent/65 border border-white/80",
                      )}
                    >
                      <span className="text-[11px] font-mono font-bold text-white drop-shadow pointer-events-none">
                        {box.group}
                      </span>

                      {selected && (
                        <div
                          onPointerDown={(e) => handleResizePointerDown(e, box)}
                          title="Redimensionar"
                          className="absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 rounded-full bg-white border-2 border-accent cursor-nwse-resize shadow"
                        />
                      )}
                    </div>
                  );
                })}

                {draftRect && (
                  <div
                    style={{
                      left: `${draftRect.x}%`,
                      top: `${draftRect.y}%`,
                      width: `${draftRect.w}%`,
                      height: `${draftRect.h}%`,
                    }}
                    className="absolute rounded-[4px] bg-accent/40 border-2 border-dashed border-white pointer-events-none"
                  />
                )}
              </div>
            </div>
          </div>
        )}

        {error && (
          <p className="text-[12.5px] text-sys-red bg-sys-red/10 border border-sys-red/20 rounded-xl px-3 py-2">
            {error}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/[0.07]">
          <div className="text-[12px] text-label-2 inline-flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-accent" />
            <span>
              {distinctGroups.length === 0
                ? "Dibuja cajas para generar flashcards"
                : `Se crearán ${distinctGroups.length} ${distinctGroups.length === 1 ? "flashcard" : "flashcards"} FSRS`}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl px-3.5 py-2 text-[12.5px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06] transition-colors"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={saving || !imageFile || distinctGroups.length === 0}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-40 px-4 py-2 text-[12.5px] font-semibold text-white transition-colors"
            >
              {saving ? (
                <>
                  <LoaderCircle className="w-3.5 h-3.5 animate-spin" />
                  <span>Guardando…</span>
                </>
              ) : (
                <span>
                  Crear {distinctGroups.length || ""} {distinctGroups.length === 1 ? "tarjeta" : "tarjetas"}
                </span>
              )}
            </button>
          </div>
        </div>
      </div>
  );
}

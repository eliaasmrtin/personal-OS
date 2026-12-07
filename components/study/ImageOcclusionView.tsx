"use client";

import { useEffect, useState } from "react";
import { ImageOff, LoaderCircle } from "lucide-react";
import type { Repository } from "@/lib/storage";
import type { ImageOcclusionData } from "@/lib/types";
import { cn } from "@/lib/utils";

interface ImageOcclusionViewProps {
  repo: Repository;
  data: ImageOcclusionData;
  revealed: boolean;
  compact?: boolean;
  className?: string;
}

const imageUrlCache = new Map<string, string>();

export function ImageOcclusionView({
  repo,
  data,
  revealed,
  compact = false,
  className,
}: ImageOcclusionViewProps) {
  const cached = imageUrlCache.get(data.imageRef) ?? null;
  const [loaded, setLoaded] = useState<{ ref: string; url: string | null; error: string | null }>(
    () => (cached ? { ref: data.imageRef, url: cached, error: null } : { ref: "", url: null, error: null }),
  );

  useEffect(() => {
    let active = true;
    const hit = imageUrlCache.get(data.imageRef);
    if (hit) {
      setLoaded({ ref: data.imageRef, url: hit, error: null });
      return;
    }

    repo
      .getFlashcardImageBlob(data.imageRef)
      .then((blob) => {
        if (!active) return;
        const url = URL.createObjectURL(blob);
        imageUrlCache.set(data.imageRef, url);
        setLoaded({ ref: data.imageRef, url, error: null });
      })
      .catch((err) => {
        if (!active) return;
        setLoaded({
          ref: data.imageRef,
          url: null,
          error: err instanceof Error ? err.message : "No se pudo cargar la imagen.",
        });
      });

    return () => {
      active = false;
    };
  }, [repo, data.imageRef]);

  const currentUrl = loaded.ref === data.imageRef ? loaded.url : cached;
  const currentError = loaded.ref === data.imageRef ? loaded.error : null;

  if (currentError) {
    return (
      <div
        className={cn(
          "rounded-xl bg-canvas border border-white/[0.07] p-6 flex flex-col items-center justify-center gap-2 text-center",
          className,
        )}
      >
        <ImageOff className="w-5 h-5 text-label-3" />
        <p className="text-[12px] text-label-3">{currentError}</p>
      </div>
    );
  }

  if (!currentUrl) {
    return (
      <div
        className={cn(
          "rounded-xl bg-canvas border border-white/[0.07] flex items-center justify-center gap-2 text-[12px] text-label-3",
          compact ? "h-32" : "h-56",
          className,
        )}
      >
        <LoaderCircle className="w-4 h-4 animate-spin text-accent" />
        <span>Cargando imagen…</span>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "relative inline-block w-full overflow-hidden rounded-xl border border-white/[0.08] bg-canvas",
        className,
      )}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={currentUrl}
        alt={data.caption || "Oclusión de imagen"}
        className={cn(
          "w-full h-auto block select-none object-contain mx-auto",
          compact ? "max-h-48" : "max-h-[440px]",
        )}
        draggable={false}
      />

      {data.boxes.map((box) => {
        const isTarget = box.group === data.targetGroup;
        if (data.mode === "hide_one" && !isTarget) {
          return null;
        }

        const style: React.CSSProperties = {
          left: `${box.x}%`,
          top: `${box.y}%`,
          width: `${box.w}%`,
          height: `${box.h}%`,
        };

        if (isTarget) {
          return (
            <div
              key={box.id}
              style={style}
              className={cn(
                "absolute rounded-[5px] flex items-center justify-center transition-all duration-300 ease-out pointer-events-none",
                revealed
                  ? "bg-sys-green/10 border-2 border-sys-green/80 shadow-[0_0_0_1px_rgba(48,209,88,0.25)] scale-[1.01]"
                  : "bg-[#0a84ff] border-2 border-white/90 shadow-lg shadow-black/50",
              )}
            >
              {!revealed && (
                <span
                  className={cn(
                    "font-mono font-bold text-white drop-shadow-sm select-none",
                    compact ? "text-[10px]" : "text-[13px]",
                  )}
                >
                  ?
                </span>
              )}
            </div>
          );
        }

        // En modo "hide_all_guess_one", las demás cajas permanecen opacas en gris oscuro
        return (
          <div
            key={box.id}
            style={style}
            className="absolute rounded-[5px] bg-[#1c1c1e] border border-white/25 flex items-center justify-center pointer-events-none transition-opacity duration-200"
          >
            {!compact && (
              <span className="text-[10px] font-mono text-label-3 select-none">
                {box.group}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

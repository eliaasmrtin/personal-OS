"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export type ResizeSide = "left" | "right";

interface UseResizableWidthOptions {
  storageKey: string;
  defaultWidth: number;
  minWidth: number;
  maxWidth: number;
}

interface DragState {
  startX: number;
  startWidth: number;
  pointerId: number;
}

function clampWidth(value: number, minWidth: number, maxWidth: number): number {
  const viewportCap =
    typeof window !== "undefined" ? Math.floor(window.innerWidth * 0.65) : maxWidth;
  const effectiveMax = Math.max(minWidth, Math.min(maxWidth, viewportCap));
  return Math.round(Math.min(effectiveMax, Math.max(minWidth, value)));
}

export function useResizableWidth({
  storageKey,
  defaultWidth,
  minWidth,
  maxWidth,
}: UseResizableWidthOptions) {
  const [width, setWidth] = useState(defaultWidth);
  const [isDragging, setIsDragging] = useState(false);

  const latestWidthRef = useRef(defaultWidth);
  const dragRef = useRef<DragState | null>(null);

  const persist = useCallback(
    (val: number) => {
      try {
        window.localStorage.setItem(storageKey, String(Math.round(val)));
      } catch {
        // ignore storage errors
      }
    },
    [storageKey],
  );

  // Sync persisted width on mount (avoids SSR hydration mismatch)
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw !== null) {
        const parsed = Number(raw);
        if (Number.isFinite(parsed)) {
          const clamped = clampWidth(parsed, minWidth, maxWidth);
          latestWidthRef.current = clamped;
          // eslint-disable-next-line react-hooks/set-state-in-effect
          setWidth(clamped);
        }
      }
    } catch {
      // ignore storage errors
    }
  }, [storageKey, minWidth, maxWidth]);

  // Ensure body styles are restored if unmounted mid-drag
  useEffect(() => {
    return () => {
      if (dragRef.current) {
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
        dragRef.current = null;
      }
    };
  }, []);

  const resetWidth = useCallback(() => {
    const clamped = clampWidth(defaultWidth, minWidth, maxWidth);
    latestWidthRef.current = clamped;
    setWidth(clamped);
    persist(clamped);
  }, [defaultWidth, minWidth, maxWidth, persist]);

  const getHandleProps = useCallback(
    (side: ResizeSide) => ({
      onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        dragRef.current = {
          startX: e.clientX,
          startWidth: latestWidthRef.current,
          pointerId: e.pointerId,
        };
        setIsDragging(true);
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
      },
      onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current;
        if (!drag) return;
        const delta = side === "left" ? e.clientX - drag.startX : drag.startX - e.clientX;
        const next = clampWidth(drag.startWidth + delta, minWidth, maxWidth);
        latestWidthRef.current = next;
        setWidth(next);
      },
      onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current;
        if (!drag) return;
        try {
          e.currentTarget.releasePointerCapture(drag.pointerId);
        } catch {
          // ignore if capture was already released
        }
        dragRef.current = null;
        setIsDragging(false);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
        persist(latestWidthRef.current);
      },
      onPointerCancel: (e: React.PointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current;
        if (!drag) return;
        try {
          e.currentTarget.releasePointerCapture(drag.pointerId);
        } catch {
          // ignore if capture was already released
        }
        dragRef.current = null;
        setIsDragging(false);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
        persist(latestWidthRef.current);
      },
      onDoubleClick: () => {
        resetWidth();
      },
      onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          const step = 16;
          const dir =
            side === "left"
              ? e.key === "ArrowRight"
                ? 1
                : -1
              : e.key === "ArrowLeft"
                ? 1
                : -1;
          const next = clampWidth(latestWidthRef.current + dir * step, minWidth, maxWidth);
          latestWidthRef.current = next;
          setWidth(next);
          persist(next);
        } else if (e.key === "Enter" || e.key === "Home") {
          e.preventDefault();
          resetWidth();
        }
      },
    }),
    [minWidth, maxWidth, persist, resetWidth],
  );

  return { width, isDragging, resetWidth, getHandleProps };
}

interface ResizeHandleProps extends React.HTMLAttributes<HTMLDivElement> {
  side: ResizeSide;
  isDragging: boolean;
  ariaLabel?: string;
}

export function ResizeHandle({
  side,
  isDragging,
  ariaLabel,
  className,
  ...rest
}: ResizeHandleProps) {
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={ariaLabel ?? "Redimensionar panel"}
      tabIndex={0}
      title="Arrastra para redimensionar · Doble clic para restablecer"
      className={cn(
        "absolute inset-y-0 z-20 w-2.5 cursor-col-resize select-none touch-none group focus:outline-none",
        side === "left" ? "-right-[5px]" : "-left-[5px]",
        className,
      )}
      {...rest}
    >
      <div
        className={cn(
          "w-[2px] h-full mx-auto transition-colors",
          isDragging
            ? "bg-accent"
            : "bg-transparent group-hover:bg-accent/60 group-focus-visible:bg-accent/70",
        )}
      />
      <div
        className={cn(
          "pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-1 h-8 rounded-full transition-opacity",
          isDragging
            ? "bg-accent opacity-100"
            : "bg-white/30 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100",
        )}
      />
    </div>
  );
}

interface ResizableAsideProps {
  side: ResizeSide;
  storageKey: string;
  defaultWidth: number;
  minWidth: number;
  maxWidth: number;
  expanded?: boolean;
  ariaLabel?: string;
  className?: string;
  children: React.ReactNode;
}

export function ResizableAside({
  side,
  storageKey,
  defaultWidth,
  minWidth,
  maxWidth,
  expanded = false,
  ariaLabel,
  className,
  children,
}: ResizableAsideProps) {
  const { width, isDragging, getHandleProps } = useResizableWidth({
    storageKey,
    defaultWidth,
    minWidth,
    maxWidth,
  });

  return (
    <aside
      style={expanded ? undefined : { width: `${width}px` }}
      className={cn(
        expanded
          ? "fixed inset-0 z-50 w-full h-full bg-canvas flex flex-col pt-safe pb-safe"
          : cn(
              "hidden md:block shrink-0 relative h-full min-h-0",
              side === "left" ? "border-r" : "border-l",
              "border-white/[0.07]",
            ),
        className,
      )}
    >
      {children}
      {!expanded && (
        <ResizeHandle
          side={side}
          isDragging={isDragging}
          ariaLabel={ariaLabel}
          {...getHandleProps(side)}
        />
      )}
    </aside>
  );
}

"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

const DEFAULT_MIN = 300;
const DEFAULT_MAX_RATIO = 0.5;
const DEFAULT_WIDTH = 400;

export type DetailResizeHandlers = {
  onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerMove: (e: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerUp: (e: ReactPointerEvent<HTMLButtonElement>) => void;
};

function detailMaxFor(paneWidth: number, min: number, maxRatio: number) {
  if (!Number.isFinite(paneWidth) || paneWidth <= 0) return min;
  return Math.max(min, Math.floor(paneWidth * maxRatio));
}

function clampDetailWidth(
  px: number,
  opts: { min: number; maxRatio: number; paneWidth?: number },
) {
  const max =
    opts.paneWidth != null && opts.paneWidth > 0
      ? detailMaxFor(opts.paneWidth, opts.min, opts.maxRatio)
      : typeof window !== "undefined"
        ? detailMaxFor(window.innerWidth, opts.min, opts.maxRatio)
        : DEFAULT_WIDTH;
  return Math.min(max, Math.max(opts.min, Math.round(px)));
}

function readDetailWidth(storageKey: string, min: number, maxRatio: number) {
  if (typeof window === "undefined") return DEFAULT_WIDTH;
  try {
    const raw = window.localStorage.getItem(storageKey);
    const n = Number(raw);
    return Number.isFinite(n) && n > 0
      ? clampDetailWidth(n, { min, maxRatio })
      : DEFAULT_WIDTH;
  } catch {
    return DEFAULT_WIDTH;
  }
}

/**
 * Shared left-edge drag resize for master/detail panes (Categories, Investments, …).
 * Persists width in localStorage under `storageKey`.
 */
export function useResizableDetailPanel(
  storageKey: string,
  opts?: { min?: number; maxRatio?: number; defaultWidth?: number },
) {
  const min = opts?.min ?? DEFAULT_MIN;
  const maxRatio = opts?.maxRatio ?? DEFAULT_MAX_RATIO;
  const defaultWidth = opts?.defaultWidth ?? DEFAULT_WIDTH;

  const [detailWidth, setDetailWidth] = useState(defaultWidth);
  const [paneWidth, setPaneWidth] = useState(0);
  const dragRef = useRef<{ startX: number; startW: number } | null>(null);
  const splitRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setDetailWidth(readDetailWidth(storageKey, min, maxRatio));
  }, [storageKey, min, maxRatio]);

  useEffect(() => {
    const el = splitRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const sync = () => {
      const w = el.getBoundingClientRect().width;
      setPaneWidth(w);
      setDetailWidth((prev) => {
        const next = clampDetailWidth(prev, { min, maxRatio, paneWidth: w });
        return next === prev ? prev : next;
      });
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [min, maxRatio]);

  const persistDetailWidth = useCallback(
    (px: number) => {
      const n = clampDetailWidth(px, { min, maxRatio, paneWidth });
      setDetailWidth(n);
      try {
        window.localStorage.setItem(storageKey, String(n));
      } catch {
        /* ignore */
      }
    },
    [storageKey, min, maxRatio, paneWidth],
  );

  const onResizePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      dragRef.current = { startX: e.clientX, startW: detailWidth };
      e.currentTarget.setPointerCapture(e.pointerId);
      document.body.classList.add("finn-sidebar-resizing");
    },
    [detailWidth],
  );

  const onResizePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>) => {
      const drag = dragRef.current;
      if (!drag) return;
      // Dragging the left edge of the detail pane: move left → wider.
      persistDetailWidth(drag.startW + (drag.startX - e.clientX));
    },
    [persistDetailWidth],
  );

  const onResizePointerUp = useCallback((e: ReactPointerEvent<HTMLButtonElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    document.body.classList.remove("finn-sidebar-resizing");
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  }, []);

  const resizeHandlers: DetailResizeHandlers = {
    onPointerDown: onResizePointerDown,
    onPointerMove: onResizePointerMove,
    onPointerUp: onResizePointerUp,
  };

  return {
    detailWidth,
    splitRef,
    onResizePointerDown,
    onResizePointerMove,
    onResizePointerUp,
    /** Ready-to-pass object for `DetailPanelShell` `resize` prop. */
    resizeHandlers,
  };
}

export function DetailResizeHandle({
  onPointerDown,
  onPointerMove,
  onPointerUp,
}: DetailResizeHandlers) {
  return (
    <button
      type="button"
      className="group absolute top-0 bottom-0 left-0 z-10 hidden w-2.5 -translate-x-1/2 cursor-col-resize touch-none border-0 bg-transparent p-0 md:block"
      aria-label="Resize details panel"
      title="Drag to resize"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <span className="finn-sidebar-resize-pill pointer-events-none absolute top-1/2 left-1/2 block h-8 w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full transition-[background,height] duration-100 group-hover:h-10" />
    </button>
  );
}

"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** Preferred floor when space allows (≈ `min-w-44`). */
const PREFERRED_MIN_REM = 11;
/** Cap (≈ `max-w-xl`). */
const HIT_MAX_REM = 36;
/** Starting width as a fraction of the row. */
const HIT_WIDTH_FRAC = 0.4;
/**
 * Minimum width at which the idle hover target is still worth showing.
 * Below this, omit it so row click opens the detail panel instead.
 */
const SHOW_MIN_REM = 7;
/** Breathing room from guard edges. */
const GUTTER_PX = 8;

type NotesLayout = {
  show: boolean;
  /** CSS `left` within the row (px). */
  left: number;
  /** Hit / editor width (px). */
  width: number;
};

function remPx(): number {
  if (typeof document === "undefined") return 16;
  const v = parseFloat(getComputedStyle(document.documentElement).fontSize);
  return Number.isFinite(v) && v > 0 ? v : 16;
}

/**
 * Fit a centered notes target into the clear gap between left-side and
 * right-side `[data-tx-notes-guard]` elements. Shrink from the preferred
 * width down to `SHOW_MIN_REM`; hide when even that does not fit.
 */
function measureNotesLayout(row: HTMLElement): NotesLayout {
  const rowRect = row.getBoundingClientRect();
  const rem = remPx();
  const showMin = SHOW_MIN_REM * rem;
  const preferredMin = PREFERRED_MIN_REM * rem;
  const maxW = HIT_MAX_REM * rem;

  if (rowRect.width <= 0) return { show: false, left: 0, width: 0 };

  const mid = rowRect.left + rowRect.width / 2;
  let leftClear = rowRect.left;
  let rightClear = rowRect.right;

  for (const guard of row.querySelectorAll("[data-tx-notes-guard]")) {
    const r = guard.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    if (r.right <= mid) {
      leftClear = Math.max(leftClear, r.right);
    } else if (r.left >= mid) {
      rightClear = Math.min(rightClear, r.left);
    } else {
      // Guard straddles the row center; no usable middle lane.
      return { show: false, left: 0, width: 0 };
    }
  }

  const available = rightClear - leftClear - GUTTER_PX * 2;
  const ideal = Math.min(maxW, Math.max(preferredMin, rowRect.width * HIT_WIDTH_FRAC));
  const width = Math.min(ideal, Math.max(0, available));

  if (width < showMin) return { show: false, left: 0, width: 0 };

  const gapLeft = leftClear + GUTTER_PX;
  const gapRight = rightClear - GUTTER_PX;
  const left = gapLeft + (gapRight - gapLeft - width) / 2 - rowRect.left;

  return { show: true, left, width };
}

/**
 * Centered hit target on a transaction row: dashed border on hover, click to
 * edit notes inline, save on blur. Parent row should include `group relative`.
 *
 * Width tracks the clear gap between `[data-tx-notes-guard]` siblings
 * (account / split / tags / category), shrinking from a preferred size down
 * to a threshold. Below that threshold the idle target is omitted so those
 * controls stay clickable; row click still opens the detail panel.
 */
export function TxRowNotesTarget({
  notes,
  onSave,
  disabled = false,
  className,
}: {
  notes: string;
  onSave: (notes: string) => void | Promise<void>;
  disabled?: boolean;
  className?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(notes);
  const [busy, setBusy] = useState(false);
  const [layout, setLayout] = useState<NotesLayout>({
    show: false,
    left: 0,
    width: 0,
  });
  const inputRef = useRef<HTMLInputElement>(null);
  const skipBlurSave = useRef(false);
  const anchorRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!editing) setDraft(notes);
  }, [notes, editing]);

  useEffect(() => {
    if (!editing) return;
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    el.select();
  }, [editing]);

  useLayoutEffect(() => {
    if (disabled) {
      setLayout({ show: false, left: 0, width: 0 });
      return;
    }
    const anchor = anchorRef.current;
    const row = anchor?.parentElement;
    if (!row) return;

    const measure = () => {
      setLayout(measureNotesLayout(row));
    };

    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(measure)
        : null;
    const observeGuards = () => {
      if (!ro) return;
      for (const guard of row.querySelectorAll("[data-tx-notes-guard]")) {
        ro.observe(guard);
      }
    };

    measure();
    ro?.observe(row);
    observeGuards();
    const mo =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => {
            observeGuards();
            measure();
          })
        : null;
    mo?.observe(row, { childList: true, subtree: true });
    window.addEventListener("resize", measure);
    return () => {
      ro?.disconnect();
      mo?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [disabled]);

  const exit = () => {
    setEditing(false);
    setDraft(notes);
  };

  const commit = async () => {
    const next = draft.trim();
    const prev = String(notes || "").trim();
    if (next === prev) {
      setEditing(false);
      setDraft(notes);
      return;
    }
    setBusy(true);
    try {
      await onSave(next);
      setEditing(false);
    } catch {
      // Keep editing so the user can retry; parent surfaces errors.
    } finally {
      setBusy(false);
    }
  };

  if (disabled) return null;

  const preview = String(notes || "").replace(/\s+/g, " ").trim();
  // Keep an open editor even if the row later goes cramped.
  const boxStyle =
    layout.width > 0
      ? { left: layout.left, width: layout.width }
      : undefined;
  const showIdleTarget = layout.show && !editing;
  const showEditor = editing;

  return (
    <>
      {/* Persistent anchor so ResizeObserver keeps working while the hit target is hidden. */}
      <span
        ref={anchorRef}
        className="pointer-events-none absolute inset-0 z-0"
        aria-hidden
      />

      {showEditor ? (
        <div
          className={cn(
            "absolute inset-y-1.5 z-10 flex items-center",
            !boxStyle &&
              "left-1/2 w-[40%] min-w-44 max-w-xl -translate-x-1/2",
            className,
          )}
          style={boxStyle}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <Input
            ref={inputRef}
            value={draft}
            disabled={busy}
            aria-label="Transaction notes"
            placeholder="Add a note…"
            className="h-full min-h-7 w-full rounded-lg border-border bg-card px-3 text-xs shadow-[0_2px_10px_rgba(16,24,40,0.08)]"
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => {
              if (skipBlurSave.current) {
                skipBlurSave.current = false;
                return;
              }
              void commit();
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                skipBlurSave.current = true;
                exit();
                return;
              }
              if (e.key === "Enter") {
                e.preventDefault();
                e.stopPropagation();
                inputRef.current?.blur();
              }
            }}
          />
        </div>
      ) : null}

      {showIdleTarget ? (
        <button
          type="button"
          aria-label={preview ? "Edit notes" : "Add notes"}
          title={preview || "Click to add notes"}
          className={cn(
            // Always dashed; only the color becomes visible on hover so the region
            // reads clearly (solid→dashed class swaps were effectively invisible).
            "group/notes absolute inset-y-1.5 z-10 flex items-center justify-center px-3",
            "rounded-lg border border-dashed border-transparent bg-transparent",
            "pointer-events-auto transition-[border-color,background-color,box-shadow]",
            "group-hover:border-muted-foreground/55 group-hover:bg-card/80 group-hover:shadow-[0_1px_6px_rgba(16,24,40,0.06)]",
            "hover:border-muted-foreground/70 hover:bg-card/95 hover:shadow-[0_1px_8px_rgba(16,24,40,0.08)]",
            "focus-visible:border-ring focus-visible:bg-card/95 focus-visible:outline-none",
            className,
          )}
          style={boxStyle}
          onClick={(e) => {
            e.stopPropagation();
            setDraft(notes);
            setEditing(true);
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <span className="truncate text-center text-[0.6875rem] leading-none text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-hover/notes:opacity-100">
            {preview || "Click to add notes"}
          </span>
        </button>
      ) : null}
    </>
  );
}

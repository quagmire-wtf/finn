"use client";

import { useEffect, useRef, useState } from "react";
import {
  DEFAULT_TAG_COLOR,
  normalizeTagColor,
} from "@/lib/tag-colors";
import { cn } from "@/lib/utils";

export type FinnColorPickerProps = {
  value: string;
  onChange: (color: string) => void;
  /** Fallback when `value` is missing or invalid. */
  fallback?: string;
  /** Smaller trigger for dense UI (e.g. tag create). */
  compact?: boolean;
  /** Rounded square swatch only: no hex (list + detail rows). */
  swatch?: boolean;
  /** Accessible name for the trigger / native picker. */
  label?: string;
  className?: string;
  /** Kept for API compatibility; unused (no popover). */
  align?: "start" | "center" | "end";
};

/**
 * One-click color picker: opens the native color UI on press, live-previews while
 * dragging, and commits via `onChange` only on mouse release (native `change`).
 */
export function FinnColorPicker({
  value,
  onChange,
  fallback = DEFAULT_TAG_COLOR,
  compact,
  swatch,
  label = "Pick color",
  className,
}: FinnColorPickerProps) {
  const committed = normalizeTagColor(value) || fallback;
  /** Live preview while the OS color UI is open / dragging; not saved yet. */
  const [preview, setPreview] = useState(committed);
  const inputRef = useRef<HTMLInputElement>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    setPreview(committed);
  }, [committed]);

  // Native `input` = drag preview; native `change` = mouse release / dialog commit.
  // React's onChange maps to `input`, so listen natively for the commit event.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;

    const handleInput = () => {
      const next = normalizeTagColor(el.value);
      if (next) setPreview(next);
    };

    const handleChange = () => {
      const next = normalizeTagColor(el.value);
      if (!next) {
        setPreview(committed);
        return;
      }
      setPreview(next);
      onChangeRef.current(next);
    };

    el.addEventListener("input", handleInput);
    el.addEventListener("change", handleChange);
    return () => {
      el.removeEventListener("input", handleInput);
      el.removeEventListener("change", handleChange);
    };
  }, [committed]);

  return (
    <label
      aria-label={label}
      title={label}
      className={cn(
        "relative inline-flex cursor-pointer outline-none transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50",
        swatch
          ? "size-5 shrink-0 rounded-md border border-black/10 shadow-sm hover:brightness-95"
          : cn(
              "items-center gap-1.5 rounded-lg border border-border bg-background hover:bg-muted/50",
              compact ? "h-7 px-1.5" : "h-9 px-2",
            ),
        className,
      )}
      style={swatch ? { background: preview } : undefined}
    >
      {swatch ? null : (
        <>
          <span
            className={cn(
              "pointer-events-none rounded-md border border-black/10 shadow-sm",
              compact ? "size-4" : "size-5",
            )}
            style={{ background: preview }}
            aria-hidden
          />
          {!compact ? (
            <span className="pointer-events-none font-mono text-[0.6875rem] text-muted-foreground">
              {preview}
            </span>
          ) : null}
        </>
      )}
      <span className="sr-only">{label}</span>
      <input
        ref={inputRef}
        type="color"
        value={preview}
        aria-label={label}
        className="absolute inset-0 size-full cursor-pointer opacity-0"
        // Controlled value needs a React handler; commit is native `change` only.
        onChange={() => {}}
      />
    </label>
  );
}

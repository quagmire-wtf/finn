"use client";

import { useEffect, useRef } from "react";

export type EscapeCloseLayer = {
  /** When true, this layer is eligible to close. */
  active: boolean;
  onClose: () => void;
};

/**
 * True when Escape should be left to a nested picker or Radix overlay
 * (dialog, sheet, popover, select) instead of closing a page-level panel.
 */
export function escapeOwnedByOverlay(): boolean {
  if (typeof document === "undefined") return true;
  if (document.querySelector("[data-finn-picker-menu]")) return true;
  if (document.querySelector('[data-slot="dialog-content"][data-state="open"]')) return true;
  if (document.querySelector('[data-slot="sheet-content"][data-state="open"]')) return true;
  if (document.querySelector('[data-slot="popover-content"][data-state="open"]')) return true;
  if (document.querySelector('[data-slot="select-content"][data-state="open"]')) return true;
  return false;
}

/**
 * Close the topmost active layer on Escape.
 * Pass layers top → bottom (first active wins). A single layer is fine too.
 */
export function useEscapeToClose(
  layers: EscapeCloseLayer | EscapeCloseLayer[],
) {
  const layersRef = useRef(Array.isArray(layers) ? layers : [layers]);
  layersRef.current = Array.isArray(layers) ? layers : [layers];

  const anyActive = (Array.isArray(layers) ? layers : [layers]).some((l) => l.active);

  useEffect(() => {
    if (!anyActive) return;

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (e.defaultPrevented) return;
      if (escapeOwnedByOverlay()) return;
      const top = layersRef.current.find((l) => l.active);
      if (!top) return;
      e.preventDefault();
      top.onClose();
    };

    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [anyActive]);
}

"use client";

import { useEffect, useRef, type RefObject } from "react";

/** True when a modal/sheet should keep keyboard focus instead of page autofocus. */
function overlayOwnsFocus(): boolean {
  if (typeof document === "undefined") return true;
  if (document.querySelector('[data-slot="dialog-content"][data-state="open"]')) return true;
  if (document.querySelector('[data-slot="sheet-content"][data-state="open"]')) return true;
  return false;
}

/**
 * Focus `ref` once after mount (or when `active` becomes true).
 * Skips when a dialog/sheet already owns focus.
 */
export function useAutofocus(
  ref: RefObject<HTMLElement | null>,
  active = true,
  deps: unknown[] = [],
) {
  useEffect(() => {
    if (!active) return;
    if (overlayOwnsFocus()) return;
    const frame = window.requestAnimationFrame(() => {
      ref.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- caller supplies deps
  }, [active, ref, ...deps]);
}

/** Convenience: ref that autofocuses on mount. */
export function useAutofocusRef<T extends HTMLElement>(active = true) {
  const ref = useRef<T | null>(null);
  useAutofocus(ref, active);
  return ref;
}

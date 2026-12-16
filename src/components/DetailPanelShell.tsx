"use client";

import type { CSSProperties, ReactNode } from "react";
import {
  DetailResizeHandle,
  type DetailResizeHandlers,
} from "@/lib/use-resizable-detail-panel";
import { cn } from "@/lib/utils";

export type { DetailResizeHandlers };

const WIDTH_VAR = "--detail-panel-w";

/**
 * Shared master/detail chrome: full-width on mobile, resizable fixed width on md+
 * (max 50% of the split pane via `useResizableDetailPanel`), left-edge drag handle,
 * consistent border/background. Pass page content as `children`.
 *
 * Persist width per page with a distinct storage key on the hook
 * (e.g. `finn.txDetailWidth`, `finn.catDetailWidth`).
 */
export function DetailPanelShell({
  children,
  width,
  resize,
  bordered = true,
  className,
  style,
}: {
  children: ReactNode;
  /** Current panel width in px (from `useResizableDetailPanel`). */
  width: number;
  /** Prefer `resizeHandlers` from `useResizableDetailPanel`. */
  resize?: DetailResizeHandlers;
  /** Left border: default on; omit when the list pane already draws a divider. */
  bordered?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <aside
      className={cn(
        "relative flex min-h-0 w-full flex-col bg-card md:w-[var(--detail-panel-w)] md:shrink-0",
        bordered && "border-l border-border",
        className,
      )}
      style={
        {
          [WIDTH_VAR]: `${width}px`,
          ...style,
        } as CSSProperties
      }
    >
      {resize ? (
        <DetailResizeHandle
          onPointerDown={resize.onPointerDown}
          onPointerMove={resize.onPointerMove}
          onPointerUp={resize.onPointerUp}
        />
      ) : null}
      {children}
    </aside>
  );
}

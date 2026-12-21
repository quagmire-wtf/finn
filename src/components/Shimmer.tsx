"use client";

import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";

/** Sweeping shimmer skeleton primitive (`.finn-shimmer` in globals.css). */
export function ShimmerBlock({
  className,
  style,
}: {
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <span
      aria-hidden
      className={cn("finn-shimmer inline-block rounded-md align-middle", className)}
      style={style}
    />
  );
}

/** Slim indeterminate shimmer bar for active period / filter refreshes. */
export function ShimmerBar({
  active,
  className,
}: {
  active: boolean;
  className?: string;
}) {
  if (!active) return null;
  return (
    <div
      role="progressbar"
      aria-label="Updating"
      className={cn("finn-shimmer-bar pointer-events-none w-full shrink-0", className)}
    />
  );
}

const TX_TITLE_WIDTHS = [42, 56, 34, 62, 48, 38, 52, 44, 58, 36, 50, 40];
const TX_AMOUNT_WIDTHS = [58, 48, 64, 52, 44, 68, 54, 46, 60, 50, 56, 48];

/** Realistic transaction list skeleton matching stacked and compact layouts. */
export function TransactionListSkeleton({
  layout = "stacked",
  groups = 2,
  rowsPerGroup = 5,
  showCheckbox = true,
  className,
}: {
  layout?: "stacked" | "compact";
  groups?: number;
  rowsPerGroup?: number;
  showCheckbox?: boolean;
  className?: string;
}) {
  let rowIdx = 0;
  return (
    <div
      className={cn("w-full select-none", className)}
      aria-busy="true"
      aria-label="Loading transactions"
    >
      {Array.from({ length: groups }).map((_, g) => (
        <div key={g}>
          <div className="flex h-9 items-end border-b border-table-divider bg-card/95 pt-3 pr-10 pb-1.5 pl-4">
            <ShimmerBlock className="h-3 w-28 rounded" />
          </div>
          {Array.from({ length: rowsPerGroup }).map((__, r) => {
            const idx = rowIdx++;
            const titleW = TX_TITLE_WIDTHS[idx % TX_TITLE_WIDTHS.length];
            const amtW = TX_AMOUNT_WIDTHS[idx % TX_AMOUNT_WIDTHS.length];
            if (layout === "compact") {
              return (
                <div
                  key={r}
                  className="finn-table-row flex items-center gap-3 border-b border-border/50 px-3"
                >
                  {showCheckbox ? (
                    <ShimmerBlock className="size-[18px] shrink-0 rounded-[5px]" />
                  ) : null}
                  <ShimmerBlock
                    className="h-3.5 rounded"
                    style={{ width: `${titleW}%`, maxWidth: "16rem" }}
                  />
                  <div className="ml-auto flex items-center gap-2.5">
                    <ShimmerBlock className="hidden h-5 w-20 rounded-full sm:inline-block" />
                    <ShimmerBlock className="hidden h-5 w-24 rounded-full md:inline-block" />
                    <ShimmerBlock
                      className="h-3.5 rounded"
                      style={{ width: `${amtW}px` }}
                    />
                  </div>
                </div>
              );
            }
            return (
              <div
                key={r}
                className="finn-table-row flex items-center gap-3 border-b border-border/50 px-3"
              >
                {showCheckbox ? (
                  <ShimmerBlock className="size-[18px] shrink-0 rounded-[5px]" />
                ) : null}
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-3">
                    <ShimmerBlock
                      className="h-3.5 rounded"
                      style={{ width: `${titleW}%`, maxWidth: "18rem" }}
                    />
                    <ShimmerBlock
                      className="h-3.5 shrink-0 rounded"
                      style={{ width: `${amtW}px` }}
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <ShimmerBlock className="h-5 w-24 rounded-full" />
                    <ShimmerBlock className="h-5 w-20 rounded-full" />
                    <ShimmerBlock className="ml-auto h-3 w-12 rounded" />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

const CAT_NAME_WIDTHS = [46, 38, 54, 42, 36, 50, 44, 34];

/** Cold-start category rows skeleton (before Stage 1 metadata returns). */
export function CategoryListRowsSkeleton({ count = 8 }: { count?: number }) {
  return (
    <>
      {Array.from({ length: count }).map((_, i) => (
        <li
          key={i}
          className="finn-table-row flex w-full items-center gap-2 border-b border-border/50 px-3 last:border-b-0"
        >
          <ShimmerBlock className="size-4 shrink-0 rounded-full" />
          <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 sm:grid-cols-[minmax(0,1.4fr)_5.5rem_minmax(7rem,1fr)_8.75rem]">
            <span className="flex min-w-0 items-center gap-2.5">
              <ShimmerBlock className="size-4 shrink-0 rounded" />
              <ShimmerBlock
                className="h-3.5 rounded"
                style={{ width: `${CAT_NAME_WIDTHS[i % CAT_NAME_WIDTHS.length]}%` }}
              />
            </span>
            <ShimmerBlock className="hidden h-3.5 w-14 justify-self-end rounded sm:inline-block" />
            <ShimmerBlock className="hidden h-2 w-full rounded-full sm:inline-block" />
            <ShimmerBlock className="h-3.5 w-20 justify-self-end rounded" />
          </div>
        </li>
      ))}
    </>
  );
}

/** Shimmering monthly bar chart + yearly table for category detail history. */
const BAR_HEIGHTS = [38, 62, 48, 74, 52, 84, 44, 68, 58, 78, 46, 66];

export function CategoryDetailHistorySkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading spending history">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground">Monthly spend</p>
        <ShimmerBlock className="h-3 w-16 rounded" />
      </div>
      <div className="flex h-36 items-end gap-2 rounded-xl border border-border/70 bg-muted/20 px-3 pt-6 pb-3">
        {BAR_HEIGHTS.map((h, i) => (
          <div key={i} className="flex h-full flex-1 flex-col items-center justify-end gap-1.5">
            <ShimmerBlock
              className="w-full rounded-t-md"
              style={{ height: `${h}%` }}
            />
            <ShimmerBlock className="h-2.5 w-6 rounded" />
          </div>
        ))}
      </div>
      <div className="mt-6 overflow-hidden rounded-xl border border-border">
        <div className="grid grid-cols-3 gap-2 border-b border-border bg-muted/40 px-3 py-2 text-[0.6875rem] font-medium text-muted-foreground">
          <span />
          <span className="text-right">Spent / year</span>
          <span className="text-right">Avg monthly</span>
        </div>
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="finn-table-row grid grid-cols-3 items-center gap-2 border-b border-border/60 px-3 last:border-0"
          >
            <ShimmerBlock className="h-3.5 w-10 rounded" />
            <ShimmerBlock className="h-3.5 w-16 justify-self-end rounded" />
            <ShimmerBlock className="h-3.5 w-14 justify-self-end rounded" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Shimmering transaction rows inside the category detail pane. */
export function CategoryDetailTransactionsSkeleton({ count = 5 }: { count?: number }) {
  return (
    <ul
      className="overflow-hidden rounded-xl border border-border"
      aria-busy="true"
      aria-label="Loading category transactions"
    >
      {Array.from({ length: count }).map((_, i) => (
        <li
          key={i}
          className="finn-table-row flex flex-col gap-1.5 border-b border-border/50 px-3 last:border-b-0"
        >
          <div className="flex items-center justify-between gap-3">
            <ShimmerBlock
              className="h-3.5 rounded"
              style={{ width: `${TX_TITLE_WIDTHS[i % TX_TITLE_WIDTHS.length]}%` }}
            />
            <ShimmerBlock
              className="h-3.5 shrink-0 rounded"
              style={{ width: `${TX_AMOUNT_WIDTHS[i % TX_AMOUNT_WIDTHS.length]}px` }}
            />
          </div>
          <div className="flex items-center gap-2">
            <ShimmerBlock className="h-4 w-20 rounded-full" />
            <ShimmerBlock className="h-3 w-16 rounded" />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Shimmering header placeholder only when deep-linked before Stage 1 loads. */
export function CategoryDetailHeaderSkeleton() {
  return (
    <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-5 py-4">
      <div className="min-w-0 flex-1 space-y-2.5">
        <div className="flex items-center gap-2.5">
          <ShimmerBlock className="size-6 rounded-md" />
          <ShimmerBlock className="size-5 rounded" />
          <ShimmerBlock className="h-5 w-36 rounded" />
        </div>
        <ShimmerBlock className="h-3.5 w-44 rounded" />
        <ShimmerBlock className="h-7 w-28 rounded" />
      </div>
      <ShimmerBlock className="h-8 w-14 rounded-md" />
    </div>
  );
}

"use client";

import Link from "next/link";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { noteBackTrack } from "@/lib/back-track";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Header for transaction lists inside category / recurring side detail panels. */
export function TransactionSideListToolbar({
  title,
  countLabel,
  amountTotal,
  query,
  onQueryChange,
  openHref,
  openContext,
  openReturnHref,
}: {
  title: string;
  /** Extra count text after the title (e.g. " · 12" or " · 3 match · 40 loaded"). */
  countLabel?: string;
  /** Net total of currently shown rows. */
  amountTotal: number;
  query: string;
  onQueryChange: (next: string) => void;
  openHref?: string | null;
  /** Back Track breadcrumb for this panel (e.g. the category name). */
  openContext?: string | null;
  /** Back Track return URL when the page doesn't keep this panel in the address bar. */
  openReturnHref?: string | null;
}) {
  return (
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <p className="text-xs font-medium text-muted-foreground">
          {title}
          {countLabel || ""}
        </p>
        <span
          className={cn(
            "mono text-xs font-semibold tabular-nums",
            amountTotal > 0 ? "text-good" : "text-foreground",
          )}
          title="Net total of shown transactions"
        >
          {money(amountTotal)}
        </span>
      </div>
      <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">
        {openHref ? (
          <Button asChild variant="outline" size="sm" className="h-8 shrink-0">
            <Link
              href={openHref}
              onClick={() => noteBackTrack({ context: openContext, returnHref: openReturnHref })}
            >
              Open in Transactions
            </Link>
          </Button>
        ) : null}
        <div className="relative w-full sm:w-[16rem]">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            className={cn(
              "finn-search-input h-8 rounded-lg border-border bg-background pl-8 text-[0.8125rem] shadow-none",
              query ? "pr-8" : "pr-2.5",
            )}
            placeholder="Search title, notes, or amount"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            autoFocus
          />
          {query ? (
            <button
              type="button"
              aria-label="Clear search"
              className="absolute top-1/2 right-1.5 flex size-5 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              onClick={() => onQueryChange("")}
            >
              <X className="size-3.5" />
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

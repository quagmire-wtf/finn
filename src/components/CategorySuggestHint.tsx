"use client";

import { Sparkles } from "lucide-react";
import { categoryStyle } from "@/lib/category-style";
import { cn } from "@/lib/utils";

export type CategorySuggestSource = "cache" | "history" | "ai";

export type CategorySuggestPayload = {
  category_id: number;
  category_name: string;
  category_icon?: string | null;
  source?: CategorySuggestSource | string | null;
};

export function suggestSourceLabel(source?: string | null) {
  if (source === "cache") return "Saved";
  if (source === "history") return "Often";
  return "AI";
}

export function normalizeSuggestSource(
  source?: string | null,
): CategorySuggestSource {
  return source === "cache" || source === "history" || source === "ai"
    ? source
    : "ai";
}

/** Row placeholder while suggest-category is in flight. */
export function CategorySuggestLoadingChip({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 max-w-[11rem] items-center gap-1 truncate rounded-full border border-dashed border-border bg-background/80 px-2 text-[0.625rem] leading-none font-semibold uppercase tracking-[0.04em] text-muted-foreground",
        className,
      )}
      aria-live="polite"
      aria-busy="true"
    >
      <Sparkles className="size-3 shrink-0 animate-pulse opacity-80" />
      <span className="finn-text-shimmer truncate leading-none">Suggesting…</span>
    </span>
  );
}

/**
 * Shared AI/history/cache category suggestion affordance.
 * `menu` = CategoryPicker list row; `chip` = transaction-row accept hint.
 * Sparkle opens model debug when `onInspect` is provided.
 */
export function CategorySuggestHint({
  name,
  icon,
  source,
  variant = "menu",
  selected = false,
  onAccept,
  onInspect,
  className,
}: {
  name: string;
  icon?: string | null;
  source?: string | null;
  variant?: "menu" | "chip";
  selected?: boolean;
  onAccept: () => void;
  /** Click the sparkle to inspect prompt / request / response. */
  onInspect?: () => void;
  className?: string;
}) {
  const style = categoryStyle(name);
  const label = suggestSourceLabel(source);

  const sparkle = (size: "sm" | "md") => {
    const iconClass = size === "sm" ? "size-3" : "size-3.5";
    if (!onInspect) {
      return (
        <Sparkles
          className={cn(iconClass, "shrink-0 opacity-80", size === "md" && "text-foreground/70")}
          aria-hidden
        />
      );
    }
    return (
      <button
        type="button"
        title="View AI request & response"
        aria-label="View AI request and response"
        className={cn(
          "inline-flex shrink-0 items-center justify-center rounded-md text-foreground/70 transition-colors hover:bg-muted hover:text-foreground",
          size === "sm" ? "size-5" : "size-6",
        )}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onInspect();
        }}
        onPointerDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <Sparkles className={iconClass} aria-hidden />
      </button>
    );
  };

  if (variant === "chip") {
    return (
      <span
        className={cn(
          "inline-flex h-5 max-w-[12rem] items-center gap-0.5 truncate rounded-full border border-dashed border-border bg-background/80 pl-0.5 pr-2 text-[0.625rem] leading-none font-semibold uppercase tracking-[0.04em] text-muted-foreground",
          className,
        )}
      >
        {sparkle("sm")}
        <button
          type="button"
          title={`Accept suggested category: ${name}`}
          aria-label={`Accept suggested category ${name}`}
          className={cn(
            "inline-flex min-w-0 flex-1 items-center gap-1 truncate rounded-full py-0.5 text-left transition-colors",
            "hover:text-foreground",
          )}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onAccept();
          }}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <span
            className="inline-flex size-3.5 shrink-0 items-center justify-center rounded-full text-[0.5rem] leading-none"
            style={{ background: style.bg, color: style.fg }}
            aria-hidden
          >
            {icon || "•"}
          </span>
          <span className="truncate leading-none">{name}</span>
          <span className="shrink-0 text-[0.5625rem] font-semibold tracking-wide opacity-70">
            {label}
          </span>
        </button>
      </span>
    );
  }

  return (
    <div
      className={cn(
        "flex w-full items-center gap-1 px-2 py-1",
        selected && "bg-muted/70",
        className,
      )}
    >
      {sparkle("md")}
      <button
        type="button"
        className={cn(
          "flex min-w-0 flex-1 items-center gap-2 rounded-md px-1 py-1 text-left text-xs hover:bg-muted",
          selected && "font-medium",
        )}
        onPointerDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onAccept();
        }}
      >
        <span
          className="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[0.625rem]"
          style={{ background: style.bg, color: style.fg }}
        >
          {icon || "•"}
        </span>
        <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
        <span className="shrink-0 text-[0.625rem] font-semibold uppercase tracking-wide text-muted-foreground">
          {label}
        </span>
      </button>
    </div>
  );
}

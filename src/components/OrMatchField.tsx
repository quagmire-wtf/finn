"use client";

import { useState, type KeyboardEvent, type ReactNode } from "react";
import { X } from "lucide-react";
import { DEFAULT_TAG_COLOR, tagContrastText } from "@/lib/tag-colors";
import { cn } from "@/lib/utils";

function OrPill({
  label,
  color,
  onRemove,
}: {
  label: string;
  color?: string | null;
  onRemove?: () => void;
}) {
  const bg = color || undefined;
  return (
    <span
      className={cn(
        "inline-flex h-7 max-w-[16rem] items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold leading-none tracking-[0.01em]",
        !bg && "border border-foreground/15 bg-foreground/[0.07] text-foreground",
      )}
      style={
        bg
          ? {
              background: bg,
              color: tagContrastText(bg),
            }
          : undefined
      }
      title={label}
    >
      <span className="min-w-0 truncate leading-none">{label}</span>
      {onRemove ? (
        <button
          type="button"
          className="-mr-0.5 rounded-full p-0.5 opacity-70 hover:bg-black/10 hover:opacity-100"
          aria-label={`Remove ${label}`}
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
        >
          <X className="size-3.5" strokeWidth={2.25} />
        </button>
      ) : null}
    </span>
  );
}

function OrSep() {
  return (
    <span className="shrink-0 px-0.5 text-[0.6875rem] font-bold uppercase tracking-wide text-foreground/45">
      OR
    </span>
  );
}

/** Free-text OR match field: Enter adds a pill; pills join with OR. */
export function OrMatchField({
  values,
  onChange,
  placeholder = "Add a match…",
  className,
}: {
  values: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  className?: string;
}) {
  const [draft, setDraft] = useState("");

  const add = (raw: string) => {
    const v = raw.trim();
    if (!v) return;
    const key = v.toLowerCase();
    if (values.some((x) => x.toLowerCase() === key)) {
      setDraft("");
      return;
    }
    onChange([...values, v]);
    setDraft("");
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      add(draft);
      return;
    }
    if (e.key === "Backspace" && !draft && values.length) {
      e.preventDefault();
      onChange(values.slice(0, -1));
    }
  };

  return (
    <div
      className={cn(
        "flex min-h-10 flex-wrap items-center gap-1.5 rounded-lg border border-input bg-background px-2.5 py-1.5 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50",
        className,
      )}
    >
      {values.map((v, i) => (
        <span key={`${v}-${i}`} className="inline-flex items-center gap-1.5">
          {i > 0 ? <OrSep /> : null}
          <OrPill label={v} onRemove={() => onChange(values.filter((_, j) => j !== i))} />
        </span>
      ))}
      <input
        className="min-w-[7rem] flex-1 bg-transparent py-0.5 text-sm leading-none outline-none placeholder:text-muted-foreground"
        value={draft}
        placeholder={values.length ? "Add another…" : placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={onKeyDown}
        onBlur={() => add(draft)}
      />
    </div>
  );
}

/** Selected account names as OR pills, plus a control to add more. */
export function OrAccountMatch({
  values,
  onChange,
  addControl,
  emptyLabel = "Any account",
  className,
  colorByName,
}: {
  values: string[];
  onChange: (next: string[]) => void;
  addControl: ReactNode;
  emptyLabel?: string;
  className?: string;
  /** Optional map of account name → color for tinted pills. */
  colorByName?: Record<string, string | null | undefined>;
}) {
  return (
    <div className={cn("space-y-2", className)}>
      <div className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-lg border border-input bg-background px-2.5 py-1.5">
        {values.length === 0 ? (
          <span className="text-sm text-muted-foreground">{emptyLabel}</span>
        ) : (
          values.map((v, i) => (
            <span key={`${v}-${i}`} className="inline-flex items-center gap-1.5">
              {i > 0 ? <OrSep /> : null}
              <OrPill
                label={v}
                color={colorByName?.[v] || DEFAULT_TAG_COLOR}
                onRemove={() => onChange(values.filter((_, j) => j !== i))}
              />
            </span>
          ))
        )}
      </div>
      {addControl}
    </div>
  );
}

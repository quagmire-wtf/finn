"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

export type ModelTypeaheadOption = {
  id: string;
  label: string;
  loaded?: boolean;
};

const MAX_SHOWN = 80;

/**
 * Quorum-style searchable model picker (LM Studio loaded/not-loaded groups, OpenRouter flat list).
 */
export function ModelTypeahead({
  value,
  onChange,
  models,
  cloud = false,
  providerLabel = "Models",
  placeholder = "Search models…",
  disabled = false,
  className,
}: {
  value: string;
  onChange: (id: string) => void;
  models: ModelTypeaheadOption[];
  cloud?: boolean;
  providerLabel?: string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);

  const committedLabel = useMemo(() => {
    const m = models.find((x) => x.id === value);
    return m ? m.label || m.id : value || "";
  }, [models, value]);

  // Keep input in sync when value/models change and list is closed.
  useEffect(() => {
    if (!open) setQuery(committedLabel);
  }, [committedLabel, open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || q === committedLabel.toLowerCase()) return models;
    const tokens = q.split(/\s+/).filter(Boolean);
    return models.filter((m) => {
      const hay = `${m.id} ${m.label}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
  }, [models, query, committedLabel]);

  const shown = filtered.slice(0, MAX_SHOWN);

  const groups = useMemo(() => {
    if (cloud) {
      return [{ label: providerLabel, tone: "cloud" as const, items: shown }];
    }
    return [
      { label: "Loaded", tone: "ready" as const, items: shown.filter((m) => m.loaded) },
      { label: "Not loaded", tone: "idle" as const, items: shown.filter((m) => !m.loaded) },
    ].filter((g) => g.items.length);
  }, [cloud, providerLabel, shown]);

  const flatOptions = useMemo(() => groups.flatMap((g) => g.items), [groups]);

  const pick = (id: string) => {
    onChange(id);
    const m = models.find((x) => x.id === id);
    setQuery(m ? m.label || m.id : id);
    setOpen(false);
    setActiveIndex(-1);
  };

  const clearSelection = () => {
    onChange("");
    setQuery("");
    setOpen(true);
    setActiveIndex(-1);
    // Keep focus in the field so the list stays open and typing continues.
    requestAnimationFrame(() => {
      rootRef.current?.querySelector("input")?.focus();
    });
  };

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) {
        setOpen(false);
        setQuery(committedLabel);
        setActiveIndex(-1);
      }
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [committedLabel]);

  const hint =
    models.length === 0
      ? "Test the connection to load models from the provider."
      : open && query.trim() && query !== committedLabel
        ? `${filtered.length} of ${models.length} models`
        : "Unselect to see all, or start typing to select matching models.";

  return (
    <div ref={rootRef} className={cn("relative", className)}>
      <div className="relative">
        <input
          type="text"
          disabled={disabled}
          className={cn(
            "finn-search-input flex h-10 w-full rounded-md border border-input bg-secondary/40 px-3 py-2 text-sm outline-none",
            "placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40",
            "disabled:cursor-not-allowed disabled:opacity-50",
            (query.trim() || value) && "pr-9",
          )}
          value={query}
          placeholder={placeholder}
          role="combobox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-autocomplete="list"
          autoComplete="off"
          spellCheck={false}
          onFocus={() => {
            setOpen(true);
            if (committedLabel && query === committedLabel) {
              requestAnimationFrame(() => {
                /* select-all on focus like Quorum */
              });
            }
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setActiveIndex(-1);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setOpen(true);
              setActiveIndex((i) => Math.min(i + 1, flatOptions.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActiveIndex((i) => Math.max(i - 1, 0));
            } else if (e.key === "Enter") {
              if (activeIndex >= 0 && flatOptions[activeIndex]) {
                e.preventDefault();
                pick(flatOptions[activeIndex]!.id);
              } else if (query.trim() && query !== committedLabel) {
                // Allow free-typed model ids (custom endpoints).
                e.preventDefault();
                onChange(query.trim());
                setOpen(false);
              }
            } else if (e.key === "Escape") {
              setOpen(false);
              setQuery(committedLabel);
              setActiveIndex(-1);
            }
          }}
        />
        {query.trim() || value ? (
          <button
            type="button"
            className="absolute top-1/2 right-2 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded text-destructive hover:bg-destructive/10 hover:text-destructive"
            aria-label="Clear selected model"
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              clearSelection();
            }}
          >
            <X className="size-3.5" />
          </button>
        ) : null}
      </div>

      {open ? (
        <ul
          id={listboxId}
          className="absolute z-50 mt-1 max-h-72 w-full overflow-auto rounded-lg border border-border bg-card py-1 shadow-lg"
          role="listbox"
          aria-label="Models"
        >
          {groups.length === 0 ? (
            <li className="px-3 py-2 text-sm text-muted-foreground">
              {query.trim() ? "No models match your search." : "No models available."}
            </li>
          ) : (
            groups.map((g) => (
              <li key={g.label} role="presentation">
                <div
                  className={cn(
                    "flex items-center justify-between px-3 py-1.5 text-[0.6875rem] font-semibold tracking-wide uppercase",
                    g.tone === "ready" && "text-emerald-700 dark:text-emerald-300",
                    g.tone === "idle" && "text-muted-foreground",
                    g.tone === "cloud" && "text-muted-foreground",
                  )}
                >
                  <span className="inline-flex items-center gap-1.5">
                    {!cloud ? (
                      <span
                        className={cn(
                          "size-1.5 rounded-full",
                          g.tone === "ready" ? "bg-emerald-500" : "bg-muted-foreground/40",
                        )}
                        aria-hidden
                      />
                    ) : null}
                    {g.label}
                  </span>
                  <span className="tabular-nums text-muted-foreground/80">{g.items.length}</span>
                </div>
                {g.items.map((m) => {
                  const flatIdx = flatOptions.findIndex((x) => x.id === m.id);
                  const selected = m.id === value;
                  const unloaded = !cloud && !m.loaded;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      className={cn(
                        "flex w-full items-start gap-2 px-3 py-2 text-left text-sm hover:bg-muted/70",
                        selected && "bg-muted/50",
                        flatIdx === activeIndex && "bg-muted",
                        unloaded && "opacity-80",
                      )}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        pick(m.id);
                      }}
                    >
                      <span
                        className={cn(
                          "mt-1.5 size-1.5 shrink-0 rounded-full",
                          cloud
                            ? "bg-primary/70"
                            : unloaded
                              ? "bg-muted-foreground/35"
                              : "bg-emerald-500",
                        )}
                        aria-hidden
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{m.label || m.id}</span>
                        {cloud && m.label && m.label !== m.id ? (
                          <span className="block truncate text-xs text-muted-foreground">{m.id}</span>
                        ) : null}
                        {!cloud ? (
                          <span
                            className={cn(
                              "mt-0.5 inline-block text-[0.6875rem]",
                              unloaded ? "text-muted-foreground" : "text-emerald-700 dark:text-emerald-300",
                            )}
                          >
                            {unloaded ? "Not loaded" : "Loaded"}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  );
                })}
              </li>
            ))
          )}
          {filtered.length > shown.length ? (
            <li className="px-3 py-2 text-xs text-muted-foreground">
              Showing {shown.length} of {filtered.length}; refine your search
            </li>
          ) : null}
        </ul>
      ) : null}

      <p className="mt-1.5 text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}

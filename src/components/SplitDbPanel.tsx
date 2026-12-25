"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Search, X } from "lucide-react";
import {
  PeriodShortcutsMenu,
  PeriodValuePicker,
  periodModeBtnClass,
  periodModeTrackClass,
} from "@/components/PeriodPickers";
import {
  filtersToQueryParams,
  TransactionFilters,
  type SortKey,
  type TxFilter,
} from "@/components/TransactionFilters";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { money, monthKey } from "@/lib/format";
import {
  matchingPeriodShortcut,
  monthSeedFromYear,
  periodBounds,
  resolvePeriodShortcut,
  resolvePeriodShortcutAsync,
  type Period,
  type PeriodMode,
  type PeriodShortcutId,
} from "@/lib/period";
import { cn } from "@/lib/utils";

function currentMonth() {
  return monthKey(new Date());
}
function currentYear() {
  return String(new Date().getFullYear());
}

type SampleRow = {
  id: number;
  date: string;
  title: string;
  amount: number;
  account: string;
};

type AccountOpt = {
  id: number;
  name: string;
  account_type?: string;
  archived?: boolean;
  color?: string | null;
};

type CatOpt = { id: number; name: string; icon: string; kind: string; excluded?: boolean };
type TagOpt = { id: number; name: string; color: string };

/** Plain filter payload for /api/storage: keep client free of @/lib/tx-query (node:crypto). */
type SplitFilterPayload = {
  q?: string;
  accounts?: string[];
  categoryIds?: string[];
  dateFrom?: string;
  dateTo?: string;
  types?: string[];
  directions?: string[];
  notes?: Array<"with" | "without">;
  amountOp?: "gt" | "lt" | "between";
  amountMin?: number;
  amountMax?: number;
  recurring?: Array<"yes" | "no">;
  duplicateStatuses?: Array<"pending" | "confirmed" | "none">;
  sources?: Array<"plaid" | "simplefin" | "copilot">;
  excludedModes?: Array<"hide" | "only">;
  tagIds?: number[];
};

function suggestFileName(period: Period) {
  if (period.mode === "year") return `finn-${period.year}`;
  if (period.mode === "month") return `finn-${period.month}`;
  return `finn-${period.from}_to_${period.to}`;
}

function splitCsv(raw: string | null) {
  return (raw || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function toSplitFilters(
  period: Period,
  chipFilters: TxFilter[],
  q: string,
  sort: SortKey,
): SplitFilterPayload {
  const sp = filtersToQueryParams(
    chipFilters.filter((f) => f.kind !== "date"),
    { q, sort },
  );
  const bounds = periodBounds(period);
  sp.set("date_from", bounds.from);
  sp.set("date_to", bounds.to);

  const amountMin = sp.get("amount_min");
  const amountMax = sp.get("amount_max");
  const amountOpRaw = sp.get("amount_op");
  const amountOp =
    amountOpRaw === "lt" || amountOpRaw === "between" || amountOpRaw === "gt"
      ? amountOpRaw
      : undefined;
  const recurring = splitCsv(sp.get("recurring")).filter(
    (s): s is "yes" | "no" => s === "yes" || s === "no",
  );
  const notes = splitCsv(sp.get("notes")).filter(
    (s): s is "with" | "without" => s === "with" || s === "without",
  );
  const duplicateStatuses = splitCsv(sp.get("duplicate")).filter(
    (s): s is "pending" | "confirmed" | "none" =>
      s === "pending" || s === "confirmed" || s === "none",
  );
  const sources = splitCsv(sp.get("source")).filter(
    (s): s is "plaid" | "simplefin" | "copilot" =>
      s === "plaid" || s === "simplefin" || s === "copilot",
  );
  const excludedModes = splitCsv(sp.get("excluded")).filter(
    (s): s is "hide" | "only" => s === "hide" || s === "only",
  );
  const tagIds = splitCsv(sp.get("tag_id"))
    .map(Number)
    .filter((n) => Number.isInteger(n));

  return {
    q: sp.get("q") || undefined,
    accounts: splitCsv(sp.get("account")),
    categoryIds: splitCsv(sp.get("category_id")),
    dateFrom: sp.get("date_from") || undefined,
    dateTo: sp.get("date_to") || undefined,
    types: splitCsv(sp.get("type")),
    directions: splitCsv(sp.get("direction")),
    notes: notes.length ? notes : undefined,
    amountOp,
    amountMin: amountMin != null && amountMin !== "" ? Number(amountMin) : undefined,
    amountMax: amountMax != null && amountMax !== "" ? Number(amountMax) : undefined,
    recurring: recurring.length ? recurring : undefined,
    duplicateStatuses: duplicateStatuses.length ? duplicateStatuses : undefined,
    sources: sources.length ? sources : undefined,
    excludedModes: excludedModes.length ? excludedModes : undefined,
    tagIds: tagIds.length ? tagIds : undefined,
  };
}

function StepButton({
  step,
  label,
  done,
  active,
  disabled,
  variant = "default",
  onClick,
}: {
  step: number;
  label: string;
  done?: boolean;
  active?: boolean;
  disabled?: boolean;
  variant?: "default" | "primary";
  onClick: () => void;
}) {
  const primaryReady = variant === "primary" && !disabled;

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex min-w-0 flex-1 items-center gap-2.5 rounded-lg border px-3.5 py-3 text-left text-sm font-medium transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
        disabled
          ? "cursor-not-allowed border-border/40 bg-transparent text-muted-foreground/50 shadow-none"
          : primaryReady
            ? "border-primary bg-primary text-primary-foreground shadow-[0_0_0_1px_color-mix(in_srgb,var(--primary)_45%,transparent),0_10px_28px_color-mix(in_srgb,var(--primary)_28%,transparent)] hover:bg-primary/90"
            : active || done
              ? "border-primary bg-[color-mix(in_srgb,var(--primary)_24%,var(--card))] text-foreground shadow-[0_0_0_1px_color-mix(in_srgb,var(--primary)_40%,transparent),0_8px_22px_color-mix(in_srgb,var(--primary)_18%,transparent)] hover:bg-[color-mix(in_srgb,var(--primary)_30%,var(--card))]"
              : "border-[color-mix(in_srgb,var(--foreground)_22%,var(--border))] bg-[color-mix(in_srgb,var(--foreground)_8%,var(--card))] text-foreground shadow-[inset_0_1px_0_color-mix(in_srgb,var(--foreground)_10%,transparent),0_1px_0_color-mix(in_srgb,var(--foreground)_6%,transparent)] hover:border-[color-mix(in_srgb,var(--foreground)_32%,var(--border))] hover:bg-[color-mix(in_srgb,var(--foreground)_12%,var(--card))]",
      )}
    >
      <span
        className={cn(
          "flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
          disabled
            ? "bg-muted/60 text-muted-foreground/40"
            : primaryReady
              ? "bg-primary-foreground/25 text-primary-foreground"
              : done || active
                ? "bg-primary text-primary-foreground"
                : "bg-primary/20 text-primary ring-1 ring-primary/45",
        )}
      >
        {done ? <Check className="size-3.5" /> : step}
      </span>
      <span className="truncate">{label}</span>
    </button>
  );
}

export function SplitDbPanel({
  disabled,
  onDone,
}: {
  disabled?: boolean;
  onDone?: () => void;
}) {
  const [period, setPeriod] = useState<Period>(() => ({
    mode: "year",
    year: currentYear(),
  }));
  const [chipFilters, setChipFilters] = useState<TxFilter[]>([]);
  const [sort, setSort] = useState<SortKey>("date_desc");
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [accounts, setAccounts] = useState<AccountOpt[]>([]);
  const [categories, setCategories] = useState<CatOpt[]>([]);
  const [tags, setTags] = useState<TagOpt[]>([]);

  const [chooseOpen, setChooseOpen] = useState(false);
  const [nameOpen, setNameOpen] = useState(false);

  const [draftPreview, setDraftPreview] = useState<{
    count: number;
    sample: SampleRow[];
  } | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());
  const [selection, setSelection] = useState<{
    filters: SplitFilterPayload;
    ids: number[];
    count: number;
    sample: SampleRow[];
    period: Period;
  } | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const draftFilters = useMemo(
    () => toSplitFilters(period, chipFilters, debouncedQuery, sort),
    [period, chipFilters, debouncedQuery, sort],
  );

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQuery(query.trim()), 200);
    return () => window.clearTimeout(t);
  }, [query]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [a, c, s, tg] = await Promise.all([
          fetch("/api/accounts?include_archived=1&light=1").then((r) => r.json()),
          fetch("/api/categories").then((r) => r.json()),
          fetch("/api/settings")
            .then((r) => r.json())
            .catch(() => ({})),
          fetch("/api/tags?light=1")
            .then((r) => r.json())
            .catch(() => ({ tags: [] })),
        ]);
        if (cancelled) return;
        setAccounts(
          (a.accounts || []).map(
            (x: {
              id: number;
              name: string;
              account_type?: string;
              archived?: number | boolean;
              color?: string | null;
            }) => ({
              id: x.id,
              name: x.name,
              account_type: x.account_type || "other",
              archived: !!x.archived,
              color: x.color || null,
            }),
          ),
        );
        setCategories(c.categories || []);
        setTags(tg.tags || s.tags || []);
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const loadDraftPreview = useCallback(async () => {
    if (!chooseOpen) return;
    setErr("");
    setBusy(true);
    try {
      const res = await fetch("/api/storage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "preview-split",
          filters: draftFilters,
          limit: 10_000,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Preview failed.");
      const sample = (data.sample || []) as SampleRow[];
      setDraftPreview({ count: Number(data.count) || 0, sample });
      setSelectedIds(new Set(sample.map((r) => r.id)));
    } catch (e) {
      setDraftPreview(null);
      setSelectedIds(new Set());
      setErr(String((e as Error).message || e));
    } finally {
      setBusy(false);
    }
  }, [chooseOpen, draftFilters]);

  useEffect(() => {
    void loadDraftPreview();
  }, [loadDraftPreview]);

  const loadedIds = useMemo(
    () => draftPreview?.sample.map((r) => r.id) || [],
    [draftPreview],
  );
  const allLoadedChecked =
    loadedIds.length > 0 && loadedIds.every((id) => selectedIds.has(id));
  const someLoadedChecked = loadedIds.some((id) => selectedIds.has(id));
  const selectedCount = selectedIds.size;

  const toggleSelectAllLoaded = () => {
    if (allLoadedChecked) {
      setSelectedIds(new Set());
      return;
    }
    setSelectedIds(new Set(loadedIds));
  };

  const toggleRow = (id: number, next: boolean) => {
    setSelectedIds((prev) => {
      const out = new Set(prev);
      if (next) out.add(id);
      else out.delete(id);
      return out;
    });
  };

  const applyPeriod = useCallback((next: Period) => {
    setPeriod(next);
  }, []);

  const setPeriodMode = useCallback(
    (mode: PeriodMode) => {
      if (mode === "month") {
        setPeriod({
          mode: "month",
          month:
            period.mode === "year"
              ? monthSeedFromYear(period.year)
              : period.mode === "month"
                ? period.month
                : currentMonth(),
        });
      } else if (mode === "year") {
        setPeriod({
          mode: "year",
          year:
            period.mode === "month"
              ? period.month.slice(0, 4)
              : period.mode === "year"
                ? period.year
                : currentYear(),
        });
      } else {
        const bounds = periodBounds(period);
        setPeriod({ mode: "range", from: bounds.from, to: bounds.to });
      }
    },
    [period],
  );

  const applyShortcut = async (id: PeriodShortcutId) => {
    if (id === "all") {
      applyPeriod(await resolvePeriodShortcutAsync(id));
      return;
    }
    applyPeriod(resolvePeriodShortcut(id));
  };

  const confirmSelection = () => {
    if (!draftPreview || selectedCount === 0) return;
    const ids = [...selectedIds];
    const sample = draftPreview.sample.filter((r) => selectedIds.has(r.id));
    setSelection({
      filters: draftFilters,
      ids,
      count: ids.length,
      sample,
      period,
    });
    setName(suggestFileName(period));
    setChooseOpen(false);
    setErr("");
  };

  const runMove = async () => {
    if (!selection || !name.trim() || !selection.ids.length) return;
    setErr("");
    setBusy(true);
    try {
      const res = await fetch("/api/storage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "split",
          fileName: name.trim(),
          filters: selection.filters,
          ids: selection.ids,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Split failed.");
      setSelection(null);
      setName("");
      setNameOpen(false);
      onDone?.();
    } catch (e) {
      setErr(String((e as Error).message || e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-stretch">
        <StepButton
          step={1}
          label="Choose transactions"
          done={!!selection}
          active={chooseOpen}
          disabled={disabled || busy}
          onClick={() => {
            setErr("");
            setChooseOpen(true);
          }}
        />
        <StepButton
          step={2}
          label="Name the new DB file"
          done={!!selection && !!name.trim()}
          active={nameOpen}
          disabled={disabled || busy || !selection}
          onClick={() => {
            setErr("");
            if (!name.trim() && selection) setName(suggestFileName(selection.period));
            setNameOpen(true);
          }}
        />
        <StepButton
          step={3}
          label="Move"
          done={false}
          variant="primary"
          disabled={disabled || busy || !selection || !name.trim()}
          onClick={() => void runMove()}
        />
      </div>

      {err ? <p className="text-sm text-bad">{err}</p> : null}

      {/* Step 1: mini transactions chooser */}
      <Dialog open={chooseOpen} onOpenChange={setChooseOpen}>
        <DialogContent
          className="flex max-h-[min(90vh,52rem)] w-[min(96vw,72rem)] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none"
          showCloseButton
        >
          <DialogHeader className="shrink-0 border-b border-border px-4 py-3 pr-12">
            <DialogTitle>Choose transactions to move</DialogTitle>
            <p className="text-sm text-muted-foreground">
              Filter the list, then check the rows to move. Matching rows start selected.
            </p>
          </DialogHeader>

          <div className="shrink-0 space-y-3 border-b border-border px-4 py-3">
            <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
              <TransactionFilters
                filters={chipFilters}
                onChange={setChipFilters}
                sort={sort}
                onSortChange={setSort}
                accounts={accounts}
                categories={categories}
                tags={tags}
              />
              <div className="relative w-[14rem] shrink-0 sm:w-[16rem]">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  className={cn(
                    "finn-search-input h-8 rounded-lg border-border bg-background pl-8 text-[0.8125rem] shadow-none",
                    query ? "pr-8" : "pr-2.5",
                  )}
                  placeholder="Search title, notes, or amount"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  autoFocus
                />
                {query ? (
                  <button
                    type="button"
                    aria-label="Clear search"
                    className="absolute top-1/2 right-1.5 flex size-5 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                    onClick={() => {
                      setQuery("");
                      setDebouncedQuery("");
                    }}
                  >
                    <X className="size-3.5" />
                  </button>
                ) : null}
              </div>
              <div className="flex min-w-0 items-center gap-1.5">
                <div className={periodModeTrackClass()}>
                  {(
                    [
                      { value: "month", label: "Month" },
                      { value: "year", label: "Year" },
                      { value: "range", label: "Range" },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.value}
                      type="button"
                      onClick={() => setPeriodMode(m.value)}
                      className={periodModeBtnClass(period.mode === m.value)}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                <PeriodShortcutsMenu
                  activeId={matchingPeriodShortcut(period)}
                  onSelect={(id) => void applyShortcut(id)}
                />
                <PeriodValuePicker period={period} onChange={applyPeriod} />
              </div>
            </div>
            <p className="text-sm text-muted-foreground">
              {draftPreview ? (
                <>
                  <span className="font-medium text-foreground">{selectedCount}</span> of{" "}
                  <span className="font-medium text-foreground">{draftPreview.count}</span>{" "}
                  matching selected
                </>
              ) : (
                "Loading preview…"
              )}
            </p>
          </div>

          <div className="min-h-0 flex-1 overflow-auto px-4 py-3">
            {draftPreview && draftPreview.sample.length > 0 ? (
              <div className="overflow-hidden rounded-lg border border-border text-sm">
                <table className="w-full text-left">
                  <thead className="sticky top-0 bg-card text-xs text-muted-foreground">
                    <tr>
                      <th className="w-10 px-3 py-2">
                        <Checkbox
                          className="size-[18px] rounded-[5px] [&_svg]:size-3.5"
                          checked={
                            allLoadedChecked
                              ? true
                              : someLoadedChecked
                                ? "indeterminate"
                                : false
                          }
                          onCheckedChange={() => toggleSelectAllLoaded()}
                          aria-label={
                            allLoadedChecked ? "Deselect all" : "Select all loaded"
                          }
                          title={
                            allLoadedChecked ? "Deselect all" : "Select all loaded"
                          }
                        />
                      </th>
                      <th className="px-3 py-2 font-medium">Date</th>
                      <th className="px-3 py-2 font-medium">Title</th>
                      <th className="px-3 py-2 font-medium">Account</th>
                      <th className="px-3 py-2 text-right font-medium">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {draftPreview.sample.map((row) => {
                      const checked = selectedIds.has(row.id);
                      return (
                        <tr
                          key={row.id}
                          className={cn(
                            "border-t border-border/60",
                            checked && "bg-primary/5",
                          )}
                          onClick={() => toggleRow(row.id, !checked)}
                        >
                          <td className="px-3 py-1.5" onClick={(e) => e.stopPropagation()}>
                            <Checkbox
                              className="size-[18px] rounded-[5px] [&_svg]:size-3.5"
                              checked={checked}
                              onCheckedChange={(v) => toggleRow(row.id, v === true)}
                              aria-label={`Select ${row.title}`}
                            />
                          </td>
                          <td className="px-3 py-1.5 font-mono text-xs">{row.date}</td>
                          <td className="max-w-[18rem] truncate px-3 py-1.5">{row.title}</td>
                          <td className="max-w-[10rem] truncate px-3 py-1.5 text-muted-foreground">
                            {row.account}
                          </td>
                          <td className="px-3 py-1.5 text-right font-mono text-xs">
                            {money(row.amount)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {draftPreview.count > draftPreview.sample.length ? (
                  <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
                    Showing first {draftPreview.sample.length.toLocaleString()} of{" "}
                    {draftPreview.count.toLocaleString()}; refine filters to narrow the list.
                  </p>
                ) : null}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                {busy ? "Loading…" : "No matching transactions."}
              </p>
            )}
          </div>

          <DialogFooter className="shrink-0">
            <Button type="button" variant="outline" onClick={() => setChooseOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={busy || selectedCount === 0}
              onClick={confirmSelection}
            >
              Use selection{selectedCount > 0 ? ` (${selectedCount})` : ""}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Step 2: name file */}
      <Dialog open={nameOpen} onOpenChange={setNameOpen}>
        <DialogContent className="sm:max-w-md" showCloseButton>
          <DialogHeader>
            <DialogTitle>Name the new DB file</DialogTitle>
            <p className="text-sm text-muted-foreground">
              Saved under archives next to your settings database.
            </p>
          </DialogHeader>
          <div className="space-y-2">
            <Input
              className="h-9 font-mono text-sm"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="finn-2020-2024"
              autoFocus
            />
            {selection ? (
              <p className="text-xs text-muted-foreground">
                Will move {selection.count} transaction
                {selection.count === 1 ? "" : "s"} out of the live ledger.
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setNameOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={!name.trim()}
              onClick={() => setNameOpen(false)}
            >
              Save name
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

"use client";

import type { CSSProperties } from "react";
import { Repeat, X } from "lucide-react";
import {
  AccountPicker,
  type AccountOption,
} from "@/components/AccountPicker";
import { CategoryPicker, type CategoryOption } from "@/components/CategoryPicker";
import { Field } from "@/components/desk";
import { TagPicker, type TagOption } from "@/components/TagPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useTheme } from "@/components/ThemeProvider";
import {
  dateSectionLabel,
  formatShortTimestamp,
  formatTimestamp,
  money,
} from "@/lib/format";
import { txFeedSource, txFeedSourceLabel } from "@/lib/tx-source";
import { cn } from "@/lib/utils";

export type DetailTx = {
  id: number;
  date: string;
  title: string;
  original_title?: string | null;
  amount: number;
  category_id: number | null;
  account: string;
  notes: string;
  asset_code?: string | null;
  external_id?: string | null;
  created_at?: number | null;
  posted_at?: number | null;
  transacted_at?: number | null;
  pending?: number | boolean;
  parent_id?: number | null;
  split_index?: number | null;
  split_count?: number;
  children?: DetailTx[];
  category_name?: string | null;
  category_icon?: string | null;
  tags?: TagOption[];
  recurring?: boolean;
  recurring_id?: number | null;
  recurring_name?: string | null;
};

export function isPendingTx(t: Pick<DetailTx, "pending">) {
  return t.pending === true || t.pending === 1;
}

export function isSplitParentTx(t: Pick<DetailTx, "children" | "split_count">) {
  return (t.children?.length || 0) > 0 || (t.split_count || 0) > 0;
}

export function RecurringMark({ name }: { name?: string | null }) {
  const label = name ? `Recurring · ${name}` : "Recurring";
  return (
    <span title={label} aria-label={label} className="inline-flex shrink-0">
      <Repeat className="size-3.5 text-muted-foreground" aria-hidden />
    </span>
  );
}

/** Transaction fields + actions. Wrap in `DetailPanelShell` when used as a page detail pane. */
export function TransactionDetailPanel({
  detail,
  selected,
  parent = null,
  categories,
  accounts,
  tags,
  backLabel = "Back",
  backClassName,
  closeClassName,
  onBack,
  onClose,
  onDetailChange,
  onSave,
  onDelete,
  onClearNotes,
  onResetTitle,
  onAddRecurring,
  onSplit,
  onUnsplit,
  onSelectTx,
  onCategoryCreated,
  onAccountCreated,
  onTagCreated,
  className,
  style,
}: {
  detail: Partial<DetailTx>;
  selected: DetailTx;
  parent?: DetailTx | null;
  categories: CategoryOption[];
  accounts: AccountOption[];
  tags: TagOption[];
  backLabel?: string;
  backClassName?: string;
  closeClassName?: string;
  onBack: () => void;
  onClose: () => void;
  onDetailChange: (next: Partial<DetailTx>) => void;
  onSave: () => void | Promise<void>;
  onDelete?: () => void | Promise<void>;
  onClearNotes: () => void | Promise<void>;
  onResetTitle: () => void | Promise<void>;
  onAddRecurring?: () => void;
  onSplit?: () => void;
  onUnsplit?: () => void | Promise<void>;
  onSelectTx?: (id: number) => void;
  onCategoryCreated?: (cat: CategoryOption) => void;
  onAccountCreated?: (account: AccountOption) => void;
  onTagCreated?: (tag: TagOption) => void;
  className?: string;
  style?: CSSProperties;
}) {
  const { dateFormat } = useTheme();
  const isParent = isSplitParentTx(selected);
  // Parent may be absent from a filtered leaf list; parent_id still marks a split leg.
  const isChild =
    !!parent || (selected.parent_id != null && Number(selected.parent_id) > 0);
  const feedSource = txFeedSource(detail.external_id ?? selected.external_id);
  const holdingCode = String(detail.asset_code ?? selected.asset_code ?? "").trim();

  return (
    <div
      className={cn("flex min-h-0 min-w-0 flex-1 flex-col", className)}
      style={style}
    >
      <div className="flex shrink-0 items-center justify-between border-b border-border px-4 py-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={backClassName}
          onClick={onBack}
        >
          {backLabel}
        </Button>
        <span className="text-[0.8125rem] font-medium text-muted-foreground max-md:flex-1 max-md:text-center">
          Details
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={cn("size-8", closeClassName)}
          aria-label="Close details"
          onClick={onClose}
        >
          <X className="size-4" />
        </Button>
      </div>

      <div className="finn-scroll-breath min-h-0 flex-1 overflow-y-auto p-5 md:px-6 md:py-5">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-[0.8125rem] text-muted-foreground">
            {isPendingTx(detail)
              ? formatShortTimestamp(detail.transacted_at, dateFormat) ||
                (detail.date ? dateSectionLabel(detail.date, dateFormat) : "Pending")
              : dateSectionLabel(detail.date || "", dateFormat)}
          </p>
          {isPendingTx(detail) ? (
            <span className="inline-flex items-center rounded-full bg-amber-500/15 px-2 py-[3px] text-[0.625rem] font-semibold uppercase tracking-[0.04em] text-amber-700 dark:text-amber-300">
              Pending
            </span>
          ) : null}
          {isParent ? (
            <span className="inline-flex items-center rounded-full bg-primary/10 px-2 py-[3px] text-[0.625rem] font-semibold uppercase tracking-[0.04em] text-primary">
              Split
            </span>
          ) : null}
          {feedSource ? (
            <span
              className="inline-flex items-center rounded-full bg-muted px-2 py-[3px] text-[0.625rem] font-semibold uppercase tracking-[0.04em] text-muted-foreground"
              title={
                feedSource === "copilot"
                  ? "Imported via Copilot CSV"
                  : `Synced via ${txFeedSourceLabel(feedSource)}`
              }
            >
              {txFeedSourceLabel(feedSource)}
            </span>
          ) : null}
        </div>
        <div className="mt-0.5 space-y-0.5 text-[0.6875rem] text-muted-foreground">
          {formatTimestamp(detail.transacted_at, dateFormat) ? (
            <p>Transacted {formatTimestamp(detail.transacted_at, dateFormat)}</p>
          ) : null}
          {formatTimestamp(detail.posted_at, dateFormat) ? (
            <p>Posted {formatTimestamp(detail.posted_at, dateFormat)}</p>
          ) : null}
          {formatTimestamp(detail.created_at, dateFormat) ? (
            <p>Added {formatTimestamp(detail.created_at, dateFormat)}</p>
          ) : null}
          {parent ? (
            <p>
              Part of{" "}
              {/* Stub parents (filtered leaf rows) only have id/title; not selectable. */}
              {onSelectTx && parent.date != null ? (
                <button
                  type="button"
                  className="font-medium text-foreground underline-offset-2 hover:underline"
                  onClick={() => onSelectTx(parent.id)}
                >
                  {parent.title}
                </button>
              ) : (
                <span className="font-medium text-foreground">{parent.title}</span>
              )}
            </p>
          ) : null}
        </div>
        <div className="mt-2 flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h2
              className={cn(
                "flex items-center gap-2 text-[1.625rem] font-semibold tracking-[-0.03em] text-foreground",
                isPendingTx(detail) && "italic text-muted-foreground",
              )}
            >
              {detail.recurring ? <RecurringMark name={detail.recurring_name} /> : null}
              <span className="min-w-0 truncate">{detail.title}</span>
            </h2>
            <p
              className={cn(
                "mono mt-1 text-[1.75rem] font-semibold tracking-[-0.02em] tabular-nums",
                (detail.amount || 0) > 0 ? "text-good" : "text-foreground",
              )}
            >
              {money(detail.amount || 0)}
            </p>
          </div>
          {holdingCode ? (
            <div
              className="mono mt-0.5 inline-flex min-w-[4.5rem] shrink-0 items-center justify-center rounded-[8px] bg-accent px-2.5 py-1 text-[1.375rem] font-semibold tracking-[0.08em] text-accent-foreground"
              title={`Holding ${holdingCode}`}
              aria-label={`Holding code ${holdingCode}`}
            >
              {holdingCode}
            </div>
          ) : null}
        </div>
        {isParent && (selected.children || []).length > 0 ? (
          <div className="mt-4 space-y-1.5 rounded-xl border border-border bg-muted/30 p-3">
            <p className="text-[0.6875rem] font-semibold tracking-wide text-muted-foreground uppercase">
              Split legs
            </p>
            {(selected.children || []).map((ch) => (
              <button
                key={ch.id}
                type="button"
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-muted"
                onClick={() => onSelectTx?.(ch.id)}
              >
                <span className="min-w-0 flex-1 truncate">{ch.title}</span>
                <span className="text-[0.6875rem] text-muted-foreground">
                  {ch.category_name || "Uncategorized"}
                </span>
                <span className="mono shrink-0 tabular-nums">{money(ch.amount)}</span>
              </button>
            ))}
          </div>
        ) : null}

        <div className="mt-6 grid gap-4">
          <Field label="Title">
            <Input
              className="h-9"
              value={detail.title || ""}
              onChange={(e) => onDetailChange({ ...detail, title: e.target.value })}
            />
          </Field>
          {(detail.original_title || "").trim() ? (
            <div>
              <label className="mb-1 block text-[0.6875rem] font-medium text-muted-foreground">
                Original title
              </label>
              <p className="truncate rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                {(detail.original_title || "").trim()}
              </p>
            </div>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Date">
              <Input
                type="date"
                className="h-9"
                value={detail.date || ""}
                disabled={isChild || isParent}
                onChange={(e) => onDetailChange({ ...detail, date: e.target.value })}
              />
            </Field>
            <Field label="Amount">
              <Input
                type="number"
                step="0.01"
                className="h-9"
                value={detail.amount ?? ""}
                disabled={isChild || isParent}
                onChange={(e) =>
                  onDetailChange({ ...detail, amount: Number(e.target.value) })
                }
              />
            </Field>
          </div>
          {isChild ? (
            <p className="text-xs text-muted-foreground">
              Date and amount follow the parent. Change amounts via Edit split on the parent;
              title, category, tags, and notes save here.
            </p>
          ) : null}
          {isParent ? (
            <p className="text-xs text-muted-foreground">
              This bank row is a split shell. Categories and tags live on the legs; notes can
              stay on this parent.
            </p>
          ) : (
            <Field label="Category">
              <CategoryPicker
                className="w-full"
                trigger="field"
                categories={categories}
                categoryId={detail.category_id ?? null}
                categoryName={detail.category_name}
                categoryIcon={detail.category_icon}
                suggestFor={
                  detail.id != null ? { id: detail.id } : { id: selected.id }
                }
                onPick={(cat) =>
                  onDetailChange({
                    ...detail,
                    category_id: cat?.id ?? null,
                    category_name: cat?.name ?? null,
                    category_icon: cat?.icon ?? null,
                  })
                }
                onCreated={onCategoryCreated}
              />
            </Field>
          )}
          <Field label="Account">
            {isChild ? (
              <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
                {detail.account || "-"}
              </p>
            ) : (
              <AccountPicker
                className="w-full"
                trigger="field"
                accounts={accounts}
                accountName={detail.account}
                onPick={(account) =>
                  onDetailChange({
                    ...detail,
                    account: account?.name ?? "",
                  })
                }
                onCreated={onAccountCreated}
              />
            )}
          </Field>
          {!isParent ? (
            <Field label="Tags">
              <TagPicker
                tags={tags}
                selected={detail.tags || []}
                onChange={(next) => onDetailChange({ ...detail, tags: next })}
                onCreated={onTagCreated}
              />
            </Field>
          ) : null}
          <div className="grid gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[0.6875rem] font-medium tracking-wide text-muted-foreground">
                Notes
              </label>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs text-muted-foreground"
                disabled={!String(detail.notes || "").trim()}
                onClick={() => void onClearNotes()}
              >
                Clear notes
              </Button>
            </div>
            <Textarea
              value={detail.notes || ""}
              onChange={(e) => onDetailChange({ ...detail, notes: e.target.value })}
            />
          </div>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border px-5 py-3">
        <div className="mr-auto flex min-w-0 flex-wrap gap-2">
          {!isChild && onDelete ? (
            <Button type="button" variant="destructive" onClick={() => void onDelete()}>
              Delete
            </Button>
          ) : null}
          {!detail.recurring && onAddRecurring ? (
            <Button type="button" variant="outline" onClick={onAddRecurring}>
              <Repeat className="size-3.5" />
              Add to Recurring
            </Button>
          ) : null}
          {!isChild && !isParent && onSplit ? (
            <Button type="button" variant="outline" onClick={onSplit}>
              Split
            </Button>
          ) : null}
          {!isChild && isParent && onSplit ? (
            <>
              <Button type="button" variant="outline" onClick={onSplit}>
                Edit split
              </Button>
              {onUnsplit ? (
                <Button type="button" variant="ghost" onClick={() => void onUnsplit()}>
                  Unsplit
                </Button>
              ) : null}
            </>
          ) : null}
          {(detail.original_title || "").trim() &&
          (detail.original_title || "").trim() !== (detail.title || "").trim() ? (
            <Button type="button" variant="ghost" onClick={() => void onResetTitle()}>
              Reset title
            </Button>
          ) : null}
        </div>
        <Button type="button" className="shrink-0" onClick={() => void onSave()}>
          Save & Close
        </Button>
      </div>
    </div>
  );
}

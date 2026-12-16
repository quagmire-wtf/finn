"use client";

import type { CSSProperties } from "react";
import { ChevronDown, Sparkles, SquareSplitHorizontal } from "lucide-react";
import {
  AccountPill,
  type AccountOption,
} from "@/components/AccountPicker";
import { CategoryPicker, type CategoryOption } from "@/components/CategoryPicker";
import {
  CategorySuggestHint,
  CategorySuggestLoadingChip,
  type CategorySuggestSource,
} from "@/components/CategorySuggestHint";
import { TagChips, type TagOption } from "@/components/TagPicker";
import {
  isPendingTx,
  RecurringMark,
} from "@/components/TransactionDetailPanel";
import { TxRowNotesTarget } from "@/components/TxRowNotesTarget";
import { Checkbox } from "@/components/ui/checkbox";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";

export type TxRowLayout = "stacked" | "compact";

export type TransactionRowTx = {
  id: number;
  title: string;
  amount: number;
  account: string;
  notes: string;
  category_id: number | null;
  category_name?: string | null;
  category_icon?: string | null;
  pending?: number | boolean;
  parent_id?: number | null;
  tags?: TagOption[];
  recurring?: boolean;
  recurring_name?: string | null;
  possible_duplicate?: boolean;
  duplicate_confirmed?: boolean;
};

export type TransactionRowSuggestHint = {
  category_id: number;
  category_name: string;
  category_icon: string;
  source: CategorySuggestSource;
};

const NOTE_PREVIEW_MAX = 48;

function notePreview(notes?: string | null, max = NOTE_PREVIEW_MAX) {
  const text = String(notes || "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
}

function PossibleDuplicateHint({ confirmed }: { confirmed?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 max-w-[12rem] items-center gap-1 truncate rounded-full border px-2 text-[0.625rem] leading-none font-semibold uppercase tracking-[0.04em] shadow-[0_1px_8px_rgba(16,24,40,0.08)] backdrop-blur-sm",
        confirmed
          ? "border-amber-500/45 bg-amber-500/15 text-amber-800 dark:text-amber-200"
          : "border-dashed border-border bg-card/95 text-muted-foreground",
      )}
      title={confirmed ? "AI confirmed duplicate" : "Possible duplicate"}
      aria-label={confirmed ? "AI confirmed duplicate" : "Possible duplicate"}
    >
      <Sparkles className="size-3 shrink-0 opacity-90" aria-hidden />
      <span className="truncate">{confirmed ? "Duplicate" : "Possible duplicate"}</span>
    </span>
  );
}

export function TransactionRow({
  tx,
  layout = "stacked",
  active = false,
  depth = 0,
  splitParent = false,
  splitExpanded = false,
  onToggleSplitExpand,
  when,
  showWhen = false,
  showCheckbox = false,
  checked = false,
  onCheckedChange,
  forcePendingBadge = false,
  accounts = [],
  categories,
  tags,
  suggestHint,
  suggestLoading = false,
  onAcceptSuggest,
  onInspectSuggest,
  onSelect,
  onSaveNotes,
  onTagsChange,
  onTagCreated,
  onCategoryPick,
  onCategoryCreated,
  onSplit,
  onAccountClick,
  className,
  style,
}: {
  tx: TransactionRowTx;
  layout?: TxRowLayout;
  active?: boolean;
  depth?: 0 | 1;
  splitParent?: boolean;
  splitExpanded?: boolean;
  onToggleSplitExpand?: () => void;
  when?: string;
  showWhen?: boolean;
  showCheckbox?: boolean;
  checked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  /** Always show Pending badge (pending section rows). */
  forcePendingBadge?: boolean;
  accounts?: AccountOption[];
  categories: CategoryOption[];
  tags: TagOption[];
  suggestHint?: TransactionRowSuggestHint | null;
  suggestLoading?: boolean;
  onAcceptSuggest?: () => void;
  onInspectSuggest?: () => void;
  onSelect: () => void;
  onSaveNotes: (notes: string) => void | Promise<void>;
  onTagsChange: (next: TagOption[]) => void | Promise<void>;
  onTagCreated?: (tag: TagOption) => void;
  onCategoryPick: (cat: CategoryOption | null) => void | Promise<void>;
  onCategoryCreated?: (cat: CategoryOption) => void;
  onSplit?: () => void;
  onAccountClick?: (accountName: string) => void;
  className?: string;
  style?: CSSProperties;
}) {
  const pending = forcePendingBadge || isPendingTx(tx);
  const isSplitChild =
    depth === 1 || (tx.parent_id != null && Number(tx.parent_id) > 0);
  /** Parent not in this list: no indent; show a hint instead. */
  const orphanSplit =
    depth !== 1 && tx.parent_id != null && Number(tx.parent_id) > 0;
  const note = notePreview(tx.notes);
  const acct = accounts.find((a) => a.name === tx.account);
  const titleMuted = pending;
  const splitHint = orphanSplit ? (
    <span className="text-[0.6875rem] font-normal italic text-muted-foreground">
      Part of a split
    </span>
  ) : null;

  const accountPill = (() => {
    const pill = <AccountPill name={tx.account} color={acct?.color} />;
    if (!onAccountClick) {
      return (
        <span
          data-tx-notes-guard
          className="inline-flex shrink-0"
          onClick={(e) => e.stopPropagation()}
        >
          {pill}
        </span>
      );
    }
    const label = tx.account?.trim() || "No account";
    return (
      <button
        type="button"
        data-tx-notes-guard
        className="inline-flex shrink-0 items-center rounded-full outline-none transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring/50"
        title={`Filter by ${label}`}
        aria-label={`Filter by ${label}`}
        onClick={(e) => {
          e.stopPropagation();
          onAccountClick(tx.account || "");
        }}
      >
        {pill}
      </button>
    );
  })();

  /** Side-panel lists pass `when` without `showWhen` so the date sits with the account. */
  const inlineWhen =
    !showWhen && when ? (
      <span className="shrink-0 text-[0.6875rem] tabular-nums text-muted-foreground">
        {when}
      </span>
    ) : null;

  const titleBlock =
    layout === "compact" ? (
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <span
          className={cn(
            "inline-flex min-w-0 items-center gap-1.5 text-[0.8125rem] font-medium",
            titleMuted ? "italic text-muted-foreground" : "text-foreground",
          )}
        >
          {tx.recurring ? <RecurringMark name={tx.recurring_name} /> : null}
          <span className="min-w-0 truncate">
            {tx.title}
            {note ? (
              <span className="font-normal text-muted-foreground">{` : ${note}`}</span>
            ) : null}
          </span>
        </span>
        {splitHint}
        {inlineWhen}
        {accountPill}
      </span>
    ) : (
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "flex min-w-0 items-center gap-1.5 text-[0.8125rem] font-medium",
            titleMuted ? "italic text-muted-foreground" : "text-foreground",
          )}
        >
          {tx.recurring ? <RecurringMark name={tx.recurring_name} /> : null}
          <span className="min-w-0 truncate">
            {tx.title}
            {note ? (
              <span className="font-normal text-muted-foreground">{` : ${note}`}</span>
            ) : null}
          </span>
        </span>
        <span className="mt-1 inline-flex min-w-0 flex-wrap items-center gap-1.5">
          {splitHint}
          {inlineWhen}
          {accountPill}
        </span>
      </span>
    );

  const categoryControls = splitParent ? (
    <span className="text-[0.6875rem] text-muted-foreground">-</span>
  ) : (
    <span
      data-tx-notes-guard
      className="inline-flex shrink-0 items-center gap-1.5 self-center"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {suggestHint ? (
        <CategorySuggestHint
          variant="chip"
          name={suggestHint.category_name}
          icon={suggestHint.category_icon}
          source={suggestHint.source}
          onAccept={() => onAcceptSuggest?.()}
          onInspect={onInspectSuggest}
        />
      ) : suggestLoading ? (
        <CategorySuggestLoadingChip />
      ) : null}
      <CategoryPicker
        categories={categories}
        categoryId={tx.category_id}
        categoryName={tx.category_name}
        categoryIcon={tx.category_icon}
        suggestFor={{ id: tx.id }}
        onPick={(cat) => void onCategoryPick(cat)}
        onCreated={onCategoryCreated}
      />
    </span>
  );

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}
      className={cn(
        "finn-table-row copilot-row group relative flex w-full cursor-pointer items-center gap-2.5 overflow-hidden border-b border-table-divider text-left transition-colors",
        showCheckbox || showWhen || onToggleSplitExpand != null ? "pr-10" : "pr-3",
        depth === 1 ? "pl-8" : "pl-3",
        active && "copilot-row-active",
        className,
      )}
      style={style}
    >
      {tx.possible_duplicate ? (
        <span className="pointer-events-none absolute inset-y-0 left-1/2 z-[1] flex -translate-x-1/2 items-center">
          <PossibleDuplicateHint confirmed={!!tx.duplicate_confirmed} />
        </span>
      ) : null}

      <TxRowNotesTarget notes={tx.notes || ""} onSave={onSaveNotes} />

      {showCheckbox ? (
        <span
          className="shrink-0"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <Checkbox
            className="size-[18px] rounded-[5px] [&_svg]:size-3.5"
            checked={checked}
            onCheckedChange={(v) => onCheckedChange?.(v === true)}
            aria-label={`Select ${tx.title}`}
          />
        </span>
      ) : null}

      {onToggleSplitExpand != null ? (
        splitParent ? (
          <button
            type="button"
            className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label={splitExpanded ? "Collapse split" : "Expand split"}
            onClick={(e) => {
              e.stopPropagation();
              onToggleSplitExpand();
            }}
          >
            <ChevronDown
              className={cn(
                "size-3.5 transition-transform",
                !splitExpanded && "-rotate-90",
              )}
            />
          </button>
        ) : (
          <span className="size-5 shrink-0" aria-hidden />
        )
      ) : null}

      {showWhen ? (
        <span className="w-[3.75rem] shrink-0 self-center whitespace-nowrap text-left text-[0.6875rem] tabular-nums text-muted-foreground">
          {when || ""}
        </span>
      ) : null}

      {titleBlock}

      {!isSplitChild && onSplit ? (
        <button
          type="button"
          data-tx-notes-guard
          className="inline-flex size-7 shrink-0 items-center justify-center self-center rounded-md border border-border bg-background text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          aria-label={splitParent ? "Edit split" : "Split transaction"}
          title={splitParent ? "Edit split" : "Split transaction"}
          onClick={(e) => {
            e.stopPropagation();
            onSplit();
          }}
        >
          <SquareSplitHorizontal className="size-3.5" aria-hidden />
        </button>
      ) : null}

      {forcePendingBadge ? (
        <span className="inline-flex shrink-0 items-center gap-1 self-center">
          {splitParent ? (
            <span className="inline-flex h-5 items-center rounded-full bg-primary/10 px-2 text-[0.625rem] font-semibold uppercase tracking-[0.04em] text-primary">
              Split
            </span>
          ) : null}
          <span className="inline-flex h-5 items-center rounded-full bg-amber-500/15 px-2 text-[0.625rem] font-semibold uppercase tracking-[0.04em] text-amber-700 dark:text-amber-300">
            Pending
          </span>
        </span>
      ) : splitParent ? (
        <span className="inline-flex h-5 shrink-0 items-center self-center rounded-full bg-primary/10 px-2 text-[0.625rem] font-semibold uppercase tracking-[0.04em] text-primary">
          Split
        </span>
      ) : pending ? (
        <span className="inline-flex h-5 shrink-0 items-center self-center rounded-full bg-amber-500/15 px-2 text-[0.625rem] font-semibold uppercase tracking-[0.04em] text-amber-700 dark:text-amber-300">
          Pending
        </span>
      ) : null}

      {!splitParent ? (
        <span
          data-tx-notes-guard
          className="inline-flex shrink-0 items-center self-center"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <TagChips
            tags={tx.tags || []}
            allTags={tags}
            onChange={(next) => void onTagsChange(next)}
            onCreated={onTagCreated}
          />
        </span>
      ) : null}

      {categoryControls}

      <span
        className={cn(
          "mono w-[4.75rem] shrink-0 self-center text-right text-[0.8125rem] font-medium tabular-nums",
          titleMuted
            ? "italic text-muted-foreground"
            : tx.amount > 0
              ? "text-good"
              : "text-foreground",
        )}
      >
        {money(Math.abs(tx.amount))}
      </span>
    </div>
  );
}

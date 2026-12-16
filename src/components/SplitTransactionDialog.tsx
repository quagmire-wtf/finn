"use client";

import { useMemo, useRef } from "react";
import { X } from "lucide-react";
import { CategoryPicker, type CategoryOption } from "@/components/CategoryPicker";
import { TagPicker, type TagOption } from "@/components/TagPicker";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";

export type SplitLegDraft = {
  key: string;
  /** Existing child transaction id when editing a split. */
  sourceTxId?: number;
  title: string;
  amount: string;
  category_id: string;
  notes: string;
  tag_ids: number[];
};

export function emptySplitLegs(seedTitle: string, total: number): SplitLegDraft[] {
  const half = Math.round((total / 2) * 100) / 100;
  const rest = Math.round((total - half) * 100) / 100;
  return [
    {
      key: `leg_${Math.random().toString(36).slice(2, 8)}`,
      title: seedTitle,
      amount: String(half),
      category_id: "",
      notes: "",
      tag_ids: [],
    },
    {
      key: `leg_${Math.random().toString(36).slice(2, 8)}`,
      title: seedTitle,
      amount: String(rest),
      category_id: "",
      notes: "",
      tag_ids: [],
    },
  ];
}

export function legsFromChildren(
  children: {
    id: number;
    title: string;
    amount: number;
    category_id: number | null;
    notes?: string | null;
    tags?: { id: number }[];
  }[],
): SplitLegDraft[] {
  return children.map((ch) => ({
    key: `leg_${ch.id}`,
    sourceTxId: ch.id,
    title: ch.title,
    amount: String(ch.amount),
    category_id: ch.category_id != null ? String(ch.category_id) : "",
    notes: ch.notes || "",
    tag_ids: (ch.tags || []).map((t) => t.id),
  }));
}

export function SplitTransactionDialog({
  open,
  onOpenChange,
  mode = "create",
  parentTxId,
  parentTitle,
  parentAmount,
  parentDate,
  parentAccount,
  legs,
  onLegsChange,
  categories,
  tags,
  onCategoryCreated,
  onTagCreated,
  busy = false,
  error = "",
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode?: "create" | "edit";
  parentTxId?: number | null;
  parentTitle: string;
  parentAmount: number;
  parentDate?: string;
  parentAccount?: string;
  legs: SplitLegDraft[];
  onLegsChange: (next: SplitLegDraft[]) => void;
  categories: CategoryOption[];
  tags: TagOption[];
  onCategoryCreated?: (cat: CategoryOption) => void;
  onTagCreated?: (tag: TagOption) => void;
  busy?: boolean;
  error?: string;
  onSave: () => void | Promise<void>;
}) {
  const firstAmountRef = useRef<HTMLInputElement>(null);
  const sum = useMemo(
    () => legs.reduce((s, leg) => s + (Number(leg.amount) || 0), 0),
    [legs],
  );
  const remainder = Math.round((parentAmount - sum) * 100) / 100;
  // Positive tabIndexes: all amounts → all categories → all notes, then DOM order.
  const tabAmount = 1;
  const tabCategory = 1 + legs.length;
  const tabNotes = 1 + legs.length * 2;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
      }}
    >
      <DialogContent
        className="max-w-[calc(100%-2rem)] shadow-[0_20px_60px_rgba(16,24,40,0.18)] sm:max-w-5xl"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          const el = firstAmountRef.current;
          if (!el) return;
          el.focus();
          el.select();
        }}
        // Keep portaled category/tag pickers interactive while this modal is open.
        onPointerDownOutside={(e) => {
          if (
            e.target instanceof Element &&
            e.target.closest("[data-finn-picker-menu]")
          ) {
            e.preventDefault();
          }
        }}
        onFocusOutside={(e) => {
          if (
            e.target instanceof Element &&
            e.target.closest("[data-finn-picker-menu]")
          ) {
            e.preventDefault();
          }
        }}
        onInteractOutside={(e) => {
          if (
            e.target instanceof Element &&
            e.target.closest("[data-finn-picker-menu]")
          ) {
            e.preventDefault();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{mode === "edit" ? "Edit split" : "Split transaction"}</DialogTitle>
        </DialogHeader>
        <p className="text-xs text-muted-foreground">
          Legs must sum to{" "}
          <span className="mono font-medium text-foreground">{money(parentAmount)}</span>.
          Remainder{" "}
          <span
            className={cn(
              "mono font-medium",
              Math.abs(remainder) < 0.005 ? "text-good" : "text-bad",
            )}
          >
            {money(remainder)}
          </span>
          .
        </p>
        <div className="max-h-[min(60vh,28rem)] space-y-2 overflow-y-auto pr-1">
          <div className="hidden items-center gap-2 px-1 text-[0.625rem] font-semibold tracking-wide text-muted-foreground uppercase sm:flex">
            <span className="w-6 shrink-0" />
            <span className="min-w-0 flex-[1.4]">Title</span>
            <span className="w-[6.5rem] shrink-0">Amount</span>
            <span className="w-44 shrink-0">Category</span>
            <span className="min-w-0 flex-1">Notes</span>
            <span className="min-w-[7rem] flex-1">Tags</span>
            <span className="w-8 shrink-0" />
          </div>
          {legs.map((leg, idx) => (
            <div
              key={leg.key}
              className="flex flex-col gap-2 rounded-xl border border-border bg-card p-2 sm:flex-row sm:items-center"
            >
              <span className="w-6 shrink-0 text-center text-[0.6875rem] font-semibold text-muted-foreground">
                {idx + 1}
              </span>
              <Input
                className="h-9 min-w-0 flex-[1.4]"
                placeholder="Title"
                aria-label={`Leg ${idx + 1} title`}
                value={leg.title}
                onChange={(e) =>
                  onLegsChange(
                    legs.map((x) =>
                      x.key === leg.key ? { ...x, title: e.target.value } : x,
                    ),
                  )
                }
              />
              <Input
                ref={idx === 0 ? firstAmountRef : undefined}
                type="number"
                step="0.01"
                tabIndex={tabAmount + idx}
                className="mono h-9 w-full shrink-0 sm:w-[6.5rem]"
                placeholder="Amount"
                aria-label={`Leg ${idx + 1} amount`}
                value={leg.amount}
                onChange={(e) =>
                  onLegsChange(
                    legs.map((x) =>
                      x.key === leg.key ? { ...x, amount: e.target.value } : x,
                    ),
                  )
                }
              />
              <CategoryPicker
                className="w-full shrink-0 sm:w-44"
                trigger="field"
                tabIndex={tabCategory + idx}
                categories={categories}
                categoryId={leg.category_id ? Number(leg.category_id) : null}
                categoryName={
                  categories.find((c) => String(c.id) === leg.category_id)?.name || null
                }
                categoryIcon={
                  categories.find((c) => String(c.id) === leg.category_id)?.icon || null
                }
                suggestFor={(() => {
                  if (leg.sourceTxId != null) return { id: leg.sourceTxId };
                  const title = leg.title.trim() || parentTitle;
                  const notes = leg.notes.trim();
                  // Same title/notes as the parent bank row → reuse its id for cache/history.
                  if (
                    parentTxId != null &&
                    !notes &&
                    title === parentTitle.trim()
                  ) {
                    return { id: parentTxId };
                  }
                  return {
                    draft: {
                      date: parentDate,
                      title,
                      amount: Number(leg.amount) || parentAmount,
                      account: parentAccount || "",
                      notes: leg.notes,
                    },
                  };
                })()}
                onPick={(cat) =>
                  onLegsChange(
                    legs.map((x) =>
                      x.key === leg.key
                        ? { ...x, category_id: cat ? String(cat.id) : "" }
                        : x,
                    ),
                  )
                }
                onCreated={onCategoryCreated}
              />
              <Input
                tabIndex={tabNotes + idx}
                className="h-9 min-w-0 flex-1"
                placeholder="Notes"
                aria-label={`Leg ${idx + 1} notes`}
                value={leg.notes}
                onChange={(e) =>
                  onLegsChange(
                    legs.map((x) =>
                      x.key === leg.key ? { ...x, notes: e.target.value } : x,
                    ),
                  )
                }
              />
              <div className="min-w-0 flex-1 sm:min-w-[7rem]">
                <TagPicker
                  tags={tags}
                  selected={tags.filter((t) => leg.tag_ids.includes(t.id))}
                  onChange={(next) =>
                    onLegsChange(
                      legs.map((x) =>
                        x.key === leg.key
                          ? { ...x, tag_ids: next.map((t) => t.id) }
                          : x,
                      ),
                    )
                  }
                  onCreated={onTagCreated}
                />
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-8 shrink-0 text-muted-foreground hover:text-bad disabled:opacity-30"
                disabled={legs.length <= 2}
                aria-label={`Remove leg ${idx + 1}`}
                onClick={() => onLegsChange(legs.filter((x) => x.key !== leg.key))}
              >
                <X className="size-4" />
              </Button>
            </div>
          ))}
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="justify-self-start"
          onClick={() =>
            onLegsChange([
              ...legs,
              {
                key: `leg_${Math.random().toString(36).slice(2, 8)}`,
                title: parentTitle || "Split",
                amount: remainder !== 0 ? String(remainder) : "",
                category_id: "",
                notes: "",
                tag_ids: [],
              },
            ])
          }
        >
          Add leg
        </Button>
        {error ? <p className="text-sm text-bad">{error}</p> : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" disabled={busy} onClick={() => void onSave()}>
            {busy ? "Saving…" : "Apply split"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

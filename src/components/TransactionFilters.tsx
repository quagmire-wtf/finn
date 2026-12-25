"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { DismissableLayerBranch } from "@radix-ui/react-dismissable-layer";
import { FocusScope, useFocusScopeBranch } from "@radix-ui/react-focus-scope";
import {
  ArrowLeft,
  Calendar,
  Filter,
  Hash,
  ListFilter,
  RefreshCw,
  Repeat,
  Sparkles,
  StickyNote,
  Tags,
  Wallet,
  ArrowDownUp,
  CircleDollarSign,
  EyeOff,
  X,
  ChevronDown,
  ChevronRight,
  Check,
} from "lucide-react";
import { DateRangeCalendarPanel, PERIOD_CONTROL_H } from "@/components/PeriodPickers";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  ACCOUNT_TYPES,
  ACCOUNT_TYPE_LABELS,
  isManualAccount,
  type AccountType,
} from "@/lib/account-types";
import { todayIso } from "@/lib/format";
import { useAutofocus } from "@/lib/use-autofocus";
import {
  FILTER_PANEL_CALENDAR_WIDTH_MIN,
  FILTER_PANEL_HEIGHT_MAX,
  FILTER_PANEL_HEIGHT_MIN,
  FILTER_PANEL_WIDTH_MAX,
  FILTER_PANEL_WIDTH_MIN,
  readFilterPanelSize,
  writeFilterPanelSize,
  type TxFilterPanelSize,
} from "@/lib/tx-filter-panel-prefs";
import { useEscapeToClose } from "@/lib/use-escape-to-close";
import { cn } from "@/lib/utils";

export type FilterKind =
  | "account"
  | "category"
  | "tag"
  | "date"
  | "type"
  | "direction"
  | "notes"
  | "amount"
  | "recurring"
  | "duplicate"
  | "source"
  | "excluded";

export type TxFilter = {
  id: string;
  kind: FilterKind;
  /** Multi-select values (account names, category ids, tag ids, type keys, recurring yes/no, duplicate statuses). */
  values: string[];
  dateFrom?: string;
  dateTo?: string;
  amountOp?: "gt" | "lt" | "between";
  amountMin?: string;
  amountMax?: string;
};

export type SortKey = "date_desc" | "date_asc" | "amount_desc" | "amount_asc";

type Cat = { id: number; name: string; icon: string; kind: string; excluded?: boolean };
type Account = { id: number; name: string; account_type?: string; color?: string | null };
type TagOpt = { id: number; name: string; color: string };

const KIND_META: Record<
  FilterKind,
  { label: string; icon: typeof Wallet }
> = {
  account: { label: "Account", icon: Wallet },
  category: { label: "Category", icon: Tags },
  tag: { label: "Tag", icon: Hash },
  date: { label: "Date", icon: Calendar },
  type: { label: "Type", icon: ListFilter },
  direction: { label: "Credit / Debit", icon: ArrowDownUp },
  notes: { label: "Note", icon: StickyNote },
  amount: { label: "Amount", icon: CircleDollarSign },
  recurring: { label: "Recurring", icon: Repeat },
  duplicate: { label: "Duplicate", icon: Sparkles },
  source: { label: "Sync", icon: RefreshCw },
  excluded: { label: "Excluded", icon: EyeOff },
};
const FILTER_MENU_KINDS: FilterKind[] = [
  "account",
  "category",
  "tag",
  "type",
  "direction",
  "notes",
  "amount",
  "recurring",
  "duplicate",
  "source",
  "excluded",
];

const TYPE_OPTIONS = [
  { value: "expense", label: "Expense" },
  { value: "income", label: "Income" },
  { value: "transfer", label: "Transfer" },
];

const DIRECTION_OPTIONS = [
  { value: "credit", label: "Credit" },
  { value: "debit", label: "Debit" },
];

const NOTES_OPTIONS = [
  { value: "with", label: "Notes" },
  { value: "without", label: "Without Notes" },
];

const RECURRING_OPTIONS = [
  { value: "yes", label: "Is recurring" },
  { value: "no", label: "Not recurring" },
];

const DUPLICATE_OPTIONS = [
  { value: "pending", label: "Possible duplicate" },
  { value: "confirmed", label: "AI confirmed" },
  { value: "none", label: "Not flagged" },
];

const SOURCE_OPTIONS = [
  { value: "plaid", label: "Plaid" },
  { value: "simplefin", label: "SimpleFIN" },
  { value: "copilot", label: "Copilot" },
];

const SOURCE_VALUES = new Set(SOURCE_OPTIONS.map((o) => o.value));

const EXCLUDED_OPTIONS = [
  { value: "hide", label: "Hide excluded" },
  { value: "only", label: "Only excluded" },
];

const DATE_PRESETS = [
  { id: "this_month", label: "This month" },
  { id: "last_month", label: "Last month" },
  { id: "last_30", label: "Last 30 days" },
  { id: "last_90", label: "Last 90 days" },
  { id: "this_year", label: "This year" },
  { id: "custom", label: "Custom range" },
] as const;

function uid() {
  return `f_${Math.random().toString(36).slice(2, 9)}`;
}

function monthBounds(offset = 0) {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() + offset);
  const y = d.getFullYear();
  const m = d.getMonth();
  const from = `${y}-${String(m + 1).padStart(2, "0")}-01`;
  const last = new Date(y, m + 1, 0).getDate();
  const to = `${y}-${String(m + 1).padStart(2, "0")}-${String(last).padStart(2, "0")}`;
  return { from, to };
}

function daysAgo(n: number) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return todayIso(d);
}

function applyPreset(id: string): { dateFrom: string; dateTo: string; values: string[] } {
  if (id === "this_month") {
    const b = monthBounds(0);
    return { dateFrom: b.from, dateTo: b.to, values: [id] };
  }
  if (id === "last_month") {
    const b = monthBounds(-1);
    return { dateFrom: b.from, dateTo: b.to, values: [id] };
  }
  if (id === "last_30") {
    return { dateFrom: daysAgo(30), dateTo: todayIso(), values: [id] };
  }
  if (id === "last_90") {
    return { dateFrom: daysAgo(90), dateTo: todayIso(), values: [id] };
  }
  if (id === "this_year") {
    const y = new Date().getFullYear();
    return { dateFrom: `${y}-01-01`, dateTo: todayIso(), values: [id] };
  }
  return { dateFrom: "", dateTo: "", values: ["custom"] };
}

function chipLabel(f: TxFilter, cats: Cat[], accounts: Account[], tags: TagOpt[]): string {
  const meta = KIND_META[f.kind];
  if (f.kind === "account") {
    if (!f.values.length) return meta.label;
    if (f.values.includes("__none__") && f.values.length === 1) return "No account";
    const names = f.values
      .filter((v) => v !== "__none__")
      .map((v) => accounts.find((a) => a.name === v)?.name || v);
    if (f.values.includes("__none__")) names.push("No account");
    if (names.length === 1) return names[0];
    if (names.length > 1) return `${names.length} accounts`;
    return meta.label;
  }
  if (f.kind === "category") {
    if (f.values.includes("__none__") && f.values.length === 1) return "Uncategorized";
    const names = f.values
      .filter((v) => v !== "__none__")
      .map((v) => cats.find((c) => String(c.id) === v)?.name || v);
    if (f.values.includes("__none__")) names.push("Uncategorized");
    if (names.length === 1) return names[0];
    if (names.length > 1) return `${names.length} categories`;
    return meta.label;
  }
  if (f.kind === "tag") {
    const names = f.values.map((v) => tags.find((t) => String(t.id) === v)?.name || v);
    if (names.length === 1) return names[0];
    if (names.length > 1) return `${names.length} tags`;
    return meta.label;
  }
  if (f.kind === "date") {
    if (f.values[0] && f.values[0] !== "custom") {
      return DATE_PRESETS.find((p) => p.id === f.values[0])?.label || "Date";
    }
    if (f.dateFrom && f.dateTo) return `${f.dateFrom} → ${f.dateTo}`;
    if (f.dateFrom) return `From ${f.dateFrom}`;
    if (f.dateTo) return `Until ${f.dateTo}`;
    return "Date";
  }
  if (f.kind === "type") {
    const labels = f.values.map((v) => TYPE_OPTIONS.find((t) => t.value === v)?.label || v);
    return labels.join(", ") || "Type";
  }
  if (f.kind === "direction") {
    const labels = f.values.map(
      (v) => DIRECTION_OPTIONS.find((t) => t.value === v)?.label || v,
    );
    return labels.join(", ") || "Credit / Debit";
  }
  if (f.kind === "notes") {
    const labels = f.values.map(
      (v) => NOTES_OPTIONS.find((t) => t.value === v)?.label || v,
    );
    return labels.join(", ") || "Note";
  }
  if (f.kind === "amount") {
    const op = f.amountOp || "gt";
    if (op === "between") return `${f.amountMin || "0"} – ${f.amountMax || "…"}`;
    if (op === "lt") return `< ${f.amountMin || "…"}`;
    return `> ${f.amountMin || "…"}`;
  }
  if (f.kind === "recurring") {
    const labels = f.values.map(
      (v) => RECURRING_OPTIONS.find((t) => t.value === v)?.label || v,
    );
    return labels.join(", ") || "Recurring";
  }
  if (f.kind === "duplicate") {
    const labels = f.values
      .map((v) => DUPLICATE_OPTIONS.find((o) => o.value === v)?.label || v)
      .filter(Boolean);
    if (labels.length === 1) return labels[0]!;
    if (labels.length > 1) return `${labels.length} duplicate statuses`;
    return meta.label;
  }
  if (f.kind === "source") {
    const labels = f.values
      .map((v) => SOURCE_OPTIONS.find((o) => o.value === v)?.label || v)
      .filter(Boolean);
    if (labels.length === SOURCE_OPTIONS.length) return "All sync sources";
    if (labels.length === 1) return labels[0]!;
    if (labels.length > 1) return labels.join(", ");
    return meta.label;
  }
  if (f.kind === "excluded") {
    const labels = f.values
      .map((v) => EXCLUDED_OPTIONS.find((o) => o.value === v)?.label || v)
      .filter(Boolean);
    if (labels.length === 1) return labels[0]!;
    if (labels.length > 1) return "Excluded";
    return meta.label;
  }
  return meta.label;
}

function draftComplete(d: TxFilter): boolean {
  if (
    d.kind === "account" ||
    d.kind === "category" ||
    d.kind === "tag" ||
    d.kind === "type" ||
    d.kind === "direction" ||
    d.kind === "notes" ||
    d.kind === "duplicate" ||
    d.kind === "source" ||
    d.kind === "excluded"
  ) {
    return d.values.length > 0;
  }
  if (d.kind === "date") {
    return !!(d.dateFrom || d.dateTo);
  }
  if (d.kind === "amount") {
    if (d.amountOp === "between") return !!(d.amountMin && d.amountMax);
    return !!d.amountMin;
  }
  if (d.kind === "recurring") return d.values.length > 0;
  return false;
}

function accountTypeOf(a: Account): AccountType {
  if (isManualAccount(a)) return "manual";
  const t = a.account_type;
  if (t && (ACCOUNT_TYPES as readonly string[]).includes(t)) return t as AccountType;
  return "other";
}

const filterPanelShell =
  "group/filter-panel relative flex flex-col overflow-hidden rounded-xl border border-border bg-popover text-xs shadow-lg";
const filterPanelHeader =
  "flex h-10 shrink-0 items-center gap-1 border-b border-border px-2";
const filterPanelSection =
  "px-3 py-1.5 text-[0.625rem] font-semibold tracking-wider text-muted-foreground";
const filterPanelRow =
  "flex w-full items-center gap-2 px-3 py-2 text-left text-xs hover:bg-muted";
const filterPanelOption =
  "flex cursor-pointer items-center gap-2 px-3 py-2 text-xs hover:bg-muted";
const filterPanelBackBtn =
  "flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground";
const filterPanelFooter =
  "flex h-11 shrink-0 items-center justify-end gap-2 border-t border-border px-2";

type ResizeEdge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

/** Keep popovers inside the viewport; prefer aligning under the trigger. */
function useAnchoredPanel(
  open: boolean,
  anchor: HTMLElement | null,
  size: TxFilterPanelSize,
  minWidth = FILTER_PANEL_WIDTH_MIN,
) {
  const [style, setStyle] = useState<CSSProperties>({
    position: "fixed",
    top: 0,
    left: 0,
    visibility: "hidden",
  });

  useEffect(() => {
    if (!open || !anchor) {
      setStyle((s) => ({ ...s, visibility: "hidden" }));
      return;
    }

    const place = () => {
      const r = anchor.getBoundingClientRect();
      const pad = 8;
      const maxW = Math.max(minWidth, window.innerWidth - pad * 2);
      const maxH = Math.max(FILTER_PANEL_HEIGHT_MIN, window.innerHeight - pad * 2);
      const w = Math.min(Math.max(size.width, minWidth), Math.min(FILTER_PANEL_WIDTH_MAX, maxW));
      const preferredH = Math.min(
        Math.max(size.height, FILTER_PANEL_HEIGHT_MIN),
        FILTER_PANEL_HEIGHT_MAX,
      );

      // Prefer right-align under trigger (toolbar sits on the right).
      let left = r.right - w;
      if (left < pad) left = pad;
      if (left + w > window.innerWidth - pad) left = Math.max(pad, window.innerWidth - pad - w);

      const spaceBelow = window.innerHeight - r.bottom - pad;
      const spaceAbove = r.top - pad;
      const openUp = spaceBelow < 240 && spaceAbove > spaceBelow;
      let top: number;
      let height: number;

      if (openUp) {
        height = Math.min(preferredH, Math.max(FILTER_PANEL_HEIGHT_MIN, spaceAbove - 6), maxH);
        top = Math.max(pad, r.top - height - 6);
      } else {
        top = r.bottom + 6;
        height = Math.min(preferredH, Math.max(FILTER_PANEL_HEIGHT_MIN, spaceBelow - 6), maxH);
        if (top + height > window.innerHeight - pad) {
          height = Math.max(FILTER_PANEL_HEIGHT_MIN, window.innerHeight - pad - top);
        }
      }

      setStyle({
        position: "fixed",
        top,
        left,
        width: w,
        height,
        zIndex: 200,
        visibility: "visible",
      });
    };

    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, anchor, size.width, size.height, minWidth]);

  return style;
}

function FilterPanelResizeHandles({
  size,
  minWidth = FILTER_PANEL_WIDTH_MIN,
  onSizeChange,
}: {
  size: TxFilterPanelSize;
  minWidth?: number;
  onSizeChange: (next: TxFilterPanelSize) => void;
}) {
  const dragRef = useRef<{
    edge: ResizeEdge;
    startX: number;
    startY: number;
    startW: number;
    startH: number;
  } | null>(null);

  const resizeCursor = (edge: ResizeEdge) => {
    if (edge === "n" || edge === "s") return "row-resize";
    if (edge === "e" || edge === "w") return "col-resize";
    if (edge === "ne" || edge === "sw") return "nesw-resize";
    return "nwse-resize";
  };

  const onPointerDown = (edge: ResizeEdge) => (e: ReactPointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragRef.current = {
      edge,
      startX: e.clientX,
      startY: e.clientY,
      startW: size.width,
      startH: size.height,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    document.body.style.setProperty("--finn-resize-cursor", resizeCursor(edge));
    document.body.classList.add("finn-filter-resizing");
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    let width = drag.startW;
    let height = drag.startH;
    if (drag.edge.includes("e")) width = drag.startW + dx;
    if (drag.edge.includes("w")) width = drag.startW - dx;
    if (drag.edge.includes("s")) height = drag.startH + dy;
    if (drag.edge.includes("n")) height = drag.startH - dy;
    onSizeChange({
      width: Math.min(FILTER_PANEL_WIDTH_MAX, Math.max(minWidth, Math.round(width))),
      height: Math.min(
        FILTER_PANEL_HEIGHT_MAX,
        Math.max(FILTER_PANEL_HEIGHT_MIN, Math.round(height)),
      ),
    });
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    document.body.classList.remove("finn-filter-resizing");
    document.body.style.removeProperty("--finn-resize-cursor");
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  const edgeBtn = (edge: ResizeEdge, className: string, title: string) => (
    <button
      key={edge}
      type="button"
      tabIndex={-1}
      aria-label={title}
      title={title}
      className={cn(
        "absolute z-20 touch-none border-0 bg-transparent p-0",
        "opacity-0 transition-opacity group-hover/filter-panel:opacity-70 hover:!opacity-100 focus-visible:!opacity-100",
        className,
      )}
      onPointerDown={onPointerDown(edge)}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    />
  );

  return (
    <>
      {edgeBtn("n", "top-0 right-3 left-3 h-1.5 cursor-row-resize", "Drag to resize height")}
      {edgeBtn("s", "right-3 bottom-0 left-3 h-1.5 cursor-row-resize", "Drag to resize height")}
      {edgeBtn("e", "top-3 right-0 bottom-3 w-1.5 cursor-col-resize", "Drag to resize width")}
      {edgeBtn("w", "top-3 bottom-3 left-0 w-1.5 cursor-col-resize", "Drag to resize width")}
      {edgeBtn("ne", "top-0 right-0 size-3 cursor-nesw-resize", "Drag to resize")}
      {edgeBtn("nw", "top-0 left-0 size-3 cursor-nwse-resize", "Drag to resize")}
      {edgeBtn("se", "right-0 bottom-0 size-3 cursor-nwse-resize", "Drag to resize")}
      {edgeBtn("sw", "bottom-0 left-0 size-3 cursor-nesw-resize", "Drag to resize")}
      <span
        aria-hidden
        className="pointer-events-none absolute bottom-1 left-1/2 h-1 w-8 -translate-x-1/2 rounded-full bg-border/80"
      />
    </>
  );
}

function ResizableFilterPanel({
  open,
  anchor,
  size,
  minWidth,
  onSizeChange,
  onDismiss,
  children,
}: {
  open: boolean;
  anchor: HTMLElement | null;
  size: TxFilterPanelSize;
  minWidth?: number;
  onSizeChange: (next: TxFilterPanelSize) => void;
  onDismiss?: () => void;
  children: ReactNode;
}) {
  const style = useAnchoredPanel(open, anchor, size, minWidth);
  const [menuNode, setMenuNode] = useState<HTMLElement | null>(null);
  useFocusScopeBranch(menuNode);
  const setMenuRefs = useCallback((node: HTMLElement | null) => {
    setMenuNode(node);
  }, []);

  if (!open || typeof document === "undefined") return null;
  // Portal to body so position:fixed is viewport-relative. DialogContent uses
  // translate centering, which otherwise makes fixed coords land mid-dialog.
  // pointer-events-auto + DismissableLayerBranch: modal dialogs set body to
  // pointer-events:none; branch keeps dialog from treating menu clicks as outside.
  return createPortal(
    <>
      {onDismiss ? (
        <button
          type="button"
          className="pointer-events-auto fixed inset-0 z-[199] cursor-default"
          aria-label="Close"
          onClick={onDismiss}
        />
      ) : null}
      <FocusScope
        asChild
        trapped={false}
        onMountAutoFocus={(event) => event.preventDefault()}
        onUnmountAutoFocus={(event) => event.preventDefault()}
      >
        <DismissableLayerBranch
          ref={setMenuRefs}
          data-finn-picker-menu=""
          className={cn(filterPanelShell, "pointer-events-auto")}
          style={style}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          {children}
          <FilterPanelResizeHandles size={size} minWidth={minWidth} onSizeChange={onSizeChange} />
        </DismissableLayerBranch>
      </FocusScope>
    </>,
    document.body,
  );
}

export function matchFilters(
  t: {
    account: string;
    category_id: number | null;
    category_name?: string | null;
    date: string;
    amount: number;
    title: string;
    notes?: string | null;
    category_kind?: string | null;
    tags?: { id: number }[];
    possible_duplicate?: boolean;
    duplicate_confirmed?: boolean;
    external_id?: string | null;
  },
  filters: TxFilter[],
  recurringTitles: Set<string>,
  cats: Cat[],
): boolean {
  const normalize = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9 ]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  for (const f of filters) {
    if (f.kind === "account") {
      const key = !String(t.account || "").trim() ? "__none__" : t.account;
      if (!f.values.includes(key)) return false;
    }
    if (f.kind === "category") {
      const id = t.category_id == null ? "__none__" : String(t.category_id);
      if (!f.values.includes(id)) return false;
    }
    if (f.kind === "tag") {
      const ids = new Set((t.tags || []).map((x) => String(x.id)));
      if (!f.values.some((v) => ids.has(v))) return false;
    }
    if (f.kind === "date") {
      if (f.dateFrom && t.date < f.dateFrom) return false;
      if (f.dateTo && t.date > f.dateTo) return false;
    }
    if (f.kind === "type") {
      const kind =
        cats.find((c) => c.id === t.category_id)?.kind ||
        (t.amount > 0 ? "income" : t.amount < 0 ? "expense" : "transfer");
      const inferred =
        kind === "income" || kind === "transfer" || kind === "expense"
          ? kind
          : t.amount >= 0
            ? "income"
            : "expense";
      if (!f.values.includes(inferred)) return false;
    }
    if (f.kind === "direction") {
      const dir = t.amount > 0 ? "credit" : t.amount < 0 ? "debit" : "";
      if (!dir || !f.values.includes(dir)) return false;
    }
    if (f.kind === "notes") {
      const hasNotes = String(t.notes || "").trim().length > 0;
      const hit =
        (f.values.includes("with") && hasNotes) ||
        (f.values.includes("without") && !hasNotes);
      if (!hit) return false;
    }
    if (f.kind === "amount") {
      const abs = Math.abs(t.amount);
      const min = Number(f.amountMin);
      const max = Number(f.amountMax);
      if (f.amountOp === "lt") {
        if (!(Number.isFinite(min) && abs < min)) return false;
      } else if (f.amountOp === "between") {
        if (!(Number.isFinite(min) && Number.isFinite(max) && abs >= min && abs <= max)) {
          return false;
        }
      } else {
        if (!(Number.isFinite(min) && abs > min)) return false;
      }
    }
    if (f.kind === "recurring") {
      const isRec = recurringTitles.has(normalize(t.title));
      const hit =
        (f.values.includes("yes") && isRec) ||
        (f.values.includes("no") && !isRec);
      if (!hit) return false;
    }
    if (f.kind === "duplicate") {
      const confirmed = !!t.duplicate_confirmed;
      const pending = !!t.possible_duplicate && !confirmed;
      const none = !t.possible_duplicate;
      const hit =
        (f.values.includes("pending") && pending) ||
        (f.values.includes("confirmed") && confirmed) ||
        (f.values.includes("none") && none);
      if (!hit) return false;
    }
    if (f.kind === "source") {
      const id = String(t.external_id || "").trim();
      const source = id.startsWith("sf:")
        ? "simplefin"
        : id.startsWith("plaid:")
          ? "plaid"
          : id.startsWith("copilot:")
            ? "copilot"
            : "";
      if (!source || !f.values.includes(source)) return false;
    }
    if (f.kind === "excluded") {
      const hide = f.values.includes("hide");
      const only = f.values.includes("only");
      const excluded = !!cats.find((c) => c.id === t.category_id)?.excluded;
      if (hide && !only && excluded) return false;
      if (only && !hide && !excluded) return false;
    }
  }
  return true;
}

function splitCsv(raw: string | null): string[] {
  return String(raw || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Stable serialization for comparing shareable list URLs (ignores param order). */
export function canonicalizeSearchParams(sp: URLSearchParams): string {
  const keys = [...new Set([...sp.keys()])].sort();
  const out = new URLSearchParams();
  for (const key of keys) {
    const values = sp.getAll(key).map((v) => v.trim()).filter(Boolean);
    if (values.length === 1) out.set(key, values[0]);
    else if (values.length > 1) {
      for (const v of values.slice().sort()) out.append(key, v);
    }
  }
  return out.toString();
}

/** Build query string for server-side transaction list filters. */
export function filtersToQueryParams(
  filters: TxFilter[],
  extras?: { q?: string; sort?: SortKey; limit?: number; offset?: number },
): URLSearchParams {
  const sp = new URLSearchParams();
  const sort = extras?.sort || "date_desc";
  if (sort === "date_asc") {
    sp.set("sort", "date");
    sp.set("dir", "asc");
  } else if (sort === "amount_desc") {
    sp.set("sort", "amount");
    sp.set("dir", "desc");
  } else if (sort === "amount_asc") {
    sp.set("sort", "amount");
    sp.set("dir", "asc");
  } else {
    sp.set("sort", "date");
    sp.set("dir", "desc");
  }
  if (extras?.q?.trim()) sp.set("q", extras.q.trim());
  if (extras?.limit != null) sp.set("limit", String(extras.limit));
  if (extras?.offset != null) sp.set("offset", String(extras.offset));

  const accounts: string[] = [];
  const categoryIds: string[] = [];
  const tagIds: string[] = [];
  const types: string[] = [];
  const directions: string[] = [];
  const notes: string[] = [];
  const recurrings: string[] = [];
  const duplicates: string[] = [];
  const sources: string[] = [];
  const excludedModes: string[] = [];

  for (const f of filters) {
    if (f.kind === "account") accounts.push(...f.values);
    if (f.kind === "category") categoryIds.push(...f.values);
    if (f.kind === "tag") tagIds.push(...f.values);
    if (f.kind === "type") types.push(...f.values);
    if (f.kind === "direction") directions.push(...f.values);
    if (f.kind === "notes") notes.push(...f.values);
    if (f.kind === "recurring") recurrings.push(...f.values);
    if (f.kind === "duplicate") duplicates.push(...f.values);
    if (f.kind === "source") sources.push(...f.values.filter((v) => SOURCE_VALUES.has(v)));
    if (f.kind === "excluded") {
      excludedModes.push(...f.values.filter((v) => v === "hide" || v === "only"));
    }
    if (f.kind === "date") {
      if (f.dateFrom) sp.set("date_from", f.dateFrom);
      if (f.dateTo) sp.set("date_to", f.dateTo);
    }
    if (f.kind === "amount") {
      if (f.amountOp) sp.set("amount_op", f.amountOp);
      if (f.amountMin) sp.set("amount_min", f.amountMin);
      if (f.amountMax) sp.set("amount_max", f.amountMax);
    }
  }
  if (accounts.length) sp.set("account", [...new Set(accounts)].join(","));
  if (categoryIds.length) sp.set("category_id", [...new Set(categoryIds)].join(","));
  if (tagIds.length) sp.set("tag_id", [...new Set(tagIds)].join(","));
  if (types.length) sp.set("type", [...new Set(types)].join(","));
  if (directions.length) sp.set("direction", [...new Set(directions)].join(","));
  if (notes.length) sp.set("notes", [...new Set(notes)].join(","));
  if (recurrings.length) {
    sp.set(
      "recurring",
      [...new Set(recurrings.filter((v) => v === "yes" || v === "no"))].join(","),
    );
  }
  if (duplicates.length) sp.set("duplicate", [...new Set(duplicates)].join(","));
  if (sources.length) sp.set("source", [...new Set(sources)].join(","));
  if (excludedModes.length) sp.set("excluded", [...new Set(excludedModes)].join(","));
  return sp;
}

/** Shareable browser URL params (no pagination). Omits default date/desc sort. */
export function txListShareParams(
  filters: TxFilter[],
  extras?: { q?: string; sort?: SortKey },
): URLSearchParams {
  const sp = filtersToQueryParams(filters, {
    q: extras?.q,
    sort: extras?.sort || "date_desc",
  });
  sp.delete("limit");
  sp.delete("offset");
  if (sp.get("sort") === "date" && (sp.get("dir") || "desc") === "desc") {
    sp.delete("sort");
    sp.delete("dir");
  }
  return sp;
}

export function sortFromQueryParams(sp: URLSearchParams): SortKey {
  const sort = sp.get("sort") || "date";
  const dir = sp.get("dir") || "desc";
  if (sort === "amount") return dir === "asc" ? "amount_asc" : "amount_desc";
  return dir === "asc" ? "date_asc" : "date_desc";
}

/** Restore filter chips from a shareable / API query string. */
export function filtersFromQueryParams(sp: URLSearchParams): TxFilter[] {
  const filters: TxFilter[] = [];

  const accounts = splitCsv(sp.get("account"));
  if (accounts.length) {
    filters.push({ id: "url-account", kind: "account", values: accounts });
  }

  const categories = splitCsv(sp.get("category_id"));
  if (categories.length) {
    filters.push({ id: "url-category", kind: "category", values: categories });
  }

  const tags = splitCsv(sp.get("tag_id"));
  if (tags.length) {
    filters.push({ id: "url-tag", kind: "tag", values: tags });
  }

  const types = splitCsv(sp.get("type"));
  if (types.length) {
    filters.push({ id: "url-type", kind: "type", values: types });
  }

  const directions = splitCsv(sp.get("direction"));
  if (directions.length) {
    filters.push({ id: "url-direction", kind: "direction", values: directions });
  }

  const notes = splitCsv(sp.get("notes")).filter(
    (v) => v === "with" || v === "without",
  );
  if (notes.length) {
    filters.push({ id: "url-notes", kind: "notes", values: notes });
  }

  const dateFrom = (sp.get("date_from") || "").trim();
  const dateTo = (sp.get("date_to") || "").trim();
  if (dateFrom || dateTo) {
    filters.push({
      id: "url-date",
      kind: "date",
      values: [],
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
    });
  }

  const amountOpRaw = (sp.get("amount_op") || "").trim();
  const amountMin = (sp.get("amount_min") || "").trim();
  const amountMax = (sp.get("amount_max") || "").trim();
  const amountOp =
    amountOpRaw === "gt" || amountOpRaw === "lt" || amountOpRaw === "between"
      ? amountOpRaw
      : undefined;
  if (amountOp || amountMin || amountMax) {
    filters.push({
      id: "url-amount",
      kind: "amount",
      values: [],
      amountOp: amountOp || (amountMin && amountMax ? "between" : amountMin ? "gt" : "lt"),
      amountMin: amountMin || undefined,
      amountMax: amountMax || undefined,
    });
  }

  const recurring = splitCsv(sp.get("recurring")).filter(
    (v) => v === "yes" || v === "no",
  );
  if (recurring.length) {
    filters.push({ id: "url-recurring", kind: "recurring", values: recurring });
  }

  const duplicates = splitCsv(sp.get("duplicate")).filter(
    (v) => v === "pending" || v === "confirmed" || v === "none",
  );
  if (duplicates.length) {
    filters.push({ id: "url-duplicate", kind: "duplicate", values: duplicates });
  }

  const sources = splitCsv(sp.get("source")).filter((v) => SOURCE_VALUES.has(v));
  if (sources.length) {
    filters.push({ id: "url-source", kind: "source", values: sources });
  }

  const excludedModes = splitCsv(sp.get("excluded")).filter((v) => v === "hide" || v === "only");
  if (excludedModes.length) {
    filters.push({ id: "url-excluded", kind: "excluded", values: excludedModes });
  }

  return filters;
}

export function TransactionFilters({
  filters,
  onChange,
  sort,
  onSortChange,
  accounts,
  categories,
  tags = [],
}: {
  filters: TxFilter[];
  onChange: (next: TxFilter[]) => void;
  sort: SortKey;
  onSortChange: (s: SortKey) => void;
  accounts: Account[];
  categories: Cat[];
  tags?: TagOpt[];
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [draft, setDraft] = useState<TxFilter | null>(null);
  const [customRange, setCustomRange] = useState<TxFilter | null>(null);
  const [search, setSearch] = useState("");
  const [openAccountTypes, setOpenAccountTypes] = useState<
    Partial<Record<AccountType, boolean>>
  >({});
  const [panelSize, setPanelSize] = useState<TxFilterPanelSize>(() => readFilterPanelSize());
  const filterBtnRef = useRef<HTMLSpanElement>(null);
  const chipRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const filterSearchRef = useRef<HTMLInputElement>(null);
  const amountMinRef = useRef<HTMLInputElement>(null);
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const [draftAnchor, setDraftAnchor] = useState<HTMLElement | null>(null);

  const filterSearchKinds =
    draft?.kind === "account" || draft?.kind === "category" || draft?.kind === "tag";
  useAutofocus(filterSearchRef, !!draft && filterSearchKinds, [draft?.id, draft?.kind]);
  useAutofocus(amountMinRef, !!draft && draft.kind === "amount", [draft?.id, draft?.kind]);

  const persistPanelSize = (next: TxFilterPanelSize) => {
    setPanelSize(next);
    writeFilterPanelSize(next);
  };

  const calendarPanelSize: TxFilterPanelSize = {
    width: Math.max(panelSize.width, FILTER_PANEL_CALENDAR_WIDTH_MIN),
    height: panelSize.height,
  };

  useEffect(() => {
    if (!draft || draft.kind !== "account") setOpenAccountTypes({});
  }, [draft]);

  useEscapeToClose([
    { active: customRange != null, onClose: () => setCustomRange(null) },
    { active: draft != null, onClose: () => setDraft(null) },
    { active: menuOpen, onClose: () => setMenuOpen(false) },
  ]);

  const openNew = (kind: FilterKind) => {
    setMenuOpen(false);
    setSearch("");
    setDraftAnchor(filterBtnRef.current);
    if (kind === "date") {
      const preset = applyPreset("this_month");
      setDraft({
        id: uid(),
        kind,
        values: preset.values,
        dateFrom: preset.dateFrom,
        dateTo: preset.dateTo,
      });
      return;
    }
    if (kind === "amount") {
      setDraft({ id: uid(), kind, values: [], amountOp: "gt", amountMin: "", amountMax: "" });
      return;
    }
    if (kind === "recurring") {
      setDraft({
        id: uid(),
        kind,
        values: RECURRING_OPTIONS.map((o) => o.value),
      });
      return;
    }
    if (kind === "duplicate") {
      setDraft({
        id: uid(),
        kind,
        values: DUPLICATE_OPTIONS.map((o) => o.value),
      });
      return;
    }
    if (kind === "source") {
      setDraft({
        id: uid(),
        kind,
        values: SOURCE_OPTIONS.map((o) => o.value),
      });
      return;
    }
    if (kind === "excluded") {
      setDraft({
        id: uid(),
        kind,
        values: EXCLUDED_OPTIONS.map((o) => o.value),
      });
      return;
    }
    if (kind === "type") {
      setDraft({
        id: uid(),
        kind,
        values: TYPE_OPTIONS.map((o) => o.value),
      });
      return;
    }
    if (kind === "direction") {
      setDraft({
        id: uid(),
        kind,
        values: DIRECTION_OPTIONS.map((o) => o.value),
      });
      return;
    }
    if (kind === "notes") {
      setDraft({
        id: uid(),
        kind,
        values: NOTES_OPTIONS.map((o) => o.value),
      });
      return;
    }
    // Account / category / tag: empty until the user picks (dynamic lists).
    setDraft({ id: uid(), kind, values: [] });
  };

  const editChip = (f: TxFilter) => {
    setMenuOpen(false);
    setSearch("");
    setDraftAnchor(chipRefs.current[f.id] || filterBtnRef.current);
    if (f.kind === "date" && f.values[0] === "custom") {
      setDraft(null);
      setCustomRange({
        ...f,
        values: ["custom"],
        dateFrom: f.dateFrom || daysAgo(30),
        dateTo: f.dateTo || todayIso(),
      });
      return;
    }
    setCustomRange(null);
    setDraft({ ...f, values: [...f.values] });
  };

  const commitDraft = () => {
    if (!draft || !draftComplete(draft)) return;
    const exists = filters.some((f) => f.id === draft.id);
    onChange(exists ? filters.map((f) => (f.id === draft.id ? draft : f)) : [...filters, draft]);
    setDraft(null);
  };

  const commitCustomRange = () => {
    if (!customRange || !customRange.dateFrom || !customRange.dateTo) return;
    const next = { ...customRange, values: ["custom"] as string[] };
    const exists = filters.some((f) => f.id === next.id);
    onChange(exists ? filters.map((f) => (f.id === next.id ? next : f)) : [...filters, next]);
    setCustomRange(null);
  };

  const openCustomRange = (base: TxFilter) => {
    setDraft(null);
    setCustomRange({
      ...base,
      values: ["custom"],
      dateFrom: base.dateFrom || daysAgo(30),
      dateTo: base.dateTo || todayIso(),
    });
  };

  const backToMainMenu = () => {
    setDraft(null);
    setCustomRange(null);
    setSearch("");
    setMenuAnchor(filterBtnRef.current);
    setMenuOpen(true);
  };

  const backFromCustomRange = () => {
    if (!customRange) return;
    setDraftAnchor(draftAnchor || filterBtnRef.current);
    setDraft({
      id: customRange.id,
      kind: "date",
      values: ["custom"],
      dateFrom: customRange.dateFrom,
      dateTo: customRange.dateTo,
    });
    setCustomRange(null);
  };

  const remove = (id: string) => onChange(filters.filter((f) => f.id !== id));

  const filteredAccounts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return accounts;
    return accounts.filter(
      (a) =>
        a.name.toLowerCase().includes(q) ||
        ACCOUNT_TYPE_LABELS[accountTypeOf(a)].toLowerCase().includes(q),
    );
  }, [accounts, search]);

  const accountsByType = useMemo(() => {
    return ACCOUNT_TYPES.map((type) => ({
      type,
      label: ACCOUNT_TYPE_LABELS[type],
      items: filteredAccounts.filter((a) => accountTypeOf(a) === type),
    })).filter((g) => g.items.length > 0);
  }, [filteredAccounts]);

  const searchingAccounts = Boolean(search.trim());

  const isAccountTypeOpen = (type: AccountType) =>
    searchingAccounts || openAccountTypes[type] !== false;

  const toggleAccountType = (type: AccountType) => {
    setOpenAccountTypes((prev) => ({ ...prev, [type]: prev[type] === false }));
  };

  const filteredCats = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list: Cat[] = [
      { id: -1, name: "Uncategorized", icon: "•", kind: "expense" },
      ...categories.slice().sort((a, b) => Number(!!a.excluded) - Number(!!b.excluded)),
    ];
    if (!q) return list;
    return list.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.excluded && "excluded".includes(q)),
    );
  }, [categories, search]);

  const filteredTags = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = tags.slice().sort((a, b) => a.name.localeCompare(b.name));
    if (!q) return list;
    return list.filter((t) => t.name.toLowerCase().includes(q));
  }, [tags, search]);

  const toggleValue = (v: string) => {
    if (!draft) return;
    setDraft({
      ...draft,
      values: draft.values.includes(v)
        ? draft.values.filter((x) => x !== v)
        : [...draft.values, v],
    });
  };

  const toggleGroup = (names: string[]) => {
    if (!draft) return;
    const allOn = names.every((n) => draft.values.includes(n));
    if (allOn) {
      setDraft({ ...draft, values: draft.values.filter((v) => !names.includes(v)) });
    } else {
      const next = new Set(draft.values);
      names.forEach((n) => next.add(n));
      setDraft({ ...draft, values: [...next] });
    }
  };

  return (
    <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
      {filters.map((f) => {
        const Icon = KIND_META[f.kind].icon;
        return (
          <button
            key={f.id}
            ref={(el) => {
              chipRefs.current[f.id] = el;
            }}
            type="button"
            onClick={() => editChip(f)}
            className={`inline-flex ${PERIOD_CONTROL_H} max-w-full items-center gap-1.5 rounded-full border border-border bg-background px-2.5 text-xs font-medium hover:bg-muted`}
          >
            <Icon className="size-3.5 shrink-0 stroke-[1.75] text-muted-foreground" />
            <span className="truncate">{chipLabel(f, categories, accounts, tags)}</span>
            <span
              role="button"
              tabIndex={0}
              className="rounded-full p-0.5 hover:bg-muted-foreground/15"
              onClick={(e) => {
                e.stopPropagation();
                remove(f.id);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  e.stopPropagation();
                  remove(f.id);
                }
              }}
            >
              <X className="size-3" />
            </span>
          </button>
        );
      })}

      <span ref={filterBtnRef} className="inline-flex">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={`${PERIOD_CONTROL_H} gap-1.5 rounded-full border-border bg-background px-2.5 text-xs font-medium shadow-none`}
          onClick={() => {
            setDraft(null);
            setMenuAnchor(filterBtnRef.current);
            setMenuOpen((o) => !o);
          }}
        >
          <Filter className="size-3.5 stroke-[1.75]" />
          Filter
        </Button>
      </span>

      {menuOpen && (
        <ResizableFilterPanel
          open={menuOpen}
          anchor={menuAnchor}
          size={panelSize}
          onSizeChange={persistPanelSize}
          onDismiss={() => setMenuOpen(false)}
        >
            <div className="min-h-0 flex-1 overflow-y-auto py-1">
              <p className={filterPanelSection}>FILTER BY</p>
              {FILTER_MENU_KINDS.map((kind) => {
                const Icon = KIND_META[kind].icon;
                return (
                  <button
                    key={kind}
                    type="button"
                    className={filterPanelRow}
                    onClick={() => openNew(kind)}
                  >
                    <Icon className="size-4 shrink-0 text-muted-foreground" />
                    <span className="flex-1 whitespace-nowrap">{KIND_META[kind].label}</span>
                    <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                  </button>
                );
              })}
              <div className="my-1 border-t border-border" />
              <p className={filterPanelSection}>SORT BY</p>
              {(
                [
                  ["date_desc", "Date (newest)"],
                  ["date_asc", "Date (oldest)"],
                  ["amount_desc", "Amount (high)"],
                  ["amount_asc", "Amount (low)"],
                ] as [SortKey, string][]
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={filterPanelRow}
                  onClick={() => {
                    onSortChange(key);
                    setMenuOpen(false);
                  }}
                >
                  <ArrowDownUp className="size-4 shrink-0 text-muted-foreground" />
                  <span className="flex-1 whitespace-nowrap">{label}</span>
                  {sort === key && <Check className="size-3.5 shrink-0 text-primary" />}
                </button>
              ))}
              {filters.length > 0 && (
                <>
                  <div className="my-1 border-t border-border" />
                  <button
                    type="button"
                    className={cn(filterPanelRow, "text-bad")}
                    onClick={() => {
                      onChange([]);
                      setMenuOpen(false);
                    }}
                  >
                    Reset all
                  </button>
                </>
              )}
            </div>
        </ResizableFilterPanel>
      )}

      {draft && (
        <ResizableFilterPanel
          open={!!draft}
          anchor={draftAnchor}
          size={panelSize}
          onSizeChange={persistPanelSize}
          onDismiss={() => setDraft(null)}
        >
            <div className={filterPanelHeader}>
              <button
                type="button"
                onClick={backToMainMenu}
                className={filterPanelBackBtn}
                aria-label="Back to filter menu"
              >
                <ArrowLeft className="size-3.5 shrink-0" />
                <span>Filters</span>
              </button>
              <p className="min-w-0 flex-1 truncate px-1 text-xs font-medium">
                {KIND_META[draft.kind].label}
              </p>
              <button
                type="button"
                onClick={() => setDraft(null)}
                className="rounded p-1 hover:bg-muted"
                aria-label="Close"
              >
                <X className="size-3.5" />
              </button>
            </div>

            {(draft.kind === "account" || draft.kind === "category" || draft.kind === "tag") && (
              <div className="shrink-0 border-b border-border px-2 py-2">
                <Input
                  ref={filterSearchRef}
                  className="finn-search-input h-8 text-xs"
                  placeholder="Search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            )}

            <div className="min-h-0 flex-1 overflow-y-auto py-1">
              {draft.kind === "account" && (
                <>
                  {(!search.trim() || "no account".includes(search.trim().toLowerCase())) && (
                    <label className={cn(filterPanelOption, "gap-2")}>
                      <span className="size-5 shrink-0" aria-hidden />
                      <Checkbox
                        className="self-center"
                        checked={draft.values.includes("__none__")}
                        onCheckedChange={() => toggleValue("__none__")}
                      />
                      <span className="truncate text-muted-foreground">No account</span>
                    </label>
                  )}
                  {accountsByType.map((group) => {
                    const names = group.items.map((a) => a.name);
                    const allOn = names.every((n) => draft.values.includes(n));
                    const someOn = !allOn && names.some((n) => draft.values.includes(n));
                    const typeOpen = isAccountTypeOpen(group.type);
                    return (
                      <div key={group.type}>
                        <div className={cn(filterPanelRow, "hover:bg-muted/60")}>
                          <button
                            type="button"
                            className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted"
                            onClick={() => toggleAccountType(group.type)}
                            aria-expanded={typeOpen}
                            aria-label={`${typeOpen ? "Collapse" : "Expand"} ${group.label}`}
                          >
                            <ChevronDown
                              className={cn(
                                "size-3.5 transition-transform",
                                typeOpen ? "rotate-0" : "-rotate-90",
                              )}
                            />
                          </button>
                          <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                            <Checkbox
                              className="self-center"
                              checked={allOn ? true : someOn ? "indeterminate" : false}
                              onCheckedChange={() => toggleGroup(names)}
                            />
                            <span className="min-w-0 flex-1 truncate font-medium text-muted-foreground">
                              {group.label}
                            </span>
                            <span className="shrink-0 tabular-nums text-muted-foreground/80">
                              {group.items.length}
                            </span>
                          </label>
                        </div>
                        {typeOpen
                          ? group.items.map((a) => (
                              <label key={a.id} className={cn(filterPanelOption, "gap-2")}>
                                <span className="size-5 shrink-0" aria-hidden />
                                <Checkbox
                                  className="self-center"
                                  checked={draft.values.includes(a.name)}
                                  onCheckedChange={() => toggleValue(a.name)}
                                />
                                <span
                                  className="size-2.5 shrink-0 self-center rounded-full ring-1 ring-black/10"
                                  style={{ background: a.color || "#e8f0fe" }}
                                  aria-hidden
                                />
                                <span className="min-w-0 flex-1 truncate leading-none">
                                  {a.name}
                                </span>
                              </label>
                            ))
                          : null}
                      </div>
                    );
                  })}
                  {accountsByType.length === 0 &&
                    search.trim() &&
                    !"no account".includes(search.trim().toLowerCase()) && (
                      <p className="px-3 py-4 text-xs text-muted-foreground">No accounts</p>
                    )}
                </>
              )}

              {draft.kind === "category" &&
                filteredCats.map((c) => {
                  const val = c.id === -1 ? "__none__" : String(c.id);
                  return (
                    <label key={val} className={filterPanelOption}>
                      <Checkbox
                        checked={draft.values.includes(val)}
                        onCheckedChange={() => toggleValue(val)}
                      />
                      <span
                        className={cn(
                          "min-w-0 flex-1 truncate",
                          c.excluded && "text-muted-foreground",
                        )}
                      >
                        {c.icon} {c.name}
                        {c.excluded ? (
                          <span className="ml-1.5 text-[0.625rem] font-medium tracking-wide text-muted-foreground uppercase">
                            Excluded
                          </span>
                        ) : null}
                      </span>
                    </label>
                  );
                })}

              {draft.kind === "tag" &&
                filteredTags.map((t) => {
                  const val = String(t.id);
                  return (
                    <label key={val} className={filterPanelOption}>
                      <Checkbox
                        checked={draft.values.includes(val)}
                        onCheckedChange={() => toggleValue(val)}
                      />
                      <span
                        className="size-2.5 shrink-0 rounded-full"
                        style={{ background: t.color || "#e8f0fe" }}
                      />
                      <span className="min-w-0 flex-1 truncate">{t.name}</span>
                    </label>
                  );
                })}
              {draft.kind === "tag" && filteredTags.length === 0 && (
                <p className="px-3 py-4 text-xs text-muted-foreground">No tags yet</p>
              )}

              {draft.kind === "date" &&
                DATE_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={cn(
                      filterPanelRow,
                      draft.values[0] === p.id && p.id !== "custom" && "bg-accent",
                    )}
                    onClick={() => {
                      if (p.id === "custom") {
                        openCustomRange(draft);
                        return;
                      }
                      const preset = applyPreset(p.id);
                      setDraft({ ...draft, ...preset });
                    }}
                  >
                    <span className="flex-1 whitespace-nowrap">{p.label}</span>
                    {draft.values[0] === p.id && p.id !== "custom" && (
                      <Check className="size-3.5 text-primary" />
                    )}
                    {p.id === "custom" && (
                      <ChevronRight className="size-3.5 text-muted-foreground" />
                    )}
                  </button>
                ))}

              {draft.kind === "type" &&
                TYPE_OPTIONS.map((t) => (
                  <label key={t.value} className={filterPanelOption}>
                    <Checkbox
                      checked={draft.values.includes(t.value)}
                      onCheckedChange={() => toggleValue(t.value)}
                    />
                    <span>{t.label}</span>
                  </label>
                ))}

              {draft.kind === "direction" &&
                DIRECTION_OPTIONS.map((t) => (
                  <label key={t.value} className={filterPanelOption}>
                    <Checkbox
                      checked={draft.values.includes(t.value)}
                      onCheckedChange={() => toggleValue(t.value)}
                    />
                    <span>{t.label}</span>
                  </label>
                ))}

              {draft.kind === "notes" &&
                NOTES_OPTIONS.map((t) => (
                  <label key={t.value} className={filterPanelOption}>
                    <Checkbox
                      checked={draft.values.includes(t.value)}
                      onCheckedChange={() => toggleValue(t.value)}
                    />
                    <span>{t.label}</span>
                  </label>
                ))}

              {draft.kind === "amount" && (
                <div className="space-y-3 px-3 py-2">
                  <div className="flex gap-1 rounded-lg border border-border p-1">
                    {(
                      [
                        ["gt", "Greater"],
                        ["lt", "Less"],
                        ["between", "Between"],
                      ] as const
                    ).map(([op, label]) => (
                      <button
                        key={op}
                        type="button"
                        className={cn(
                          "h-8 flex-1 rounded-md px-2 text-xs",
                          draft.amountOp === op ? "bg-accent font-medium" : "text-muted-foreground",
                        )}
                        onClick={() => setDraft({ ...draft, amountOp: op })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <div className={cn("grid gap-2", draft.amountOp === "between" && "grid-cols-2")}>
                    <Input
                      ref={amountMinRef}
                      type="number"
                      step="0.01"
                      className="h-8 text-xs"
                      placeholder={draft.amountOp === "lt" ? "Max" : "Min"}
                      value={draft.amountMin || ""}
                      onChange={(e) => setDraft({ ...draft, amountMin: e.target.value })}
                    />
                    {draft.amountOp === "between" && (
                      <Input
                        type="number"
                        step="0.01"
                        className="h-8 text-xs"
                        placeholder="Max"
                        value={draft.amountMax || ""}
                        onChange={(e) => setDraft({ ...draft, amountMax: e.target.value })}
                      />
                    )}
                  </div>
                </div>
              )}

              {draft.kind === "recurring" &&
                RECURRING_OPTIONS.map((o) => (
                  <label key={o.value} className={filterPanelOption}>
                    <Checkbox
                      checked={draft.values.includes(o.value)}
                      onCheckedChange={() => toggleValue(o.value)}
                    />
                    <span>{o.label}</span>
                  </label>
                ))}

              {draft.kind === "duplicate" &&
                DUPLICATE_OPTIONS.map((o) => (
                  <label key={o.value} className={cn(filterPanelRow, "cursor-pointer")}>
                    <Checkbox
                      checked={draft.values.includes(o.value)}
                      onCheckedChange={() => toggleValue(o.value)}
                    />
                    <span className="flex-1 whitespace-nowrap">{o.label}</span>
                  </label>
                ))}

              {draft.kind === "source" &&
                SOURCE_OPTIONS.map((o) => (
                  <label key={o.value} className={filterPanelOption}>
                    <Checkbox
                      checked={draft.values.includes(o.value)}
                      onCheckedChange={() => toggleValue(o.value)}
                    />
                    <span>{o.label}</span>
                  </label>
                ))}

              {draft.kind === "excluded" &&
                EXCLUDED_OPTIONS.map((o) => (
                  <label key={o.value} className={filterPanelOption}>
                    <Checkbox
                      checked={draft.values.includes(o.value)}
                      onCheckedChange={() => toggleValue(o.value)}
                    />
                    <span>{o.label}</span>
                  </label>
                ))}
            </div>

            <div className={filterPanelFooter}>
              <Button type="button" variant="ghost" size="sm" onClick={() => setDraft(null)}>
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={!draftComplete(draft)}
                onClick={commitDraft}
              >
                Apply
              </Button>
            </div>
        </ResizableFilterPanel>
      )}

      {customRange && (
        <ResizableFilterPanel
          open={!!customRange}
          anchor={draftAnchor}
          size={calendarPanelSize}
          minWidth={FILTER_PANEL_CALENDAR_WIDTH_MIN}
          onSizeChange={(next) =>
            persistPanelSize({
              width: next.width,
              height: next.height,
            })
          }
          onDismiss={() => setCustomRange(null)}
        >
            <div className={filterPanelHeader}>
              <button
                type="button"
                onClick={backFromCustomRange}
                className={filterPanelBackBtn}
                aria-label="Back to date filters"
              >
                <ArrowLeft className="size-3.5 shrink-0" />
                <span>Date</span>
              </button>
              <button type="button" onClick={backToMainMenu} className={filterPanelBackBtn}>
                Filters
              </button>
              <p className="min-w-0 flex-1 truncate px-1 text-xs font-medium">Custom range</p>
              <button
                type="button"
                onClick={() => setCustomRange(null)}
                className="rounded p-1 hover:bg-muted"
                aria-label="Close"
              >
                <X className="size-3.5" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              <DateRangeCalendarPanel
                from={customRange.dateFrom || daysAgo(30)}
                to={customRange.dateTo || todayIso()}
                months={2}
                maxDay={todayIso()}
                onChange={({ from, to }) =>
                  setCustomRange({ ...customRange, dateFrom: from, dateTo: to })
                }
              />
            </div>
            <div className={filterPanelFooter}>
              <Button type="button" variant="ghost" size="sm" onClick={() => setCustomRange(null)}>
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={!customRange.dateFrom || !customRange.dateTo}
                onClick={commitCustomRange}
              >
                Apply
              </Button>
            </div>
        </ResizableFilterPanel>
      )}
    </div>
  );
}

"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowDown, ArrowUp, Pencil, Plus, Search, X } from "lucide-react";
import {
  BudgetRing,
  EmptySpendTrack,
  MonthBars,
  SpendTrack,
  spendPercent,
} from "@/components/charts";
import { type AccountOption } from "@/components/AccountPicker";
import { type CategoryOption } from "@/components/CategoryPicker";
import { Field, ShimmerText } from "@/components/desk";
import { EmojiPickerField } from "@/components/EmojiPickerField";
import { FinnColorPicker } from "@/components/FinnColorPicker";
import {
  CategoryDetailHeaderSkeleton,
  CategoryDetailHistorySkeleton,
  CategoryDetailTransactionsSkeleton,
  CategoryListRowsSkeleton,
  ShimmerBar,
  ShimmerBlock,
} from "@/components/Shimmer";
import {
  PeriodShortcutsMenu,
  PeriodValuePicker,
  periodModeBtnClass,
  periodModeTrackClass,
} from "@/components/PeriodPickers";
import {
  emptyRecurringForm,
  RecurringFormDialog,
  recurringFormFromTransaction,
  type RecurringFormValues,
} from "@/components/RecurringFormDialog";
import { FinnVanityComponent } from "@/components/FinnVanityComponent";
import { Shell } from "@/components/Shell";
import {
  emptySplitLegs,
  legsFromChildren,
  SplitTransactionDialog,
  type SplitLegDraft,
} from "@/components/SplitTransactionDialog";
import { useTheme } from "@/components/ThemeProvider";
import { type TagOption } from "@/components/TagPicker";
import { txListShareParams } from "@/components/TransactionFilters";
import { TransactionRow } from "@/components/TransactionRow";
import { TransactionSideListToolbar } from "@/components/TransactionSideListToolbar";
import { DetailPanelShell } from "@/components/DetailPanelShell";
import {
  isSplitParentTx,
  TransactionDetailPanel,
  type DetailTx as PanelTx,
} from "@/components/TransactionDetailPanel";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { SimpleSelect } from "@/components/ui/simple-select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { readStorage, writeStorage } from "@/lib/brand";
import { CATEGORY_NOTES_MAX } from "@/lib/category-notes";
import {
  fetchJsonCached,
  getCached,
  invalidateCache,
  prefetchJsonCached,
} from "@/lib/client-cache";
import { formatTxWhen } from "@/lib/date-format";
import { money, monthKey } from "@/lib/format";
import {
  budgetScale,
  defaultPeriod,
  hasPeriodParams,
  matchingPeriodShortcut,
  monthDateBounds,
  monthSeedFromYear,
  parsePeriodParams,
  periodLabel,
  periodQuery,
  periodsEqual,
  periodToSearchParams,
  rangeFromMonths,
  readStoredPeriod,
  resolvePeriodShortcut,
  writeStoredPeriod,
  type Period,
  type PeriodMode,
} from "@/lib/period";
import { DEFAULT_TAG_COLOR, tagContrastText } from "@/lib/tag-colors";
import { toast } from "@/lib/toast";
import { useEscapeToClose } from "@/lib/use-escape-to-close";
import { useResizableDetailPanel } from "@/lib/use-resizable-detail-panel";
import { cn } from "@/lib/utils";

const DETAIL_WIDTH_KEY = "finn.catDetailWidth";
const CAT_SORT_STORE = "categories.sort";
const PIN_TO_100_STORE = "categories.pinTo100";

function initialCategoriesPeriod(search: string): Period {
  const sp = new URLSearchParams(search);
  if (hasPeriodParams(sp)) return parsePeriodParams(sp);
  return readStoredPeriod() || defaultPeriod();
}

/** Stable compare for categories URL (period keys + optional category id). */
function canonicalizeCategorySearch(sp: URLSearchParams): string {
  const next = new URLSearchParams();
  for (const key of ["month", "year", "from", "to", "id"]) {
    const v = sp.get(key);
    if (v) next.set(key, v);
  }
  return next.toString();
}

function initialSelectedCategoryId(search: string): number | null {
  const id = Number(new URLSearchParams(search).get("id"));
  return Number.isInteger(id) && id > 0 ? id : null;
}

type Cat = CategoryOption & { sort?: number; monthly_budget?: number };

type BudgetRow = {
  category_id: number;
  name: string;
  icon: string;
  kind: string;
  monthly_budget?: number;
  threshold: number;
  spent: number;
  remaining: number;
  excluded?: boolean;
  color?: string;
};

type KindTotalRow = {
  category_id: number;
  name: string;
  icon: string;
  kind: string;
  amount: number;
  color?: string;
};

type BudgetsApiResponse = {
  budgets: BudgetRow[];
  income: KindTotalRow[];
  transfers: KindTotalRow[];
};

type PeriodAggregates = {
  periodKey: string;
  spentByCat: Record<number, number>;
  incomeByCat: Record<number, number>;
  transferByCat: Record<number, number>;
};

type Tag = TagOption & { spent?: number };

type DetailTx = {
  id: number;
  date: string;
  title: string;
  amount: number;
  account: string;
  notes: string;
  external_id?: string | null;
  category_id: number | null;
  category_name?: string | null;
  category_icon?: string | null;
  posted_at?: number | null;
  transacted_at?: number | null;
  created_at?: number | null;
  pending?: number | boolean;
  parent_id?: number | null;
  split_index?: number | null;
  tags?: Tag[];
  recurring?: boolean;
  recurring_id?: number | null;
  recurring_name?: string | null;
  possible_duplicate?: boolean;
  duplicate_confirmed?: boolean;
};

type DetailPeriod = {
  categoryId: number;
  periodKey: string;
  category?: Cat;
  month: string;
  label?: string;
  budget: number;
  monthly_budget?: number;
  spent: number;
  transaction_count?: number;
  transactions: DetailTx[];
};

type DetailHistory = {
  categoryId: number;
  months: { key: string; label: string; spent: number }[];
  years: { year: string; spent: number; avg: number }[];
};

const KIND_OPTIONS = [
  { value: "expense", label: "Expense" },
  { value: "income", label: "Income" },
  { value: "transfer", label: "Transfer" },
];

const PERIOD_MODES: { value: PeriodMode; label: string }[] = [
  { value: "month", label: "Month" },
  { value: "year", label: "Year" },
  { value: "range", label: "Range" },
];

type CatSortKey = "name" | "spent" | "budget" | "consumed";
type CatSortDir = "asc" | "desc";
type CatSort = { key: CatSortKey; dir: CatSortDir };

const CAT_SORT_KEYS = new Set<CatSortKey>(["name", "spent", "budget", "consumed"]);
const CAT_SORT_DIRS = new Set<CatSortDir>(["asc", "desc"]);

const DEFAULT_CAT_SORT: CatSort = {
  key: "spent",
  dir: "desc",
};

function readStoredCatSort(): CatSort {
  if (typeof window === "undefined") return DEFAULT_CAT_SORT;
  const raw = readStorage(window.localStorage, CAT_SORT_STORE);
  if (!raw) return DEFAULT_CAT_SORT;
  const [key, dir] = raw.split(":") as [string, string];
  if (!CAT_SORT_KEYS.has(key as CatSortKey) || !CAT_SORT_DIRS.has(dir as CatSortDir)) {
    return DEFAULT_CAT_SORT;
  }
  return { key: key as CatSortKey, dir: dir as CatSortDir };
}

function budgetConsumedPct(row: BudgetRow) {
  if (!(row.threshold > 0)) return null;
  return spendPercent(row.spent, row.threshold);
}

function compareBudgetRows(
  a: BudgetRow,
  b: BudgetRow,
  key: CatSortKey,
  dir: CatSortDir,
) {
  const sign = dir === "asc" ? 1 : -1;
  let cmp = 0;
  if (key === "name") {
    cmp = a.name.localeCompare(b.name);
  } else if (key === "spent") {
    cmp = Number(a.spent) - Number(b.spent);
  } else if (key === "budget") {
    cmp = Number(a.threshold) - Number(b.threshold);
  } else {
    const ca = budgetConsumedPct(a);
    const cb = budgetConsumedPct(b);
    if (ca == null && cb == null) cmp = Number(a.spent) - Number(b.spent);
    else if (ca == null) return 1;
    else if (cb == null) return -1;
    else cmp = ca - cb;
    if (cmp === 0) cmp = Number(a.spent) - Number(b.spent);
  }
  if (cmp === 0) cmp = a.name.localeCompare(b.name);
  return cmp * sign;
}

function CatSortHeader({
  label,
  active,
  dir,
  align = "left",
  onClick,
}: {
  label: string;
  active: boolean;
  dir: CatSortDir;
  align?: "left" | "right";
  onClick: () => void;
}) {
  const Icon = dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-1 text-[0.6875rem] font-medium transition-colors hover:text-foreground",
        active ? "text-foreground" : "text-muted-foreground",
        align === "right" && "justify-self-end",
      )}
    >
      {label}
      {active ? <Icon className="size-3 opacity-70" aria-hidden /> : null}
    </button>
  );
}

/** Same fields as the Transactions page `q` filter (title, notes, account, amount, tags). */
function detailTxMatchesQuery(t: DetailTx, query: string) {
  const raw = query.trim().toLowerCase();
  if (!raw) return true;
  const amountNeedle = raw.replace(/[$,\s]/g, "");
  if (t.title.toLowerCase().includes(raw)) return true;
  if ((t.notes || "").toLowerCase().includes(raw)) return true;
  if ((t.account || "").toLowerCase().includes(raw)) return true;
  if ((t.category_name || "").toLowerCase().includes(raw)) return true;
  if ((t.tags || []).some((tag) => tag.name.toLowerCase().includes(raw))) return true;
  if (amountNeedle) {
    const abs = Math.abs(Number(t.amount) || 0).toFixed(2);
    const signed = (Number(t.amount) || 0).toFixed(2);
    if (abs.includes(amountNeedle) || signed.includes(amountNeedle)) return true;
    if (String(t.amount).toLowerCase().includes(amountNeedle)) return true;
  }
  return false;
}

function nameMatchesQuery(name: string, query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return String(name || "")
    .toLowerCase()
    .includes(q);
}

function isOverspentBudget(row: Pick<BudgetRow, "spent" | "threshold">) {
  return row.threshold > 0 && row.spent > row.threshold;
}

function aggregatesFromBudgetsResponse(
  periodKey: string,
  data: Partial<BudgetsApiResponse>,
): PeriodAggregates {
  const spentByCat: Record<number, number> = {};
  const incomeByCat: Record<number, number> = {};
  const transferByCat: Record<number, number> = {};
  for (const r of data.budgets || []) {
    spentByCat[r.category_id] = Number(r.spent || 0);
  }
  for (const r of data.income || []) {
    incomeByCat[r.category_id] = Number(r.amount || 0);
  }
  for (const r of data.transfers || []) {
    transferByCat[r.category_id] = Number(r.amount || 0);
  }
  return { periodKey, spentByCat, incomeByCat, transferByCat };
}

function CategoriesBody() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { dateFormat, txPageSize, txRowLayout } = useTheme();
  const [period, setPeriod] = useState<Period>(() =>
    initialCategoriesPeriod(searchParams.toString()),
  );
  const periodKey = useMemo(() => periodQuery(period), [period]);

  // Stage 1: instant settings.db metadata (seeded from SWR cache when returning).
  const [cats, setCats] = useState<Cat[]>(
    () => getCached<{ categories: Cat[] }>("categories:with_budgets")?.categories || [],
  );
  const [catsLoading, setCatsLoading] = useState(
    () => !getCached("categories:with_budgets"),
  );
  const [baseTags, setBaseTags] = useState<Tag[]>(
    () => getCached<{ tags: Tag[] }>("tags:light")?.tags || [],
  );
  const [accounts, setAccounts] = useState<AccountOption[]>(
    () => getCached<{ accounts: AccountOption[] }>("accounts:light:archived")?.accounts || [],
  );

  // Stage 2: period-specific ledger aggregates (shimmer while calculating).
  const [periodAggs, setPeriodAggs] = useState<PeriodAggregates | null>(() => {
    const cached = getCached<BudgetsApiResponse>(`budgets:${periodQuery(period)}`);
    return cached ? aggregatesFromBudgetsResponse(periodQuery(period), cached) : null;
  });
  const [aggregatesLoading, setAggregatesLoading] = useState(
    () => !getCached(`budgets:${periodQuery(period)}`),
  );
  const [tagSpendState, setTagSpendState] = useState<{
    periodKey: string;
    tags: Tag[];
  } | null>(() => {
    const cached = getCached<{ tags: Tag[] }>(`tags:period:${periodQuery(period)}`);
    return cached ? { periodKey: periodQuery(period), tags: cached.tags || [] } : null;
  });
  const [tagSpendLoading, setTagSpendLoading] = useState(
    () => !getCached(`tags:period:${periodQuery(period)}`),
  );

  const [newTag, setNewTag] = useState("");
  const [newTagColor, setNewTagColor] = useState(DEFAULT_TAG_COLOR);
  const [editingTagId, setEditingTagId] = useState<number | null>(null);
  const [editTagName, setEditTagName] = useState("");
  const [editTagColor, setEditTagColor] = useState(DEFAULT_TAG_COLOR);
  const [tagBusy, setTagBusy] = useState(false);

  const [selectedId, setSelectedId] = useState<number | null>(() =>
    initialSelectedCategoryId(searchParams.toString()),
  );
  const [detailPeriod, setDetailPeriod] = useState<DetailPeriod | null>(null);
  const [detailPeriodLoading, setDetailPeriodLoading] = useState(false);
  const [detailHistory, setDetailHistory] = useState<DetailHistory | null>(null);
  const [detailHistoryLoading, setDetailHistoryLoading] = useState(false);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    name: "",
    icon: "📦",
    kind: "expense",
    budget: "",
    excluded: false,
    notes: "",
    color: DEFAULT_TAG_COLOR,
  });
  const [formErr, setFormErr] = useState("");
  const [editOpen, setEditOpen] = useState(false);
  const [editingCatId, setEditingCatId] = useState<number | null>(null);
  const [editForm, setEditForm] = useState({
    name: "",
    icon: "📦",
    kind: "expense",
    budget: "",
    excluded: false,
    notes: "",
    color: DEFAULT_TAG_COLOR,
  });
  const [editErr, setEditErr] = useState("");
  const [editBusy, setEditBusy] = useState(false);
  const [listQuery, setListQuery] = useState("");
  const [filterOverspent, setFilterOverspent] = useState(false);
  const [filterExcluded, setFilterExcluded] = useState(false);
  const [pinTo100, setPinTo100] = useState(() => {
    if (typeof window === "undefined") return false;
    return readStorage(window.localStorage, PIN_TO_100_STORE) === "1";
  });
  const { detailWidth, splitRef, resizeHandlers } =
    useResizableDetailPanel(DETAIL_WIDTH_KEY);
  const [catSort, setCatSort] = useState(DEFAULT_CAT_SORT);
  const [selectedTxId, setSelectedTxId] = useState<number | null>(null);
  const [txSelected, setTxSelected] = useState<PanelTx | null>(null);
  const [txDetail, setTxDetail] = useState<Partial<PanelTx> | null>(null);
  const [txParent, setTxParent] = useState<PanelTx | null>(null);
  const [txLoading, setTxLoading] = useState(false);
  const [recurringOpen, setRecurringOpen] = useState(false);
  const [recurringSeed, setRecurringSeed] = useState<RecurringFormValues>(emptyRecurringForm);
  const [splitOpen, setSplitOpen] = useState(false);
  const [splitParent, setSplitParent] = useState<PanelTx | null>(null);
  const [splitLegs, setSplitLegs] = useState<SplitLegDraft[]>([]);
  const [splitBusy, setSplitBusy] = useState(false);
  const [splitErr, setSplitErr] = useState("");
  const [txQuery, setTxQuery] = useState("");
  const [txLoadingMore, setTxLoadingMore] = useState(false);
  const chartAnchorRef = useRef<string | null>(null);
  const skipUrlWrite = useRef(false);
  const skipCatSortWrite = useRef(true);
  const hoverPrefetchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const currentMonth = monthKey();
  const currentYear = String(new Date().getFullYear());
  const periodText = periodLabel(period, dateFormat);
  const scale = useMemo(() => budgetScale(period), [period]);

  // True when Stage 2 period aggregates match the active period.
  const aggregatesReady = periodAggs?.periodKey === periodKey;
  const tagSpendReady = tagSpendState?.periodKey === periodKey;

  const allTags = useMemo<Tag[]>(() => {
    if (tagSpendReady && tagSpendState) return tagSpendState.tags;
    return baseTags;
  }, [tagSpendReady, tagSpendState, baseTags]);

  // Derive rows immediately from Stage 1 metadata + client-side scaled budgets,
  // overlaying Stage 2 spent totals as soon as they resolve.
  const budgetRows = useMemo<BudgetRow[]>(() => {
    const spentMap = aggregatesReady ? periodAggs!.spentByCat : null;
    return cats
      .filter((c) => c.kind === "expense")
      .map((c) => {
        const excluded = !!c.excluded;
        const monthly = excluded ? 0 : Number(c.monthly_budget || 0);
        const threshold = Math.round(monthly * scale * 100) / 100;
        const spent = spentMap ? Math.round(Number(spentMap[c.id] || 0) * 100) / 100 : 0;
        return {
          category_id: c.id,
          name: c.name,
          icon: c.icon || "📦",
          kind: c.kind,
          monthly_budget: monthly,
          threshold,
          spent,
          remaining: Math.round((threshold - spent) * 100) / 100,
          excluded,
          color: c.color,
        };
      });
  }, [cats, scale, aggregatesReady, periodAggs]);

  const incomeRows = useMemo<KindTotalRow[]>(() => {
    const map = aggregatesReady ? periodAggs!.incomeByCat : null;
    return cats
      .filter((c) => c.kind === "income")
      .map((c) => ({
        category_id: c.id,
        name: c.name,
        icon: c.icon || "💵",
        kind: c.kind,
        color: c.color,
        amount: map ? Math.round(Number(map[c.id] || 0) * 100) / 100 : 0,
      }));
  }, [cats, aggregatesReady, periodAggs]);

  const transferRows = useMemo<KindTotalRow[]>(() => {
    const map = aggregatesReady ? periodAggs!.transferByCat : null;
    return cats
      .filter((c) => c.kind === "transfer")
      .map((c) => ({
        category_id: c.id,
        name: c.name,
        icon: c.icon || "↔️",
        kind: c.kind,
        color: c.color,
        amount: map ? Math.round(Number(map[c.id] || 0) * 100) / 100 : 0,
      }));
  }, [cats, aggregatesReady, periodAggs]);

  const selectedCat = useMemo<Cat | null>(() => {
    if (selectedId == null) return null;
    return (
      cats.find((c) => c.id === selectedId) ||
      (detailPeriod?.categoryId === selectedId ? detailPeriod.category || null : null)
    );
  }, [cats, selectedId, detailPeriod]);

  const activeDetailPeriod = useMemo(
    () =>
      detailPeriod &&
      detailPeriod.categoryId === selectedId &&
      detailPeriod.periodKey === periodKey
        ? detailPeriod
        : null,
    [detailPeriod, selectedId, periodKey],
  );

  const activeDetailHistory = useMemo(
    () =>
      detailHistory && detailHistory.categoryId === selectedId
        ? detailHistory
        : null,
    [detailHistory, selectedId],
  );

  const toggleCatSort = (key: CatSortKey) => {
    setCatSort((prev) => {
      if (prev.key === key) {
        return { key, dir: prev.dir === "asc" ? "desc" : "asc" };
      }
      return { key, dir: key === "name" ? "asc" : "desc" };
    });
  };

  const selectedChartKeys = useMemo(() => {
    const months = activeDetailHistory?.months || [];
    if (period.mode === "month") return [period.month];
    if (period.mode === "year") {
      return months
        .filter((m) => m.key.startsWith(`${period.year}-`))
        .map((m) => m.key);
    }
    if (period.mode === "range") {
      const fromM = period.from.slice(0, 7);
      const toM = period.to.slice(0, 7);
      return months
        .filter((m) => m.key >= fromM && m.key <= toM)
        .map((m) => m.key);
    }
    return [];
  }, [period, activeDetailHistory?.months]);

  useEffect(() => {
    setCatSort(readStoredCatSort());
    // Bare /categories (no query); restore last period after SSR/hydrate.
    const sp = new URLSearchParams(window.location.search);
    if (hasPeriodParams(sp)) return;
    const stored = readStoredPeriod();
    if (stored) setPeriod((cur) => (periodsEqual(cur, stored) ? cur : stored));
  }, []);

  useEffect(() => {
    if (skipCatSortWrite.current) {
      skipCatSortWrite.current = false;
      return;
    }
    writeStorage(
      window.localStorage,
      CAT_SORT_STORE,
      `${catSort.key}:${catSort.dir}`,
    );
  }, [catSort]);

  useEffect(() => {
    writeStorage(window.localStorage, PIN_TO_100_STORE, pinTo100 ? "1" : "0");
  }, [pinTo100]);

  // Keep the address bar shareable + restore after reload / bare /categories nav.
  useEffect(() => {
    writeStoredPeriod(period);
    if (skipUrlWrite.current) {
      skipUrlWrite.current = false;
      return;
    }
    const next = new URLSearchParams(periodQuery(period));
    if (selectedId != null && selectedId > 0) next.set("id", String(selectedId));
    const nextStr = next.toString();
    const curStr = canonicalizeCategorySearch(searchParams);
    if (curStr === nextStr) return;
    router.replace(nextStr ? `${pathname}?${nextStr}` : pathname, { scroll: false });
  }, [period, selectedId, pathname, router, searchParams]);

  // Browser back/forward or inbound shared links (period + optional category id).
  useEffect(() => {
    const sp = new URLSearchParams(searchParams.toString());
    if (hasPeriodParams(sp)) {
      const next = parsePeriodParams(sp);
      if (!periodsEqual(next, period)) {
        skipUrlWrite.current = true;
        chartAnchorRef.current = null;
        setPeriod(next);
        writeStoredPeriod(next);
      }
    }
    const rawId = Number(sp.get("id"));
    if (Number.isInteger(rawId) && rawId > 0) {
      setSelectedId((cur) => (cur === rawId ? cur : rawId));
    } else {
      setSelectedId((cur) => (cur == null ? cur : null));
    }
  }, [searchParams]); // eslint-disable-line react-hooks/exhaustive-deps -- intentional URL→state sync

  const activeShortcut = matchingPeriodShortcut(period);

  const applyPeriod = (next: Period) => {
    chartAnchorRef.current = null;
    setPeriod(next);
  };

  const setPeriodMode = (mode: PeriodMode) => {
    if (mode === "month") {
      applyPeriod({
        mode: "month",
        month:
          period.mode === "month"
            ? period.month
            : period.mode === "year"
              ? monthSeedFromYear(period.year)
              : period.from.slice(0, 7) || currentMonth,
      });
      return;
    }
    if (mode === "year") {
      applyPeriod({
        mode: "year",
        year:
          period.mode === "year"
            ? period.year
            : period.mode === "month"
              ? period.month.slice(0, 4)
              : period.from.slice(0, 4) || currentYear,
      });
      return;
    }
    const seedMonth =
      period.mode === "month"
        ? period.month
        : period.mode === "year"
          ? `${period.year}-01`
          : period.from.slice(0, 7) || currentMonth;
    const bounds = monthDateBounds(seedMonth);
    applyPeriod({
      mode: "range",
      from: period.mode === "range" ? period.from : bounds.from,
      to: period.mode === "range" ? period.to : bounds.to,
    });
  };

  // Stage 1: pure settings.db metadata (categories + monthly budgets, accounts, tag names).
  // Renders category rows and enables Edit / Color / Add / Delete immediately.
  const loadStage1 = useCallback(async (opts?: { force?: boolean }) => {
    const force = !!opts?.force;
    const catTask = fetchJsonCached<{ categories: Cat[] }>(
      "categories:with_budgets",
      "/api/categories?include_budgets=1",
      { force, ttlMs: 15_000 },
    )
      .then((c) => {
        setCats(c.categories || []);
      })
      .finally(() => {
        setCatsLoading(false);
      });

    const accTask = fetchJsonCached<{ accounts: AccountOption[] }>(
      "accounts:light:archived",
      "/api/accounts?include_archived=1&light=1",
      { force, ttlMs: 30_000 },
    )
      .then((a) => {
        setAccounts(a.accounts || []);
      })
      .catch(() => {});

    const tagTask = fetchJsonCached<{ tags: Tag[] }>(
      "tags:light",
      "/api/tags?light=1",
      { force, ttlMs: 30_000 },
    )
      .then((tg) => {
        setBaseTags(tg.tags || []);
      })
      .catch(() => {});

    await Promise.all([catTask, accTask, tagTask]);
  }, []);

  // Stage 2: period aggregate calculations (category spend/income/transfers + tag spend).
  const loadStage2 = useCallback(
    async (opts?: { force?: boolean; signal?: AbortSignal }) => {
      const q = periodKey;
      const force = !!opts?.force;
      const signal = opts?.signal;

      const cachedBudgets = !force
        ? getCached<BudgetsApiResponse>(`budgets:${q}`)
        : undefined;
      if (cachedBudgets) {
        setPeriodAggs(aggregatesFromBudgetsResponse(q, cachedBudgets));
      }
      setAggregatesLoading(true);

      const cachedTags = !force
        ? getCached<{ tags: Tag[] }>(`tags:period:${q}`)
        : undefined;
      if (cachedTags) {
        setTagSpendState({ periodKey: q, tags: cachedTags.tags || [] });
      }
      setTagSpendLoading(true);

      const budgetTask = fetchJsonCached<BudgetsApiResponse>(
        `budgets:${q}`,
        `/api/budgets?${q}`,
        { force, signal },
      )
        .then((b) => {
          if (signal?.aborted) return;
          setPeriodAggs(aggregatesFromBudgetsResponse(q, b));
        })
        .catch((e) => {
          if ((e as Error)?.name === "AbortError") return;
          setErr(String((e as Error).message || e));
        })
        .finally(() => {
          if (!signal?.aborted) setAggregatesLoading(false);
        });

      const tagSpendTask = fetchJsonCached<{ tags: Tag[] }>(
        `tags:period:${q}`,
        `/api/tags?${q}`,
        { force, signal },
      )
        .then((tg) => {
          if (signal?.aborted) return;
          const list = tg.tags || [];
          setTagSpendState({ periodKey: q, tags: list });
          setBaseTags((prev) => (prev.length ? prev : list));
        })
        .catch((e) => {
          if ((e as Error)?.name === "AbortError") return;
        })
        .finally(() => {
          if (!signal?.aborted) setTagSpendLoading(false);
        });

      await Promise.all([budgetTask, tagSpendTask]);
    },
    [periodKey],
  );

  // Convenience refresh for post-mutation invalidation (invalidates caches and refreshes both stages).
  const refreshAll = useCallback(async () => {
    invalidateCache("categories:");
    invalidateCache("budgets:");
    invalidateCache("tags:");
    invalidateCache("cat-detail:");
    await Promise.all([
      loadStage1({ force: true }),
      loadStage2({ force: true }),
    ]);
  }, [loadStage1, loadStage2]);

  const closeTxDetail = useCallback(() => {
    setSelectedTxId(null);
    setTxSelected(null);
    setTxDetail(null);
    setTxParent(null);
    setTxLoading(false);
  }, []);

  useEscapeToClose([
    { active: selectedTxId != null, onClose: closeTxDetail },
    {
      active: selectedId != null,
      onClose: () => {
        closeTxDetail();
        setSelectedId(null);
      },
    },
  ]);

  const loadTxDetail = useCallback(async (id: number) => {
    setTxLoading(true);
    try {
      const res = await fetch(`/api/transactions?id=${id}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not load transaction.");
      const tx = data.transaction as PanelTx;
      const parent = (data.parent as PanelTx | null) || null;
      setTxSelected(tx);
      setTxDetail({ ...tx, tags: tx.tags ? [...tx.tags] : [] });
      setTxParent(parent);
      setSelectedTxId(tx.id);
    } catch (e) {
      setErr(String((e as Error).message || e));
      closeTxDetail();
    } finally {
      setTxLoading(false);
    }
  }, [closeTxDetail]);

  const loadDetailPeriod = useCallback(
    async (id: number, opts?: { force?: boolean; signal?: AbortSignal }) => {
      const q = periodKey;
      const force = !!opts?.force;
      const signal = opts?.signal;
      const cacheKey = `cat-detail:period:${id}:${q}:${txPageSize}`;
      const cached = !force ? getCached<DetailPeriod>(cacheKey) : undefined;
      if (cached) {
        setDetailPeriod(cached);
      }
      setDetailPeriodLoading(true);
      setTxLoadingMore(false);
      try {
        const data = await fetchJsonCached<Omit<DetailPeriod, "categoryId" | "periodKey">>(
          cacheKey,
          `/api/categories/${id}?${q}&parts=period&limit=${txPageSize}&offset=0`,
          { force, signal },
        );
        if (signal?.aborted) return;
        setDetailPeriod({
          ...data,
          categoryId: id,
          periodKey: q,
        });
      } catch (e) {
        if ((e as Error)?.name === "AbortError") return;
        setErr(String((e as Error).message || e));
      } finally {
        if (!signal?.aborted) setDetailPeriodLoading(false);
      }
    },
    [periodKey, txPageSize],
  );

  const loadDetailHistory = useCallback(
    async (id: number, opts?: { force?: boolean; signal?: AbortSignal }) => {
      const force = !!opts?.force;
      const signal = opts?.signal;
      const cacheKey = `cat-detail:history:${id}`;
      const cached = !force ? getCached<DetailHistory>(cacheKey) : undefined;
      if (cached) {
        setDetailHistory({ ...cached, categoryId: id });
      }
      setDetailHistoryLoading(true);
      try {
        const data = await fetchJsonCached<Omit<DetailHistory, "categoryId">>(
          cacheKey,
          `/api/categories/${id}?parts=history`,
          { force, signal, ttlMs: force ? 0 : 60_000 },
        );
        if (signal?.aborted) return;
        setDetailHistory({
          categoryId: id,
          months: data.months || [],
          years: data.years || [],
        });
      } catch (e) {
        if ((e as Error)?.name === "AbortError") return;
      } finally {
        if (!signal?.aborted) setDetailHistoryLoading(false);
      }
    },
    [],
  );

  const loadDetail = useCallback(
    async (id: number, opts?: { force?: boolean }) => {
      await Promise.all([
        loadDetailPeriod(id, { force: opts?.force }),
        loadDetailHistory(id, { force: opts?.force }),
      ]);
    },
    [loadDetailPeriod, loadDetailHistory],
  );

  const scheduleCategoryPrefetch = useCallback(
    (id: number, kind?: string) => {
      if (hoverPrefetchTimer.current) clearTimeout(hoverPrefetchTimer.current);
      hoverPrefetchTimer.current = setTimeout(() => {
        const pKey = `cat-detail:period:${id}:${periodKey}:${txPageSize}`;
        prefetchJsonCached(
          pKey,
          `/api/categories/${id}?${periodKey}&parts=period&limit=${txPageSize}&offset=0`,
          20_000,
        );
        if (!kind || kind === "expense") {
          prefetchJsonCached(
            `cat-detail:history:${id}`,
            `/api/categories/${id}?parts=history`,
            60_000,
          );
        }
      }, 120);
    },
    [periodKey, txPageSize],
  );

  const cancelCategoryPrefetch = useCallback(() => {
    if (hoverPrefetchTimer.current) {
      clearTimeout(hoverPrefetchTimer.current);
      hoverPrefetchTimer.current = null;
    }
  }, []);

  const loadMoreDetailTxs = useCallback(async () => {
    if (selectedId == null || !activeDetailPeriod || txLoadingMore) return;
    const loaded = activeDetailPeriod.transactions.length;
    const total = activeDetailPeriod.transaction_count ?? loaded;
    if (loaded >= total) return;
    setTxLoadingMore(true);
    try {
      const res = await fetch(
        `/api/categories/${selectedId}?${periodKey}&parts=period&limit=${txPageSize}&offset=${loaded}`,
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not load more.");
      const nextRows = (data.transactions || []) as DetailTx[];
      setDetailPeriod((d) => {
        if (!d || d.categoryId !== selectedId || d.periodKey !== periodKey) return d;
        const seen = new Set(d.transactions.map((t) => t.id));
        const appended = nextRows.filter((t) => !seen.has(t.id));
        return {
          ...d,
          transaction_count:
            typeof data.transaction_count === "number"
              ? data.transaction_count
              : d.transaction_count,
          transactions: [...d.transactions, ...appended],
        };
      });
    } catch (e) {
      setErr(String((e as Error).message || e));
    } finally {
      setTxLoadingMore(false);
    }
  }, [selectedId, activeDetailPeriod, txLoadingMore, periodKey, txPageSize]);

  // Stage 1 loads once on mount (independent of period changes).
  useEffect(() => {
    loadStage1().catch((e) => {
      setErr(String((e as Error).message || e));
      setCatsLoading(false);
    });
  }, [loadStage1]);

  // Stage 2 loads/revalidates whenever period changes, cancelling stale requests.
  useEffect(() => {
    const controller = new AbortController();
    void loadStage2({ signal: controller.signal });
    return () => controller.abort();
  }, [loadStage2]);

  // Detail Stage 2a: period spent + transactions (cancels stale requests on rapid switches).
  useEffect(() => {
    if (selectedId == null) {
      setDetailPeriod(null);
      setDetailPeriodLoading(false);
      setTxQuery("");
      closeTxDetail();
      return;
    }
    closeTxDetail();
    setTxQuery("");
    const controller = new AbortController();
    void loadDetailPeriod(selectedId, { signal: controller.signal });
    return () => controller.abort();
  }, [selectedId, loadDetailPeriod, closeTxDetail]);

  // Detail Stage 2b: all-time history chart & yearly breakdown (independent of period changes!).
  const selectedKind = selectedCat?.kind;
  useEffect(() => {
    if (selectedId == null) {
      setDetailHistory(null);
      setDetailHistoryLoading(false);
      return;
    }
    if (selectedKind && selectedKind !== "expense") {
      setDetailHistory({ categoryId: selectedId, months: [], years: [] });
      setDetailHistoryLoading(false);
      return;
    }
    const controller = new AbortController();
    void loadDetailHistory(selectedId, { signal: controller.signal });
    return () => controller.abort();
  }, [selectedId, selectedKind, loadDetailHistory]);

  const filteredDetailTxs = useMemo(() => {
    const rows = activeDetailPeriod?.transactions || [];
    if (!txQuery.trim()) return rows;
    return rows.filter((t) => detailTxMatchesQuery(t, txQuery));
  }, [activeDetailPeriod?.transactions, txQuery]);

  const openInTransactionsHref = useMemo(() => {
    if (selectedId == null) return "/transactions";
    const sp = periodToSearchParams(
      period,
      txListShareParams([
        {
          id: "cat-detail",
          kind: "category",
          values: [String(selectedId)],
        },
      ]),
    );
    return `/transactions?${sp.toString()}`;
  }, [selectedId, period]);

  const shownDetailTxTotal = useMemo(
    () => filteredDetailTxs.reduce((sum, t) => sum + (Number(t.amount) || 0), 0),
    [filteredDetailTxs],
  );

  const detailTxHasMore =
    !!activeDetailPeriod &&
    activeDetailPeriod.transactions.length <
      (activeDetailPeriod.transaction_count ?? activeDetailPeriod.transactions.length);

  const listFiltering =
    listQuery.trim().length > 0 || filterOverspent || filterExcluded;

  const budgetPassesFilters = useCallback(
    (r: BudgetRow) => {
      if (!nameMatchesQuery(r.name, listQuery)) return false;
      if (filterOverspent && !isOverspentBudget(r)) return false;
      if (filterExcluded && !r.excluded) return false;
      return true;
    },
    [listQuery, filterOverspent, filterExcluded],
  );

  const kindPassesFilters = useCallback(
    (r: KindTotalRow) => {
      if (filterOverspent || filterExcluded) return false;
      return nameMatchesQuery(r.name, listQuery);
    },
    [listQuery, filterOverspent, filterExcluded],
  );

  /** Period totals for the summary card; not narrowed by list filters. */
  const periodIncluded = useMemo(
    () => budgetRows.filter((r) => !r.excluded),
    [budgetRows],
  );

  const includedRows = useMemo(
    () =>
      budgetRows
        .filter((r) => !r.excluded)
        .filter(budgetPassesFilters)
        .slice()
        .sort((a, b) => compareBudgetRows(a, b, catSort.key, catSort.dir)),
    [budgetRows, catSort, budgetPassesFilters],
  );

  /** Shared axis so every 100% tick lines up when Pin to 100% is on. */
  const pinnedAxisMaxPct = useMemo(() => {
    if (!pinTo100) return null;
    let max = 100;
    for (const r of includedRows) {
      if (!(r.threshold > 0)) continue;
      max = Math.max(max, spendPercent(r.spent, r.threshold));
    }
    return max;
  }, [pinTo100, includedRows]);

  const excludedRows = useMemo(
    () =>
      budgetRows
        .filter((r) => !!r.excluded)
        .filter(budgetPassesFilters)
        .slice()
        .sort((a, b) => compareBudgetRows(a, b, catSort.key, catSort.dir)),
    [budgetRows, catSort, budgetPassesFilters],
  );

  const excludedTotal = useMemo(
    () => excludedRows.reduce((s, r) => s + (r.spent || 0), 0),
    [excludedRows],
  );

  const spentTotal = useMemo(
    () => periodIncluded.reduce((s, r) => s + (r.spent || 0), 0),
    [periodIncluded],
  );
  const budgetTotal = useMemo(
    () => periodIncluded.reduce((s, r) => s + (r.threshold > 0 ? r.threshold : 0), 0),
    [periodIncluded],
  );

  const sortByAmountDesc = (a: KindTotalRow, b: KindTotalRow) =>
    Number(b.amount) - Number(a.amount) || a.name.localeCompare(b.name);

  const incomeSorted = useMemo(
    () =>
      incomeRows
        .filter(kindPassesFilters)
        .slice()
        .sort(sortByAmountDesc),
    [incomeRows, kindPassesFilters],
  );
  const transferSorted = useMemo(
    () =>
      transferRows
        .filter(kindPassesFilters)
        .slice()
        .sort(sortByAmountDesc),
    [transferRows, kindPassesFilters],
  );

  const filteredTags = useMemo(() => {
    if (filterOverspent || filterExcluded) return [];
    if (!listQuery.trim()) return allTags;
    return allTags.filter((t) => nameMatchesQuery(t.name, listQuery));
  }, [allTags, listQuery, filterOverspent, filterExcluded]);

  const listMatchCount =
    includedRows.length +
    excludedRows.length +
    incomeSorted.length +
    transferSorted.length +
    filteredTags.length;
  const incomeTotal = useMemo(
    () => incomeSorted.reduce((s, r) => s + (r.amount || 0), 0),
    [incomeSorted],
  );
  const transferTotal = useMemo(
    () => transferSorted.reduce((s, r) => s + (r.amount || 0), 0),
    [transferSorted],
  );

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr("");
    const name = form.name.trim();
    if (!name) return setFormErr("Enter a name.");
    const excluded = form.kind === "expense" && form.excluded;
    let budgetAmount = 0;
    if (form.kind === "expense" && !excluded) {
      budgetAmount = form.budget.trim() === "" ? 0 : Number(form.budget);
      if (!Number.isFinite(budgetAmount) || budgetAmount < 0) {
        return setFormErr("Budget must be 0 or more.");
      }
    }
    const notes = form.notes.trim();
    if (notes.length > CATEGORY_NOTES_MAX) {
      return setFormErr(`Notes must be ${CATEGORY_NOTES_MAX} characters or fewer.`);
    }
    const res = await fetch("/api/categories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        icon: form.icon.trim() || "📦",
        kind: form.kind,
        excluded,
        notes,
        color: form.color || DEFAULT_TAG_COLOR,
      }),
    });
    const data = await res.json();
    if (!res.ok) return setFormErr(data.error || "Could not save.");
    const id = Number(data.id);
    if (form.kind === "expense" && !excluded && Number.isInteger(id) && budgetAmount > 0) {
      const budRes = await fetch("/api/budgets", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category_id: id, amount: budgetAmount }),
      });
      const budData = await budRes.json();
      if (!budRes.ok) return setFormErr(budData.error || "Category created, but budget failed.");
    }
    setForm({
      name: "",
      icon: "📦",
      kind: "expense",
      budget: "",
      excluded: false,
      notes: "",
      color: DEFAULT_TAG_COLOR,
    });
    setOpen(false);
    await refreshAll();
    if (id) setSelectedId(id);
  };

  const remove = async (id: number) => {
    if (!window.confirm("Delete this category?")) return;
    setErr("");
    setEditErr("");
    try {
      const res = await fetch(`/api/categories?id=${id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not delete category.");
      setEditOpen(false);
      setEditingCatId(null);
      if (selectedId === id) {
        setSelectedId(null);
        setDetailPeriod(null);
        setDetailHistory(null);
      }
      await refreshAll();
    } catch (e) {
      const msg = String((e as Error).message || e);
      setErr(msg);
      setEditErr(msg);
    }
  };

  /** Opens Edit category instantaneously from Stage 1 metadata (no wait for aggregates). */
  const openEdit = (catOrId?: Cat | number | null) => {
    const target =
      typeof catOrId === "number"
        ? cats.find((c) => c.id === catOrId) || null
        : catOrId || selectedCat;
    if (!target) return;
    const excluded = !!target.excluded;
    const monthly =
      target.monthly_budget != null
        ? Number(target.monthly_budget)
        : activeDetailPeriod?.categoryId === target.id &&
            activeDetailPeriod.monthly_budget != null
          ? Number(activeDetailPeriod.monthly_budget)
          : 0;
    setEditingCatId(target.id);
    setEditForm({
      name: target.name,
      icon: target.icon || "📦",
      kind: target.kind || "expense",
      budget: !excluded && monthly > 0 ? String(monthly) : "",
      excluded,
      notes: target.notes || "",
      color: target.color || DEFAULT_TAG_COLOR,
    });
    setEditErr("");
    setEditOpen(true);
  };

  const saveEdit = async () => {
    const targetId = editingCatId ?? selectedCat?.id ?? null;
    if (targetId == null) return;
    const name = editForm.name.trim();
    if (!name) {
      setEditErr("Enter a name.");
      return;
    }
    const kind = editForm.kind;
    const excluded = kind === "expense" && editForm.excluded;
    const notes = editForm.notes.trim();
    if (notes.length > CATEGORY_NOTES_MAX) {
      setEditErr(`Notes must be ${CATEGORY_NOTES_MAX} characters or fewer.`);
      return;
    }
    let budgetAmount = 0;
    if (kind === "expense" && !excluded) {
      budgetAmount = editForm.budget.trim() === "" ? 0 : Number(editForm.budget);
      if (!Number.isFinite(budgetAmount) || budgetAmount < 0) {
        setEditErr("Budget must be 0 or more.");
        return;
      }
    }
    setEditBusy(true);
    setEditErr("");
    const nextIcon = editForm.icon.trim() || "📦";
    const nextColor = editForm.color || DEFAULT_TAG_COLOR;
    try {
      const catRes = await fetch("/api/categories", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: targetId,
          name,
          icon: nextIcon,
          kind,
          excluded,
          notes,
          color: nextColor,
        }),
      });
      const catData = await catRes.json();
      if (!catRes.ok) throw new Error(catData.error || "Could not save category.");

      if (kind === "expense" && !excluded) {
        const budRes = await fetch("/api/budgets", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ category_id: targetId, amount: budgetAmount }),
        });
        const budData = await budRes.json();
        if (!budRes.ok) throw new Error(budData.error || "Could not save budget.");
      }

      // Optimistically update Stage 1 metadata immediately.
      setCats((list) =>
        list.map((c) =>
          c.id === targetId
            ? {
                ...c,
                name,
                icon: nextIcon,
                kind: kind as Cat["kind"],
                excluded,
                notes,
                color: nextColor,
                monthly_budget: kind === "expense" && !excluded ? budgetAmount : 0,
              }
            : c,
        ),
      );

      setEditOpen(false);
      setEditingCatId(null);
      await refreshAll();
      if (selectedId === targetId) {
        await loadDetail(targetId, { force: true });
      }
    } catch (e) {
      setEditErr(String((e as Error).message || e));
    } finally {
      setEditBusy(false);
    }
  };

  const saveCategoryColor = async (id: number, color: string) => {
    const next = color || DEFAULT_TAG_COLOR;
    const prevColor = cats.find((c) => c.id === id)?.color;

    setCats((list) =>
      list.map((c) => (c.id === id ? { ...c, color: next } : c)),
    );
    setEditForm((f) => (editingCatId === id ? { ...f, color: next } : f));

    try {
      const res = await fetch("/api/categories", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, color: next }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save color.");
      invalidateCache("categories:");
      invalidateCache("budgets:");
      invalidateCache(`cat-detail:period:${id}:`);
    } catch (e) {
      setCats((list) =>
        list.map((c) => (c.id === id ? { ...c, color: prevColor } : c)),
      );
      toast(String((e as Error).message || e), { tone: "bad" });
    }
  };

  const setCategoryForDetailTx = async (tx: DetailTx, cat: Cat | null) => {
    const staysHere = cat?.id != null && selectedId != null && cat.id === selectedId;
    // Optimistically update; drop the row when it leaves this category.
    setDetailPeriod((d) =>
      d
        ? {
            ...d,
            transactions: staysHere
              ? d.transactions.map((t) =>
                  t.id === tx.id
                    ? {
                        ...t,
                        category_id: cat.id,
                        category_name: cat.name,
                        category_icon: cat.icon,
                      }
                    : t,
                )
              : d.transactions.filter((t) => t.id !== tx.id),
          }
        : d,
    );
    const res = await fetch("/api/transactions", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: tx.id, category_id: cat?.id ?? null }),
    });
    if (!res.ok && selectedId != null) {
      loadDetail(selectedId, { force: true }).catch(() => null);
      return;
    }
    // Refresh list amounts/order for the active period filter.
    await refreshAll();
    if (selectedId != null) loadDetail(selectedId, { force: true }).catch(() => null);
  };

  const setTagsForDetailTx = async (tx: DetailTx, next: Tag[]) => {
    setDetailPeriod((d) =>
      d
        ? {
            ...d,
            transactions: d.transactions.map((t) =>
              t.id === tx.id ? { ...t, tags: next } : t,
            ),
          }
        : d,
    );
    const res = await fetch("/api/transactions", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: tx.id, tag_ids: next.map((t) => t.id) }),
    });
    if (!res.ok && selectedId != null) {
      loadDetailPeriod(selectedId, { force: true }).catch(() => null);
      return;
    }
    invalidateCache("tags:period:");
    invalidateCache(`cat-detail:period:${selectedId}:`);
  };

  const saveRowNotes = async (tx: DetailTx, notes: string) => {
    setDetailPeriod((d) =>
      d
        ? {
            ...d,
            transactions: d.transactions.map((t) =>
              t.id === tx.id ? { ...t, notes } : t,
            ),
          }
        : d,
    );
    setTxDetail((d) => (d?.id === tx.id ? { ...d, notes } : d));
    const res = await fetch("/api/transactions", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: tx.id, notes }),
    });
    if (!res.ok) {
      if (selectedId != null) loadDetailPeriod(selectedId, { force: true }).catch(() => null);
      throw new Error("Could not update notes.");
    }
    invalidateCache(`cat-detail:period:${selectedId}:`);
  };

  const rememberCategory = (cat: Cat) => {
    setCats((list) =>
      list.some((c) => c.id === cat.id)
        ? list
        : [...list, cat].sort((a, b) => a.name.localeCompare(b.name)),
    );
    invalidateCache("categories:");
  };

  const rememberAccount = (account: AccountOption) => {
    setAccounts((list) =>
      list.some((a) => a.id === account.id)
        ? list
        : [...list, account].sort((a, b) => a.name.localeCompare(b.name)),
    );
    invalidateCache("accounts:");
  };

  const rememberTag = (tag: Tag) => {
    setBaseTags((list) =>
      list.some((t) => t.id === tag.id)
        ? list
        : [...list, tag].sort((a, b) => a.name.localeCompare(b.name)),
    );
    setTagSpendState((cur) =>
      cur && !cur.tags.some((t) => t.id === tag.id)
        ? { ...cur, tags: [...cur.tags, tag].sort((a, b) => a.name.localeCompare(b.name)) }
        : cur,
    );
    invalidateCache("tags:");
  };

  const refreshAfterTxMutation = async (opts?: { closeIfLeftCategory?: boolean }) => {
    await refreshAll();
    if (selectedId != null) {
      try {
        await loadDetail(selectedId, { force: true });
      } catch {
        /* ignore */
      }
    }
    if (selectedTxId == null) return;
    try {
      const res = await fetch(`/api/transactions?id=${selectedTxId}`);
      const data = await res.json();
      if (!res.ok) {
        closeTxDetail();
        return;
      }
      const tx = data.transaction as PanelTx;
      if (
        opts?.closeIfLeftCategory &&
        selectedId != null &&
        tx.category_id !== selectedId &&
        !isSplitParentTx(tx)
      ) {
        closeTxDetail();
        return;
      }
      setTxSelected(tx);
      setTxDetail({ ...tx, tags: tx.tags ? [...tx.tags] : [] });
      setTxParent((data.parent as PanelTx | null) || null);
    } catch {
      closeTxDetail();
    }
  };

  const saveTxDetail = async (
    overrides?: Partial<Pick<PanelTx, "notes">> & { close?: boolean },
  ) => {
    if (!txDetail?.id || !txSelected) return false;
    setErr("");
    const notes = overrides?.notes !== undefined ? overrides.notes : txDetail.notes;
    const isChild = !!txParent;
    const isParent = isSplitParentTx(txSelected);
    const body: Record<string, unknown> = {
      id: txDetail.id,
      title: txDetail.title,
      notes,
      tag_ids: (txDetail.tags || []).map((t) => t.id),
    };
    if (isChild) {
      body.category_id = txDetail.category_id ?? null;
    } else if (isParent) {
      body.date = txDetail.date;
      body.account = txDetail.account;
    } else {
      body.date = txDetail.date;
      body.amount = txDetail.amount;
      body.account = txDetail.account;
      body.category_id = txDetail.category_id ?? null;
    }
    const res = await fetch("/api/transactions", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) {
      setErr(data.error || "Could not update.");
      return false;
    }
    if (overrides?.close) {
      closeTxDetail();
      await refreshAll();
      if (selectedId != null) loadDetail(selectedId, { force: true }).catch(() => null);
      return true;
    }
    await refreshAfterTxMutation({ closeIfLeftCategory: true });
    return true;
  };

  const clearTxNotes = async () => {
    if (!txDetail?.id || !String(txDetail.notes || "").trim()) return;
    await saveTxDetail({ notes: "" });
  };

  const resetTxTitle = async () => {
    if (!txDetail?.id) return;
    setErr("");
    const res = await fetch("/api/transactions", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: txDetail.id, resetTitle: true }),
    });
    const data = await res.json();
    if (!res.ok) return setErr(data.error || "Could not reset title.");
    const title =
      typeof data.title === "string"
        ? data.title
        : txDetail.original_title || txDetail.title;
    setTxDetail({ ...txDetail, title });
    await refreshAfterTxMutation();
  };

  const deleteTx = async () => {
    const id = txSelected?.id ?? txDetail?.id;
    if (!id || txParent) return;
    if (!window.confirm("Delete this transaction?")) return;
    setErr("");
    const res = await fetch(`/api/transactions?id=${id}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setErr((data as { error?: string }).error || "Could not delete.");
      return;
    }
    closeTxDetail();
    await refreshAll();
    if (selectedId != null) loadDetail(selectedId, { force: true }).catch(() => null);
  };

  const openSplitEditor = (parent: PanelTx) => {
    const kids = parent.children || [];
    setSplitLegs(
      kids.length
        ? legsFromChildren(kids)
        : emptySplitLegs(parent.title || "Split", parent.amount),
    );
    setSplitParent(parent);
    setSplitErr("");
    setSplitOpen(true);
  };

  const openSplitFromRow = async (tx: DetailTx) => {
    if (tx.parent_id != null) return;
    try {
      const res = await fetch(`/api/transactions?id=${tx.id}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not load transaction.");
      openSplitEditor(data.transaction as PanelTx);
    } catch (e) {
      setErr(String((e as Error).message || e));
    }
  };

  const saveSplit = async () => {
    if (!splitParent) return;
    setSplitBusy(true);
    setSplitErr("");
    try {
      const legs = splitLegs.map((leg) => ({
        title: leg.title.trim(),
        amount: Number(leg.amount),
        category_id: leg.category_id ? Number(leg.category_id) : null,
        notes: leg.notes.trim(),
        tag_ids: leg.tag_ids,
      }));
      const res = await fetch("/api/transactions/split", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: splitParent.id, legs }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save split.");
      setSplitOpen(false);
      setSplitParent(null);
      // After split, parent is no longer a leaf in this category list; close panel.
      closeTxDetail();
      await refreshAll();
      if (selectedId != null) await loadDetail(selectedId, { force: true });
    } catch (e) {
      setSplitErr(String((e as Error).message || e));
    } finally {
      setSplitBusy(false);
    }
  };

  const unsplitParent = async () => {
    if (!txSelected) return;
    setErr("");
    const res = await fetch(`/api/transactions/split?id=${txSelected.id}`, {
      method: "DELETE",
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setErr((data as { error?: string }).error || "Could not unsplit.");
      return;
    }
    await refreshAfterTxMutation();
  };

  const beginEditTag = (t: Tag) => {
    setEditingTagId(t.id);
    setEditTagName(t.name);
    setEditTagColor(t.color || DEFAULT_TAG_COLOR);
  };

  const cancelEditTag = () => {
    setEditingTagId(null);
    setEditTagName("");
    setEditTagColor(DEFAULT_TAG_COLOR);
  };

  const tagsQuery = () => periodQuery(period);

  const addTag = async () => {
    const name = newTag.trim();
    if (!name || tagBusy) return;
    setTagBusy(true);
    setErr("");
    try {
      const res = await fetch(`/api/tags?${tagsQuery()}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, color: newTagColor }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErr(data.error || "Could not add tag.");
        return;
      }
      const nextTags = (data.tags || []) as Tag[];
      setBaseTags(nextTags);
      setTagSpendState({ periodKey, tags: nextTags });
      invalidateCache("tags:");
      setNewTag("");
      setNewTagColor(DEFAULT_TAG_COLOR);
    } finally {
      setTagBusy(false);
    }
  };

  const saveTag = async () => {
    if (editingTagId == null) return;
    const name = editTagName.trim();
    if (!name) {
      setErr("Enter a tag name.");
      return;
    }
    setTagBusy(true);
    setErr("");
    try {
      const res = await fetch(`/api/tags?${tagsQuery()}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: editingTagId, name, color: editTagColor }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErr(data.error || "Could not update tag.");
        return;
      }
      const nextTags = (data.tags || []) as Tag[];
      setBaseTags(nextTags);
      setTagSpendState({ periodKey, tags: nextTags });
      invalidateCache("tags:");
      cancelEditTag();
    } finally {
      setTagBusy(false);
    }
  };

  const removeTag = async (id: number) => {
    if (tagBusy) return;
    if (!window.confirm("Delete this tag? It will be removed from all transactions.")) return;
    setTagBusy(true);
    setErr("");
    try {
      const res = await fetch(`/api/tags?id=${id}&${tagsQuery()}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) {
        setErr(data.error || "Could not remove tag.");
        return;
      }
      if (editingTagId === id) cancelEditTag();
      const nextTags = (data.tags || []) as Tag[];
      setBaseTags(nextTags);
      setTagSpendState({ periodKey, tags: nextTags });
      invalidateCache("tags:");
    } finally {
      setTagBusy(false);
    }
  };

  const addDialog = (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setFormErr("");
      }}
    >
      <DialogTrigger asChild>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-8 text-muted-foreground hover:text-foreground"
          aria-label="Add category"
        >
          <Plus className="size-4 stroke-[1.75]" />
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add category</DialogTitle>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={add}>
          <div className="grid grid-cols-[2.5rem_2.5rem_1fr] gap-3">
            <Field label={"\u00a0"}>
              <FinnColorPicker
                swatch
                className="size-10 rounded-lg"
                label="Category color"
                value={form.color}
                fallback={DEFAULT_TAG_COLOR}
                onChange={(color) => setForm({ ...form, color })}
              />
            </Field>
            <Field label="Icon">
              <EmojiPickerField
                className="size-10"
                value={form.icon}
                onChange={(icon) => setForm({ ...form, icon })}
              />
            </Field>
            <Field label="Name">
              <Input
                className="h-10"
                value={form.name}
                placeholder="Subscriptions"
                autoFocus
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </Field>
          </div>
          <Field label="Kind">
            <SimpleSelect
              value={form.kind}
              onValueChange={(v) =>
                setForm({
                  ...form,
                  kind: v,
                  excluded: v === "expense" ? form.excluded : false,
                })
              }
              options={KIND_OPTIONS}
            />
          </Field>
          {form.kind === "expense" ? (
            <>
              <div className="flex items-center justify-between gap-3 rounded-xl border border-border px-3 py-2.5">
                <div className="min-w-0">
                  <p className="text-[0.8125rem] font-medium">Exclude from monthly budget</p>
                </div>
                <Switch
                  checked={form.excluded}
                  onCheckedChange={(excluded) =>
                    setForm({ ...form, excluded, budget: excluded ? "" : form.budget })
                  }
                />
              </div>
              {!form.excluded ? (
                <Field label="Monthly budget">
                  <Input
                    className="mono h-10"
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="0 = no budget"
                    value={form.budget}
                    onChange={(e) => setForm({ ...form, budget: e.target.value })}
                  />
                </Field>
              ) : null}
            </>
          ) : null}
          <div className="flex min-w-0 flex-col gap-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <label className="text-[0.6875rem] font-medium tracking-wide text-muted-foreground">
                Notes
              </label>
              <span className="text-[0.6875rem] text-muted-foreground">
                {form.notes.length}/{CATEGORY_NOTES_MAX}
              </span>
            </div>
            <Textarea
              className="min-h-20"
              value={form.notes}
              maxLength={CATEGORY_NOTES_MAX}
              placeholder="Optional context for this category"
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </div>
          {formErr ? <p className="text-sm text-bad">{formErr}</p> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Add</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );

  return (
    <Shell
      title="Categories"
      layout="fill"
      actions={addDialog}
      toolbar={
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
          <div className={periodModeTrackClass()}>
            {PERIOD_MODES.map((m) => (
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
            activeId={activeShortcut}
            onSelect={(id) => applyPeriod(resolvePeriodShortcut(id))}
          />
          <PeriodValuePicker period={period} onChange={applyPeriod} />
        </div>
      }
    >
      {err ? (
        <p className="border-b border-border bg-rose-50 px-4 py-2 text-sm text-bad">{err}</p>
      ) : null}

      <div ref={splitRef} className="flex min-h-0 flex-1">
        {/* List */}
        <section
          className={cn(
            "flex min-h-0 min-w-0 flex-1 flex-col bg-card",
            selectedId != null && "hidden border-r border-border md:flex",
          )}
        >
          <ShimmerBar active={catsLoading || aggregatesLoading || tagSpendLoading} />
          <div className="finn-scroll-breath min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-5">
            {/* Summary + filters */}
            <div className="mb-5 flex flex-wrap items-center gap-4 rounded-2xl border border-border bg-gradient-to-br from-card to-muted/40 px-5 py-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
              <div className="min-w-0 shrink-0">
                {catsLoading || !aggregatesReady ? (
                  <div className="flex items-center gap-2.5">
                    <ShimmerBlock className="h-7 w-28 rounded-lg" />
                    <span className="text-sm font-medium text-muted-foreground">spent</span>
                    {!catsLoading ? (
                      <ShimmerText className="text-xs font-medium">Calculating…</ShimmerText>
                    ) : null}
                  </div>
                ) : (
                  <p className="mono text-[1.625rem] font-semibold tracking-[-0.03em] tabular-nums text-foreground">
                    {money(spentTotal)}
                    <span className="ml-1.5 text-sm font-medium text-muted-foreground">
                      spent
                    </span>
                  </p>
                )}
                <p className="mt-1 text-[0.8125rem] text-muted-foreground">
                  {catsLoading ? (
                    <ShimmerBlock className="h-3.5 w-44 rounded" />
                  ) : (
                    `${periodText}${budgetTotal > 0 ? ` · ${money(budgetTotal)} budget for period` : ""}`
                  )}
                </p>
              </div>

              <div className="flex min-w-0 flex-1 flex-col gap-2 sm:mx-2 sm:max-w-sm lg:max-w-md">
                <div className="relative w-full">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    className={cn(
                      "finn-search-input h-8 rounded-lg border-border/90 bg-background pl-8 text-[0.8125rem] shadow-[0_1px_2px_rgba(16,24,40,0.05)]",
                      listQuery ? "pr-8" : "pr-2.5",
                    )}
                    placeholder="Search categories"
                    value={listQuery}
                    onChange={(e) => setListQuery(e.target.value)}
                    aria-label="Search categories by name"
                    autoFocus
                  />
                  {listQuery ? (
                    <button
                      type="button"
                      aria-label="Clear search"
                      className="absolute top-1/2 right-1.5 flex size-5 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                      onClick={() => setListQuery("")}
                    >
                      <X className="size-3.5" />
                    </button>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[0.8125rem] text-muted-foreground">
                    <Checkbox
                      checked={filterOverspent}
                      onCheckedChange={(v) => setFilterOverspent(v === true)}
                      aria-label="Show overspent only"
                    />
                    <span>Overspent</span>
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[0.8125rem] text-muted-foreground">
                    <Checkbox
                      checked={filterExcluded}
                      onCheckedChange={(v) => setFilterExcluded(v === true)}
                      aria-label="Show excluded only"
                    />
                    <span>Excluded</span>
                  </label>
                  {listFiltering && !catsLoading ? (
                    <span className="text-[0.75rem] text-muted-foreground">
                      {listMatchCount} match{listMatchCount === 1 ? "" : "es"}
                    </span>
                  ) : null}
                </div>
              </div>

              {!catsLoading && budgetTotal > 0 ? (
                <div className="ml-auto shrink-0">
                  {aggregatesReady ? (
                    <BudgetRing spent={spentTotal} budgeted={budgetTotal} size={76} />
                  ) : (
                    <ShimmerBlock className="size-[76px] rounded-full" />
                  )}
                </div>
              ) : null}
            </div>

            {/* Column headers */}
            {!filterExcluded ? (
            <div className="mb-1 hidden grid-cols-[minmax(0,1.4fr)_5.5rem_minmax(7rem,1fr)_8.75rem_2rem] items-center gap-3 px-3 sm:grid">
              <CatSortHeader
                label="Category"
                active={catSort.key === "name"}
                dir={catSort.dir}
                onClick={() => toggleCatSort("name")}
              />
              <CatSortHeader
                label="Spent"
                active={catSort.key === "spent"}
                dir={catSort.dir}
                align="right"
                onClick={() => toggleCatSort("spent")}
              />
              <label className="inline-flex cursor-pointer items-center justify-self-end gap-1.5 text-[0.6875rem] text-muted-foreground">
                <Checkbox
                  checked={pinTo100}
                  onCheckedChange={(v) => setPinTo100(v === true)}
                  aria-label="Pin 100% ticks to the same place"
                />
                <span>Pin to 100%</span>
              </label>
              <CatSortHeader
                label="Budget"
                active={catSort.key === "consumed"}
                dir={catSort.dir}
                align="right"
                onClick={() => toggleCatSort("consumed")}
              />
              <span aria-hidden />
            </div>
            ) : null}

            {!filterExcluded ? (
            <div className="overflow-hidden rounded-2xl border border-border/80 bg-card">
              <div className="flex items-center justify-between gap-2 border-b border-border/60 px-4 py-2">
                <p className="text-[0.6875rem] font-semibold tracking-wide text-muted-foreground">
                  Regular categories
                </p>
                {!catsLoading && !aggregatesReady ? (
                  <ShimmerText className="text-[0.6875rem] font-medium">
                    Calculating period totals…
                  </ShimmerText>
                ) : null}
              </div>
              <ul>
                {catsLoading ? (
                  <CategoryListRowsSkeleton count={8} />
                ) : (
                  includedRows.map((row) => {
                    const active = row.category_id === selectedId;
                    const hasBudget = row.threshold > 0;
                    return (
                      <li
                        key={row.category_id}
                        onPointerEnter={() =>
                          scheduleCategoryPrefetch(row.category_id, row.kind)
                        }
                        onPointerLeave={cancelCategoryPrefetch}
                      >
                        <div
                          className={cn(
                            "group finn-table-row flex w-full items-center gap-2 border-b border-border/50 pr-2 pl-3 transition-colors hover:bg-black/[0.015]",
                            active && "copilot-row-active",
                          )}
                        >
                          <FinnColorPicker
                            swatch
                            value={row.color || DEFAULT_TAG_COLOR}
                            fallback={DEFAULT_TAG_COLOR}
                            label={`Color for ${row.name}`}
                            onChange={(color) => void saveCategoryColor(row.category_id, color)}
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedId((id) =>
                                id === row.category_id ? null : row.category_id,
                              )
                            }
                            className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-0 pr-1 text-left sm:grid-cols-[minmax(0,1.4fr)_5.5rem_minmax(7rem,1fr)_8.75rem]"
                          >
                            <span className="flex min-w-0 items-center gap-2.5">
                              <span className="text-base leading-none">{row.icon}</span>
                              <span className="truncate text-[0.8125rem] font-medium text-foreground">
                                {row.name}
                              </span>
                            </span>
                            <span className="mono hidden text-right text-[0.8125rem] tabular-nums text-foreground sm:block">
                              {aggregatesReady ? (
                                money(row.spent)
                              ) : (
                                <ShimmerBlock className="h-3.5 w-14 rounded" />
                              )}
                            </span>
                            <span className="hidden sm:block">
                              {aggregatesReady ? (
                                hasBudget ? (
                                  <SpendTrack
                                    size="sm"
                                    spent={row.spent}
                                    budgeted={row.threshold}
                                    color={row.color}
                                    axisMaxPct={pinnedAxisMaxPct}
                                  />
                                ) : (
                                  <EmptySpendTrack size="sm" color={row.color} />
                                )
                              ) : (
                                <ShimmerBlock className="block h-2 w-full rounded-full" />
                              )}
                            </span>
                            <span className="mono text-right text-[0.8125rem] tabular-nums text-muted-foreground">
                              <span className="sm:hidden">
                                {aggregatesReady ? (
                                  `${money(row.spent)} / `
                                ) : (
                                  <>
                                    <ShimmerBlock className="mr-1 h-3.5 w-11 rounded" />
                                    {"/ "}
                                  </>
                                )}
                              </span>
                              {hasBudget ? (
                                <>
                                  {money(row.threshold)}{" "}
                                  {aggregatesReady ? (
                                    <span className="text-muted-foreground/80">
                                      ({Math.round(spendPercent(row.spent, row.threshold))}%)
                                    </span>
                                  ) : (
                                    <ShimmerBlock className="ml-0.5 h-3.5 w-9 rounded" />
                                  )}
                                </>
                              ) : (
                                "-"
                              )}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(row.category_id)}
                            aria-label={`Edit ${row.name}`}
                            title={`Edit ${row.name}`}
                            className={cn(
                              "flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-opacity hover:bg-muted hover:text-foreground",
                              active
                                ? "opacity-100"
                                : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
                            )}
                          >
                            <Pencil className="size-3.5" />
                          </button>
                        </div>
                      </li>
                    );
                  })
                )}
                {!catsLoading && includedRows.length === 0 ? (
                  <li className="px-4 py-10 text-center text-sm text-muted-foreground">
                    {listFiltering
                      ? "No regular categories match these filters."
                      : "No expense categories yet. Add one to start budgeting."}
                  </li>
                ) : null}
              </ul>
            </div>
            ) : null}

            {excludedRows.length > 0 || filterExcluded ? (
              <div
                className={cn(
                  "overflow-hidden rounded-2xl border border-border/80 bg-card",
                  !filterExcluded && "mt-5",
                )}
              >
                <div className="flex items-center justify-between gap-3 border-b border-border/60 px-4 py-2">
                  <p className="text-[0.6875rem] font-semibold tracking-wide text-[color:var(--excluded-category-text)]">
                    Excluded from monthly budget
                  </p>
                  <p className="mono text-[0.6875rem] font-semibold tabular-nums text-[color:var(--excluded-category-text)]">
                    {aggregatesReady ? (
                      money(excludedTotal)
                    ) : (
                      <ShimmerBlock className="h-3.5 w-14 rounded" />
                    )}
                  </p>
                </div>
                <ul>
                  {excludedRows.map((row) => {
                    const active = row.category_id === selectedId;
                    return (
                      <li
                        key={row.category_id}
                        onPointerEnter={() =>
                          scheduleCategoryPrefetch(row.category_id, row.kind)
                        }
                        onPointerLeave={cancelCategoryPrefetch}
                      >
                        <div
                          className={cn(
                            "group finn-table-row flex w-full items-center gap-2 border-b border-border/50 pr-2 pl-3 text-[color:var(--excluded-category-text)] transition-colors hover:bg-black/[0.015]",
                            active && "copilot-row-active",
                          )}
                        >
                          <FinnColorPicker
                            swatch
                            value={row.color || DEFAULT_TAG_COLOR}
                            fallback={DEFAULT_TAG_COLOR}
                            label={`Color for ${row.name}`}
                            onChange={(color) => void saveCategoryColor(row.category_id, color)}
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedId((id) =>
                                id === row.category_id ? null : row.category_id,
                              )
                            }
                            className="flex min-w-0 flex-1 items-center gap-2.5 py-0 pr-1 text-left"
                          >
                            <span className="text-base leading-none">{row.icon}</span>
                            <span className="min-w-0 flex-1 truncate text-[0.8125rem] font-medium">
                              {row.name}
                            </span>
                            <span
                              className="shrink-0 rounded-full px-1.5 py-0.5 text-[0.625rem] font-semibold uppercase tracking-wide"
                              style={{
                                background: "var(--excluded-category)",
                                color: "var(--excluded-category-fg)",
                              }}
                            >
                              Excluded
                            </span>
                            <span className="mono text-[0.8125rem] tabular-nums">
                              {aggregatesReady ? (
                                money(row.spent)
                              ) : (
                                <ShimmerBlock className="h-3.5 w-14 rounded" />
                              )}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(row.category_id)}
                            aria-label={`Edit ${row.name}`}
                            title={`Edit ${row.name}`}
                            className={cn(
                              "flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-opacity hover:bg-muted hover:text-foreground",
                              active
                                ? "opacity-100"
                                : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
                            )}
                          >
                            <Pencil className="size-3.5" />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                  {excludedRows.length === 0 ? (
                    <li className="px-4 py-10 text-center text-sm text-muted-foreground">
                      No excluded categories match these filters.
                    </li>
                  ) : null}
                </ul>
              </div>
            ) : null}

            {!filterOverspent && !filterExcluded && incomeSorted.length > 0 ? (
              <div className="mt-5 overflow-hidden rounded-2xl border border-border/80 bg-card">
                <div className="flex items-center justify-between gap-3 border-b border-border/60 px-4 py-2">
                  <p className="text-[0.6875rem] font-semibold tracking-wide text-muted-foreground">
                    Income
                  </p>
                  <p className="mono text-[0.6875rem] font-semibold tabular-nums text-muted-foreground">
                    {aggregatesReady ? (
                      money(incomeTotal)
                    ) : (
                      <ShimmerBlock className="h-3.5 w-14 rounded" />
                    )}
                  </p>
                </div>
                <ul>
                  {incomeSorted.map((row) => {
                    const active = row.category_id === selectedId;
                    return (
                      <li
                        key={row.category_id}
                        onPointerEnter={() =>
                          scheduleCategoryPrefetch(row.category_id, row.kind)
                        }
                        onPointerLeave={cancelCategoryPrefetch}
                      >
                        <div
                          className={cn(
                            "group finn-table-row flex w-full items-center gap-2 border-b border-border/50 pr-2 pl-3 transition-colors hover:bg-black/[0.015]",
                            active && "copilot-row-active",
                          )}
                        >
                          <FinnColorPicker
                            swatch
                            value={row.color || DEFAULT_TAG_COLOR}
                            fallback={DEFAULT_TAG_COLOR}
                            label={`Color for ${row.name}`}
                            onChange={(color) => void saveCategoryColor(row.category_id, color)}
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedId((id) =>
                                id === row.category_id ? null : row.category_id,
                              )
                            }
                            className="flex min-w-0 flex-1 items-center gap-2.5 py-0 pr-1 text-left"
                          >
                            <span className="text-base leading-none">{row.icon}</span>
                            <span className="min-w-0 flex-1 truncate text-[0.8125rem] font-medium">
                              {row.name}
                            </span>
                            <span className="mono text-[0.8125rem] tabular-nums text-good">
                              {aggregatesReady ? (
                                money(row.amount)
                              ) : (
                                <ShimmerBlock className="h-3.5 w-14 rounded" />
                              )}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(row.category_id)}
                            aria-label={`Edit ${row.name}`}
                            title={`Edit ${row.name}`}
                            className={cn(
                              "flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-opacity hover:bg-muted hover:text-foreground",
                              active
                                ? "opacity-100"
                                : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
                            )}
                          >
                            <Pencil className="size-3.5" />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}

            {!filterOverspent && !filterExcluded && transferSorted.length > 0 ? (
              <div className="mt-5 overflow-hidden rounded-2xl border border-border/80 bg-card">
                <div className="flex items-center justify-between gap-3 border-b border-border/60 px-4 py-2">
                  <p className="text-[0.6875rem] font-semibold tracking-wide text-muted-foreground">
                    Transfers
                  </p>
                  <p className="mono text-[0.6875rem] font-semibold tabular-nums text-muted-foreground">
                    {aggregatesReady ? (
                      money(transferTotal)
                    ) : (
                      <ShimmerBlock className="h-3.5 w-14 rounded" />
                    )}
                  </p>
                </div>
                <ul>
                  {transferSorted.map((row) => {
                    const active = row.category_id === selectedId;
                    return (
                      <li
                        key={row.category_id}
                        onPointerEnter={() =>
                          scheduleCategoryPrefetch(row.category_id, row.kind)
                        }
                        onPointerLeave={cancelCategoryPrefetch}
                      >
                        <div
                          className={cn(
                            "group finn-table-row flex w-full items-center gap-2 border-b border-border/50 pr-2 pl-3 transition-colors hover:bg-black/[0.015]",
                            active && "copilot-row-active",
                          )}
                        >
                          <FinnColorPicker
                            swatch
                            value={row.color || DEFAULT_TAG_COLOR}
                            fallback={DEFAULT_TAG_COLOR}
                            label={`Color for ${row.name}`}
                            onChange={(color) => void saveCategoryColor(row.category_id, color)}
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedId((id) =>
                                id === row.category_id ? null : row.category_id,
                              )
                            }
                            className="flex min-w-0 flex-1 items-center gap-2.5 py-0 pr-1 text-left"
                          >
                            <span className="text-base leading-none">{row.icon}</span>
                            <span className="min-w-0 flex-1 truncate text-[0.8125rem] font-medium">
                              {row.name}
                            </span>
                            <span className="mono text-[0.8125rem] tabular-nums text-foreground">
                              {aggregatesReady ? (
                                money(row.amount)
                              ) : (
                                <ShimmerBlock className="h-3.5 w-14 rounded" />
                              )}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(row.category_id)}
                            aria-label={`Edit ${row.name}`}
                            title={`Edit ${row.name}`}
                            className={cn(
                              "flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-opacity hover:bg-muted hover:text-foreground",
                              active
                                ? "opacity-100"
                                : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
                            )}
                          >
                            <Pencil className="size-3.5" />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}

            {!filterOverspent && !filterExcluded ? (
            <div className="mt-5 overflow-hidden rounded-2xl border border-border/80 bg-card">
              <div className="border-b border-border/60 px-4 py-2">
                <p className="text-[0.6875rem] font-semibold tracking-wide text-muted-foreground">
                  Tags
                </p>
                <p className="mt-0.5 text-[0.625rem] text-muted-foreground">
                  Spend in {periodText} · click a tag to edit
                </p>
              </div>
              <div className="space-y-3 p-4">
                <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/70">
                  {filteredTags.map((t) => (
                    <li key={t.id}>
                      <button
                        type="button"
                        onClick={() => beginEditTag(t)}
                        className="flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-muted/40"
                        title="Edit tag"
                      >
                        <span
                          className="inline-flex h-5 min-w-0 max-w-[14rem] flex-1 items-center truncate rounded-full px-2.5 text-[0.625rem] font-semibold tracking-[0.02em]"
                          style={{
                            background: t.color || DEFAULT_TAG_COLOR,
                            color: tagContrastText(t.color),
                          }}
                        >
                          {t.name}
                        </span>
                        <span className="mono shrink-0 text-[0.8125rem] tabular-nums text-foreground">
                          {tagSpendReady ? (
                            money(Number(t.spent) || 0)
                          ) : (
                            <ShimmerBlock className="h-3.5 w-12 rounded" />
                          )}
                        </span>
                      </button>
                    </li>
                  ))}
                  {filteredTags.length === 0 ? (
                    <li className="px-3 py-6 text-center text-sm text-muted-foreground">
                      {listFiltering
                        ? allTags.length === 0
                          ? "No tags yet"
                          : "No tags match these filters."
                        : "No tags yet"}
                    </li>
                  ) : null}
                </ul>

                <Dialog
                  open={editingTagId != null}
                  onOpenChange={(next) => {
                    if (!next) cancelEditTag();
                  }}
                >
                  <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                      <DialogTitle>Edit tag</DialogTitle>
                    </DialogHeader>
                    <div className="grid gap-3">
                      <Field label="Name">
                        <Input
                          className="h-9"
                          value={editTagName}
                          onChange={(e) => setEditTagName(e.target.value)}
                          placeholder="Tag name"
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              void saveTag();
                            }
                          }}
                        />
                      </Field>
                      <Field label="Color">
                        <div className="flex items-center gap-2">
                          <FinnColorPicker
                            label="Tag color"
                            value={editTagColor}
                            onChange={setEditTagColor}
                            align="start"
                          />
                          <span
                            className="inline-flex h-6 items-center rounded-full px-2.5 text-[0.625rem] font-semibold"
                            style={{
                              background: editTagColor || DEFAULT_TAG_COLOR,
                              color: tagContrastText(editTagColor),
                            }}
                          >
                            {editTagName.trim() || "Preview"}
                          </span>
                        </div>
                      </Field>
                    </div>
                    <DialogFooter className="gap-2 sm:justify-between">
                      <Button
                        type="button"
                        variant="outline"
                        className="border-bad text-bad hover:bg-bad/10"
                        disabled={tagBusy || editingTagId == null}
                        onClick={() => {
                          if (editingTagId != null) void removeTag(editingTagId);
                        }}
                      >
                        Delete
                      </Button>
                      <div className="flex gap-2">
                        <Button
                          type="button"
                          variant="ghost"
                          disabled={tagBusy}
                          onClick={cancelEditTag}
                        >
                          Cancel
                        </Button>
                        <Button
                          type="button"
                          disabled={tagBusy || !editTagName.trim()}
                          onClick={() => void saveTag()}
                        >
                          {tagBusy ? "Saving…" : "Save"}
                        </Button>
                      </div>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>

                <div className="flex gap-2">
                  <Input
                    className="h-9"
                    value={newTag}
                    onChange={(e) => setNewTag(e.target.value)}
                    placeholder="New tag"
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void addTag();
                      }
                    }}
                  />
                  <FinnColorPicker
                    label="New tag color"
                    value={newTagColor}
                    onChange={setNewTagColor}
                    align="end"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    disabled={tagBusy || !newTag.trim()}
                    onClick={() => void addTag()}
                  >
                    Add
                  </Button>
                </div>
              </div>
            </div>
            ) : null}

            {!catsLoading ? <FinnVanityComponent className="mb-2" /> : null}
          </div>
        </section>

        {/* Detail pane: opens instantaneously from Stage 1 metadata while aggregates & transactions stream in */}
        {selectedId != null ? (() => {
          const cat = selectedCat;
          const monthlyBudget =
            cat && cat.kind === "expense" && !cat.excluded
              ? Number(
                  cat.monthly_budget ??
                    activeDetailPeriod?.monthly_budget ??
                    0,
                )
              : 0;
          const scaledBudget =
            activeDetailPeriod?.budget != null
              ? activeDetailPeriod.budget
              : Math.round(monthlyBudget * scale * 100) / 100;
          const listKnownSpent =
            aggregatesReady && cat
              ? cat.kind === "income"
                ? periodAggs!.incomeByCat[cat.id] ?? 0
                : cat.kind === "transfer"
                  ? periodAggs!.transferByCat[cat.id] ?? 0
                  : periodAggs!.spentByCat[cat.id] ?? 0
              : null;
          const resolvedSpent =
            activeDetailPeriod != null ? activeDetailPeriod.spent : listKnownSpent;

          return (
          <DetailPanelShell width={detailWidth} resize={resizeHandlers}>
            <div className="flex shrink-0 items-center justify-between border-b border-border px-4 py-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="md:hidden"
                onClick={() => {
                  closeTxDetail();
                  setSelectedId(null);
                }}
              >
                Back
              </Button>
              <span className="text-[0.8125rem] font-medium text-muted-foreground max-md:flex-1 max-md:text-center">
                Details
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-8 max-md:invisible"
                aria-label="Close details"
                onClick={() => {
                  closeTxDetail();
                  setSelectedId(null);
                }}
              >
                <X className="size-4" />
              </Button>
            </div>
            <ShimmerBar active={detailPeriodLoading || detailHistoryLoading} />

            {cat ? (
              <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-5 py-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2.5">
                    <FinnColorPicker
                      swatch
                      className="size-6 rounded-md"
                      value={cat.color || DEFAULT_TAG_COLOR}
                      fallback={DEFAULT_TAG_COLOR}
                      label={`Color for ${cat.name}`}
                      onChange={(color) => void saveCategoryColor(cat.id, color)}
                    />
                    <span className="text-xl leading-none">{cat.icon}</span>
                    <h2 className="truncate text-lg font-semibold tracking-[-0.02em]">
                      {cat.name}
                    </h2>
                  </div>
                  {cat.excluded ? (
                    <p
                      className="mt-2 inline-flex rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold"
                      style={{
                        background: "var(--excluded-category)",
                        color: "var(--excluded-category-fg)",
                      }}
                    >
                      Excluded from monthly budget
                    </p>
                  ) : null}
                  {cat.notes?.trim() ? (
                    <p className="mt-2 rounded-lg bg-muted/50 px-2.5 py-2 whitespace-pre-wrap text-[0.8125rem] leading-snug text-muted-foreground">
                      {cat.notes.trim()}
                    </p>
                  ) : null}
                  <p className="mt-2 flex flex-wrap items-center gap-1.5 text-[0.8125rem] text-muted-foreground">
                    <span>Spent · {activeDetailPeriod?.label || periodText}</span>
                    {activeDetailPeriod &&
                    typeof activeDetailPeriod.transaction_count === "number" ? (
                      <span>
                        · {activeDetailPeriod.transaction_count} transaction
                        {activeDetailPeriod.transaction_count === 1 ? "" : "s"}
                      </span>
                    ) : detailPeriodLoading ? (
                      <ShimmerBlock className="h-3.5 w-20 rounded" />
                    ) : null}
                  </p>
                  <div className="mono mt-0.5 flex items-baseline gap-1.5 text-[1.75rem] font-semibold tracking-[-0.03em] tabular-nums">
                    {resolvedSpent != null ? (
                      <span>{money(resolvedSpent)}</span>
                    ) : (
                      <ShimmerBlock className="my-1 h-7 w-28 rounded-lg" />
                    )}
                    {!cat.excluded && scaledBudget > 0 ? (
                      <span className="text-[0.9375rem] font-medium text-muted-foreground">
                        / {money(scaledBudget)}
                      </span>
                    ) : null}
                  </div>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => openEdit(cat)}
                >
                  Edit
                </Button>
              </div>
            ) : (
              <CategoryDetailHeaderSkeleton />
            )}

            <div className="finn-scroll-breath min-h-0 flex-1 overflow-y-auto px-5 py-4">
              {!cat || cat.kind === "expense" ? (
                activeDetailHistory ? (
                  <>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <p className="text-xs font-medium text-muted-foreground">
                        Monthly spend
                      </p>
                    </div>
                    <MonthBars
                      months={activeDetailHistory.months}
                      selectedKeys={selectedChartKeys}
                      onSelect={(key, e) => {
                        const additive = e.metaKey || e.ctrlKey;
                        if (additive) {
                          const anchor =
                            chartAnchorRef.current ||
                            (period.mode === "month"
                              ? period.month
                              : period.mode === "range"
                                ? period.from.slice(0, 7)
                                : key);
                          chartAnchorRef.current = anchor;
                          const bounds = rangeFromMonths(anchor, key);
                          setPeriod({ mode: "range", from: bounds.from, to: bounds.to });
                          return;
                        }
                        chartAnchorRef.current = key;
                        if (period.mode === "month" && period.month === key) {
                          chartAnchorRef.current = null;
                          setPeriod(defaultPeriod());
                          return;
                        }
                        setPeriod({ mode: "month", month: key });
                      }}
                      budget={
                        cat && !cat.excluded && monthlyBudget > 0
                          ? monthlyBudget
                          : undefined
                      }
                    />
                    {activeDetailHistory.years.length > 0 ? (
                      <div className="mt-6 overflow-hidden rounded-xl border border-border">
                        <div className="grid grid-cols-3 gap-2 border-b border-border bg-muted/40 px-3 py-2 text-[0.6875rem] font-medium text-muted-foreground">
                          <span />
                          <span className="text-right">Spent / year</span>
                          <span className="text-right">Avg monthly</span>
                        </div>
                        {activeDetailHistory.years.map((y) => (
                          <div
                            key={y.year}
                            className="finn-table-row grid grid-cols-3 gap-2 border-b border-border/60 px-3 text-[0.8125rem] last:border-0"
                          >
                            <span className="font-medium">{y.year}</span>
                            <span className="mono text-right tabular-nums">{money(y.spent)}</span>
                            <span className="mono text-right tabular-nums text-muted-foreground">
                              {money(y.avg)}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </>
                ) : (
                  <CategoryDetailHistorySkeleton />
                )
              ) : null}

              <div className="mt-6">
                <TransactionSideListToolbar
                  title={`Transactions · ${periodText}`}
                  countLabel={
                    !activeDetailPeriod
                      ? ""
                      : txQuery.trim()
                        ? ` · ${filteredDetailTxs.length} match · ${activeDetailPeriod.transactions.length} loaded`
                        : typeof activeDetailPeriod.transaction_count === "number"
                          ? activeDetailPeriod.transactions.length <
                            activeDetailPeriod.transaction_count
                            ? ` · ${activeDetailPeriod.transactions.length} of ${activeDetailPeriod.transaction_count}`
                            : ` · ${activeDetailPeriod.transaction_count}`
                          : ` · ${activeDetailPeriod.transactions.length}`
                  }
                  amountTotal={shownDetailTxTotal}
                  query={txQuery}
                  onQueryChange={setTxQuery}
                  openHref={openInTransactionsHref}
                  openContext={selectedCat?.name}
                />
                {!activeDetailPeriod && detailPeriodLoading ? (
                  <CategoryDetailTransactionsSkeleton count={5} />
                ) : (
                  <ul className="overflow-hidden rounded-xl border border-border">
                    {filteredDetailTxs.map((t) => (
                      <li key={t.id} className="last:[&>*]:border-b-0">
                        <TransactionRow
                          tx={t}
                          layout={txRowLayout}
                          active={t.id === selectedTxId}
                          depth={0}
                          accounts={accounts}
                          categories={cats}
                          tags={allTags}
                          when={formatTxWhen(t, dateFormat)}
                          onSelect={() => void loadTxDetail(t.id)}
                          onSaveNotes={(notes) => saveRowNotes(t, notes)}
                          onTagsChange={(next) => void setTagsForDetailTx(t, next)}
                          onTagCreated={rememberTag}
                          onCategoryPick={(c) => void setCategoryForDetailTx(t, c)}
                          onCategoryCreated={rememberCategory}
                          onSplit={
                            t.parent_id != null
                              ? undefined
                              : () => void openSplitFromRow(t)
                          }
                          className="hover:bg-black/[0.015]"
                        />
                      </li>
                    ))}
                    {activeDetailPeriod && activeDetailPeriod.transactions.length === 0 ? (
                      <li className="px-3 py-8 text-center text-sm text-muted-foreground">
                        No transactions in this category for the selected period.
                      </li>
                    ) : activeDetailPeriod && filteredDetailTxs.length === 0 ? (
                      <li className="px-3 py-8 text-center text-sm text-muted-foreground">
                        No transactions match “{txQuery.trim()}”.
                        {detailTxHasMore ? " Try loading more." : ""}
                      </li>
                    ) : null}
                  </ul>
                )}
                {detailTxHasMore ? (
                  <div className="mt-3 flex justify-center">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8"
                      disabled={txLoadingMore}
                      onClick={() => void loadMoreDetailTxs()}
                    >
                      {txLoadingMore ? "Loading…" : "Load more…"}
                    </Button>
                  </div>
                ) : null}
              </div>

            </div>

            {selectedTxId != null ? (
              <>
                <button
                  type="button"
                  aria-label="Dismiss transaction details"
                  className="absolute inset-0 z-20 bg-black/40 backdrop-blur-[1px] transition-opacity"
                  onClick={closeTxDetail}
                />
                <div className="absolute inset-y-3 left-5 right-0 z-30 flex min-h-0 overflow-hidden rounded-l-2xl border border-border bg-card shadow-[0_16px_48px_rgba(16,24,40,0.28)] md:left-8">
                  {txLoading && !txSelected ? (
                    <div className="flex h-full flex-1 flex-col gap-3 p-5">
                      <ShimmerBlock className="h-5 w-40 rounded" />
                      <ShimmerBlock className="h-9 w-full rounded-lg" />
                      <ShimmerBlock className="h-9 w-full rounded-lg" />
                      <ShimmerBlock className="h-24 w-full rounded-lg" />
                    </div>
                  ) : txSelected && txDetail ? (
                    <TransactionDetailPanel
                      detail={txDetail}
                      selected={txSelected}
                      parent={txParent}
                      categories={cats}
                      accounts={accounts}
                      tags={allTags}
                      className="h-full"
                      backLabel="Back"
                      onBack={closeTxDetail}
                      onClose={closeTxDetail}
                      onDetailChange={setTxDetail}
                      onSave={() => void saveTxDetail({ close: true })}
                      onDelete={() => void deleteTx()}
                      onClearNotes={() => void clearTxNotes()}
                      onResetTitle={() => void resetTxTitle()}
                      onAddRecurring={() => {
                        setRecurringSeed(recurringFormFromTransaction(txDetail));
                        setRecurringOpen(true);
                      }}
                      onSplit={() => openSplitEditor(txSelected)}
                      onUnsplit={() => void unsplitParent()}
                      onSelectTx={(id) => void loadTxDetail(id)}
                      onCategoryCreated={rememberCategory}
                      onAccountCreated={rememberAccount}
                      onTagCreated={rememberTag}
                    />
                  ) : null}
                </div>
              </>
            ) : null}
          </DetailPanelShell>
          );
        })() : null}
      </div>

      <RecurringFormDialog
        open={recurringOpen}
        onOpenChange={setRecurringOpen}
        mode="add"
        initial={recurringSeed}
        accounts={accounts}
        onAccountsChange={setAccounts}
        onSaved={async () => {
          toast("Recurring added.", { tone: "good" });
          await refreshAfterTxMutation();
        }}
      />

      <SplitTransactionDialog
        open={splitOpen}
        onOpenChange={(next) => {
          setSplitOpen(next);
          if (!next) {
            setSplitParent(null);
            setSplitErr("");
            setSplitBusy(false);
          }
        }}
        mode={splitParent && isSplitParentTx(splitParent) ? "edit" : "create"}
        parentTitle={splitParent?.title || "Split"}
        parentAmount={splitParent?.amount || 0}
        legs={splitLegs}
        onLegsChange={setSplitLegs}
        categories={cats}
        tags={allTags}
        onCategoryCreated={rememberCategory}
        onTagCreated={rememberTag}
        busy={splitBusy}
        error={splitErr}
        onSave={saveSplit}
      />

      <Dialog
        open={editOpen}
        onOpenChange={(next) => {
          setEditOpen(next);
          if (!next) setEditingCatId(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Edit category</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4">
            <div className="grid grid-cols-[2.5rem_2.5rem_1fr] gap-3">
              <Field label={"\u00a0"}>
                <FinnColorPicker
                  swatch
                  className="size-10 rounded-lg"
                  label="Category color"
                  value={editForm.color}
                  fallback={DEFAULT_TAG_COLOR}
                  onChange={(color) => setEditForm({ ...editForm, color })}
                />
              </Field>
              <Field label="Icon">
                <EmojiPickerField
                  className="size-10"
                  value={editForm.icon}
                  onChange={(icon) => setEditForm({ ...editForm, icon })}
                />
              </Field>
              <Field label="Name">
                <Input
                  className="h-10"
                  value={editForm.name}
                  onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void saveEdit();
                    }
                  }}
                />
              </Field>
            </div>
            <Field label="Kind">
              <SimpleSelect
                value={editForm.kind}
                onValueChange={(kind) =>
                  setEditForm({
                    ...editForm,
                    kind,
                    excluded: kind === "expense" ? editForm.excluded : false,
                  })
                }
                options={[
                  { value: "expense", label: "Expense" },
                  { value: "income", label: "Income" },
                  { value: "transfer", label: "Transfer" },
                ]}
              />
            </Field>
            {editForm.kind === "expense" ? (
              <>
                <div className="flex items-center justify-between gap-3 rounded-xl border border-border px-3 py-2.5">
                  <div className="min-w-0">
                    <p className="text-[0.8125rem] font-medium">Exclude from monthly budget</p>
                  </div>
                  <Switch
                    checked={editForm.excluded}
                    onCheckedChange={(excluded) =>
                      setEditForm({
                        ...editForm,
                        excluded,
                        budget: excluded ? "" : editForm.budget,
                      })
                    }
                  />
                </div>
                {!editForm.excluded ? (
                  <Field label="Monthly budget">
                    <Input
                      className="mono h-10"
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="0 = no budget"
                      value={editForm.budget}
                      onChange={(e) => setEditForm({ ...editForm, budget: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void saveEdit();
                        }
                      }}
                    />
                  </Field>
                ) : null}
              </>
            ) : null}
            <div className="flex min-w-0 flex-col gap-1.5">
              <div className="flex items-baseline justify-between gap-2">
                <label className="text-[0.6875rem] font-medium tracking-wide text-muted-foreground">
                  Notes
                </label>
                <span className="text-[0.6875rem] text-muted-foreground">
                  {editForm.notes.length}/{CATEGORY_NOTES_MAX}
                </span>
              </div>
              <Textarea
                className="min-h-20"
                value={editForm.notes}
                maxLength={CATEGORY_NOTES_MAX}
                placeholder="Optional context for this category"
                onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
              />
            </div>
            {editErr ? <p className="text-sm text-bad">{editErr}</p> : null}
          </div>
          <DialogFooter className="sm:justify-between">
            <Button
              type="button"
              variant="ghost"
              className="text-bad hover:text-bad sm:mr-auto"
              disabled={editBusy || editingCatId == null}
              onClick={() => {
                if (editingCatId != null) void remove(editingCatId);
              }}
            >
              Delete category
            </Button>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" onClick={() => setEditOpen(false)}>
                Cancel
              </Button>
              <Button type="button" disabled={editBusy} onClick={() => void saveEdit()}>
                {editBusy ? "Saving…" : "Save"}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Shell>
  );
}

export default function CategoriesPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-4xl space-y-4 p-6">
          <ShimmerBlock className="h-8 w-44 rounded-lg" />
          <ShimmerBlock className="h-28 w-full rounded-2xl" />
          <CategoryListRowsSkeleton count={6} />
        </div>
      }
    >
      <CategoriesBody />
    </Suspense>
  );
}

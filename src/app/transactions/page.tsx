"use client";

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ChevronDown, Plus, Search, X } from "lucide-react";
import {
  AccountPicker,
  type AccountOption,
} from "@/components/AccountPicker";
import { CategoryPicker, type CategoryOption } from "@/components/CategoryPicker";
import {
  CategorySuggestDebugDialog,
  fetchCategorySuggestDebug,
  type CategorySuggestDebug,
} from "@/components/CategorySuggestDebugDialog";
import {
  normalizeSuggestSource,
  type CategorySuggestSource,
} from "@/components/CategorySuggestHint";
import { Field } from "@/components/desk";
import {
  ShimmerBar,
  ShimmerBlock,
  TransactionListSkeleton,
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
import { useTheme } from "@/components/ThemeProvider";
import { TagPicker, type TagOption } from "@/components/TagPicker";
import {
  emptySplitLegs,
  legsFromChildren,
  SplitTransactionDialog,
  type SplitLegDraft,
} from "@/components/SplitTransactionDialog";
import { TransactionRow } from "@/components/TransactionRow";
import { DetailPanelShell } from "@/components/DetailPanelShell";
import {
  isPendingTx,
  isSplitParentTx,
  TransactionDetailPanel,
} from "@/components/TransactionDetailPanel";
import { toast } from "@/lib/toast";
import { useEscapeToClose } from "@/lib/use-escape-to-close";
import {
  canonicalizeSearchParams,
  filtersFromQueryParams,
  filtersToQueryParams,
  sortFromQueryParams,
  TransactionFilters,
  txListShareParams,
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
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  defaultPeriod,
  hasPeriodParams,
  matchingPeriodShortcut,
  monthDateBounds,
  monthSeedFromYear,
  parsePeriodParams,
  periodBounds,
  periodToSearchParams,
  periodsEqual,
  readStoredPeriod,
  resolvePeriodShortcut,
  writeStoredPeriod,
  type Period,
  type PeriodMode,
} from "@/lib/period";
import type { DateFormat } from "@/lib/date-format";
import {
  dateSectionLabel,
  formatTimeOnly,
  monthKey,
  money,
  todayIso,
} from "@/lib/format";
import {
  fetchJsonCached,
  getCached,
  invalidateCache,
} from "@/lib/client-cache";
import { txRowEstimatePx } from "@/lib/table-density";
import { useResizableDetailPanel } from "@/lib/use-resizable-detail-panel";
import { cn } from "@/lib/utils";

const DETAIL_WIDTH_KEY = "finn.txDetailWidth";
const SUGGEST_CHUNK = 24;

type CategorySuggestionHint = {
  category_id: number;
  category_name: string;
  category_icon: string;
  source: CategorySuggestSource;
};

type Cat = CategoryOption;
type Account = AccountOption;
type Tag = TagOption;
type Tx = {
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
  children?: Tx[];
  split_parent_title?: string | null;
  category_name?: string | null;
  category_icon?: string | null;
  tags?: Tag[];
  recurring?: boolean;
  recurring_id?: number | null;
  recurring_name?: string | null;
  possible_duplicate?: boolean;
  duplicate_confirmed?: boolean;
};

type FlatItem =
  | { type: "header"; key: string; label: string }
  | { type: "row"; key: string; tx: Tx; depth: 0 | 1; splitParent?: boolean };

function findTxInRows(rows: Tx[], id: number): { tx: Tx; parent: Tx | null } | null {
  for (const t of rows) {
    if (t.id === id) {
      // Filtered leaf lists return split legs as top-level rows.
      if (t.parent_id != null && Number(t.parent_id) > 0) {
        return {
          tx: t,
          parent: {
            id: Number(t.parent_id),
            title: t.split_parent_title || "Split",
          } as Tx,
        };
      }
      return { tx: t, parent: null };
    }
    const child = (t.children || []).find((c) => c.id === id);
    if (child) return { tx: child, parent: t };
  }
  return null;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Period from shareable URL (period keys, or legacy date_from/date_to). */
function periodFromTxSearchParams(sp: URLSearchParams): Period | null {
  if (hasPeriodParams(sp)) return parsePeriodParams(sp);
  const from = (sp.get("date_from") || "").trim();
  const to = (sp.get("date_to") || "").trim();
  if (DAY_RE.test(from) && DAY_RE.test(to)) {
    return from <= to ? { mode: "range", from, to } : { mode: "range", from: to, to: from };
  }
  return null;
}

function txShareParams(
  filters: TxFilter[],
  period: Period,
  extras?: { q?: string; sort?: SortKey },
) {
  return periodToSearchParams(
    period,
    txListShareParams(
      filters.filter((f) => f.kind !== "date"),
      extras,
    ),
  );
}

/** List-row when label (rows sit under a date header). */
function rowWhenLabel(t: Tx, fmt: DateFormat): string {
  if (isPendingTx(t)) {
    return formatTimeOnly(t.transacted_at, fmt) || formatTimeOnly(t.posted_at, fmt) || "";
  }
  return formatTimeOnly(t.posted_at, fmt) || "";
}

/** Group transactions into date section headers + rows (Map keeps first-seen order). */
function groupTxByDate(
  txs: Tx[],
  keyPrefix: string,
  splitExpanded: Record<number, boolean>,
  fmt: DateFormat,
): FlatItem[] {
  const map = new Map<string, Tx[]>();
  for (const t of txs) {
    const date = DAY_RE.test(t.date) ? t.date : "unknown";
    const list = map.get(date) || [];
    list.push(t);
    map.set(date, list);
  }
  const out: FlatItem[] = [];
  for (const [date, items] of map) {
    out.push({
      type: "header",
      key: `${keyPrefix}-${date}`,
      label: date === "unknown" ? "Unknown date" : dateSectionLabel(date, fmt),
    });
    for (const tx of items) {
      const kids = tx.children || [];
      const splitParent = kids.length > 0;
      out.push({
        type: "row",
        key: `${keyPrefix}-r-${tx.id}`,
        tx,
        depth: 0,
        splitParent,
      });
      if (splitParent && splitExpanded[tx.id] === true) {
        for (const ch of kids) {
          out.push({
            type: "row",
            key: `${keyPrefix}-c-${ch.id}`,
            tx: ch,
            depth: 1,
          });
        }
      }
    }
  }
  return out;
}

const emptyForm = (keep?: { category_id?: string; account?: string }) => ({
  date: todayIso(),
  title: "",
  amount: "",
  category_id: keep?.category_id || "",
  account: keep?.account || "",
  notes: "",
});

function TransactionsBody() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { dateFormat, tableDensity, txPageSize, txRowLayout } = useTheme();
  const currentMonth = monthKey();
  const currentYear = String(new Date().getFullYear());
  const [rows, setRows] = useState<Tx[]>([]);
  const [total, setTotal] = useState(0);
  const [cats, setCats] = useState<Cat[]>(
    () => getCached<{ categories?: Cat[] }>("meta:categories")?.categories || [],
  );
  const [accounts, setAccounts] = useState<Account[]>(() => {
    const cached = getCached<{ accounts?: Array<Account & { account_type?: string; archived?: number | boolean; color?: string | null }> }>(
      "meta:accounts:all:light",
    );
    return (cached?.accounts || []).map((x) => ({
      id: x.id,
      name: x.name,
      account_type: x.account_type || "other",
      archived: !!x.archived,
      color: x.color || null,
    }));
  });
  const [tags, setTags] = useState<Tag[]>(
    () => getCached<{ tags?: Tag[] }>("meta:tags:light")?.tags || [],
  );
  const [categorySuggestions, setCategorySuggestions] = useState<
    Record<number, CategorySuggestionHint>
  >({});
  const [suggestDebugById, setSuggestDebugById] = useState<
    Record<number, CategorySuggestDebug>
  >({});
  const [suggestDebugOpen, setSuggestDebugOpen] = useState(false);
  const [suggestDebugView, setSuggestDebugView] = useState<CategorySuggestDebug | null>(
    null,
  );
  const [suggestDebugLoading, setSuggestDebugLoading] = useState(false);
  const [suggestingIds, setSuggestingIds] = useState<Record<number, true>>({});
  const suggestAttemptedRef = useRef(new Set<number>());
  const suggestInFlightRef = useRef(new Set<number>());
  const [err, setErr] = useState("");
  const [formErr, setFormErr] = useState("");
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [query, setQuery] = useState(() => (searchParams.get("q") || "").trim());
  const [debouncedQuery, setDebouncedQuery] = useState(() => (searchParams.get("q") || "").trim());
  const [filters, setFilters] = useState<TxFilter[]>(() =>
    filtersFromQueryParams(new URLSearchParams(searchParams.toString())).filter((f) => f.kind !== "date"),
  );
  const [sort, setSort] = useState<SortKey>(() =>
    sortFromQueryParams(new URLSearchParams(searchParams.toString())),
  );
  const [period, setPeriod] = useState<Period>(() => {
    const fromUrl = periodFromTxSearchParams(new URLSearchParams(searchParams.toString()));
    if (fromUrl) return fromUrl;
    return readStoredPeriod() || defaultPeriod();
  });
  const [selectedId, setSelectedId] = useState<number | null>(null);
  useEscapeToClose({
    active: selectedId != null,
    onClose: () => setSelectedId(null),
  });
  const [checked, setChecked] = useState<Record<number, boolean>>({});
  const [detail, setDetail] = useState<Partial<Tx> | null>(null);
  const { detailWidth, splitRef, resizeHandlers } =
    useResizableDetailPanel(DETAIL_WIDTH_KEY);
  const [listLoading, setListLoading] = useState(true);
  const [listSkeleton, setListSkeleton] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [pendingOpen, setPendingOpen] = useState(false);
  const [splitExpanded, setSplitExpanded] = useState<Record<number, boolean>>({});
  const [splitOpen, setSplitOpen] = useState(false);
  const [splitParentId, setSplitParentId] = useState<number | null>(null);
  const [splitLegs, setSplitLegs] = useState<SplitLegDraft[]>([]);
  const [splitErr, setSplitErr] = useState("");
  const [splitBusy, setSplitBusy] = useState(false);
  const [recurringOpen, setRecurringOpen] = useState(false);
  const [recurringSeed, setRecurringSeed] = useState<RecurringFormValues>(() => emptyRecurringForm());
  const [titleOpen, setTitleOpen] = useState(false);
  const [titleValue, setTitleValue] = useState("");
  const [titleErr, setTitleErr] = useState("");
  const [titleBusy, setTitleBusy] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fetchGen = useRef(0);
  const listAbortRef = useRef<AbortController | null>(null);
  const skipUrlWrite = useRef(false);

  const activeShortcut = matchingPeriodShortcut(period);

  const applyPeriod = useCallback((next: Period) => {
    setPeriod(next);
    writeStoredPeriod(next);
  }, []);

  const setPeriodMode = useCallback(
    (mode: PeriodMode) => {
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
      const month =
        period.mode === "month"
          ? period.month
          : period.mode === "year"
            ? `${period.year}-01`
            : period.from.slice(0, 7) || currentMonth;
      const bounds = monthDateBounds(month);
      applyPeriod({
        mode: "range",
        from: period.mode === "range" ? period.from : bounds.from,
        to: period.mode === "range" ? period.to : bounds.to,
      });
    },
    [applyPeriod, currentMonth, currentYear, period],
  );

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQuery(query), 200);
    return () => window.clearTimeout(t);
  }, [query]);

  // URL → state must run before state → URL. React fires effects in source
  // order; if state→URL ran first on an inbound `?account=` click it would
  // replace the URL with period-only params (stale filters) and flash.
  useEffect(() => {
    const sp = new URLSearchParams(searchParams.toString());
    const nextFilters = filtersFromQueryParams(sp).filter((f) => f.kind !== "date");
    const nextSort = sortFromQueryParams(sp);
    const nextQ = (sp.get("q") || "").trim();
    const nextPeriod = periodFromTxSearchParams(sp);
    const openIdRaw = Number(sp.get("id"));
    const openId =
      Number.isInteger(openIdRaw) && openIdRaw > 0 ? openIdRaw : null;
    const withId = (base: URLSearchParams, id: number | null) => {
      const out = new URLSearchParams(base);
      if (id != null) out.set("id", String(id));
      else out.delete("id");
      return out;
    };
    const fromUrl = canonicalizeSearchParams(
      withId(
        txShareParams(nextFilters, nextPeriod || period, { q: nextQ, sort: nextSort }),
        openId,
      ),
    );
    const fromState = canonicalizeSearchParams(
      withId(txShareParams(filters, period, { q: debouncedQuery, sort }), selectedId),
    );
    if (fromUrl === fromState) return;
    skipUrlWrite.current = true;
    setFilters(nextFilters);
    setSort(nextSort);
    setQuery(nextQ);
    setDebouncedQuery(nextQ);
    if (openId != null) setSelectedId(openId);
    if (nextPeriod && !periodsEqual(nextPeriod, period)) {
      setPeriod(nextPeriod);
      writeStoredPeriod(nextPeriod);
    }
  }, [searchParams]); // eslint-disable-line react-hooks/exhaustive-deps -- intentional URL→state sync

  // Keep the address bar shareable: period + filters + sort + search (+ open id).
  useEffect(() => {
    writeStoredPeriod(period);
    if (skipUrlWrite.current) {
      skipUrlWrite.current = false;
      return;
    }
    const next = txShareParams(filters, period, { q: debouncedQuery, sort });
    if (selectedId != null) next.set("id", String(selectedId));
    else next.delete("id");
    const nextStr = canonicalizeSearchParams(next);
    const curStr = canonicalizeSearchParams(new URLSearchParams(searchParams.toString()));
    if (nextStr === curStr) return;
    router.replace(nextStr ? `${pathname}?${nextStr}` : pathname, { scroll: false });
  }, [filters, debouncedQuery, sort, period, selectedId, pathname, router, searchParams]);

  const loadMeta = useCallback(async () => {
    const [c, a, tg] = await Promise.all([
      fetchJsonCached<{ categories?: Cat[] }>("meta:categories", "/api/categories"),
      fetchJsonCached<{
        accounts?: Array<
          Account & {
            account_type?: string;
            archived?: number | boolean;
            color?: string | null;
          }
        >;
      }>("meta:accounts:all:light", "/api/accounts?include_archived=1&light=1"),
      fetchJsonCached<{ tags?: Tag[] }>("meta:tags:light", "/api/tags?light=1").catch(
        () => ({ tags: [] }),
      ),
    ]);
    setCats(c.categories || []);
    setAccounts(
      (a.accounts || []).map((x) => ({
        id: x.id,
        name: x.name,
        account_type: x.account_type || "other",
        archived: !!x.archived,
        color: x.color || null,
      })),
    );
    setTags(tg.tags || []);
  }, []);

  const fetchPage = useCallback(
    async (offset: number, append: boolean, opts?: { force?: boolean }) => {
      const gen = ++fetchGen.current;
      const sp = filtersToQueryParams(filters.filter((f) => f.kind !== "date"), {
        q: debouncedQuery,
        sort,
        limit: txPageSize,
        offset,
      });
      const bounds = periodBounds(period);
      sp.set("date_from", bounds.from);
      sp.set("date_to", bounds.to);
      const queryStr = sp.toString();
      const cacheKey = `tx:list:${queryStr}`;

      if (append) {
        setLoadingMore(true);
      } else {
        listAbortRef.current?.abort();
        const cached = !opts?.force
          ? getCached<{ transactions?: Tx[]; total?: number }>(cacheKey)
          : undefined;
        if (cached) {
          setTotal(Number(cached.total) || 0);
          setRows((cached.transactions || []) as Tx[]);
          setListSkeleton(false);
        } else if (!opts?.force) {
          setListSkeleton(true);
        }
        setListLoading(true);
      }

      const controller = append ? null : new AbortController();
      if (controller) listAbortRef.current = controller;

      try {
        const data = append
          ? await fetch(`/api/transactions?${queryStr}`).then(async (res) => {
              const d = await res.json();
              if (!res.ok) throw new Error(d.error || "Could not load transactions.");
              return d as { transactions?: Tx[]; total?: number };
            })
          : await fetchJsonCached<{ transactions?: Tx[]; total?: number }>(
              cacheKey,
              `/api/transactions?${queryStr}`,
              { force: true, signal: controller?.signal },
            );
        if (gen !== fetchGen.current) return;
        const next = (data.transactions || []) as Tx[];
        setTotal(Number(data.total) || 0);
        setRows((prev) => {
          if (!append) return next;
          const seen = new Set(prev.map((t) => t.id));
          return [...prev, ...next.filter((t) => !seen.has(t.id))];
        });
        if (!append) setListSkeleton(false);
      } catch (e) {
        if ((e as Error)?.name === "AbortError") return;
        throw e;
      } finally {
        if (gen === fetchGen.current) {
          setListLoading(false);
          setLoadingMore(false);
          if (!append) setListSkeleton(false);
        }
      }
    },
    [filters, debouncedQuery, sort, period, txPageSize],
  );

  const reloadList = useCallback(async () => {
    invalidateCache("tx:");
    invalidateCache("budgets:");
    invalidateCache("cat-detail:");
    invalidateCache("tags:period:");
    await fetchPage(0, false, { force: true });
  }, [fetchPage]);

  useEffect(() => {
    loadMeta().catch((e) => setErr(String(e.message || e)));
  }, [loadMeta]);

  useEffect(() => {
    setChecked({});
    fetchPage(0, false).catch((e) => setErr(String(e.message || e)));
    return () => {
      listAbortRef.current?.abort();
    };
  }, [fetchPage]);

  const hasMore = rows.length < total;

  const rememberAccount = (account: Account) => {
    invalidateCache("meta:accounts");
    setAccounts((list) =>
      list.some((a) => a.id === account.id)
        ? list
        : [...list, account].sort((a, b) => {
            const ar = Number(!!a.archived) - Number(!!b.archived);
            if (ar !== 0) return ar;
            const man =
              Number((a.account_type || "") === "manual") -
              Number((b.account_type || "") === "manual");
            if (man !== 0) return man;
            return a.name.localeCompare(b.name);
          }),
    );
  };

  const rememberCategory = (cat: Cat) => {
    invalidateCache("meta:categories");
    invalidateCache("stage1:categories");
    setCats((list) =>
      list.some((c) => c.id === cat.id)
        ? list
        : [...list, cat].sort((a, b) => a.name.localeCompare(b.name)),
    );
  };

  const checkedIds = useMemo(
    () =>
      Object.entries(checked)
        .filter(([, on]) => on)
        .map(([id]) => Number(id))
        .filter((id) => Number.isInteger(id)),
    [checked],
  );

  const loadedCheckedCount = useMemo(
    () => rows.reduce((n, t) => n + (checked[t.id] ? 1 : 0), 0),
    [rows, checked],
  );
  const allLoadedChecked = rows.length > 0 && loadedCheckedCount === rows.length;
  const someLoadedChecked = loadedCheckedCount > 0 && !allLoadedChecked;

  const loadedAmountTotal = useMemo(
    () => rows.reduce((sum, t) => sum + (Number(t.amount) || 0), 0),
    [rows],
  );
  const selectedAmountTotal = useMemo(
    () =>
      rows.reduce((sum, t) => (checked[t.id] ? sum + (Number(t.amount) || 0) : sum), 0),
    [rows, checked],
  );

  const toggleSelectAllLoaded = () => {
    if (allLoadedChecked) {
      setChecked((prev) => {
        const next = { ...prev };
        for (const t of rows) delete next[t.id];
        return next;
      });
      return;
    }
    setChecked((prev) => {
      const next = { ...prev };
      for (const t of rows) next[t.id] = true;
      return next;
    });
  };

  const pendingRows = useMemo(() => rows.filter(isPendingTx), [rows]);

  // Prefetch AI/history category suggestions for loaded uncategorized leaf rows.
  useEffect(() => {
    const live = new Set<number>();
    const toFetch: number[] = [];

    const consider = (t: Tx) => {
      if (t.category_id != null) return;
      live.add(t.id);
      if (suggestAttemptedRef.current.has(t.id) || suggestInFlightRef.current.has(t.id)) {
        return;
      }
      toFetch.push(t.id);
    };

    for (const t of rows) {
      if (isSplitParentTx(t)) {
        for (const ch of t.children || []) consider(ch);
      } else {
        consider(t);
      }
    }

    setCategorySuggestions((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const key of Object.keys(next)) {
        const id = Number(key);
        if (!live.has(id)) {
          delete next[id];
          suggestAttemptedRef.current.delete(id);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    setSuggestingIds((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const key of Object.keys(next)) {
        const id = Number(key);
        if (!live.has(id)) {
          delete next[id];
          changed = true;
        }
      }
      return changed ? next : prev;
    });

    if (!toFetch.length) return;

    let cancelled = false;
    const chunks: number[][] = [];
    for (let i = 0; i < toFetch.length; i += SUGGEST_CHUNK) {
      chunks.push(toFetch.slice(i, i + SUGGEST_CHUNK));
    }

    void (async () => {
      for (const chunk of chunks) {
        if (cancelled) return;
        for (const id of chunk) suggestInFlightRef.current.add(id);
        setSuggestingIds((prev) => {
          const next = { ...prev };
          for (const id of chunk) next[id] = true;
          return next;
        });
        try {
          const res = await fetch("/api/transactions/suggest-category", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ids: chunk }),
          });
          const data = await res.json().catch(() => ({}));
          if (cancelled) return;
          const rowsOut = Array.isArray(data.suggestions) ? data.suggestions : [];
          const byId = new Map<number, CategorySuggestionHint>();
          for (const row of rowsOut) {
            const txId = Number(row?.transaction_id);
            const catId = Number(row?.category_id);
            if (!Number.isInteger(txId) || txId <= 0) continue;
            if (!Number.isInteger(catId) || catId <= 0) continue;
            byId.set(txId, {
              category_id: catId,
              category_name: String(row.category_name || "Suggested"),
              category_icon: String(row.category_icon || "✨"),
              source: normalizeSuggestSource(String(row.source || "")),
            });
          }
          if (data.debug && typeof data.debug === "object") {
            const dbg = data.debug as CategorySuggestDebug;
            setSuggestDebugById((prev) => {
              const next = { ...prev };
              for (const id of chunk) {
                if (live.has(id)) next[id] = dbg;
              }
              return next;
            });
          }
          for (const id of chunk) suggestAttemptedRef.current.add(id);
          if (byId.size) {
            setCategorySuggestions((prev) => {
              const next = { ...prev };
              for (const [id, hint] of byId) {
                if (live.has(id)) next[id] = hint;
              }
              return next;
            });
          }
        } catch {
          // Soft-fail: leave attempted unset so a later list refresh can retry.
        } finally {
          for (const id of chunk) suggestInFlightRef.current.delete(id);
          setSuggestingIds((prev) => {
            let changed = false;
            const next = { ...prev };
            for (const id of chunk) {
              if (next[id]) {
                delete next[id];
                changed = true;
              }
            }
            return changed ? next : prev;
          });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [rows]);

  const pendingFlatItems = useMemo(
    () => groupTxByDate(pendingRows, "pending", splitExpanded, dateFormat),
    [pendingRows, splitExpanded, dateFormat],
  );

  const flatItems = useMemo(() => {
    const posted = rows.filter((t) => !isPendingTx(t));
    if (sort.startsWith("amount")) {
      const out: FlatItem[] = [];
      if (posted.length) {
        out.push({ type: "header", key: "All", label: "Sorted by amount" });
        for (const tx of posted) {
          const kids = tx.children || [];
          const splitParent = kids.length > 0;
          out.push({ type: "row", key: `r-${tx.id}`, tx, depth: 0, splitParent });
          if (splitParent && splitExpanded[tx.id] === true) {
            for (const ch of kids) {
              out.push({ type: "row", key: `c-${ch.id}`, tx: ch, depth: 1 });
            }
          }
        }
      }
      return out;
    }
    return groupTxByDate(posted, "posted", splitExpanded, dateFormat);
  }, [rows, sort, splitExpanded, dateFormat]);

  const rowEstimate = txRowEstimatePx(tableDensity, txRowLayout);
  const sizeForFlatItem = useCallback(
    (item: FlatItem | undefined) => {
      if (!item || item.type === "header") return 36;
      if (item.depth === 1) return Math.max(40, rowEstimate - 6);
      return rowEstimate;
    },
    [rowEstimate],
  );
  const virtualizer = useVirtualizer({
    count: flatItems.length,
    getScrollElement: () => scrollRef.current,
    // Fixed sizes; do not measureElement. Remeasuring when the detail pane
    // steals width made tags/controls wrap and jump every row's height.
    estimateSize: (index) => sizeForFlatItem(flatItems[index]),
    overscan: 16,
  });

  useEffect(() => {
    virtualizer.measure();
  }, [tableDensity, txRowLayout, flatItems.length, virtualizer]);

  const loadMore = () => {
    if (loadingMore || listLoading || !hasMore) return;
    void fetchPage(rows.length, true).catch((e) => setErr(String(e.message || e)));
  };

  const selectedHit = useMemo(
    () => (selectedId == null ? null : findTxInRows(rows, selectedId)),
    [rows, selectedId],
  );
  const selected = selectedHit?.tx || null;
  const selectedParent = selectedHit?.parent || null;

  useEffect(() => {
    if (selected) {
      setDetail({ ...selected, tags: selected.tags ? [...selected.tags] : [] });
    } else {
      setDetail(null);
    }
  }, [selected]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr("");
    const amount = Number(form.amount);
    const res = await fetch("/api/transactions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...form,
        amount,
        category_id: form.category_id || null,
      }),
    });
    const data = await res.json();
    if (!res.ok) return setFormErr(data.error || "Could not save.");
    setForm(emptyForm({ category_id: form.category_id, account: form.account }));
    setOpen(false);
    await reloadList();
    if (data.id) setSelectedId(Number(data.id));
  };

  const saveDetail = async (
    overrides?: Partial<Pick<Tx, "notes">> & { close?: boolean },
  ) => {
    if (!detail?.id || !selected) return false;
    setErr("");
    const notes = overrides?.notes !== undefined ? overrides.notes : detail.notes;
    const isChild =
      !!selectedParent || (selected.parent_id != null && Number(selected.parent_id) > 0);
    const isParent = isSplitParentTx(selected);
    // Split legs lock amount/date/account (edit via parent). Split shells lock amount/category.
    const body: Record<string, unknown> = {
      id: detail.id,
      title: detail.title,
      notes,
      tag_ids: (detail.tags || []).map((t) => t.id),
    };
    if (isChild) {
      body.category_id = detail.category_id ?? null;
    } else if (isParent) {
      body.date = detail.date;
      body.account = detail.account;
    } else {
      body.date = detail.date;
      body.amount = detail.amount;
      body.account = detail.account;
      body.category_id = detail.category_id ?? null;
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
    if (overrides?.notes !== undefined) {
      setDetail({ ...detail, notes: overrides.notes });
    }
    // Reload so active filters / search stay accurate after category or tag edits.
    await reloadList();
    if (overrides?.close) setSelectedId(null);
    return true;
  };

  const clearDetailNotes = async () => {
    if (!detail?.id || !String(detail.notes || "").trim()) return;
    await saveDetail({ notes: "" });
  };

  const resetDetailTitle = async () => {
    if (!detail?.id) return;
    setErr("");
    const res = await fetch("/api/transactions", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: detail.id, resetTitle: true }),
    });
    const data = await res.json();
    if (!res.ok) return setErr(data.error || "Could not reset title.");
    const title = typeof data.title === "string" ? data.title : detail.original_title || detail.title;
    setDetail({ ...detail, title });
    await reloadList();
  };

  const openSplitEditor = (parent: Tx) => {
    const kids = parent.children || [];
    setSplitLegs(
      kids.length
        ? legsFromChildren(kids)
        : emptySplitLegs(parent.title || "Split", parent.amount),
    );
    setSplitParentId(parent.id);
    setSplitErr("");
    setSplitOpen(true);
  };

  const saveSplit = async () => {
    if (splitParentId == null) return;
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
        body: JSON.stringify({ id: splitParentId, legs }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save split.");
      setSplitOpen(false);
      setSplitExpanded((prev) => ({ ...prev, [splitParentId]: true }));
      await reloadList();
    } catch (e) {
      setSplitErr(String((e as Error).message || e));
    } finally {
      setSplitBusy(false);
    }
  };

  const unsplitParent = async (parentId: number) => {
    setErr("");
    const res = await fetch(`/api/transactions/split?id=${parentId}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return setErr((data as { error?: string }).error || "Could not unsplit.");
    await reloadList();
    setSelectedId(parentId);
  };

  const clearChecked = () => setChecked({});

  const remove = async (id: number) => {
    if (!Number.isInteger(id) || id <= 0) return;
    if (!window.confirm("Delete this transaction?")) return;
    setErr("");
    const res = await fetch(`/api/transactions?id=${id}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setErr((data as { error?: string }).error || "Could not delete.");
      return;
    }
    if (selectedId === id) setSelectedId(null);
    setChecked((c) => {
      const next = { ...c };
      delete next[id];
      return next;
    });
    await reloadList();
  };

  const bulkSetCategory = async (categoryId: string) => {
    if (!checkedIds.length) return;
    setErr("");
    const cat = categoryId ? cats.find((c) => String(c.id) === categoryId) || null : null;
    const res = await fetch("/api/transactions", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ids: checkedIds,
        category_id: cat?.id ?? null,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setErr(data.error || "Could not update category.");
      return;
    }
    clearChecked();
    await reloadList();
  };

  const bulkRemove = async () => {
    if (!checkedIds.length) return;
    const n = checkedIds.length;
    if (
      !window.confirm(
        n === 1
          ? "Delete this transaction?"
          : `Delete ${n.toLocaleString()} selected transactions?`,
      )
    ) {
      return;
    }
    setErr("");
    const res = await fetch(`/api/transactions?ids=${checkedIds.join(",")}`, {
      method: "DELETE",
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setErr((data as { error?: string }).error || "Could not delete.");
      return;
    }
    if (selectedId != null && checkedIds.includes(selectedId)) setSelectedId(null);
    clearChecked();
    await reloadList();
  };

  const bulkClearNotes = async () => {
    if (!checkedIds.length) return;
    setErr("");
    const res = await fetch("/api/transactions", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: checkedIds, notes: "" }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setErr((data as { error?: string }).error || "Could not clear notes.");
      return;
    }
    clearChecked();
    await reloadList();
  };

  const patchRowNotesLocal = (id: number, notes: string) => {
    setRows((prev) =>
      prev.map((t) => {
        if (t.id === id) return { ...t, notes };
        if (!t.children?.length) return t;
        return {
          ...t,
          children: t.children.map((c) => (c.id === id ? { ...c, notes } : c)),
        };
      }),
    );
    setDetail((d) => (d?.id === id ? { ...d, notes } : d));
  };

  const saveRowNotes = async (tx: Tx, notes: string) => {
    setErr("");
    const res = await fetch("/api/transactions", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: tx.id, notes }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setErr((data as { error?: string }).error || "Could not update notes.");
      throw new Error((data as { error?: string }).error || "Could not update notes.");
    }
    patchRowNotesLocal(tx.id, notes);
  };

  const openBulkTitle = () => {
    if (!checkedIds.length) return;
    const selected = rows.filter((r) => checkedIds.includes(r.id));
    const titles = [...new Set(selected.map((r) => r.title))];
    setTitleValue(titles.length === 1 ? titles[0] : "");
    setTitleErr("");
    setTitleOpen(true);
  };

  const bulkSetTitle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkedIds.length) return;
    const title = titleValue.trim();
    if (!title) {
      setTitleErr("Enter a title.");
      return;
    }
    setTitleBusy(true);
    setTitleErr("");
    setErr("");
    try {
      const res = await fetch("/api/transactions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: checkedIds, title }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setTitleErr((data as { error?: string }).error || "Could not update title.");
        return;
      }
      setTitleOpen(false);
      clearChecked();
      await reloadList();
    } finally {
      setTitleBusy(false);
    }
  };

  const setCategory = async (tx: Tx, cat: Cat | null) => {
    setErr("");
    const hasCatFilter = filters.some((f) => f.kind === "category");
    // Optimistically update the row when no category filter would remove it.
    if (!hasCatFilter) {
      const patchRow = (row: Tx): Tx =>
        row.id === tx.id
          ? {
              ...row,
              category_id: cat?.id ?? null,
              category_name: cat?.name ?? null,
              category_icon: cat?.icon ?? null,
            }
          : row.children?.length
            ? { ...row, children: row.children.map(patchRow) }
            : row;
      setRows((prev) => prev.map(patchRow));
    }
    const res = await fetch("/api/transactions", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: tx.id,
        category_id: cat?.id ?? null,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setErr(data.error || "Could not update category.");
      await reloadList();
      return;
    }
    setCategorySuggestions((prev) => {
      if (!(tx.id in prev)) return prev;
      const next = { ...prev };
      delete next[tx.id];
      return next;
    });
    suggestAttemptedRef.current.delete(tx.id);
    if (hasCatFilter) {
      await reloadList();
    } else {
      invalidateCache("tx:");
      invalidateCache("budgets:");
      invalidateCache("cat-detail:");
      invalidateCache("tags:period:");
    }
  };

  const acceptCategorySuggestion = (tx: Tx, hint: CategorySuggestionHint) => {
    const fromList = cats.find((c) => c.id === hint.category_id);
    void setCategory(
      tx,
      fromList || {
        id: hint.category_id,
        name: hint.category_name,
        icon: hint.category_icon,
        kind: "expense",
      },
    );
  };

  const openSuggestDebug = async (txId: number) => {
    const cached = suggestDebugById[txId];
    if (cached) {
      setSuggestDebugView(cached);
      setSuggestDebugOpen(true);
      return;
    }
    setSuggestDebugView(null);
    setSuggestDebugOpen(true);
    setSuggestDebugLoading(true);
    try {
      const dbg = await fetchCategorySuggestDebug(txId);
      setSuggestDebugView(dbg);
      if (dbg) {
        setSuggestDebugById((prev) => ({ ...prev, [txId]: dbg }));
      }
    } catch {
      setSuggestDebugView(null);
    } finally {
      setSuggestDebugLoading(false);
    }
  };

  const filterByAccount = (accountName: string) => {
    const value = accountName.trim() || "__none__";
    setFilters((prev) => {
      const existing = prev.find((f) => f.kind === "account");
      if (existing) {
        if (existing.values.includes(value)) return prev;
        return prev.map((f) =>
          f.id === existing.id ? { ...f, values: [...f.values, value] } : f,
        );
      }
      const next: TxFilter = {
        id: `f_${Math.random().toString(36).slice(2, 9)}`,
        kind: "account",
        values: [value],
      };
      return [...prev, next];
    });
  };

  const bulkSetAccount = async (account: Account | null) => {
    if (!checkedIds.length) return;
    setErr("");
    const res = await fetch("/api/transactions", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ids: checkedIds,
        account: account?.name ?? "",
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setErr(data.error || "Could not update account.");
      return;
    }
    clearChecked();
    await reloadList();
  };

  const setTagsForTx = async (tx: Tx, next: Tag[]) => {
    const hasTagFilter = filters.some((f) => f.kind === "tag");
    if (!hasTagFilter) {
      const patchRow = (row: Tx): Tx =>
        row.id === tx.id
          ? { ...row, tags: next }
          : row.children?.length
            ? { ...row, children: row.children.map(patchRow) }
            : row;
      setRows((prev) => prev.map(patchRow));
    }
    const res = await fetch("/api/transactions", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: tx.id, tag_ids: next.map((t) => t.id) }),
    });
    const data = await res.json();
    if (!res.ok) {
      setErr(data.error || "Could not update tags.");
      await reloadList();
      return;
    }
    if (hasTagFilter) {
      await reloadList();
    } else {
      invalidateCache("tx:");
      invalidateCache("tags:period:");
    }
  };

  /** Tags present on every selected transaction (intersection). */
  const bulkCommonTags = useMemo(() => {
    if (!checkedIds.length) return [] as Tag[];
    let commonIds: number[] | null = null;
    const byId = new Map<number, Tag>();
    for (const id of checkedIds) {
      const hit = findTxInRows(rows, id);
      const list = hit?.tx.tags || [];
      for (const t of list) byId.set(t.id, t);
      const ids = list.map((t) => t.id);
      if (commonIds == null) {
        commonIds = ids;
      } else {
        const keep = new Set(ids);
        commonIds = commonIds.filter((x) => keep.has(x));
      }
    }
    if (!commonIds?.length) return [] as Tag[];
    return commonIds
      .map((id) => byId.get(id)!)
      .filter(Boolean)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [checkedIds, rows]);

  const bulkSetTags = async (next: Tag[]) => {
    if (!checkedIds.length) return;
    const prevIds = new Set(bulkCommonTags.map((t) => t.id));
    const nextIds = new Set(next.map((t) => t.id));
    const add_tag_ids = [...nextIds].filter((id) => !prevIds.has(id));
    const remove_tag_ids = [...prevIds].filter((id) => !nextIds.has(id));
    if (!add_tag_ids.length && !remove_tag_ids.length) return;
    setErr("");
    const res = await fetch("/api/transactions", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: checkedIds, add_tag_ids, remove_tag_ids }),
    });
    const data = await res.json();
    if (!res.ok) {
      setErr(data.error || "Could not update tags.");
      return;
    }
    await reloadList();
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
          aria-label="Add manually"
        >
          <Plus className="size-4 stroke-[1.75]" />
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add transaction</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Date">
              <Input
                type="date"
                className="h-9"
                value={form.date}
                onChange={(e) => setForm({ ...form, date: e.target.value })}
              />
            </Field>
            <Field label="Amount">
              <Input
                className="h-9"
                type="number"
                step="0.01"
                placeholder="-24.50"
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
              />
            </Field>
          </div>
          <Field label="Title">
            <Input
              className="h-9"
              value={form.title}
              placeholder="Farmers market"
              onChange={(e) => setForm({ ...form, title: e.target.value })}
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Category">
              <CategoryPicker
                className="w-full"
                trigger="field"
                categories={cats}
                categoryId={form.category_id ? Number(form.category_id) : null}
                categoryName={
                  cats.find((c) => String(c.id) === form.category_id)?.name || null
                }
                categoryIcon={
                  cats.find((c) => String(c.id) === form.category_id)?.icon || null
                }
                suggestFor={
                  form.title.trim()
                    ? {
                        draft: {
                          date: form.date,
                          title: form.title.trim(),
                          amount: Number(form.amount) || 0,
                          account: form.account || "",
                          notes: form.notes || "",
                        },
                      }
                    : null
                }
                onPick={(cat) =>
                  setForm({ ...form, category_id: cat ? String(cat.id) : "" })
                }
                onCreated={rememberCategory}
              />
            </Field>
            <Field label="Account">
              <AccountPicker
                className="w-full"
                trigger="field"
                accounts={accounts}
                accountName={form.account}
                onPick={(account) =>
                  setForm({ ...form, account: account?.name ?? "" })
                }
                onCreated={rememberAccount}
              />
            </Field>
          </div>
          {formErr && <p className="text-sm text-bad">{formErr}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );

  return (
    <Shell
      title="Transactions"
      layout="fill"
      toolbar={
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
          <TransactionFilters
            filters={filters}
            onChange={setFilters}
            sort={sort}
            onSortChange={setSort}
            accounts={accounts}
            categories={cats}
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
              {[
                { value: "month", label: "Month" },
                { value: "year", label: "Year" },
                { value: "range", label: "Range" },
              ].map((m) => (
                <button
                  key={m.value}
                  type="button"
                  onClick={() => setPeriodMode(m.value as PeriodMode)}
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
        </div>
      }
      actions={addDialog}
    >
      {err && (
        <p className="border-b border-border bg-rose-50 px-4 py-2 text-sm text-bad">{err}</p>
      )}

      <div ref={splitRef} className="flex min-h-0 flex-1">
        {/* List pane: full width until a row is selected */}
        <section
          className={cn(
            "flex min-h-0 min-w-0 flex-1 flex-col bg-card",
            selected && "hidden border-r border-border md:flex",
          )}
        >
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-1.5 text-[0.6875rem] text-muted-foreground">
            <div className="flex min-w-0 items-center gap-2.5">
              <Checkbox
                className="size-[18px] rounded-[5px] [&_svg]:size-3.5"
                checked={allLoadedChecked ? true : someLoadedChecked ? "indeterminate" : false}
                onCheckedChange={() => toggleSelectAllLoaded()}
                disabled={rows.length === 0}
                aria-label={allLoadedChecked ? "Deselect all" : "Select all loaded"}
                title={allLoadedChecked ? "Deselect all" : "Select all loaded"}
              />
              {listSkeleton && listLoading ? (
                <ShimmerBlock className="h-3.5 w-32 rounded" />
              ) : (
                <span>
                  {filters.length > 0 || debouncedQuery.trim()
                    ? `${rows.length.toLocaleString()} of ${total.toLocaleString()} transactions`
                    : rows.length < total
                      ? `${rows.length.toLocaleString()} of ${total.toLocaleString()} transactions`
                      : `${total.toLocaleString()} transaction${total === 1 ? "" : "s"}`}
                  {filters.length > 0
                    ? ` · ${filters.length} filter${filters.length === 1 ? "" : "s"}`
                    : ""}
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-3">
              {rows.length > 0 ? (
                <span
                  className={cn(
                    "tabular-nums font-medium",
                    (loadedCheckedCount > 0 ? selectedAmountTotal : loadedAmountTotal) > 0
                      ? "text-good"
                      : "text-foreground",
                  )}
                  title={
                    loadedCheckedCount > 0
                      ? "Net total of selected loaded transactions"
                      : "Net total of loaded transactions"
                  }
                >
                  {money(loadedCheckedCount > 0 ? selectedAmountTotal : loadedAmountTotal)}
                  {loadedCheckedCount > 0 ? (
                    <span className="ml-1 font-normal text-muted-foreground">selected</span>
                  ) : rows.length < total ? (
                    <span className="ml-1 font-normal text-muted-foreground">loaded</span>
                  ) : null}
                </span>
              ) : null}
              {filters.length > 0 && (
                <button
                  type="button"
                  className="font-medium text-foreground hover:underline"
                  onClick={() => setFilters([])}
                >
                  Clear filters
                </button>
              )}
            </div>
          </div>
          <ShimmerBar active={listLoading || loadingMore} />
          <div className="relative flex min-h-0 flex-1 flex-col">
            <div className="relative min-h-0 flex-1">
              <div
                ref={scrollRef}
                className="finn-scroll-breath absolute inset-0 overflow-y-auto [scrollbar-gutter:stable]"
              >
              {!(listSkeleton && listLoading) && pendingRows.length > 0 ? (
                <div className="border-b border-border px-3 py-3">
                  <div
                    className={cn(
                      "overflow-hidden rounded-xl border border-amber-500/40 bg-amber-500/[0.07] shadow-[inset_0_1px_0_rgba(245,158,11,0.12)]",
                      "ring-1 ring-amber-500/15 dark:border-amber-400/35 dark:bg-amber-400/[0.08] dark:ring-amber-400/10",
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => setPendingOpen((v) => !v)}
                      className="flex w-full items-center gap-2 border-b border-amber-500/20 bg-amber-500/[0.08] px-3 py-2.5 text-left text-xs font-semibold text-amber-950 transition-colors hover:bg-amber-500/15 dark:border-amber-400/20 dark:text-amber-100 dark:hover:bg-amber-400/15"
                      aria-expanded={pendingOpen}
                    >
                      <ChevronDown
                        className={cn(
                          "size-4 text-amber-800/70 transition-transform dark:text-amber-200/70",
                          !pendingOpen && "-rotate-90",
                        )}
                      />
                      <span className="inline-flex items-center gap-1.5">
                        <span className="inline-flex h-5 items-center rounded-full bg-amber-500/25 px-2 text-[0.625rem] font-semibold uppercase tracking-[0.04em] text-amber-900 dark:bg-amber-400/20 dark:text-amber-100">
                          Pending
                        </span>
                        <span className="font-medium text-amber-900/70 dark:text-amber-100/70">
                          {pendingRows.length} transaction
                          {pendingRows.length === 1 ? "" : "s"}
                        </span>
                      </span>
                    </button>
                    {pendingOpen ? (
                      <div className="bg-amber-500/[0.03] dark:bg-amber-400/[0.04]">
                        {pendingFlatItems.map((item) => {
                          if (item.type === "header") {
                            return (
                              <div
                                key={item.key}
                                className="border-b border-amber-500/15 px-4 pt-2.5 pb-1 text-xs font-semibold text-amber-900/65 dark:border-amber-400/15 dark:text-amber-100/65"
                              >
                                {item.label}
                              </div>
                            );
                          }
                          const t = item.tx;
                          const splitParent = !!item.splitParent;
                          const hint =
                            t.category_id == null
                              ? categorySuggestions[t.id]
                              : undefined;
                          const suggestLoading =
                            t.category_id == null && !hint && !!suggestingIds[t.id];
                          return (
                            <TransactionRow
                              key={item.key}
                              tx={t}
                              layout={txRowLayout}
                              active={t.id === selectedId}
                              depth={item.depth}
                              splitParent={splitParent}
                              splitExpanded={splitExpanded[t.id] === true}
                              onToggleSplitExpand={() =>
                                setSplitExpanded((prev) => ({
                                  ...prev,
                                  [t.id]: !prev[t.id],
                                }))
                              }
                              when={
                                item.depth === 1 ? "" : rowWhenLabel(t, dateFormat)
                              }
                              showWhen
                              showCheckbox
                              checked={!!checked[t.id]}
                              onCheckedChange={(v) =>
                                setChecked((c) => ({ ...c, [t.id]: v }))
                              }
                              forcePendingBadge
                              accounts={accounts}
                              categories={cats}
                              tags={tags}
                              suggestHint={hint}
                              suggestLoading={suggestLoading}
                              onAcceptSuggest={
                                hint
                                  ? () => acceptCategorySuggestion(t, hint)
                                  : undefined
                              }
                              onInspectSuggest={() => void openSuggestDebug(t.id)}
                              onSelect={() =>
                                setSelectedId((id) => (id === t.id ? null : t.id))
                              }
                              onSaveNotes={(notes) => saveRowNotes(t, notes)}
                              onTagsChange={(next) => void setTagsForTx(t, next)}
                              onTagCreated={(tag) =>
                                setTags((list) =>
                                  list.some((x) => x.id === tag.id)
                                    ? list
                                    : [...list, tag].sort((a, b) =>
                                        a.name.localeCompare(b.name),
                                      ),
                                )
                              }
                              onCategoryPick={(cat) => void setCategory(t, cat)}
                              onCategoryCreated={rememberCategory}
                              onSplit={
                                item.depth === 1
                                  ? undefined
                                  : () => openSplitEditor(t)
                              }
                              onAccountClick={filterByAccount}
                              className="border-amber-500/15 last:border-b-0 dark:border-amber-400/15"
                              style={{
                                minHeight:
                                  item.depth === 1
                                    ? Math.max(40, rowEstimate - 6)
                                    : rowEstimate,
                              }}
                            />
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {listSkeleton && listLoading ? (
                <TransactionListSkeleton layout={txRowLayout} groups={3} rowsPerGroup={4} />
              ) : rows.length === 0 && !listLoading ? (
                <p className="px-6 py-16 text-center text-sm text-muted-foreground">
                  {total === 0 && !filters.length && !debouncedQuery.trim()
                    ? "No transactions yet. Use + to add one, or sync SimpleFIN in Settings."
                    : filters.length > 0 || debouncedQuery
                      ? "No matches for those filters."
                      : "No matches for that search."}
                </p>
              ) : flatItems.length === 0 && pendingRows.length > 0 ? (
                <p className="px-6 py-10 text-center text-sm text-muted-foreground">
                  No posted transactions in this view; expand Pending above.
                </p>
              ) : (
                <div
                  className="relative w-full"
                  style={{ height: `${virtualizer.getTotalSize()}px` }}
                >
                  {virtualizer.getVirtualItems().map((vItem) => {
                    const item = flatItems[vItem.index];
                    if (!item) return null;
                    if (item.type === "header") {
                      return (
                        <div
                          key={item.key}
                          data-index={vItem.index}
                          className="absolute top-0 left-0 flex w-full items-end border-b border-table-divider bg-card/95 pt-3 pr-10 pb-1.5 pl-4 text-xs font-semibold text-muted-foreground backdrop-blur"
                          style={{
                            height: `${vItem.size}px`,
                            transform: `translateY(${vItem.start}px)`,
                          }}
                        >
                          {item.label}
                        </div>
                      );
                    }
                    const t = item.tx;
                    const splitParent = !!item.splitParent;
                    const hint =
                      t.category_id == null ? categorySuggestions[t.id] : undefined;
                    const suggestLoading =
                      t.category_id == null && !hint && !!suggestingIds[t.id];
                    return (
                      <div
                        key={item.key}
                        data-index={vItem.index}
                        className="absolute top-0 left-0 w-full"
                        style={{
                          height: `${vItem.size}px`,
                          transform: `translateY(${vItem.start}px)`,
                        }}
                      >
                        <TransactionRow
                          tx={t}
                          layout={txRowLayout}
                          active={t.id === selectedId}
                          depth={item.depth}
                          splitParent={splitParent}
                          splitExpanded={splitExpanded[t.id] === true}
                          onToggleSplitExpand={() =>
                            setSplitExpanded((prev) => ({
                              ...prev,
                              [t.id]: !prev[t.id],
                            }))
                          }
                          when={item.depth === 1 ? "" : rowWhenLabel(t, dateFormat)}
                          showWhen
                          showCheckbox
                          checked={!!checked[t.id]}
                          onCheckedChange={(v) =>
                            setChecked((c) => ({ ...c, [t.id]: v }))
                          }
                          accounts={accounts}
                          categories={cats}
                          tags={tags}
                          suggestHint={hint}
                          suggestLoading={suggestLoading}
                          onAcceptSuggest={
                            hint ? () => acceptCategorySuggestion(t, hint) : undefined
                          }
                          onInspectSuggest={() => void openSuggestDebug(t.id)}
                          onSelect={() =>
                            setSelectedId((id) => (id === t.id ? null : t.id))
                          }
                          onSaveNotes={(notes) => saveRowNotes(t, notes)}
                          onTagsChange={(next) => void setTagsForTx(t, next)}
                          onTagCreated={(tag) =>
                            setTags((list) =>
                              list.some((x) => x.id === tag.id)
                                ? list
                                : [...list, tag].sort((a, b) =>
                                    a.name.localeCompare(b.name),
                                  ),
                            )
                          }
                          onCategoryPick={(cat) => void setCategory(t, cat)}
                          onCategoryCreated={rememberCategory}
                          onSplit={
                            item.depth === 1 ? undefined : () => openSplitEditor(t)
                          }
                          onAccountClick={filterByAccount}
                          className="h-full"
                        />
                      </div>
                    );
                  })}
                </div>
              )}
              {hasMore ? (
                <div className="flex justify-center px-4 py-4">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8"
                    disabled={loadingMore || listLoading}
                    onClick={loadMore}
                  >
                    {loadingMore ? "Loading…" : "Load more…"}
                  </Button>
                </div>
              ) : null}
              {!listLoading ? <FinnVanityComponent className="mb-2" /> : null}
              </div>
            </div>
            {checkedIds.length > 0 ? (
              <div className="pointer-events-none absolute inset-x-0 bottom-4 z-30 flex justify-center px-4">
                <div className="pointer-events-auto flex max-w-full flex-wrap items-center gap-2 rounded-2xl border border-border bg-card px-3 py-2 shadow-[0_8px_30px_rgba(0,0,0,0.12)]">
                  <span className="whitespace-nowrap px-1 text-xs font-medium text-foreground">
                    {checkedIds.length.toLocaleString()} selected
                  </span>
                  <CategoryPicker
                    categories={cats}
                    categoryId={null}
                    trigger="button"
                    preferAbove
                    onPick={(cat) => void bulkSetCategory(cat ? String(cat.id) : "")}
                    onCreated={rememberCategory}
                  />
                  <AccountPicker
                    accounts={accounts}
                    accountName={null}
                    trigger="button"
                    preferAbove
                    onPick={(account) => void bulkSetAccount(account)}
                    onCreated={rememberAccount}
                  />
                  <TagPicker
                    tags={tags}
                    selected={bulkCommonTags}
                    trigger="button"
                    preferAbove
                    onChange={(next) => void bulkSetTags(next)}
                    onCreated={(tag) =>
                      setTags((list) =>
                        list.some((x) => x.id === tag.id)
                          ? list
                          : [...list, tag].sort((a, b) => a.name.localeCompare(b.name)),
                      )
                    }
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8"
                    onClick={openBulkTitle}
                  >
                    Edit title
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8"
                    onClick={() => void bulkClearNotes()}
                  >
                    Clear notes
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    className="h-8"
                    onClick={bulkRemove}
                  >
                    Delete
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-8 text-muted-foreground"
                    onClick={clearChecked}
                  >
                    Clear
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        </section>

        {/* Detail pane: only when a row is selected */}
        {selected && detail ? (
          <DetailPanelShell width={detailWidth} resize={resizeHandlers}>
            <TransactionDetailPanel
              detail={detail}
              selected={selected}
              parent={selectedParent}
              categories={cats}
              accounts={accounts}
              tags={tags}
              backLabel="Back"
              backClassName="md:hidden"
              closeClassName="max-md:invisible"
              onBack={() => setSelectedId(null)}
              onClose={() => setSelectedId(null)}
              onDetailChange={setDetail}
              onSave={() => void saveDetail({ close: true })}
              onDelete={() => void remove(selected.id)}
              onClearNotes={() => void clearDetailNotes()}
              onResetTitle={() => void resetDetailTitle()}
              onAddRecurring={() => {
                setRecurringSeed(recurringFormFromTransaction(detail));
                setRecurringOpen(true);
              }}
              onSplit={() => openSplitEditor(selected)}
              onUnsplit={() => void unsplitParent(selected.id)}
              onSelectTx={setSelectedId}
              onCategoryCreated={rememberCategory}
              onAccountCreated={rememberAccount}
              onTagCreated={(tag) =>
                setTags((list) =>
                  list.some((t) => t.id === tag.id)
                    ? list
                    : [...list, tag].sort((a, b) => a.name.localeCompare(b.name)),
                )
              }
            />
          </DetailPanelShell>
        ) : null}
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
          await reloadList();
        }}
      />

      <CategorySuggestDebugDialog
        open={suggestDebugOpen}
        onOpenChange={setSuggestDebugOpen}
        debug={suggestDebugView}
        loading={suggestDebugLoading}
      />

      <SplitTransactionDialog
        open={splitOpen}
        onOpenChange={(next) => {
          setSplitOpen(next);
          if (!next) {
            setSplitErr("");
            setSplitBusy(false);
          }
        }}
        mode={
          splitParentId != null &&
          (findTxInRows(rows, splitParentId)?.tx.children?.length || 0) > 0
            ? "edit"
            : "create"
        }
        parentTxId={splitParentId}
        parentTitle={
          splitParentId != null
            ? findTxInRows(rows, splitParentId)?.tx.title || "Split"
            : "Split"
        }
        parentAmount={
          splitParentId != null
            ? findTxInRows(rows, splitParentId)?.tx.amount || 0
            : 0
        }
        parentDate={
          splitParentId != null
            ? findTxInRows(rows, splitParentId)?.tx.date
            : undefined
        }
        parentAccount={
          splitParentId != null
            ? findTxInRows(rows, splitParentId)?.tx.account || ""
            : undefined
        }
        legs={splitLegs}
        onLegsChange={setSplitLegs}
        categories={cats}
        tags={tags}
        onCategoryCreated={rememberCategory}
        onTagCreated={(tag) =>
          setTags((list) =>
            list.some((t) => t.id === tag.id)
              ? list
              : [...list, tag].sort((a, b) => a.name.localeCompare(b.name)),
          )
        }
        busy={splitBusy}
        error={splitErr}
        onSave={saveSplit}
      />

      <Dialog
        open={titleOpen}
        onOpenChange={(next) => {
          setTitleOpen(next);
          if (!next) {
            setTitleErr("");
            setTitleBusy(false);
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Edit title</DialogTitle>
          </DialogHeader>
          <form onSubmit={bulkSetTitle} className="grid gap-3">
            <Field label="Title">
              <Input
                className="h-9"
                value={titleValue}
                onChange={(e) => setTitleValue(e.target.value)}
                placeholder="Transaction title"
                autoFocus
                required
              />
            </Field>
            {titleErr ? <p className="text-sm text-bad">{titleErr}</p> : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setTitleOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={titleBusy}>
                {titleBusy ? "Saving…" : "Save"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Shell>
  );
}

export default function TransactionsPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-5xl p-4">
          <ShimmerBlock className="mb-3 h-8 w-48 rounded-lg" />
          <TransactionListSkeleton groups={3} rowsPerGroup={4} />
        </div>
      }
    >
      <TransactionsBody />
    </Suspense>
  );
}

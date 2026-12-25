"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CategoryPicker, type CategoryOption } from "@/components/CategoryPicker";
import {
  AMBER,
  AMBER_FILL,
  GOOD,
  GOOD_FILL,
  MonthSpendArea,
  MonthSpendBars,
  NetFlowBars,
  NetWorthArea,
  SpendTrack,
  spendPercent,
} from "@/components/charts";
import { MonthFlowSankey } from "@/components/MonthFlowSankey";
import {
  PeriodShortcutsMenu,
  PeriodValuePicker,
  periodModeBtnClass,
  periodModeTrackClass,
} from "@/components/PeriodPickers";
import { txListShareParams, type TxFilter } from "@/components/TransactionFilters";
import { Panel, ShimmerText } from "@/components/desk";
import { Shell } from "@/components/Shell";
import { useTheme } from "@/components/ThemeProvider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { SimpleSelect } from "@/components/ui/simple-select";
import { formatDate } from "@/lib/date-format";
import { money, monthKey } from "@/lib/format";
import {
  defaultPeriod,
  matchingPeriodShortcut,
  monthDateBounds,
  monthSeedFromYear,
  periodBounds,
  periodLabel,
  periodQuery,
  periodToSearchParams,
  periodsEqual,
  readStoredPeriod,
  resolvePeriodShortcut,
  writeStoredPeriod,
  type Period,
  type PeriodMode,
} from "@/lib/period";
import { readPendingCopilotImport } from "@/lib/copilot-import";
import { cn } from "@/lib/utils";

type ReviewTx = {
  id: number;
  date: string;
  posted_at?: number | null;
  transacted_at?: number | null;
  created_at?: number | null;
  title: string;
  amount: number;
  account: string;
  category_id: number | null;
  category_name: string | null;
  category_icon: string | null;
};

type FlowNode = {
  id: number;
  name: string;
  amount: number;
  categoryId?: number | null;
  excluded?: boolean;
};

type FlowBar = {
  key: string;
  label: string;
  net: number;
};

type FlowData = {
  income: FlowNode[];
  expenses: FlowNode[];
  label?: string;
  grain?: "day" | "month";
  bars?: FlowBar[];
  totals?: {
    income: number;
    expense: number;
    net: number;
    uncategorized?: { net: number; in: number; out: number; count: number };
  };
};

type CashFlowView = "sankey" | "bars";

type DashboardData = {
  month: string;
  spending: {
    spent: number;
    budgeted: number;
    remaining: number;
    days: { day: number; date: string; spent: number }[];
  };
  netWorth: {
    total: number;
    hasBalances: boolean;
    accounts: { id: number; name: string; balance: number }[];
    series: { day: string; total: number }[];
  };
  income: number;
  flows: FlowData;
  topCategories: { id: number; name: string; icon: string; threshold: number; spent: number }[];
  review: ReviewTx[];
  reviewTotal: number;
};

const PERIOD_MODES: { value: PeriodMode; label: string }[] = [
  { value: "month", label: "Month" },
  { value: "year", label: "Year" },
  { value: "range", label: "Range" },
];

type SpendChartMode = "bar" | "area";
type NwScale = "1M" | "3M" | "6M" | "YTD" | "1Y" | "5Y" | "All";
type DashCatSort = "consumed" | "spent" | "name";

const DASH_CAT_SORT_OPTIONS: { value: DashCatSort; label: string }[] = [
  { value: "consumed", label: "Used %" },
  { value: "spent", label: "Spent" },
  { value: "name", label: "Name" },
];

const NW_SCALES: { id: NwScale; label: string; days: number | null }[] = [
  { id: "1M", label: "1M", days: 31 },
  { id: "3M", label: "3M", days: 93 },
  { id: "6M", label: "6M", days: 186 },
  { id: "YTD", label: "YTD", days: null },
  { id: "1Y", label: "1Y", days: 366 },
  { id: "5Y", label: "5Y", days: 1826 },
  { id: "All", label: "All", days: null },
];

const SANKEY_LS_KEY = "finn-dashboard-sankey-open";
const CASH_FLOW_VIEW_KEY = "finn-dashboard-cash-flow-view";
const SANKEY_INCLUDE_EXCLUDED_KEY = "finn-dashboard-sankey-include-excluded";
const SPEND_OPEN_KEY = "finn-dashboard-spend-open";
const NET_WORTH_OPEN_KEY = "finn-dashboard-networth-open";

function filterNetWorthSeries(
  series: { day: string; total: number }[],
  scale: NwScale,
): { day: string; total: number }[] {
  if (scale === "All") return series;
  if (scale === "YTD") {
    const start = `${new Date().getFullYear()}-01-01`;
    return series.filter((p) => p.day >= start);
  }
  const conf = NW_SCALES.find((s) => s.id === scale);
  if (!conf?.days) return series;
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - conf.days);
  const key = `${cutoff.getFullYear()}-${String(cutoff.getMonth() + 1).padStart(2, "0")}-${String(cutoff.getDate()).padStart(2, "0")}`;
  return series.filter((p) => p.day >= key);
}

export default function DashboardPage() {
  const router = useRouter();
  const { dateFormat } = useTheme();
  const [data, setData] = useState<DashboardData | null>(null);
  const [cats, setCats] = useState<CategoryOption[]>([]);
  const [err, setErr] = useState("");
  const [showBudgetPct, setShowBudgetPct] = useState(false);
  const [spendMode, setSpendMode] = useState<SpendChartMode>("bar");
  const [nwScale, setNwScale] = useState<NwScale>("YTD");
  const [dashCatSort, setDashCatSort] = useState<DashCatSort>("consumed");
  const [spendOpen, setSpendOpen] = useState(false);
  const [netWorthOpen, setNetWorthOpen] = useState(false);
  const [sankeyOpen, setSankeyOpen] = useState(true);
  const [cashFlowView, setCashFlowView] = useState<CashFlowView>("sankey");
  const [includeExcludedExpenses, setIncludeExcludedExpenses] = useState(false);
  const [flowPeriod, setFlowPeriod] = useState<Period>(() => defaultPeriod());
  const [flowPeriodReady, setFlowPeriodReady] = useState(false);
  const [flows, setFlows] = useState<FlowData | null>(null);
  const [flowsLoading, setFlowsLoading] = useState(false);
  const flowsReq = useRef(0);

  const currentMonth = monthKey();
  const currentYear = String(new Date().getFullYear());
  const activeShortcut = matchingPeriodShortcut(flowPeriod);

  // After setup, if a Copilot CSV was chosen, open Settings → Import once the desk is up.
  useEffect(() => {
    if (!readPendingCopilotImport()) return;
    const t = window.setTimeout(() => {
      router.replace("/settings?section=import");
    }, 120);
    return () => window.clearTimeout(t);
  }, [router]);

  // Restore persisted panel open state + chart view + excluded toggle + period.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(SANKEY_LS_KEY);
      if (raw === "0") setSankeyOpen(false);
      if (raw === "1") setSankeyOpen(true);
      const spend = localStorage.getItem(SPEND_OPEN_KEY);
      if (spend === "0") setSpendOpen(false);
      if (spend === "1") setSpendOpen(true);
      const nw = localStorage.getItem(NET_WORTH_OPEN_KEY);
      if (nw === "0") setNetWorthOpen(false);
      if (nw === "1") setNetWorthOpen(true);
      const view = localStorage.getItem(CASH_FLOW_VIEW_KEY);
      if (view === "sankey" || view === "bars") setCashFlowView(view);
      const incl = localStorage.getItem(SANKEY_INCLUDE_EXCLUDED_KEY);
      if (incl === "1") setIncludeExcludedExpenses(true);
      if (incl === "0") setIncludeExcludedExpenses(false);
    } catch {
      /* ignore */
    }
    const stored = readStoredPeriod();
    if (stored) {
      setFlowPeriod((cur) => (periodsEqual(cur, stored) ? cur : stored));
    }
    setFlowPeriodReady(true);
  }, []);

  const setCashFlowViewPersist = (view: CashFlowView) => {
    setCashFlowView(view);
    try {
      localStorage.setItem(CASH_FLOW_VIEW_KEY, view);
    } catch {
      /* ignore */
    }
  };

  const setIncludeExcludedPersist = (next: boolean) => {
    setIncludeExcludedExpenses(next);
    try {
      localStorage.setItem(SANKEY_INCLUDE_EXCLUDED_KEY, next ? "1" : "0");
    } catch {
      /* ignore */
    }
  };

  const persistOpenFlag = (key: string, next: boolean) => {
    try {
      localStorage.setItem(key, next ? "1" : "0");
    } catch {
      /* ignore */
    }
  };

  const toggleSankey = () => {
    setSankeyOpen((open) => {
      const next = !open;
      persistOpenFlag(SANKEY_LS_KEY, next);
      return next;
    });
  };

  const toggleSpendOpen = () => {
    setSpendOpen((open) => {
      const next = !open;
      persistOpenFlag(SPEND_OPEN_KEY, next);
      return next;
    });
  };

  const toggleNetWorthOpen = () => {
    setNetWorthOpen((open) => {
      const next = !open;
      persistOpenFlag(NET_WORTH_OPEN_KEY, next);
      return next;
    });
  };

  const load = useCallback(async () => {
    const [dashRes, catRes] = await Promise.all([
      fetch("/api/dashboard"),
      fetch("/api/categories"),
    ]);
    const json = await dashRes.json();
    if (!dashRes.ok) throw new Error(json.error || "Failed to load dashboard");
    setData(json);
    const catJson = await catRes.json().catch(() => ({ categories: [] }));
    setCats(catJson.categories || []);
  }, []);

  const loadFlows = useCallback(
    async (period: Period, includeExcluded: boolean) => {
      const seq = ++flowsReq.current;
      setFlowsLoading(true);
      try {
        const sp = new URLSearchParams(periodQuery(period));
        if (includeExcluded) sp.set("includeExcluded", "1");
        const res = await fetch(`/api/dashboard/flows?${sp.toString()}`);
        const json = await res.json();
        if (seq !== flowsReq.current) return;
        if (!res.ok) throw new Error(json.error || "Failed to load cash flow");
        const uncatRaw = json.totals?.uncategorized;
        const totals =
          json.totals &&
          Number.isFinite(json.totals.income) &&
          Number.isFinite(json.totals.expense)
            ? {
                income: Number(json.totals.income),
                expense: Number(json.totals.expense),
                net: Number(json.totals.net),
                uncategorized:
                  uncatRaw && Number.isFinite(uncatRaw.net)
                    ? {
                        net: Number(uncatRaw.net),
                        in: Number(uncatRaw.in) || 0,
                        out: Number(uncatRaw.out) || 0,
                        count: Number(uncatRaw.count) || 0,
                      }
                    : undefined,
              }
            : undefined;
        setFlows({
          income: (json.income || []).map((n: FlowNode) => ({
            ...n,
            categoryId: n.categoryId ?? null,
          })),
          expenses: (json.expenses || []).map((n: FlowNode) => ({
            ...n,
            categoryId: n.categoryId ?? null,
          })),
          label: json.label || periodLabel(period, dateFormat),
          grain: json.grain === "month" ? "month" : "day",
          bars: Array.isArray(json.bars) ? json.bars : [],
          totals,
        });
      } catch (e) {
        if (seq !== flowsReq.current) return;
        setErr(String((e as Error).message || e));
      } finally {
        if (seq === flowsReq.current) setFlowsLoading(false);
      }
    },
    [dateFormat],
  );

  useEffect(() => {
    load().catch((e) => setErr(String(e.message || e)));
  }, [load]);

  useEffect(() => {
    if (!flowPeriodReady) return;
    void loadFlows(flowPeriod, includeExcludedExpenses);
  }, [flowPeriod, flowPeriodReady, loadFlows, includeExcludedExpenses]);

  const applyFlowPeriod = (next: Period) => {
    setFlowPeriod(next);
    writeStoredPeriod(next);
  };

  const setFlowPeriodMode = (mode: PeriodMode) => {
    if (mode === "month") {
      applyFlowPeriod({
        mode: "month",
        month:
          flowPeriod.mode === "month"
            ? flowPeriod.month
            : flowPeriod.mode === "year"
              ? monthSeedFromYear(flowPeriod.year)
              : flowPeriod.from.slice(0, 7) || currentMonth,
      });
      return;
    }
    if (mode === "year") {
      applyFlowPeriod({
        mode: "year",
        year:
          flowPeriod.mode === "year"
            ? flowPeriod.year
            : flowPeriod.mode === "month"
              ? flowPeriod.month.slice(0, 4)
              : flowPeriod.from.slice(0, 4) || currentYear,
      });
      return;
    }
    const seedMonth =
      flowPeriod.mode === "month"
        ? flowPeriod.month
        : flowPeriod.mode === "year"
          ? `${flowPeriod.year}-01`
          : flowPeriod.from.slice(0, 7) || currentMonth;
    const bounds = monthDateBounds(seedMonth);
    applyFlowPeriod({
      mode: "range",
      from: flowPeriod.mode === "range" ? flowPeriod.from : bounds.from,
      to: flowPeriod.mode === "range" ? flowPeriod.to : bounds.to,
    });
  };

  const setCategory = async (tx: ReviewTx, cat: CategoryOption | null) => {
    setErr("");
    const res = await fetch("/api/transactions", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: tx.id,
        category_id: cat?.id ?? null,
      }),
    });
    const body = await res.json();
    if (!res.ok) {
      setErr(body.error || "Could not update category.");
      return;
    }
    await load();
  };

  const spending = data?.spending;
  const under = spending ? spending.remaining >= 0 : true;
  const nwSeries = useMemo(
    () => filterNetWorthSeries(data?.netWorth.series || [], nwScale),
    [data?.netWorth.series, nwScale],
  );
  const dashCategories = useMemo(() => {
    const rows = [...(data?.topCategories || [])];
    rows.sort((a, b) => {
      if (dashCatSort === "name") return a.name.localeCompare(b.name);
      if (dashCatSort === "spent") {
        return Number(b.spent) - Number(a.spent) || a.name.localeCompare(b.name);
      }
      const ca = a.threshold > 0 ? spendPercent(a.spent, a.threshold) : null;
      const cb = b.threshold > 0 ? spendPercent(b.spent, b.threshold) : null;
      if (ca == null && cb == null) {
        return Number(b.spent) - Number(a.spent) || a.name.localeCompare(b.name);
      }
      if (ca == null) return 1;
      if (cb == null) return -1;
      return cb - ca || Number(b.spent) - Number(a.spent) || a.name.localeCompare(b.name);
    });
    // Match the review list length so the two panels stay height-aligned without scroll.
    return rows.slice(0, 10);
  }, [data?.topCategories, dashCatSort]);

  return (
    <Shell
      title="Dashboard"
      toolbar={
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
          <div className={periodModeTrackClass()}>
            {PERIOD_MODES.map((m) => (
              <button
                key={m.value}
                type="button"
                onClick={() => setFlowPeriodMode(m.value)}
                className={periodModeBtnClass(flowPeriod.mode === m.value)}
              >
                {m.label}
              </button>
            ))}
          </div>
          <PeriodShortcutsMenu
            activeId={activeShortcut}
            onSelect={(id) => applyFlowPeriod(resolvePeriodShortcut(id))}
          />
          <PeriodValuePicker period={flowPeriod} onChange={applyFlowPeriod} />
        </div>
      }
    >
      {err && <p className="mb-4 text-sm text-bad">{err}</p>}

      <div
        className={cn(
          "grid gap-4 lg:grid-cols-2 xl:gap-5",
          // Match heights only when both are open; collapsed panes stay content-sized.
          spendOpen && netWorthOpen ? "items-stretch" : "items-start",
        )}
      >
        <Panel
          className={cn(
            "flex flex-col overflow-hidden p-0 transition-[min-height] duration-200",
            spendOpen ? "min-h-[240px]" : "min-h-0",
          )}
        >
          <div
            role="button"
            tabIndex={0}
            aria-expanded={spendOpen}
            aria-label={spendOpen ? "Collapse monthly spending" : "Expand monthly spending"}
            onClick={toggleSpendOpen}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                toggleSpendOpen();
              }
            }}
            className={cn(
              "flex cursor-pointer flex-col gap-3 border-b border-border/80 bg-accent px-5 py-4 text-accent-foreground transition-colors hover:bg-[color-mix(in_srgb,var(--accent)_72%,var(--primary))] sm:flex-row sm:items-center sm:justify-between",
              spendOpen && "border-b-border",
            )}
          >
            <h2 className="min-w-0 text-base font-semibold text-foreground">Monthly spending</h2>
            <div
              className="flex shrink-0 flex-wrap items-center gap-2"
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => e.stopPropagation()}
            >
              {spendOpen ? (
                <div className={periodModeTrackClass("shrink-0")}>
                  {(
                    [
                      { value: "bar", label: "Bar" },
                      { value: "area", label: "Area" },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.value}
                      type="button"
                      onClick={() => setSpendMode(m.value)}
                      className={periodModeBtnClass(spendMode === m.value, "onCard")}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              ) : null}
              {spending ? (
                <p className="text-sm font-semibold tabular-nums text-foreground">
                  {under
                    ? `${money(spending.remaining)} left`
                    : `${money(Math.abs(spending.remaining))} over`}
                </p>
              ) : (
                <ShimmerText as="p" className="text-sm font-semibold">
                  Loading…
                </ShimmerText>
              )}
            </div>
          </div>

          <div
            className={cn(
              "grid transition-[grid-template-rows] duration-200 ease-out",
              spendOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
              spendOpen && netWorthOpen && "min-h-0 flex-1",
            )}
          >
            <div className="min-h-0 overflow-hidden">
              <div className="flex h-full flex-col gap-3 px-5 py-5 sm:px-6 sm:py-6">
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <div className="min-w-0">
                    {spending ? (
                      <p className="text-3xl font-semibold tracking-tight md:text-4xl">
                        {under
                          ? `${money(spending.remaining)} left`
                          : `${money(Math.abs(spending.remaining))} over`}
                      </p>
                    ) : (
                      <ShimmerText as="p" className="text-3xl font-semibold tracking-tight md:text-4xl">
                        Loading…
                      </ShimmerText>
                    )}
                    <p className="mt-1 text-sm text-muted-foreground">
                      {spending
                        ? `${money(spending.spent)} spent · ${money(spending.budgeted)} budgeted`
                        : "Loading spending…"}
                    </p>
                  </div>
                  {spending && spending.budgeted > 0 ? (
                    <Badge
                      variant="secondary"
                      className={cn(
                        "rounded-full px-2.5 py-1 text-xs font-medium",
                        under
                          ? "bg-emerald-50 text-emerald-700 dark:bg-[color-mix(in_srgb,var(--good)_16%,transparent)] dark:text-[var(--good)]"
                          : "bg-rose-50 text-rose-700 dark:bg-[color-mix(in_srgb,var(--bad)_16%,transparent)] dark:text-[var(--bad)]",
                      )}
                    >
                      {under
                        ? `${money(spending.remaining)} under`
                        : `${money(Math.abs(spending.remaining))} over`}
                    </Badge>
                  ) : null}
                </div>
                <SpendTrack spent={spending?.spent || 0} budgeted={spending?.budgeted || 0} />
                <div className="mt-auto min-h-28">
                  {spendMode === "bar" ? (
                    <MonthSpendBars
                      days={spending?.days || []}
                      stroke={under ? GOOD : AMBER}
                      barHref={(day) => {
                        if (!day.date) return null;
                        const filters: TxFilter[] = [
                          {
                            id: "spend-bar-direction",
                            kind: "direction",
                            values: ["debit"],
                          },
                          {
                            id: "spend-bar-type",
                            kind: "type",
                            values: ["expense", "income"],
                          },
                          {
                            id: "spend-bar-excluded",
                            kind: "excluded",
                            values: ["hide"],
                          },
                        ];
                        const sp = periodToSearchParams(
                          { mode: "range", from: day.date, to: day.date },
                          txListShareParams(filters),
                        );
                        return `/transactions?${sp.toString()}`;
                      }}
                    />
                  ) : (
                    <MonthSpendArea
                      days={spending?.days || []}
                      stroke={under ? GOOD : AMBER}
                      fill={under ? GOOD_FILL : AMBER_FILL}
                    />
                  )}
                </div>
              </div>
            </div>
          </div>
        </Panel>

        <Panel
          className={cn(
            "flex flex-col overflow-hidden p-0 transition-[min-height] duration-200",
            netWorthOpen ? "min-h-[240px]" : "min-h-0",
          )}
        >
          <div
            role="button"
            tabIndex={0}
            aria-expanded={netWorthOpen}
            aria-label={netWorthOpen ? "Collapse net worth" : "Expand net worth"}
            onClick={toggleNetWorthOpen}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                toggleNetWorthOpen();
              }
            }}
            className={cn(
              "flex cursor-pointer flex-col gap-3 border-b border-border/80 bg-accent px-5 py-4 text-accent-foreground transition-colors hover:bg-[color-mix(in_srgb,var(--accent)_72%,var(--primary))] sm:flex-row sm:items-center sm:justify-between",
              netWorthOpen && "border-b-border",
            )}
          >
            <h2 className="min-w-0 text-base font-semibold text-foreground">Net worth</h2>
            <div
              className="flex shrink-0 flex-wrap items-center gap-2"
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => e.stopPropagation()}
            >
              {netWorthOpen ? (
                <div className={periodModeTrackClass("shrink-0")}>
                  {NW_SCALES.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setNwScale(s.id)}
                      className={periodModeBtnClass(nwScale === s.id, "onCard")}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              ) : null}
              {data ? (
                <p className="text-sm font-semibold tabular-nums text-foreground">
                  {data.netWorth.hasBalances
                    ? money(data.netWorth.total)
                    : money(data.income - (data.spending.spent || 0))}
                </p>
              ) : (
                <ShimmerText as="p" className="text-sm font-semibold">
                  Loading…
                </ShimmerText>
              )}
            </div>
          </div>

          <div
            className={cn(
              "grid transition-[grid-template-rows] duration-200 ease-out",
              netWorthOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
              spendOpen && netWorthOpen && "min-h-0 flex-1",
            )}
          >
            <div className="min-h-0 overflow-hidden">
              <div className="flex h-full flex-col gap-3 px-5 py-5 sm:px-6 sm:py-6">
                <div className="min-w-0">
                  {data ? (
                    <p className="text-3xl font-semibold tracking-tight md:text-4xl">
                      {data.netWorth.hasBalances
                        ? money(data.netWorth.total)
                        : money(data.income - (data.spending.spent || 0))}
                    </p>
                  ) : (
                    <ShimmerText as="p" className="text-3xl font-semibold tracking-tight md:text-4xl">
                      Loading…
                    </ShimmerText>
                  )}
                  <p className="mt-1 text-sm text-muted-foreground">
                    {data?.netWorth.hasBalances
                      ? `${data.netWorth.accounts.length} accounts with balances`
                      : data
                        ? `${money(data.income)} in · ${money(data.spending.spent)} out this month`
                        : "Loading balances…"}
                  </p>
                </div>
                <div className="mt-auto min-h-28">
                  <NetWorthArea series={nwSeries} />
                </div>
              </div>
            </div>
          </div>
        </Panel>
      </div>

      <Panel className="mt-4 overflow-hidden p-0 xl:mt-5">
        <div
          role="button"
          tabIndex={0}
          aria-expanded={sankeyOpen}
          aria-label={sankeyOpen ? "Collapse cash flow" : "Expand cash flow"}
          onClick={toggleSankey}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              toggleSankey();
            }
          }}
          className={cn(
            "flex cursor-pointer flex-col gap-3 border-b border-border/80 bg-accent px-5 py-4 text-accent-foreground transition-colors hover:bg-[color-mix(in_srgb,var(--accent)_72%,var(--primary))] sm:flex-row sm:items-center sm:justify-between",
            sankeyOpen && "border-b-border",
          )}
        >
          <h2 className="min-w-0 text-base font-semibold text-foreground">Cash flow</h2>
          <div
            className="flex shrink-0 flex-wrap items-center gap-2"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            {cashFlowView === "sankey" ? (
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-card/80 px-2.5 py-1.5 text-xs text-foreground">
                <Checkbox
                  checked={includeExcludedExpenses}
                  onCheckedChange={(v) => setIncludeExcludedPersist(v === true)}
                  aria-label="Show Excluded Categories"
                />
                <span>Show Excluded Categories</span>
              </label>
            ) : null}
            <div className={periodModeTrackClass("shrink-0")}>
              {(
                [
                  { value: "sankey", label: "Sankey" },
                  { value: "bars", label: "Bars" },
                ] as const
              ).map((m) => (
                <button
                  key={m.value}
                  type="button"
                  onClick={() => setCashFlowViewPersist(m.value)}
                  className={periodModeBtnClass(cashFlowView === m.value, "onCard")}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div
          className={cn(
            "grid transition-[grid-template-rows] duration-200 ease-out",
            sankeyOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
          )}
        >
          <div className="overflow-hidden">
            <div className="px-5 py-5 sm:px-6 sm:py-6">
              {flowsLoading && !flows ? (
                <ShimmerText as="p" className="py-10 text-center text-sm">
                  Loading cash flow…
                </ShimmerText>
              ) : flows ? (
                <div className={cn(flowsLoading && "opacity-60 transition-opacity")}>
                  {cashFlowView === "bars" ? (
                    <NetFlowBars
                      bars={flows.bars || []}
                      grain={flows.grain === "month" ? "month" : "day"}
                      heading={`Net by ${flows.grain === "month" ? "month" : "day"}`}
                      barHref={(bar) => {
                        const barPeriod: Period =
                          flows.grain === "month"
                            ? { mode: "month", month: bar.key }
                            : { mode: "range", from: bar.key, to: bar.key };
                        const filters: TxFilter[] = [
                          {
                            id: "flow-bar-type",
                            kind: "type",
                            values: ["income", "expense"],
                          },
                        ];
                        const sp = periodToSearchParams(
                          barPeriod,
                          txListShareParams(filters),
                        );
                        return `/transactions?${sp.toString()}`;
                      }}
                    />
                  ) : (
                    <MonthFlowSankey
                      income={flows.income}
                      expenses={flows.expenses}
                      totals={flows.totals}
                      backTrackContext="Cash flow"
                      nodeHref={(node) => {
                        const bounds = periodBounds(flowPeriod);
                        const filters: TxFilter[] = [
                          {
                            id: "sankey-date",
                            kind: "date",
                            values: [],
                            dateFrom: bounds.from,
                            dateTo: bounds.to,
                          },
                          {
                            id: "sankey-type",
                            kind: "type",
                            values: [node.side === "out" ? "expense" : "income"],
                          },
                        ];
                        if (node.categoryIds?.length) {
                          filters.push({
                            id: "sankey-cat",
                            kind: "category",
                            values: node.categoryIds.map(String),
                          });
                        } else if (node.categoryId != null && node.categoryId > 0) {
                          filters.push({
                            id: "sankey-cat",
                            kind: "category",
                            values: [String(node.categoryId)],
                          });
                        } else if (node.name === "Uncategorized") {
                          filters.push({
                            id: "sankey-cat",
                            kind: "category",
                            values: ["__none__"],
                          });
                        } else {
                          return null;
                        }
                        const sp = txListShareParams(filters);
                        return `/transactions?${sp.toString()}`;
                      }}
                    />
                  )}
                </div>
              ) : (
                <ShimmerText as="p" className="py-10 text-center text-sm">
                  Loading cash flow…
                </ShimmerText>
              )}
            </div>
          </div>
        </div>
      </Panel>

      <div className="mt-4 grid items-stretch gap-4 lg:grid-cols-2 xl:mt-5 xl:gap-5">
        <Panel className="flex h-full min-h-[280px] flex-col p-0">
          <div className="flex items-center justify-between border-b border-border/80 px-5 py-4">
            <div className="flex min-w-0 items-center gap-2">
              <h2 className="text-base font-semibold">Transactions to review</h2>
              {data ? (
                <Badge variant="secondary" className="mono tabular-nums">
                  {data.reviewTotal}
                </Badge>
              ) : null}
            </div>
            <Button asChild variant="ghost" size="sm" className="text-muted-foreground">
              <Link href="/transactions?category_id=__none__">View all</Link>
            </Button>
          </div>
          <div className="flex-1 divide-y divide-border/70">
            {(data?.review || []).map((t) => (
              <div key={t.id} className="finn-table-row flex items-center gap-2 px-5">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{t.title}</div>
                  <div className="truncate text-xs text-muted-foreground">
                    {formatDate(t.date, dateFormat)}
                    {t.account ? ` · ${t.account}` : ""}
                  </div>
                </div>
                <div className="inline-flex shrink-0 items-center self-center">
                  <CategoryPicker
                    categories={cats}
                    categoryId={t.category_id}
                    categoryName={t.category_name}
                    categoryIcon={t.category_icon}
                    suggestFor={{ id: t.id }}
                    onPick={(cat) => void setCategory(t, cat)}
                    onCreated={(cat) =>
                      setCats((list) =>
                        list.some((c) => c.id === cat.id)
                          ? list
                          : [...list, cat].sort((a, b) => a.name.localeCompare(b.name)),
                      )
                    }
                  />
                </div>
                <div
                  className={cn(
                    "mono shrink-0 self-center text-sm font-medium tabular-nums",
                    t.amount < 0 ? "text-foreground" : "text-good",
                  )}
                >
                  {money(Math.abs(t.amount))}
                </div>
              </div>
            ))}
            {!data ? (
              <ShimmerText as="p" className="px-5 py-10 text-center text-sm">
                Loading transactions…
              </ShimmerText>
            ) : data.review.length === 0 ? (
              <p className="px-5 py-10 text-center text-sm text-muted-foreground">
                Nothing to review; every transaction has a category.
              </p>
            ) : null}
          </div>
        </Panel>

        <Panel className="flex h-full min-h-[280px] flex-col p-0">
          <div className="flex items-center justify-between gap-2 border-b border-border/80 px-5 py-4">
            <h2 className="min-w-0 text-base font-semibold">Categories</h2>
            <div className="flex shrink-0 items-center gap-1.5">
              <SimpleSelect
                value={dashCatSort}
                onValueChange={(v) => setDashCatSort(v as DashCatSort)}
                options={DASH_CAT_SORT_OPTIONS}
                className="h-8 w-[6.75rem] text-xs"
              />
              <Button asChild variant="ghost" size="sm" className="text-muted-foreground">
                <Link href="/categories">View all</Link>
              </Button>
            </div>
          </div>
          <div className="flex-1 divide-y divide-border/70">
            {dashCategories.map((c) => {
              const month = data?.month || currentMonth;
              const href = `/transactions?${periodToSearchParams(
                { mode: "month", month },
                txListShareParams([
                  {
                    id: "dash-cat",
                    kind: "category",
                    values: [String(c.id)],
                  },
                ]),
              ).toString()}`;
              return (
                <Link
                  key={c.id}
                  href={href}
                  className="finn-table-row block space-y-1.5 px-5 transition-colors hover:bg-muted/40"
                >
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <span className="truncate font-medium">
                      {c.icon} {c.name}
                    </span>
                    <span className="mono shrink-0 text-muted-foreground">
                      {money(c.spent)}
                      {c.threshold > 0 ? (
                        <>
                          {" / "}
                          <button
                            type="button"
                            title={showBudgetPct ? "Show budget amounts" : "Show spend %"}
                            className="rounded px-0.5 tabular-nums hover:bg-muted hover:text-foreground"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setShowBudgetPct((v) => !v);
                            }}
                          >
                            {showBudgetPct
                              ? `${Math.round(spendPercent(c.spent, c.threshold))}%`
                              : money(c.threshold)}
                          </button>
                        </>
                      ) : null}
                    </span>
                  </div>
                  <SpendTrack size="sm" spent={c.spent} budgeted={c.threshold} />
                </Link>
              );
            })}
            {!data ? (
              <ShimmerText as="p" className="px-5 py-10 text-center text-sm">
                Loading categories…
              </ShimmerText>
            ) : data.topCategories.length === 0 ? (
              <p className="px-5 py-10 text-center text-sm text-muted-foreground">
                Spend shows up here once you have categorized transactions.
              </p>
            ) : null}
          </div>
        </Panel>
      </div>
    </Shell>
  );
}

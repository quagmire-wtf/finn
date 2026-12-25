import { readStorage, writeStorage } from "./brand";
import {
  DEFAULT_DATE_FORMAT,
  formatDate,
  formatPeriodMonth,
  type DateFormat,
} from "./date-format";
import { monthKey } from "./format";

/** Shared localStorage suffix: one period across pages with a period picker. */
export const PERIOD_STORE = "period";
const LEGACY_PERIOD_STORES = ["categories.period", "dashboard.sankeyPeriod"] as const;

export type PeriodMode = "month" | "year" | "range";

export type Period =
  | { mode: "month"; month: string }
  | { mode: "year"; year: string }
  | { mode: "range"; from: string; to: string };

export type PeriodShortcutId =
  | "last-month"
  | "current-month"
  | "last-year"
  | "current-year"
  | "last-30"
  | "last-60"
  | "last-90"
  | "all";

export const PERIOD_SHORTCUTS: { id: PeriodShortcutId; label: string }[] = [
  { id: "last-month", label: "Last month" },
  { id: "current-month", label: "This month" },
  { id: "last-year", label: "Last year" },
  { id: "current-year", label: "This year" },
  { id: "last-30", label: "30 days" },
  { id: "last-60", label: "60 days" },
  { id: "last-90", label: "90 days" },
  { id: "all", label: "All" },
];

/** Cached “All” range so matchingPeriodShortcut can highlight the quick pick. */
let cachedAllPeriod: Period | null = null;

export function getCachedAllPeriod(): Period | null {
  return cachedAllPeriod;
}

export function setCachedAllPeriod(period: Period | null) {
  cachedAllPeriod = period;
}

const MONTH_RE = /^\d{4}-\d{2}$/;
const YEAR_RE = /^\d{4}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return monthKey(d);
}

export function shiftYear(year: string, delta: number): string {
  const y = Number(year);
  if (!Number.isFinite(y)) return String(new Date().getFullYear());
  return String(y + delta);
}

/** Shift a YYYY-MM-DD day by a signed number of local calendar days. */
export function shiftDay(day: string, delta: number): string {
  const [y, m, d] = day.split("-").map(Number);
  if (![y, m, d].every((n) => Number.isFinite(n))) return day;
  return localDayIso(new Date(y, m - 1, d + delta));
}

/** Move an inclusive date range by its own length. */
export function shiftRange(
  from: string,
  to: string,
  direction: -1 | 1,
): { from: string; to: string } {
  const lo = from <= to ? from : to;
  const hi = from <= to ? to : from;
  const step = direction * Math.max(1, daysInclusive(lo, hi));
  return { from: shiftDay(lo, step), to: shiftDay(hi, step) };
}

/** Narrow a year to a month: current year → this month; otherwise January. */
export function monthSeedFromYear(year: string, now = new Date()): string {
  if (year === String(now.getFullYear())) return monthKey(now);
  return `${year}-01`;
}

function localDayIso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function isoDaysAgo(days: number, now = new Date()): string {
  return localDayIso(new Date(now.getFullYear(), now.getMonth(), now.getDate() - days));
}

export function resolvePeriodShortcut(id: PeriodShortcutId, now = new Date()): Period {
  const month = monthKey(now);
  const year = String(now.getFullYear());
  const today = localDayIso(now);
  switch (id) {
    case "last-month":
      return { mode: "month", month: shiftMonth(month, -1) };
    case "current-month":
      return { mode: "month", month };
    case "last-year":
      return { mode: "year", year: shiftYear(year, -1) };
    case "current-year":
      return { mode: "year", year };
    case "last-30":
      return { mode: "range", from: isoDaysAgo(29, now), to: today };
    case "last-60":
      return { mode: "range", from: isoDaysAgo(59, now), to: today };
    case "last-90":
      return { mode: "range", from: isoDaysAgo(89, now), to: today };
    case "all":
      // Sync path: prefer last fetched bounds; else fall back to today (async resolver fills this).
      if (cachedAllPeriod?.mode === "range") return cachedAllPeriod;
      return { mode: "range", from: today, to: today };
  }
}

/** Resolve a quick pick, fetching earliest→latest transaction dates for “All”. */
export async function resolvePeriodShortcutAsync(
  id: PeriodShortcutId,
  now = new Date(),
): Promise<Period> {
  if (id !== "all") return resolvePeriodShortcut(id, now);
  try {
    const res = await fetch("/api/transactions/bounds", { cache: "no-store" });
    const data = (await res.json()) as { from?: string; to?: string };
    const from = String(data.from || "").trim();
    const to = String(data.to || "").trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to)) {
      const period: Period =
        from <= to ? { mode: "range", from, to } : { mode: "range", from: to, to: from };
      setCachedAllPeriod(period);
      return period;
    }
  } catch {
    /* fall through */
  }
  const today = localDayIso(now);
  const period: Period = { mode: "range", from: today, to: today };
  setCachedAllPeriod(period);
  return period;
}

export function matchingPeriodShortcut(
  period: Period,
  now = new Date(),
): PeriodShortcutId | null {
  if (
    cachedAllPeriod &&
    period.mode === "range" &&
    periodsEqual(period, cachedAllPeriod)
  ) {
    return "all";
  }
  for (const { id } of PERIOD_SHORTCUTS) {
    if (id === "all") continue;
    if (periodsEqual(period, resolvePeriodShortcut(id, now))) return id;
  }
  return null;
}

export function monthDateBounds(month: string): { from: string; to: string } {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(y, m, 0).getDate();
  return {
    from: `${month}-01`,
    to: `${month}-${String(last).padStart(2, "0")}`,
  };
}

/** Inclusive calendar range covering two YYYY-MM keys (order-independent). */
export function rangeFromMonths(a: string, b: string): { from: string; to: string } {
  const lo = a <= b ? a : b;
  const hi = a <= b ? b : a;
  return {
    from: monthDateBounds(lo).from,
    to: monthDateBounds(hi).to,
  };
}

export function yearDateBounds(year: string): { from: string; to: string } {
  return { from: `${year}-01-01`, to: `${year}-12-31` };
}

export function daysInclusive(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00`);
  const b = Date.parse(`${to}T00:00:00`);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return 0;
  return Math.floor((b - a) / 86_400_000) + 1;
}

/** Soft budgets are monthly; scale for year / custom ranges. */
export function budgetScale(period: Period): number {
  if (period.mode === "month") return 1;
  if (period.mode === "year") return 12;
  const days = daysInclusive(period.from, period.to);
  return Math.max(0, days / 30.436875);
}

export function periodBounds(period: Period): { from: string; to: string } {
  if (period.mode === "month") return monthDateBounds(period.month);
  if (period.mode === "year") return yearDateBounds(period.year);
  return { from: period.from, to: period.to };
}

export function periodQuery(period: Period): string {
  return periodToSearchParams(period).toString();
}

/** Write period keys onto a URLSearchParams (replaces month/year/from/to). */
export function periodToSearchParams(period: Period, base?: URLSearchParams): URLSearchParams {
  const sp = base ? new URLSearchParams(base) : new URLSearchParams();
  sp.delete("month");
  sp.delete("year");
  sp.delete("from");
  sp.delete("to");
  if (period.mode === "month") sp.set("month", period.month);
  else if (period.mode === "year") sp.set("year", period.year);
  else {
    sp.set("from", period.from);
    sp.set("to", period.to);
  }
  return sp;
}

export function periodsEqual(a: Period, b: Period): boolean {
  return periodQuery(a) === periodQuery(b);
}

/** True when the URL carries an explicit month / year / range period. */
export function hasPeriodParams(params: URLSearchParams): boolean {
  const from = String(params.get("from") || "").trim();
  const to = String(params.get("to") || "").trim();
  if (DAY_RE.test(from) && DAY_RE.test(to)) return true;
  if (YEAR_RE.test(String(params.get("year") || "").trim())) return true;
  if (MONTH_RE.test(String(params.get("month") || "").trim())) return true;
  return false;
}

export function parsePeriodParams(params: URLSearchParams, fallback = defaultPeriod()): Period {
  const from = String(params.get("from") || "").trim();
  const to = String(params.get("to") || "").trim();
  if (DAY_RE.test(from) && DAY_RE.test(to)) {
    return from <= to ? { mode: "range", from, to } : { mode: "range", from: to, to: from };
  }

  const year = String(params.get("year") || "").trim();
  if (YEAR_RE.test(year)) return { mode: "year", year };

  const month = String(params.get("month") || "").trim();
  if (MONTH_RE.test(month)) return { mode: "month", month };

  return fallback;
}

export function defaultPeriod(): Period {
  return { mode: "month", month: monthKey() };
}

/** Read the last period picker selection (shared across pages). */
export function readStoredPeriod(): Period | null {
  if (typeof window === "undefined") return null;
  const tryRaw = (raw: string | null): Period | null => {
    if (!raw) return null;
    const sp = new URLSearchParams(raw);
    if (!hasPeriodParams(sp)) return null;
    return parsePeriodParams(sp);
  };
  const primary = tryRaw(readStorage(window.localStorage, PERIOD_STORE));
  if (primary) return primary;
  for (const legacy of LEGACY_PERIOD_STORES) {
    const fromLegacy = tryRaw(readStorage(window.localStorage, legacy));
    if (fromLegacy) {
      writeStoredPeriod(fromLegacy);
      return fromLegacy;
    }
  }
  return null;
}

/** Persist the period picker selection for all pages. */
export function writeStoredPeriod(period: Period) {
  if (typeof window === "undefined") return;
  writeStorage(window.localStorage, PERIOD_STORE, periodQuery(period));
}

export function periodLabel(period: Period, fmt: DateFormat = DEFAULT_DATE_FORMAT): string {
  if (period.mode === "month") {
    return formatPeriodMonth(period.month, {
      ...fmt,
      month: fmt.month === "numeric" ? "long" : fmt.month,
    });
  }
  if (period.mode === "year") return period.year;
  const from = formatDate(period.from, fmt);
  const to = formatDate(period.to, fmt);
  return from === to ? from : `${from} – ${to}`;
}

/** SQL fragment + bound values for filtering transactions by period. */
export function periodSql(
  period: Period,
  dateColumn = "date",
): { sql: string; args: string[] } {
  const { from, to } = periodBounds(period);
  return {
    sql: `${dateColumn} >= ? AND ${dateColumn} <= ?`,
    args: [from, to],
  };
}

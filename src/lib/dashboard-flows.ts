import {
  formatPeriodDay,
  formatPeriodMonth,
  parseDateFormat,
  type DateFormat,
} from "@/lib/date-format";
import { getDb, getSetting } from "@/lib/db";
import {
  periodBounds,
  periodLabel,
  periodSql,
  type Period,
} from "@/lib/period";
import { LEAF_TX_SQL } from "@/lib/tx-splits";

function loadDateFormat(): DateFormat {
  return parseDateFormat(getSetting("pref_date_format", ""));
}

export type FlowNode = {
  id: number;
  name: string;
  amount: number;
  /** Present when the node maps to a single real category (for deep-links). */
  categoryId?: number | null;
  /** Category color for Sankey node / link fills. */
  color?: string | null;
  /** Expense category marked excluded (only present when excluded spend is included). */
  excluded?: boolean;
};

export type FlowBarGrain = "day" | "month";

export type FlowBar = {
  key: string;
  label: string;
  net: number;
};

export type FlowOptions = {
  /** When false (default), expense categories marked excluded are omitted from the right. */
  includeExcludedExpenses?: boolean;
};

/**
 * Cash-flow net: every income/expense amount (any sign, excluded or not) + uncategorized.
 * Expense refunds cancel purchases. Transfers omitted.
 */
const NET_EXPR = `CASE
  WHEN c.kind IN ('income', 'expense') OR t.category_id IS NULL THEN t.amount
  ELSE 0
END`;

/**
 * Month mode → daily bars.
 * Year / multi-month range → monthly bars.
 * Range within a single calendar month → daily bars.
 */
export function cashFlowBarGrain(period: Period): FlowBarGrain {
  if (period.mode === "month") return "day";
  const { from, to } = periodBounds(period);
  if (from.slice(0, 7) === to.slice(0, 7)) return "day";
  return "month";
}

function eachDayKeys(from: string, to: string): string[] {
  const out: string[] = [];
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  const cur = new Date(fy, fm - 1, fd);
  const end = new Date(ty, tm - 1, td);
  let guard = 0;
  while (cur <= end && guard < 800) {
    guard += 1;
    out.push(
      `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, "0")}-${String(cur.getDate()).padStart(2, "0")}`,
    );
    cur.setDate(cur.getDate() + 1);
  }
  return out;
}

function eachMonthKeys(from: string, to: string): string[] {
  const out: string[] = [];
  const [fy, fm] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  let y = fy;
  let m = fm;
  let guard = 0;
  while ((y < ty || (y === ty && m <= tm)) && guard < 240) {
    guard += 1;
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

function dayLabel(iso: string, fmt: DateFormat) {
  return formatPeriodDay(iso, fmt);
}

function monthLabel(key: string, multiYear: boolean, fmt: DateFormat) {
  return formatPeriodMonth(key, multiYear ? { ...fmt, year: "2-digit" } : fmt, {
    includeYear: multiYear,
  });
}

export function loadCashFlowBars(period: Period): {
  grain: FlowBarGrain;
  bars: FlowBar[];
} {
  const db = getDb();
  const fmt = loadDateFormat();
  const grain = cashFlowBarGrain(period);
  const { from, to } = periodBounds(period);
  const { sql: dateSql, args: dateArgs } = periodSql(period, "t.date");

  if (grain === "day") {
    const rows = db
      .prepare(
        `SELECT t.date AS key,
                ROUND(SUM(${NET_EXPR}) * 100) / 100 AS net
         FROM ledger.transactions t
         LEFT JOIN categories c ON c.id = t.category_id
         WHERE ${dateSql} AND ${LEAF_TX_SQL}
         GROUP BY t.date`,
      )
      .all(...dateArgs) as { key: string; net: number }[];
    const byKey = new Map(rows.map((r) => [r.key, Math.round(Number(r.net) * 100) / 100]));
    const bars = eachDayKeys(from, to).map((key) => ({
      key,
      label: dayLabel(key, fmt),
      net: byKey.get(key) ?? 0,
    }));
    return { grain, bars };
  }

  const rows = db
    .prepare(
      `SELECT substr(t.date, 1, 7) AS key,
              ROUND(SUM(${NET_EXPR}) * 100) / 100 AS net
       FROM ledger.transactions t
       LEFT JOIN categories c ON c.id = t.category_id
       WHERE ${dateSql} AND ${LEAF_TX_SQL}
       GROUP BY substr(t.date, 1, 7)`,
    )
    .all(...dateArgs) as { key: string; net: number }[];
  const byKey = new Map(rows.map((r) => [r.key, Math.round(Number(r.net) * 100) / 100]));
  const keys = eachMonthKeys(from, to);
  const multiYear = keys.length > 0 && keys[0]!.slice(0, 4) !== keys[keys.length - 1]!.slice(0, 4);
  const bars = keys.map((key) => ({
    key,
    label: monthLabel(key, multiYear, fmt),
    net: byKey.get(key) ?? 0,
  }));
  return { grain, bars };
}

export function loadDashboardFlows(
  period: Period,
  options: FlowOptions = {},
): {
  period: Period;
  label: string;
  includeExcludedExpenses: boolean;
  income: FlowNode[];
  expenses: FlowNode[];
  /** Categorized In/Out for the diagram; uncategorized is status-bar only. */
  totals: {
    income: number;
    expense: number;
    net: number;
    uncategorized: { net: number; in: number; out: number; count: number };
  };
  grain: FlowBarGrain;
  bars: FlowBar[];
} {
  const db = getDb();
  const { sql: dateSql, args: dateArgs } = periodSql(period, "t.date");
  const round2 = (n: number) => Math.round(Number(n) * 100) / 100;
  const includeExcludedExpenses = options.includeExcludedExpenses === true;

  // Side is category kind only. Magnitude is SUM(ABS(amount)); signs never place or filter nodes.
  // Uncategorized is status-bar only (not a Sankey node). Transfers omitted.
  const flowIncome = db
    .prepare(
      `SELECT c.id AS category_id,
              c.name AS name,
              c.color AS color,
              ROUND(SUM(ABS(t.amount)) * 100) / 100 AS total
       FROM ledger.transactions t
       JOIN categories c ON c.id = t.category_id
       WHERE ${dateSql}
         AND ${LEAF_TX_SQL}
         AND c.kind = 'income'
       GROUP BY c.id
       HAVING SUM(ABS(t.amount)) > 0.0005
       ORDER BY total DESC, name`,
    )
    .all(...dateArgs) as {
    category_id: number | null;
    name: string;
    color: string | null;
    total: number;
  }[];

  const excludedSql = includeExcludedExpenses ? "" : " AND COALESCE(c.excluded, 0) = 0";
  const flowExpenses = db
    .prepare(
      `SELECT c.id, c.name, c.color, COALESCE(c.excluded, 0) AS excluded,
              ROUND(SUM(ABS(t.amount)) * 100) / 100 AS spent
       FROM ledger.transactions t
       JOIN categories c ON c.id = t.category_id
       WHERE ${dateSql}
         AND ${LEAF_TX_SQL}
         AND c.kind = 'expense'
         ${excludedSql}
       GROUP BY c.id
       HAVING SUM(ABS(t.amount)) > 0.0005
       ORDER BY spent DESC, c.name`,
    )
    .all(...dateArgs) as {
    id: number;
    name: string;
    color: string | null;
    spent: number;
    excluded: number;
  }[];

  const uncatRow = db
    .prepare(
      `SELECT COALESCE(SUM(t.amount), 0) AS net,
              COALESCE(SUM(CASE WHEN t.amount > 0 THEN t.amount ELSE 0 END), 0) AS credit,
              COALESCE(SUM(CASE WHEN t.amount < 0 THEN -t.amount ELSE 0 END), 0) AS debit,
              COUNT(*) AS n
       FROM ledger.transactions t
       WHERE ${dateSql} AND t.category_id IS NULL AND ${LEAF_TX_SQL}`,
    )
    .get(...dateArgs) as { net: number; credit: number; debit: number; n: number };
  const uncategorized = {
    net: round2(uncatRow.net),
    in: round2(uncatRow.credit),
    out: round2(uncatRow.debit),
    count: Number(uncatRow.n) || 0,
  };

  const incomeNodes: FlowNode[] = [];
  const expenseNodes: FlowNode[] = [];
  let nextId = 0;

  for (const r of flowIncome) {
    const total = round2(r.total);
    const categoryId =
      r.category_id != null && Number(r.category_id) > 0 ? Number(r.category_id) : null;
    if (!categoryId || total <= 0.0005) continue;
    nextId += 1;
    incomeNodes.push({
      id: nextId,
      name: String(r.name || "Income"),
      amount: total,
      categoryId,
      color: r.color || null,
    });
  }

  for (const r of flowExpenses) {
    const spent = round2(r.spent);
    const categoryId = r.id > 0 ? r.id : null;
    if (!categoryId || spent <= 0.0005) continue;
    nextId += 1;
    expenseNodes.push({
      id: nextId,
      name: r.name,
      amount: spent,
      categoryId,
      color: r.color || null,
      excluded: Boolean(r.excluded),
    });
  }

  incomeNodes.sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
  expenseNodes.sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));

  const totalsIncome = round2(incomeNodes.reduce((s, n) => s + n.amount, 0));
  const totalsExpense = round2(expenseNodes.reduce((s, n) => s + n.amount, 0));
  const totals = {
    income: totalsIncome,
    expense: totalsExpense,
    /** Diagram In − Out + uncategorized net (magnitudes by kind; not signed cash flow). */
    net: round2(totalsIncome - totalsExpense + uncategorized.net),
    uncategorized,
  };

  const series = loadCashFlowBars(period);

  return {
    period,
    label: periodLabel(period, loadDateFormat()),
    includeExcludedExpenses,
    income: incomeNodes,
    expenses: expenseNodes,
    totals,
    grain: series.grain,
    bars: series.bars,
  };
}

export function flowPeriodBounds(period: Period) {
  return periodBounds(period);
}

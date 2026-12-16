import { NextResponse } from "next/server";
import { captureBalanceSnapshot, listNetWorthSeries } from "@/lib/balance-snapshots";
import { loadDashboardFlows } from "@/lib/dashboard-flows";
import { getDb, monthKey } from "@/lib/db";
import { defaultPeriod } from "@/lib/period";
import { LEAF_TX_SQL } from "@/lib/tx-splits";

export const runtime = "nodejs";

/** Spend that counts toward the monthly envelope (uncategorized included; excluded cats omitted). */
const MONTH_SPENT_SQL = `
  SELECT COALESCE(SUM(CASE WHEN t.amount < 0 THEN -t.amount ELSE 0 END), 0) AS spent,
         COALESCE(SUM(CASE WHEN t.amount > 0 THEN t.amount ELSE 0 END), 0) AS income
  FROM ledger.transactions t
  LEFT JOIN categories c ON c.id = t.category_id
  WHERE substr(t.date, 1, 7) = ?
    AND COALESCE(c.excluded, 0) = 0
    AND ${LEAF_TX_SQL}
`;

export async function GET() {
  // Ensure today's balances land in history even before the next sync.
  captureBalanceSnapshot();

  const db = getDb();
  const month = monthKey();

  const spentRow = db.prepare(MONTH_SPENT_SQL).get(month) as { spent: number; income: number };

  const budgeted = (
    db
      .prepare(
        `SELECT COALESCE(SUM(b.amount), 0) AS n
         FROM budgets b
         JOIN categories c ON c.id = b.category_id
         WHERE COALESCE(c.excluded, 0) = 0 AND c.kind = 'expense'`,
      )
      .get() as { n: number }
  ).n;

  const topCategories = db
    .prepare(
      `SELECT c.id, c.name, c.icon,
              COALESCE(b.amount, 0) AS threshold,
              COALESCE((
                SELECT SUM(CASE WHEN t.amount < 0 THEN -t.amount ELSE 0 END)
                FROM ledger.transactions t
                WHERE t.category_id = c.id AND substr(t.date, 1, 7) = ?
                  AND ${LEAF_TX_SQL}
              ), 0) AS spent
       FROM categories c
       LEFT JOIN budgets b ON b.category_id = c.id
       WHERE c.kind = 'expense' AND COALESCE(c.excluded, 0) = 0
       ORDER BY spent DESC, c.sort, c.name`,
    )
    .all(month) as {
    id: number;
    name: string;
    icon: string;
    threshold: number;
    spent: number;
  }[];

  const reviewTotal = (
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM ledger.transactions t
         WHERE t.category_id IS NULL AND ${LEAF_TX_SQL}`,
      )
      .get() as {
      n: number;
    }
  ).n;

  const review = db
    .prepare(
      `SELECT t.id, t.date, t.title, t.amount, t.account, t.category_id,
              t.posted_at, t.transacted_at, t.created_at,
              c.name AS category_name, c.icon AS category_icon
       FROM ledger.transactions t
       LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.category_id IS NULL AND ${LEAF_TX_SQL}
       ORDER BY t.date DESC, t.id DESC
       LIMIT 10`,
    )
    .all() as {
    id: number;
    date: string;
    title: string;
    amount: number;
    account: string;
    category_id: number | null;
    category_name: string | null;
    category_icon: string | null;
    posted_at: number | null;
    transacted_at: number | null;
    created_at: number | null;
  }[];

  const accounts = db
    .prepare(
      `SELECT id, name, balance FROM accounts
       WHERE balance IS NOT NULL AND COALESCE(archived, 0) = 0
       ORDER BY sort, name`,
    )
    .all() as { id: number; name: string; balance: number }[];

  const netWorth = accounts.reduce((sum, a) => sum + (Number(a.balance) || 0), 0);

  const year = Number(month.slice(0, 4));
  const mon = Number(month.slice(5, 7));
  const daysInMonth = new Date(year, mon, 0).getDate();
  const daily = db
    .prepare(
      `SELECT CAST(substr(t.date, 9, 2) AS INTEGER) AS day,
              SUM(CASE WHEN t.amount < 0 THEN -t.amount ELSE 0 END) AS spent
       FROM ledger.transactions t
       LEFT JOIN categories c ON c.id = t.category_id
       WHERE substr(t.date, 1, 7) = ?
         AND COALESCE(c.excluded, 0) = 0
         AND ${LEAF_TX_SQL}
       GROUP BY day`,
    )
    .all(month) as { day: number; spent: number }[];
  const byDay = new Map(daily.map((d) => [d.day, d.spent]));
  const spendDays: { day: number; date: string; spent: number }[] = [];
  for (let d = 1; d <= daysInMonth; d++) {
    spendDays.push({
      day: d,
      date: `${month}-${String(d).padStart(2, "0")}`,
      spent: Math.round((byDay.get(d) || 0) * 100) / 100,
    });
  }

  const spent = Math.round(spentRow.spent * 100) / 100;
  const income = Math.round(spentRow.income * 100) / 100;
  const remaining = Math.round((budgeted - spent) * 100) / 100;
  const flows = loadDashboardFlows(defaultPeriod());

  return NextResponse.json({
    month,
    spending: {
      spent,
      budgeted: Math.round(budgeted * 100) / 100,
      remaining,
      days: spendDays,
    },
    netWorth: {
      total: Math.round(netWorth * 100) / 100,
      hasBalances: accounts.length > 0,
      accounts,
      series: listNetWorthSeries(),
    },
    income,
    flows: {
      income: flows.income,
      expenses: flows.expenses,
      label: flows.label,
    },
    topCategories: topCategories
      .filter((c) => c.spent > 0)
      .map((c) => ({
        ...c,
        spent: Math.round(c.spent * 100) / 100,
        threshold: Math.round(c.threshold * 100) / 100,
      })),
    review,
    reviewTotal,
  });
}

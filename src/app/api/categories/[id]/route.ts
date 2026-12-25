import { NextRequest, NextResponse } from "next/server";
import { formatPeriodMonth, parseDateFormat } from "@/lib/date-format";
import { getDb, getSetting, type Category } from "@/lib/db";
import {
  budgetScale,
  parsePeriodParams,
  periodBounds,
  periodLabel,
  periodSql,
} from "@/lib/period";
import { annotateTransactionsWithRecurring } from "@/lib/recurrings";
import { annotateTransactionsWithPossibleDuplicate } from "@/lib/tx-dedupe";
import { LEAF_TX_SQL } from "@/lib/tx-splits";

export const runtime = "nodejs";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id)) {
    return NextResponse.json({ error: "Missing id." }, { status: 400 });
  }

  const db = getDb();
  const category = db.prepare("SELECT * FROM categories WHERE id = ?").get(id) as
    | Category
    | undefined;
  if (!category) return NextResponse.json({ error: "Not found." }, { status: 404 });

  const period = parsePeriodParams(req.nextUrl.searchParams);
  const bounds = periodBounds(period);
  const { sql: dateSql, args: dateArgs } = periodSql(period, "t.date");
  const scale = budgetScale(period);
  const dateFormat = parseDateFormat(getSetting("pref_date_format", ""));
  // Optional chart-bar filter for the transaction list only.
  const txMonthRaw = String(req.nextUrl.searchParams.get("txMonth") || "").trim();
  const txMonth = /^\d{4}-\d{2}$/.test(txMonthRaw) ? txMonthRaw : "";
  const txFilter = txMonth
    ? periodSql({ mode: "month", month: txMonth }, "t.date")
    : { sql: dateSql, args: dateArgs };

  const budgetRow = db
    .prepare("SELECT amount FROM budgets WHERE category_id = ?")
    .get(id) as { amount: number } | undefined;
  const monthlyBudget = Number(budgetRow?.amount) || 0;
  const budget = Math.round(monthlyBudget * scale * 100) / 100;

  const partsRaw = String(req.nextUrl.searchParams.get("parts") || "all").toLowerCase();
  const wantHistory = partsRaw === "all" || partsRaw === "history";
  const wantPeriod = partsRaw === "all" || partsRaw === "period";

  const amountExpr =
    category.kind === "income"
      ? "CASE WHEN t.amount > 0 THEN t.amount ELSE 0 END"
      : category.kind === "transfer"
        ? "ABS(t.amount)"
        : "CASE WHEN t.amount < 0 THEN -t.amount ELSE 0 END";

  const categoryOut = {
    ...category,
    excluded: !!category.excluded,
    notes: String(category.notes || ""),
  };

  let months: { key: string; label: string; spent: number }[] | undefined;
  let years: { year: string; spent: number; avg: number }[] | undefined;

  if (wantHistory) {
    // Full history chart: earliest activity for this category to current month.
    // Single GROUP BY scan feeds both monthly bars and yearly totals/averages.
    const monthRows = db
      .prepare(
        `SELECT substr(t.date, 1, 7) AS month,
                COALESCE(SUM(${amountExpr}), 0) AS spent
         FROM ledger.transactions t
         WHERE t.category_id = ? AND ${LEAF_TX_SQL}
         GROUP BY substr(t.date, 1, 7)
         ORDER BY month`,
      )
      .all(id) as { month: string; spent: number }[];

    const byMonth = new Map(monthRows.map((r) => [r.month, r.spent]));
    months = [];
    const now = new Date();
    const endKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const startKey = monthRows[0]?.month || endKey;
    const cursor = new Date(
      Number(startKey.slice(0, 4)),
      Number(startKey.slice(5, 7)) - 1,
      1,
    );
    const end = new Date(Number(endKey.slice(0, 4)), Number(endKey.slice(5, 7)) - 1, 1);
    // Guard runaway loops if dates are malformed.
    for (let i = 0; i < 600 && cursor <= end; i++) {
      const key = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}`;
      months.push({
        key,
        label: formatPeriodMonth(key, { ...dateFormat, year: "2-digit" }),
        spent: Math.round((byMonth.get(key) || 0) * 100) / 100,
      });
      cursor.setMonth(cursor.getMonth() + 1);
    }

    // Derive yearly totals & active-month averages directly from monthRows (zero extra SQL).
    const byYear = new Map<string, { spent: number; activeMonths: number }>();
    for (const r of monthRows) {
      const yr = String(r.month || "").slice(0, 4);
      if (!/^\d{4}$/.test(yr)) continue;
      const cur = byYear.get(yr) || { spent: 0, activeMonths: 0 };
      cur.spent += Number(r.spent || 0);
      cur.activeMonths += 1;
      byYear.set(yr, cur);
    }
    years = [...byYear.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .slice(0, 6)
      .map(([year, v]) => {
        const spent = Math.round(v.spent * 100) / 100;
        const active = Math.max(1, v.activeMonths);
        return {
          year,
          spent,
          avg: Math.round((spent / active) * 100) / 100,
        };
      });
  }

  if (!wantPeriod) {
    return NextResponse.json({
      category: categoryOut,
      monthly_budget: monthlyBudget,
      months: months || [],
      years: years || [],
    });
  }

  const spentRow = db
    .prepare(
      `SELECT COALESCE(SUM(${amountExpr}), 0) AS spent
       FROM ledger.transactions t
       WHERE t.category_id = ? AND ${dateSql} AND ${LEAF_TX_SQL}`,
    )
    .get(id, ...dateArgs) as { spent: number };

  const txCountRow = db
    .prepare(
      `SELECT COUNT(*) AS n
       FROM ledger.transactions t
       WHERE t.category_id = ? AND ${txFilter.sql} AND ${LEAF_TX_SQL}`,
    )
    .get(id, ...txFilter.args) as { n: number };
  const transactionCount = Number(txCountRow?.n) || 0;

  const rawLimit = Number(req.nextUrl.searchParams.get("limit"));
  const rawOffset = Number(req.nextUrl.searchParams.get("offset"));
  const txLimit =
    Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 500) : 200;
  const txOffset =
    Number.isInteger(rawOffset) && rawOffset > 0 ? rawOffset : 0;

  const transactions = db
    .prepare(
      `SELECT t.id, t.date, t.title, t.amount, t.account, t.notes, t.external_id, t.category_id,
              t.posted_at, t.transacted_at, t.created_at, t.pending, t.parent_id,
              t.split_index,
              c.name AS category_name, c.icon AS category_icon
       FROM ledger.transactions t
       LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.category_id = ? AND ${txFilter.sql} AND ${LEAF_TX_SQL}
       ORDER BY t.date DESC, t.id DESC
       LIMIT ? OFFSET ?`,
    )
    .all(id, ...txFilter.args, txLimit, txOffset) as {
    id: number;
    date: string;
    title: string;
    amount: number;
    account: string;
    notes: string;
    external_id: string | null;
    category_id: number | null;
    category_name: string | null;
    category_icon: string | null;
    posted_at: number | null;
    transacted_at: number | null;
    created_at: number | null;
    pending: number;
    parent_id: number | null;
    split_index: number | null;
  }[];

  // Attach tags to each transaction.
  const txIds = transactions.map((t) => t.id);
  const tagRows =
    txIds.length > 0
      ? (db
          .prepare(
            `SELECT tt.transaction_id, tg.id, tg.name, tg.color
             FROM ledger.transaction_tags tt
             JOIN tags tg ON tg.id = tt.tag_id
             WHERE tt.transaction_id IN (${txIds.map(() => "?").join(",")})`,
          )
          .all(...txIds) as {
          transaction_id: number;
          id: number;
          name: string;
          color: string;
        }[])
      : [];

  const tagsByTxId = new Map<number, { id: number; name: string; color: string }[]>();
  for (const row of tagRows) {
    const list = tagsByTxId.get(row.transaction_id) || [];
    list.push({ id: row.id, name: row.name, color: row.color });
    tagsByTxId.set(row.transaction_id, list);
  }

  const transactionsWithTags = annotateTransactionsWithPossibleDuplicate(
    annotateTransactionsWithRecurring(
      transactions.map((t) => ({
        ...t,
        tags: tagsByTxId.get(t.id) || [],
      })),
    ),
  );

  return NextResponse.json({
    category: categoryOut,
    period,
    label: periodLabel(period, dateFormat),
    from: bounds.from,
    to: bounds.to,
    month: period.mode === "month" ? period.month : bounds.from.slice(0, 7),
    txMonth: txMonth || null,
    budget,
    monthly_budget: monthlyBudget,
    spent: Math.round(spentRow.spent * 100) / 100,
    ...(wantHistory ? { months, years } : {}),
    transaction_count: transactionCount,
    transactions: transactionsWithTags,
    limit: txLimit,
    offset: txOffset,
    has_more: txOffset + transactionsWithTags.length < transactionCount,
  });
}

import { NextRequest, NextResponse } from "next/server";
import { parseDateFormat } from "@/lib/date-format";
import { getDb, getSetting, type Category } from "@/lib/db";
import {
  budgetScale,
  parsePeriodParams,
  periodBounds,
  periodLabel,
  periodSql,
} from "@/lib/period";
import { LEAF_TX_SQL } from "@/lib/tx-splits";

export const runtime = "nodejs";

/** Soft budgets are set once per category; spent follows the requested period. */
export async function GET(req: NextRequest) {
  const period = parsePeriodParams(req.nextUrl.searchParams);
  const { sql: dateSql, args: dateArgs } = periodSql(period, "t.date");
  const scale = budgetScale(period);
  const bounds = periodBounds(period);
  const dateFormat = parseDateFormat(getSetting("pref_date_format", ""));
  const db = getDb();

  // Single-pass scan over the period's leaf transactions grouped by category_id.
  const aggRows = db
    .prepare(
      `SELECT t.category_id,
              SUM(CASE WHEN t.amount < 0 THEN -t.amount ELSE 0 END) AS expense_spent,
              SUM(CASE WHEN t.amount > 0 THEN t.amount ELSE 0 END) AS income_amount,
              SUM(ABS(t.amount)) AS transfer_amount
       FROM ledger.transactions t
       WHERE ${dateSql}
         AND ${LEAF_TX_SQL}
         AND t.category_id IS NOT NULL
       GROUP BY t.category_id`,
    )
    .all(...dateArgs) as {
    category_id: number;
    expense_spent: number;
    income_amount: number;
    transfer_amount: number;
  }[];

  const aggByCat = new Map(aggRows.map((r) => [r.category_id, r]));

  const allCats = db
    .prepare(
      `SELECT c.id AS category_id, c.name, c.icon, c.kind, c.sort, c.excluded, c.color,
              COALESCE(b.amount, 0) AS threshold
       FROM categories c
       LEFT JOIN budgets b ON b.category_id = c.id
       ORDER BY c.sort, c.name`,
    )
    .all() as {
    category_id: number;
    name: string;
    icon: string;
    kind: string;
    sort: number;
    excluded: number;
    color: string;
    threshold: number;
  }[];

  const budgets = allCats
    .filter((r) => r.kind === "expense")
    .map((r) => {
      const excluded = !!r.excluded;
      const monthly = excluded ? 0 : r.threshold;
      const threshold = Math.round(monthly * scale * 100) / 100;
      const rawSpent = Number(aggByCat.get(r.category_id)?.expense_spent || 0);
      const spent = Math.round(rawSpent * 100) / 100;
      return {
        ...r,
        excluded,
        monthly_budget: monthly,
        threshold,
        spent,
        remaining: Math.round((threshold - spent) * 100) / 100,
      };
    })
    .sort(
      (a, b) =>
        Number(a.excluded) - Number(b.excluded) ||
        b.spent - a.spent ||
        a.name.localeCompare(b.name),
    );

  const mapOther = (kind: "income" | "transfer") =>
    allCats
      .filter((r) => r.kind === kind)
      .map((r) => {
        const agg = aggByCat.get(r.category_id);
        const raw = kind === "income" ? agg?.income_amount : agg?.transfer_amount;
        return {
          category_id: r.category_id,
          name: r.name,
          icon: r.icon,
          kind: r.kind,
          color: r.color,
          amount: Math.round(Number(raw || 0) * 100) / 100,
        };
      })
      .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));

  return NextResponse.json({
    period,
    label: periodLabel(period, dateFormat),
    from: bounds.from,
    to: bounds.to,
    budgets,
    income: mapOther("income"),
    transfers: mapOther("transfer"),
  });
}

export async function PUT(req: NextRequest) {
  const body = await req.json();
  const category_id = Number(body.category_id);
  const amount = Number(body.amount);
  if (!Number.isInteger(category_id)) {
    return NextResponse.json({ error: "Pick a category." }, { status: 400 });
  }
  if (!Number.isFinite(amount) || amount < 0) {
    return NextResponse.json({ error: "Threshold must be 0 or more." }, { status: 400 });
  }

  const db = getDb();
  const cat = db.prepare("SELECT * FROM categories WHERE id = ?").get(category_id) as
    | Category
    | undefined;
  if (!cat) return NextResponse.json({ error: "Category not found." }, { status: 404 });
  if (cat.excluded) {
    return NextResponse.json(
      { error: "Excluded categories cannot have a monthly budget." },
      { status: 400 },
    );
  }
  if (cat.kind !== "expense") {
    return NextResponse.json(
      { error: "Only expense categories can have a monthly budget." },
      { status: 400 },
    );
  }

  if (amount === 0) {
    db.prepare("DELETE FROM budgets WHERE category_id = ?").run(category_id);
  } else {
    db.prepare(
      `INSERT INTO budgets (category_id, amount) VALUES (?, ?)
       ON CONFLICT(category_id) DO UPDATE SET amount = excluded.amount`,
    ).run(category_id, amount);
  }

  return NextResponse.json({ ok: true });
}

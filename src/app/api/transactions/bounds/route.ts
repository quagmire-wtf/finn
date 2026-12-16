import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { monthKey } from "@/lib/format";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Earliest / latest transaction dates for the period “All” quick pick. */
export async function GET() {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT MIN(date) AS from_date, MAX(date) AS to_date, COUNT(*) AS n
       FROM ledger.transactions
       WHERE date IS NOT NULL AND trim(date) != ''`,
    )
    .get() as { from_date: string | null; to_date: string | null; n: number };

  const today = localToday();
  const from = String(row?.from_date || "").trim() || today;
  const to = String(row?.to_date || "").trim() || today;
  return NextResponse.json({
    from: from <= to ? from : to,
    to: from <= to ? to : from,
    count: Number(row?.n) || 0,
    empty: !row?.n,
    month: monthKey(),
  });
}

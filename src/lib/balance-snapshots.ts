import { getDb } from "@/lib/db";

/** Local calendar day YYYY-MM-DD. */
export function dayKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * Upsert today's balances for non-archived accounts with a known balance.
 * Safe to call often; overwrites the same day.
 */
export function captureBalanceSnapshot(day = dayKey()) {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, balance FROM accounts
       WHERE balance IS NOT NULL AND COALESCE(archived, 0) = 0`,
    )
    .all() as { id: number; balance: number }[];
  if (!rows.length) return { day, accounts: 0 };

  const upsert = db.prepare(
    `INSERT INTO balance_snapshots (day, account_id, balance)
     VALUES (?, ?, ?)
     ON CONFLICT(day, account_id) DO UPDATE SET balance = excluded.balance`,
  );
  const keep = new Set<number>();
  for (const row of rows) {
    const bal = Number(row.balance);
    if (!Number.isFinite(bal)) continue;
    upsert.run(day, row.id, bal);
    keep.add(row.id);
  }
  // Drop today's rows for accounts that are archived or no longer have a balance.
  const existing = db
    .prepare("SELECT account_id FROM balance_snapshots WHERE day = ?")
    .all(day) as { account_id: number }[];
  const del = db.prepare("DELETE FROM balance_snapshots WHERE day = ? AND account_id = ?");
  for (const row of existing) {
    if (!keep.has(row.account_id)) del.run(day, row.account_id);
  }
  return { day, accounts: keep.size };
}

/** Daily net worth from snapshots, ascending by day. */
export function listNetWorthSeries(): { day: string; total: number }[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT day, ROUND(SUM(balance) * 100) / 100 AS total
       FROM balance_snapshots
       GROUP BY day
       ORDER BY day ASC`,
    )
    .all() as { day: string; total: number }[];
  return rows.map((r) => ({
    day: r.day,
    total: Math.round(Number(r.total) * 100) / 100,
  }));
}

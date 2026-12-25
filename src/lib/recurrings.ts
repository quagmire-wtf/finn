import { listMappedCreditCardDues, type CreditCardDue } from "./card-liabilities";
import { getDb, type Recurring } from "./db";
import { monthKey, todayIso } from "./format";
import { occurrencesInMonth } from "./recurring-calendar";
import { accountMatchesAny, parseMatchList } from "./rule-match";
import { annotateTransactionsWithPossibleDuplicate } from "./tx-dedupe";
import { attachTags } from "./tx-query";
import { LEAF_TX_SQL } from "./tx-splits";

export type RecurringFrequency = Recurring["frequency"];

export type RecurringRow = Recurring & {
  category_name: string | null;
  category_icon: string | null;
  paid: boolean;
  section: "this_month" | "future" | "archived";
  /** Due date for this list row when expanded by frequency (e.g. biweekly). */
  occurrence_date: string | null;
  /** Matching payment dates in the current month (for calendar chips). */
  paid_dates: string[];
};

/** Same as transaction search: case-insensitive substring of title. */
export function titleMatchesRule(title: string, ruleName: string) {
  const q = ruleName.trim().toLowerCase();
  if (!q) return false;
  return title.toLowerCase().includes(q);
}

function amountInRuleRange(
  amount: number,
  match_min: number | null | undefined,
  match_max: number | null | undefined,
  fallbackAmount: number,
) {
  const abs = Math.abs(amount);
  const lo = match_min ?? fallbackAmount * 0.7;
  const hi = match_max ?? fallbackAmount * 1.3;
  return abs >= lo * 0.9 && abs <= hi * 1.1;
}

export type ActiveRecurringRule = {
  id: number;
  name: string;
  match_min: number | null;
  match_max: number | null;
  amount: number;
  account: string;
};

export function loadActiveRecurringRules(): ActiveRecurringRule[] {
  return getDb()
    .prepare(
      `SELECT id, name, match_min, match_max, amount, account
       FROM recurrings
       WHERE COALESCE(archived, 0) = 0
         AND trim(name) != ''`,
    )
    .all() as ActiveRecurringRule[];
}

export function findMatchingRecurring(
  title: string,
  amount: number,
  rules: ActiveRecurringRule[],
  account = "",
): ActiveRecurringRule | null {
  // Match expenses and income (payroll, etc.) on abs amount + title/account.
  for (const r of rules) {
    if (!titleMatchesRule(title, r.name)) continue;
    if (!amountInRuleRange(amount, r.match_min, r.match_max, r.amount)) continue;
    if (!accountMatchesAny(account, r.account)) continue;
    return r;
  }
  return null;
}

export function annotateTransactionsWithRecurring<
  T extends { title: string; amount: number; account?: string },
>(
  rows: T[],
  preloadedRules?: ActiveRecurringRule[],
): (T & {
  recurring: boolean;
  recurring_id: number | null;
  recurring_name: string | null;
})[] {
  if (!rows.length) return [];
  const rules = preloadedRules ?? loadActiveRecurringRules();
  return rows.map((row) => {
    const match = findMatchingRecurring(row.title, row.amount, rules, row.account || "");
    return {
      ...row,
      recurring: !!match,
      recurring_id: match?.id ?? null,
      recurring_name: match?.name ?? null,
    };
  });
}

function addFrequency(iso: string, frequency: RecurringFrequency): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  if (frequency === "weekly") dt.setDate(dt.getDate() + 7);
  else if (frequency === "biweekly") dt.setDate(dt.getDate() + 14);
  else if (frequency === "monthly") dt.setMonth(dt.getMonth() + 1);
  else dt.setFullYear(dt.getFullYear() + 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

type MatchOpts = {
  name: string;
  match_min?: number | null;
  match_max?: number | null;
  amount?: number;
  account?: string | null;
};

/**
 * Latest matching payday for a rule: all matching ledger rows on the most recent
 * match date, summed. Split direct-deposit (same title, several accounts) becomes
 * one expected amount instead of a single $250 slice.
 */
export function findLatestMatchingTx(
  opts: MatchOpts,
): { date: string; amount: number; signed_amount: number; count: number } | null {
  const name = opts.name.trim();
  if (!name) return null;

  const db = getDb();
  const like = `%${name.toLowerCase()}%`;
  const txs = db
    .prepare(
      `SELECT t.title, t.amount, t.date, t.account FROM ledger.transactions t
       WHERE lower(t.title) LIKE ? AND ${LEAF_TX_SQL}
       ORDER BY t.date DESC
       LIMIT 400`,
    )
    .all(like) as { title: string; amount: number; date: string; account: string }[];

  const fallback = opts.amount ?? opts.match_min ?? 0;
  const accountRule = opts.account ?? "";
  let payday: string | null = null;
  let signedSum = 0;
  let count = 0;

  for (const t of txs) {
    if (!titleMatchesRule(t.title, name)) continue;
    if (!amountInRuleRange(t.amount, opts.match_min, opts.match_max, fallback)) continue;
    if (!accountMatchesAny(t.account, accountRule)) continue;
    if (payday == null) payday = t.date;
    else if (t.date !== payday) break;
    signedSum += Number(t.amount);
    count += 1;
  }

  if (!payday || count === 0) return null;
  const signed_amount = Math.round(signedSum * 100) / 100;
  return {
    date: payday,
    amount: Math.round(Math.abs(signed_amount) * 100) / 100,
    signed_amount,
    count,
  };
}

/** True when the latest matching payday nets to income (credit). */
export function isIncomeRecurring(opts: MatchOpts): boolean {
  const last = findLatestMatchingTx(opts);
  return !!last && last.signed_amount > 0;
}

/** Expected next amount = abs sum of matches on the latest payday. */
export function inferExpectedAmount(opts: MatchOpts): number | null {
  return findLatestMatchingTx(opts)?.amount ?? null;
}

/**
 * Next occurrence from the latest matching ledger row + frequency, rolled forward to today+.
 * Returns null when no matching history exists.
 */
export function inferNextDate(
  opts: MatchOpts & { frequency: RecurringFrequency },
): string | null {
  const last = findLatestMatchingTx(opts);
  if (!last) return null;

  const today = todayIso();
  let next = addFrequency(last.date, opts.frequency);
  // Cap iterations so bad data cannot loop forever.
  for (let i = 0; i < 520 && next < today; i++) {
    next = addFrequency(next, opts.frequency);
  }
  return next;
}

/** Hard-delete recurrings; does not touch transactions. Returns how many were removed. */
export function deleteRecurrings(ids: number[]): number {
  const unique = [...new Set(ids.filter((n) => Number.isInteger(n) && n > 0))];
  if (!unique.length) return 0;

  const db = getDb();
  const del = db.prepare("DELETE FROM recurrings WHERE id = ?");
  let deleted = 0;
  for (const id of unique) {
    const r = del.run(id);
    deleted += Number(r.changes || 0);
  }
  return deleted;
}

function matchingTxDatesInMonth(r: Recurring, month: string): string[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT t.title, t.amount, t.account, t.date FROM ledger.transactions t
       WHERE substr(t.date, 1, 7) = ? AND ${LEAF_TX_SQL}
       ORDER BY t.date ASC`,
    )
    .all(month) as { title: string; amount: number; account: string; date: string }[];

  const dates: string[] = [];
  for (const t of rows) {
    if (!titleMatchesRule(t.title, r.name)) continue;
    if (!amountInRuleRange(t.amount, r.match_min, r.match_max, r.amount)) continue;
    if (!accountMatchesAny(t.account, r.account)) continue;
    dates.push(t.date);
  }
  return dates;
}

function paidThisMonth(r: Recurring, month: string): boolean {
  return matchingTxDatesInMonth(r, month).length > 0;
}

/** Clamp stored match_days to the allowed 1/2/3 selector. */
export function parseMatchDays(raw: unknown, fallback = 2): 1 | 2 | 3 {
  const n = Math.trunc(Number(raw));
  if (n === 1 || n === 2 || n === 3) return n;
  return fallback === 1 || fallback === 3 ? fallback : 2;
}

export function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = a.split("-").map(Number);
  const [by, bm, bd] = b.split("-").map(Number);
  const ms = Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad);
  return Math.round(ms / 86_400_000);
}

/**
 * Expected due dates in `month`, each marked paid when a matching ledger
 * payment falls within ±match_days of that occurrence (each payment used once).
 */
function occurrencesWithPaidStatus(
  r: Recurring,
  month: string,
): { date: string; paid: boolean }[] {
  const occDates = occurrencesInMonth(r.next_date, r.frequency, month);
  const txDates = matchingTxDatesInMonth(r, month);
  if (!occDates.length) {
    // Next date already rolled past this month, but payments still happened here.
    return txDates.map((date) => ({ date, paid: true }));
  }

  const grace = parseMatchDays(r.match_days);
  const remaining = [...txDates];
  return occDates.map((occ) => {
    let bestIdx = -1;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let i = 0; i < remaining.length; i++) {
      const dist = Math.abs(daysBetween(remaining[i], occ));
      if (dist <= grace && dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) return { date: occ, paid: false };
    remaining.splice(bestIdx, 1);
    return { date: occ, paid: true };
  });
}

function syncFromHistory(
  rows: (Recurring & { category_name: string | null; category_icon: string | null })[],
) {
  const db = getDb();
  const setNext = db.prepare("UPDATE recurrings SET next_date = ? WHERE id = ?");
  const setAmount = db.prepare("UPDATE recurrings SET amount = ? WHERE id = ?");
  for (const r of rows) {
    if (r.archived) continue;
    const opts = {
      name: r.name,
      frequency: r.frequency,
      match_min: r.match_min,
      match_max: r.match_max,
      amount: r.amount,
      account: r.account,
    };
    const last = findLatestMatchingTx(opts);
    if (last && last.amount !== r.amount) {
      setAmount.run(last.amount, r.id);
      r.amount = last.amount;
    }
    const next = inferNextDate(opts);
    if (next && next !== r.next_date) {
      setNext.run(next, r.id);
      r.next_date = next;
    }
  }
}

export function listRecurrings(): {
  summary: { leftToPay: number; paidSoFar: number };
  recurrings: RecurringRow[];
  cardDues: CreditCardDue[];
} {
  const db = getDb();
  const month = monthKey();
  const today = todayIso();
  const monthEnd = (() => {
    const [y, m] = month.split("-").map(Number);
    const last = new Date(y, m, 0).getDate();
    return `${month}-${String(last).padStart(2, "0")}`;
  })();

  const rows = db
    .prepare(
      `SELECT r.*, c.name AS category_name, c.icon AS category_icon
       FROM recurrings r
       LEFT JOIN categories c ON c.id = r.category_id
       ORDER BY r.archived ASC, COALESCE(r.next_date, '9999') ASC, r.name ASC`,
    )
    .all() as (Recurring & {
    category_name: string | null;
    category_icon: string | null;
  })[];

  syncFromHistory(rows);

  let leftToPay = 0;
  let paidSoFar = 0;
  const recurrings: RecurringRow[] = [];

  for (const r of rows) {
    if (r.archived) {
      recurrings.push({
        ...r,
        paid: false,
        section: "archived",
        occurrence_date: r.next_date,
        paid_dates: [],
      });
      continue;
    }

    const matchOpts = {
      name: r.name,
      match_min: r.match_min,
      match_max: r.match_max,
      amount: r.amount,
      account: r.account,
    };
    // Income (payroll, etc.) still lists/matches, but stays out of expense totals.
    const income = isIncomeRecurring(matchOpts);
    const occs = occurrencesWithPaidStatus(r, month);
    const paidDates = occs.filter((o) => o.paid).map((o) => o.date);

    if (occs.length > 0) {
      for (const occ of occs) {
        if (!income) {
          if (occ.paid) paidSoFar += r.amount;
          else leftToPay += r.amount;
        }
        recurrings.push({
          ...r,
          paid: occ.paid,
          section: "this_month",
          occurrence_date: occ.date,
          paid_dates: paidDates,
        });
      }
      continue;
    }

    // No cadence hits this month; keep a single upcoming (or overdue) row.
    const paid = paidThisMonth(r, month);
    let section: RecurringRow["section"] = "future";
    if (r.next_date && r.next_date <= monthEnd) section = "this_month";
    else if (!r.next_date || r.next_date <= today) section = "this_month";

    if (!income && section === "this_month") {
      if (paid) paidSoFar += r.amount;
      else leftToPay += r.amount;
    }

    recurrings.push({
      ...r,
      paid,
      section,
      occurrence_date: r.next_date,
      paid_dates: paid ? matchingTxDatesInMonth(r, month) : [],
    });
  }

  recurrings.sort((a, b) => {
    const arch = a.archived - b.archived;
    if (arch !== 0) return arch;
    const da = a.occurrence_date || a.next_date || "9999";
    const dbDate = b.occurrence_date || b.next_date || "9999";
    if (da !== dbDate) return da.localeCompare(dbDate);
    return a.name.localeCompare(b.name);
  });

  return {
    summary: {
      leftToPay: Math.round(leftToPay * 100) / 100,
      paidSoFar: Math.round(paidSoFar * 100) / 100,
    },
    recurrings,
    cardDues: listMappedCreditCardDues(),
  };
}

export function getRecurringDetail(id: number) {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT r.*, c.name AS category_name, c.icon AS category_icon
       FROM recurrings r
       LEFT JOIN categories c ON c.id = r.category_id
       WHERE r.id = ?`,
    )
    .get(id) as
    | (Recurring & { category_name: string | null; category_icon: string | null })
    | undefined;
  if (!row) return null;

  if (!row.archived) {
    const opts = {
      name: row.name,
      frequency: row.frequency,
      match_min: row.match_min,
      match_max: row.match_max,
      amount: row.amount,
      account: row.account,
    };
    const last = findLatestMatchingTx(opts);
    if (last && last.amount !== row.amount) {
      db.prepare("UPDATE recurrings SET amount = ? WHERE id = ?").run(last.amount, row.id);
      row.amount = last.amount;
    }
    const next = inferNextDate(opts);
    if (next && next !== row.next_date) {
      db.prepare("UPDATE recurrings SET next_date = ? WHERE id = ?").run(next, row.id);
      row.next_date = next;
    }
  }

  const like = `%${row.name.trim().toLowerCase()}%`;
  const historyRaw = (
    row.name.trim()
      ? (
          db
            .prepare(
              `SELECT t.id, t.date, t.title, t.amount, t.account, t.notes, t.external_id, t.category_id,
                    t.posted_at, t.transacted_at, t.created_at, t.pending, t.parent_id,
                    t.split_index,
                    (SELECT name FROM categories WHERE id = t.category_id) AS category_name,
                    (SELECT icon FROM categories WHERE id = t.category_id) AS category_icon
             FROM ledger.transactions t
             WHERE lower(t.title) LIKE ?
               AND ${LEAF_TX_SQL}
             ORDER BY t.date DESC
             LIMIT 500`,
            )
            .all(like) as {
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
          }[]
        ).filter(
          (t) =>
            titleMatchesRule(t.title, row.name) &&
            amountInRuleRange(t.amount, row.match_min, row.match_max, row.amount) &&
            accountMatchesAny(t.account, row.account),
        )
      : []
  );

  const historyIds = historyRaw.slice(0, 40).map((t) => t.id);
  const tagRows =
    historyIds.length > 0
      ? (db
          .prepare(
            `SELECT tt.transaction_id, tg.id, tg.name, tg.color
             FROM ledger.transaction_tags tt
             JOIN tags tg ON tg.id = tt.tag_id
             WHERE tt.transaction_id IN (${historyIds.map(() => "?").join(",")})
             ORDER BY lower(tg.name)`,
          )
          .all(...historyIds) as {
          transaction_id: number;
          id: number;
          name: string;
          color: string;
        }[])
      : [];
  const history = annotateTransactionsWithPossibleDuplicate(
    annotateTransactionsWithRecurring(attachTags(historyRaw.slice(0, 40), tagRows)),
  );

  const byYear = new Map<string, { total: number; count: number }>();
  for (const t of historyRaw) {
    const y = t.date.slice(0, 4);
    const cur = byYear.get(y) || { total: 0, count: 0 };
    cur.total += Math.abs(t.amount);
    cur.count += 1;
    byYear.set(y, cur);
  }

  const yearly = [...byYear.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([year, v]) => ({
      year,
      spent: Math.round(v.total * 100) / 100,
      count: v.count,
    }));

  return {
    ...row,
    paid: paidThisMonth(row, monthKey()),
    history,
    yearly,
    rule: {
      name: row.name,
      min: row.match_min ?? row.amount,
      max: row.match_max ?? row.amount,
      frequency: row.frequency,
      match_days: parseMatchDays(row.match_days),
      accounts: parseMatchList(row.account),
    },
  };
}

export type RecurringCalendarEvent = {
  date: string;
  recurring_id: number;
  name: string;
  icon: string;
  /** Signed amount (matched sum or projected expected). */
  amount: number;
  /** Matched ledger rows contributing to this cell; 0 for projections. */
  count: number;
  /** True when this is an expected cadence hit with no matched ledger yet. */
  projected: boolean;
  /** Credit card due from Plaid Liabilities; not a user recurring rule. */
  card_due?: boolean;
  account_id?: number;
};

type CalendarRule = ActiveRecurringRule & {
  icon: string;
  frequency: RecurringFrequency;
  next_date: string | null;
  match_days: number;
};

/**
 * Calendar month: matched ledger sums by title+date, plus future/unpaid
 * cadence projections. Amounts stay signed (income +, expense −).
 */
export function listRecurringCalendarMonth(month: string): {
  month: string;
  events: RecurringCalendarEvent[];
} {
  if (!/^\d{4}-\d{2}$/.test(month)) {
    return { month, events: [] };
  }

  const db = getDb();
  const rules = db
    .prepare(
      `SELECT id, name, icon, match_min, match_max, amount, account, frequency, next_date,
              COALESCE(match_days, 2) AS match_days
       FROM recurrings
       WHERE COALESCE(archived, 0) = 0
         AND trim(name) != ''`,
    )
    .all() as CalendarRule[];

  const txs = db
    .prepare(
      `SELECT t.title, t.amount, t.account, t.date FROM ledger.transactions t
       WHERE substr(t.date, 1, 7) = ? AND ${LEAF_TX_SQL}
       ORDER BY t.date ASC`,
    )
    .all(month) as { title: string; amount: number; account: string; date: string }[];

  const grouped = new Map<string, RecurringCalendarEvent>();

  for (const t of txs) {
    const match = findMatchingRecurring(t.title, t.amount, rules, t.account);
    if (!match) continue;
    const rule = rules.find((r) => r.id === match.id);
    if (!rule) continue;
    const key = `${t.date}:${match.id}`;
    const signed = Math.round(Number(t.amount) * 100) / 100;
    const cur = grouped.get(key);
    if (cur) {
      cur.amount = Math.round((cur.amount + signed) * 100) / 100;
      cur.count += 1;
    } else {
      grouped.set(key, {
        date: t.date,
        recurring_id: match.id,
        name: rule.name,
        icon: rule.icon || "🔁",
        amount: signed,
        count: 1,
        projected: false,
      });
    }
  }

  // Project unpaid cadence hits (no matched ledger within ±match_days yet).
  for (const rule of rules) {
    const opts = {
      name: rule.name,
      match_min: rule.match_min,
      match_max: rule.match_max,
      amount: rule.amount,
      account: rule.account,
      frequency: rule.frequency,
    };
    const next = rule.next_date || inferNextDate(opts);
    if (!next) continue;
    const last = findLatestMatchingTx(opts);
    const income = !!last && last.signed_amount > 0;
    const base = last?.amount ?? Math.abs(rule.amount);
    const expected = Math.round((income ? base : -base) * 100) / 100;
    const grace = parseMatchDays(rule.match_days);
    const matchedDates = [...grouped.values()]
      .filter((e) => e.recurring_id === rule.id && !e.projected)
      .map((e) => e.date);
    for (const date of occurrencesInMonth(next, rule.frequency, month)) {
      const key = `${date}:${rule.id}`;
      if (grouped.has(key)) continue;
      const paidNearby = matchedDates.some(
        (d) => Math.abs(daysBetween(d, date)) <= grace,
      );
      if (paidNearby) continue;
      grouped.set(key, {
        date,
        recurring_id: rule.id,
        name: rule.name,
        icon: rule.icon || "🔁",
        amount: expected,
        count: 0,
        projected: true,
      });
    }
  }

  for (const due of listMappedCreditCardDues()) {
    const date = due.payment_due_date;
    if (!date || date.slice(0, 7) !== month) continue;
    grouped.set(`card:${due.account_id}:${date}`, {
      date,
      recurring_id: 0,
      name: due.name,
      icon: "💳",
      amount: due.statement_balance != null ? -Math.abs(due.statement_balance) : 0,
      count: due.paid ? 1 : 0,
      projected: !due.paid,
      card_due: true,
      account_id: due.account_id,
    });
  }

  const events = [...grouped.values()].sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    if (a.projected !== b.projected) return a.projected ? 1 : -1;
    return a.name.localeCompare(b.name);
  });

  return { month, events };
}

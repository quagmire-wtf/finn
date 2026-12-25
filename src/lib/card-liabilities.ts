import { getDb } from "./db";
import { todayIso } from "./format";

export type CreditCardDue = {
  account_id: number;
  name: string;
  payment_due_date: string | null;
  statement_date: string | null;
  statement_balance: number | null;
  minimum_payment: number | null;
  last_payment_date: string | null;
  last_payment_amount: number | null;
  overdue: boolean;
  paid: boolean;
};

function isoDay(raw: string | null | undefined) {
  const s = String(raw || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function moneyOrNull(raw: unknown) {
  if (raw == null || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

/** Mapped Plaid credit cards that have statement or due-date data. */
export function listMappedCreditCardDues(): CreditCardDue[] {
  const today = todayIso();
  const rows = getDb()
    .prepare(
      `SELECT a.id, a.name, a.payment_due_date, a.statement_date, a.statement_balance,
              a.minimum_payment, a.last_payment_date, a.last_payment_amount, a.liability_overdue
       FROM accounts a
       WHERE COALESCE(a.archived, 0) = 0
         AND a.account_type = 'credit_card'
         AND EXISTS (
           SELECT 1 FROM account_provider_links l
           WHERE l.provider = 'plaid' AND l.account_id = a.id
         )
         AND (
           trim(COALESCE(a.payment_due_date, '')) != ''
           OR trim(COALESCE(a.statement_date, '')) != ''
           OR a.statement_balance IS NOT NULL
         )
       ORDER BY COALESCE(a.payment_due_date, '9999'), a.name`,
    )
    .all() as Array<{
    id: number;
    name: string;
    payment_due_date: string | null;
    statement_date: string | null;
    statement_balance: number | null;
    minimum_payment: number | null;
    last_payment_date: string | null;
    last_payment_amount: number | null;
    liability_overdue: number | null;
  }>;

  return rows.map((row) => {
    const due = isoDay(row.payment_due_date);
    const statement = isoDay(row.statement_date);
    const lastPay = isoDay(row.last_payment_date);
    const paid = Boolean(lastPay && statement && lastPay >= statement);
    const overdue = !paid && (Number(row.liability_overdue) === 1 || Boolean(due && due < today));
    return {
      account_id: row.id,
      name: row.name,
      payment_due_date: due,
      statement_date: statement,
      statement_balance: moneyOrNull(row.statement_balance),
      minimum_payment: moneyOrNull(row.minimum_payment),
      last_payment_date: lastPay,
      last_payment_amount: moneyOrNull(row.last_payment_amount),
      overdue,
      paid,
    };
  });
}

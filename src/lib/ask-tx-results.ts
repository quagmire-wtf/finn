import { periodToSearchParams, type Period } from "@/lib/period";

const DAY_RE = /^\d{4}-\d{2}-\d{2}/;
const YEAR_RE = /^\d{4}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;

export type AskTxRow = {
  id?: number;
  date?: string;
  title?: string;
  amount?: number;
  account?: string;
  category?: string;
  categoryId?: number;
  notes?: string;
};

export type AskTxResultSet = {
  rows: AskTxRow[];
  capped?: boolean;
  totalHint?: number;
  /** SQL / DSL from the tool response when present. */
  sql?: string;
};

export type AskTxUrlFilters = {
  accounts: string[];
  categoryIds: string[];
  categoryNames: string[];
  q?: string;
  direction?: "credit" | "debit";
  amountMin?: number;
  amountMax?: number;
  amountOp?: "gt" | "lt" | "between";
  period?: Period;
};

function normKey(k: string) {
  return String(k || "")
    .trim()
    .toLowerCase()
    .replace(/^t\./, "")
    .replace(/^c\./, "")
    .replace(/^a\./, "");
}

function pick(row: Record<string, unknown>, names: string[]): unknown {
  const map = new Map<string, unknown>();
  for (const [k, v] of Object.entries(row)) map.set(normKey(k), v);
  for (const n of names) {
    if (map.has(n)) return map.get(n);
  }
  return undefined;
}

function asNumber(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() && Number.isFinite(Number(v))) return Number(v);
  return undefined;
}

function asString(v: unknown): string | undefined {
  if (v == null) return undefined;
  const s = String(v).trim();
  return s || undefined;
}

function asDay(v: unknown): string | undefined {
  const s = asString(v);
  if (!s) return undefined;
  const m = s.match(DAY_RE);
  return m ? m[0]!.slice(0, 10) : undefined;
}

/** True when a SQL/report row looks like a ledger transaction (not an aggregate). */
export function isAskTxRow(row: Record<string, unknown>): boolean {
  const keys = Object.keys(row).map(normKey);
  const hasDate = keys.some((k) => k === "date" || k.endsWith("_date"));
  const hasAmount = keys.some(
    (k) => k === "amount" || k === "abs_amount" || k.endsWith("_amount"),
  );
  const hasTitle = keys.some(
    (k) => k === "title" || k === "original_title" || k === "merchant",
  );
  const hasId = keys.includes("id") || keys.includes("transaction_id");
  const looksAggregate =
    (keys.includes("year") || keys.includes("month")) &&
    keys.some((k) => k === "spent" || k === "income" || k === "n" || k === "count") &&
    !hasTitle &&
    !hasId;
  if (looksAggregate) return false;
  return (hasDate && hasAmount && (hasTitle || hasId)) || (hasId && hasDate && hasAmount);
}

export function normalizeAskTxRow(row: Record<string, unknown>): AskTxRow | null {
  if (!isAskTxRow(row)) return null;
  const id = asNumber(pick(row, ["id", "transaction_id", "tx_id"])) ?? undefined;
  const date = asDay(pick(row, ["date", "posted_at", "transacted_at"]));
  // Prefer explicit title columns; bare `name` is usually c.name (category).
  const titleExplicit = asString(pick(row, ["title", "original_title", "merchant"]));
  const nameCol = asString(pick(row, ["name"]));
  const title = titleExplicit || (!pick(row, ["category", "category_name"]) ? nameCol : undefined);
  const amount = asNumber(pick(row, ["amount", "abs_amount"])) ?? undefined;
  const account = asString(pick(row, ["account", "account_name"]));
  const category =
    asString(pick(row, ["category", "category_name"])) ||
    (titleExplicit && nameCol ? nameCol : undefined);
  const categoryId = asNumber(pick(row, ["category_id"]));
  const notes = asString(pick(row, ["notes", "note"]));
  if (!date && id == null && !title) return null;
  return {
    id: id != null && Number.isInteger(id) && id > 0 ? id : undefined,
    date,
    title,
    amount,
    account,
    category,
    categoryId:
      categoryId != null && Number.isInteger(categoryId) && categoryId > 0
        ? categoryId
        : undefined,
    notes,
  };
}

/** Pull the SQL / DSL string from a tool-call arguments JSON blob. */
export function sqlFromToolArgs(args?: string | null): string | null {
  const raw = String(args || "").trim();
  if (!raw) return null;
  try {
    const j = JSON.parse(raw) as Record<string, unknown>;
    const sql = String(j.sql || j.query || "").trim();
    return sql || null;
  } catch {
    return null;
  }
}

/** Parse finn_sql JSON tool output into transaction rows when applicable. */
export function parseAskTxToolOutput(output: string | undefined | null): AskTxResultSet | null {
  const raw = String(output || "").trim();
  if (!raw.startsWith("{") && !raw.startsWith("[")) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }

  let rowsIn: Array<Record<string, unknown>> = [];
  let capped = false;
  let totalHint: number | undefined;
  let sql: string | undefined;

  if (Array.isArray(data)) {
    rowsIn = data.filter(
      (r): r is Record<string, unknown> => !!r && typeof r === "object" && !Array.isArray(r),
    );
  } else if (data && typeof data === "object") {
    const obj = data as Record<string, unknown>;
    if (Array.isArray(obj.rows)) {
      rowsIn = obj.rows.filter(
        (r): r is Record<string, unknown> => !!r && typeof r === "object" && !Array.isArray(r),
      );
    }
    if (obj.capped === true) capped = true;
    const rc = asNumber(obj.rowCount);
    const ret = asNumber(obj.returned);
    if (rc != null) totalHint = rc;
    else if (ret != null) totalHint = ret;
    const sqlRaw = String(obj.sql || obj.sqlPreview || "").trim();
    if (sqlRaw) sql = sqlRaw;
  }

  if (!rowsIn.length) return null;
  const normalized = rowsIn.map(normalizeAskTxRow);
  const txs = normalized.filter((r): r is AskTxRow => !!r);
  if (txs.length < Math.ceil(rowsIn.length * 0.6)) return null;
  if (!txs.length) return null;

  return { rows: txs, capped, totalHint, sql };
}

function uniqueStrings(values: Array<string | undefined | null>) {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const v of values) {
    const s = String(v || "").trim();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

function unquoteSqlString(raw: string): string {
  const s = String(raw || "").trim();
  if (
    (s.startsWith("'") && s.endsWith("'")) ||
    (s.startsWith('"') && s.endsWith('"'))
  ) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  return s;
}

/** Split a SQL IN (...) list into values (strings unquoted, numbers kept). */
function splitSqlList(inner: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!;
    if (quote) {
      if (ch === quote) {
        if (quote === "'" && inner[i + 1] === "'") {
          cur += "'";
          i += 1;
          continue;
        }
        quote = null;
        continue;
      }
      cur += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === ",") {
      const v = cur.trim();
      if (v) out.push(v);
      cur = "";
      continue;
    }
    cur += ch;
  }
  const last = cur.trim();
  if (last) out.push(last);
  return out;
}

function likeToQuery(pattern: string): string | undefined {
  const s = pattern.replace(/^%+|%+$/g, "").trim();
  return s || undefined;
}

/**
 * Best-effort extraction of Transactions-page filters from a Finn MCP SQL / DSL string.
 */
export function filtersFromMcpSql(sql: string | null | undefined): AskTxUrlFilters {
  const empty: AskTxUrlFilters = {
    accounts: [],
    categoryIds: [],
    categoryNames: [],
  };
  const text = String(sql || "");
  if (!text.trim()) return empty;

  const accounts: string[] = [];
  const categoryIds: string[] = [];
  const categoryNames: string[] = [];
  let q: string | undefined;
  let direction: "credit" | "debit" | undefined;
  let amountMin: number | undefined;
  let amountMax: number | undefined;
  let amountOp: "gt" | "lt" | "between" | undefined;
  let dateFrom: string | undefined;
  let dateTo: string | undefined;
  let year: string | undefined;
  let month: string | undefined;

  const pushAll = (arr: string[], values: string[]) => {
    for (const v of values) {
      const s = v.trim();
      if (s && !arr.includes(s)) arr.push(s);
    }
  };

  // account = '…' / IN (…)
  for (const m of text.matchAll(/\b(?:t\.)?account\s*=\s*(['"][^'"]*['"])/gi)) {
    pushAll(accounts, [unquoteSqlString(m[1]!)]);
  }
  for (const m of text.matchAll(/\b(?:t\.)?account\s+IN\s*\(([^)]*)\)/gi)) {
    pushAll(accounts, splitSqlList(m[1]!).map(unquoteSqlString));
  }

  // category_id = N / IN (…)
  for (const m of text.matchAll(/\b(?:t\.)?category_id\s*=\s*(\d+)/gi)) {
    pushAll(categoryIds, [m[1]!]);
  }
  for (const m of text.matchAll(/\b(?:t\.)?category_id\s+IN\s*\(([^)]*)\)/gi)) {
    pushAll(
      categoryIds,
      splitSqlList(m[1]!).filter((v) => /^\d+$/.test(v)),
    );
  }
  for (const m of text.matchAll(/\bc\.id\s*=\s*(\d+)/gi)) {
    pushAll(categoryIds, [m[1]!]);
  }
  for (const m of text.matchAll(/\bc\.id\s+IN\s*\(([^)]*)\)/gi)) {
    pushAll(
      categoryIds,
      splitSqlList(m[1]!).filter((v) => /^\d+$/.test(v)),
    );
  }

  // c.name = '…' / IN (…)
  for (const m of text.matchAll(/\bc\.name\s*=\s*(['"][^'"]*['"])/gi)) {
    pushAll(categoryNames, [unquoteSqlString(m[1]!)]);
  }
  for (const m of text.matchAll(/\bc\.name\s+IN\s*\(([^)]*)\)/gi)) {
    pushAll(categoryNames, splitSqlList(m[1]!).map(unquoteSqlString));
  }

  // title / original_title LIKE
  for (const m of text.matchAll(
    /\b(?:t\.)?(?:original_)?title\s+LIKE\s*(['"][^'"]*['"])/gi,
  )) {
    const next = likeToQuery(unquoteSqlString(m[1]!));
    if (next && (!q || next.length > q.length)) q = next;
  }

  // date bounds
  for (const m of text.matchAll(
    /\b(?:t\.)?date\s*>=\s*['"](\d{4}-\d{2}-\d{2})['"]/gi,
  )) {
    const d = m[1]!;
    if (!dateFrom || d < dateFrom) dateFrom = d;
  }
  for (const m of text.matchAll(
    /\b(?:t\.)?date\s*>\s*['"](\d{4}-\d{2}-\d{2})['"]/gi,
  )) {
    // exclusive lower bound → next day is awkward; treat as from that day
    const d = m[1]!;
    if (!dateFrom || d < dateFrom) dateFrom = d;
  }
  for (const m of text.matchAll(
    /\b(?:t\.)?date\s*<=\s*['"](\d{4}-\d{2}-\d{2})['"]/gi,
  )) {
    const d = m[1]!;
    if (!dateTo || d > dateTo) dateTo = d;
  }
  for (const m of text.matchAll(
    /\b(?:t\.)?date\s*<\s*['"](\d{4}-\d{2}-\d{2})['"]/gi,
  )) {
    const d = m[1]!;
    if (!dateTo || d > dateTo) dateTo = d;
  }
  for (const m of text.matchAll(
    /\b(?:t\.)?date\s+BETWEEN\s*['"](\d{4}-\d{2}-\d{2})['"]\s+AND\s*['"](\d{4}-\d{2}-\d{2})['"]/gi,
  )) {
    const a = m[1]!;
    const b = m[2]!;
    const from = a <= b ? a : b;
    const to = a <= b ? b : a;
    if (!dateFrom || from < dateFrom) dateFrom = from;
    if (!dateTo || to > dateTo) dateTo = to;
  }

  for (const m of text.matchAll(
    /\bsubstr\s*\(\s*(?:t\.)?date\s*,\s*1\s*,\s*4\s*\)\s*=\s*['"](\d{4})['"]/gi,
  )) {
    year = m[1];
  }
  for (const m of text.matchAll(
    /\bsubstr\s*\(\s*(?:t\.)?date\s*,\s*1\s*,\s*7\s*\)\s*=\s*['"](\d{4}-\d{2})['"]/gi,
  )) {
    month = m[1];
  }

  // amount direction (spend / income)
  if (/\b(?:t\.)?amount\s*<\s*0\b/i.test(text)) direction = "debit";
  else if (/\b(?:t\.)?amount\s*>\s*0\b/i.test(text)) direction = "credit";

  // ABS(amount) comparisons (spend magnitude)
  const absGe = text.match(/\bABS\s*\(\s*(?:t\.)?amount\s*\)\s*>=\s*(-?\d+(?:\.\d+)?)/i);
  const absGt = text.match(/\bABS\s*\(\s*(?:t\.)?amount\s*\)\s*>\s*(-?\d+(?:\.\d+)?)/i);
  const absLe = text.match(/\bABS\s*\(\s*(?:t\.)?amount\s*\)\s*<=\s*(-?\d+(?:\.\d+)?)/i);
  const absLt = text.match(/\bABS\s*\(\s*(?:t\.)?amount\s*\)\s*<\s*(-?\d+(?:\.\d+)?)/i);
  if (absGe || absGt) {
    amountOp = "gt";
    amountMin = Number((absGe || absGt)![1]);
  }
  if (absLe || absLt) {
    const n = Number((absLe || absLt)![1]);
    if (amountOp === "gt") {
      amountOp = "between";
      amountMax = n;
    } else {
      amountOp = "lt";
      amountMax = n;
    }
  }

  let period: Period | undefined;
  if (month && MONTH_RE.test(month)) period = { mode: "month", month };
  else if (year && YEAR_RE.test(year)) period = { mode: "year", year };
  else if (dateFrom && dateTo && DAY_RE.test(dateFrom) && DAY_RE.test(dateTo)) {
    period =
      dateFrom <= dateTo
        ? { mode: "range", from: dateFrom, to: dateTo }
        : { mode: "range", from: dateTo, to: dateFrom };
  } else if (dateFrom && DAY_RE.test(dateFrom)) {
    period = { mode: "range", from: dateFrom, to: dateFrom };
  } else if (dateTo && DAY_RE.test(dateTo)) {
    period = { mode: "range", from: dateTo, to: dateTo };
  }

  return {
    accounts,
    categoryIds,
    categoryNames,
    q,
    direction,
    amountMin,
    amountMax,
    amountOp,
    period,
  };
}

function resolveCategoryIdsFromRows(
  names: string[],
  rows: AskTxRow[],
): string[] {
  if (!names.length) return [];
  const want = new Set(names.map((n) => n.toLowerCase()));
  const ids: string[] = [];
  for (const r of rows) {
    if (r.categoryId == null || !r.category) continue;
    if (!want.has(r.category.toLowerCase())) continue;
    const id = String(r.categoryId);
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** Build `/transactions?…` from MCP SQL filters, supplemented by result rows. */
export function transactionsHrefForAskTx(opts: {
  sql?: string | null;
  rows: AskTxRow[];
  /** Optional name→id map (from /api/categories) when SQL filters by c.name. */
  categoryNameToId?: Record<string, number>;
}): string | null {
  const rows = opts.rows || [];
  const fromSql = filtersFromMcpSql(opts.sql);
  const nameMap = opts.categoryNameToId || {};

  const accounts = uniqueStrings([
    ...fromSql.accounts,
    // Only fall back to row accounts when SQL didn't specify any.
    ...(fromSql.accounts.length ? [] : rows.map((r) => r.account)),
  ]);

  let categoryIds = uniqueStrings(fromSql.categoryIds);
  if (!categoryIds.length && fromSql.categoryNames.length) {
    const fromMap = fromSql.categoryNames
      .map((n) => nameMap[n.toLowerCase()])
      .filter((n): n is number => n != null && Number.isInteger(n) && n > 0)
      .map(String);
    categoryIds = uniqueStrings([
      ...fromMap,
      ...resolveCategoryIdsFromRows(fromSql.categoryNames, rows),
    ]);
  }
  if (!categoryIds.length && !opts.sql) {
    categoryIds = uniqueStrings(
      rows
        .map((r) => r.categoryId)
        .filter((n): n is number => n != null)
        .map(String),
    );
  }

  // Only apply a period when the MCP query itself constrained dates.
  // Don't invent a range from LIMIT'd result rows; that drops the real filter set.
  const period = fromSql.period;

  const q =
    fromSql.q ||
    (rows.length === 1 && rows[0]!.title && rows[0]!.id == null
      ? rows[0]!.title
      : undefined);

  const sp = new URLSearchParams();
  if (accounts.length) sp.set("account", accounts.join(","));
  if (categoryIds.length) sp.set("category_id", categoryIds.join(","));
  if (q) sp.set("q", q);
  if (fromSql.direction) sp.set("direction", fromSql.direction);
  if (fromSql.amountOp) sp.set("amount_op", fromSql.amountOp);
  if (fromSql.amountMin != null && Number.isFinite(fromSql.amountMin)) {
    sp.set("amount_min", String(fromSql.amountMin));
  }
  if (fromSql.amountMax != null && Number.isFinite(fromSql.amountMax)) {
    sp.set("amount_max", String(fromSql.amountMax));
  }

  const out = period ? periodToSearchParams(period, sp) : sp;

  if (rows.length === 1 && rows[0]!.id != null) {
    out.set("id", String(rows[0]!.id));
  }

  const qs = out.toString();
  return qs ? `/transactions?${qs}` : "/transactions";
}

/** @deprecated Prefer transactionsHrefForAskTx with sql. */
export function transactionsHrefForAskRows(rows: AskTxRow[]): string | null {
  return transactionsHrefForAskTx({ rows });
}

export function formatAskTxAmount(amount: number | undefined): string {
  if (amount == null || !Number.isFinite(amount)) return "-";
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: "USD",
  }).format(amount);
}

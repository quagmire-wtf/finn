import { getDb } from "@/lib/db";
import { LEAF_TX_SQL } from "@/lib/tx-splits";

/** Tables MCP SQL may touch. Intentionally excludes settings/chats (secrets / private). */
export const MCP_SQL_ALLOWED_TABLES = [
  "transactions",
  "categories",
  "accounts",
  "tags",
  "transaction_tags",
  "budgets",
  "recurrings",
  "holdings",
  "balance_snapshots",
  "account_provider_links",
] as const;

export const MCP_SQL_LIMITS = {
  maxQueryChars: 20_000,
  defaultLimit: 500,
  maxRows: 2_000,
} as const;

/** Statement-level writes / DDL. Avoid matching SQL functions like REPLACE(). */
const BLOCKED_KEYWORD =
  /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|ATTACH|DETACH|VACUUM|REINDEX|GRANT|REVOKE|PRAGMA|EXECUTE|TRIGGER)\b/i;

const LEAF_FILTER_DOC = LEAF_TX_SQL.replace(/\s+/g, " ").trim();

export type McpSqlResult = {
  columns: string[];
  rows: Array<Record<string, unknown>>;
  rowCount: number;
  returned: number;
  capped: boolean;
  sql: string;
};

function stripSqlComments(sql: string) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\n]*/g, " ");
}

function splitStatements(sql: string) {
  // Semicolons inside string literals are rare for our callers; keep simple.
  return sql
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
}

function cteNames(sql: string): Set<string> {
  const out = new Set<string>();
  if (!/^\s*WITH\b/i.test(sql)) return out;
  const re = /\b([A-Za-z_][A-Za-z0-9_]*)\s+AS\s*\(/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sql))) out.add(m[1]!.toLowerCase());
  return out;
}

/** Ledger tables live in the attached `ledger` schema; qualify them before execution. */
const LEDGER_QUALIFY_TABLES = new Set(["transactions", "transaction_tags", "duplicate_findings"]);

/**
 * Rewrite user-facing `FROM/JOIN transactions` (etc.) to `ledger.transactions`
 * for execution. Settings tables (categories, accounts, …) stay unqualified.
 * CTE names are left alone.
 */
function qualifyLedgerTables(sql: string): string {
  const ctes = cteNames(sql);
  return sql.replace(
    /\b(FROM|JOIN)\s+(["'`]?)([A-Za-z_][A-Za-z0-9_]*)\2/gi,
    (match, kw: string, _quote: string, name: string) => {
      const lower = name.toLowerCase();
      if (ctes.has(lower)) return match;
      if (LEDGER_QUALIFY_TABLES.has(lower)) return `${kw} ledger.${name}`;
      return match;
    },
  );
}

function referencedTables(sql: string): string[] {
  const found = new Set<string>();
  const ctes = cteNames(sql);
  const re =
    /\b(?:FROM|JOIN)\s+["'`]?([A-Za-z_][A-Za-z0-9_]*)["'`]?/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sql))) {
    const name = m[1]!.toLowerCase();
    if (ctes.has(name)) continue;
    found.add(name);
  }
  return [...found];
}

/** Validate a single read-only SELECT / WITH … SELECT against the ledger allowlist. */
export function assertSafeMcpSql(raw: string): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed) throw new Error("sql is required.");
  if (trimmed.length > MCP_SQL_LIMITS.maxQueryChars) {
    throw new Error(`sql is too long. Max ${MCP_SQL_LIMITS.maxQueryChars} characters.`);
  }

  const cleaned = stripSqlComments(trimmed).trim();
  const statements = splitStatements(cleaned);
  if (statements.length !== 1) {
    throw new Error("Only a single SELECT (or WITH … SELECT) statement is allowed.");
  }

  const sql = statements[0]!;
  if (!/^(WITH|SELECT)\b/i.test(sql)) {
    throw new Error("Only SELECT / WITH … SELECT queries are allowed.");
  }
  if (BLOCKED_KEYWORD.test(sql)) {
    throw new Error(
      "Write/DDL keywords are blocked (INSERT/UPDATE/DELETE/DROP/ALTER/PRAGMA/…). Use read-only SELECT.",
    );
  }

  const tables = referencedTables(sql);
  if (!tables.length) {
    throw new Error("Query must reference at least one allowed table (e.g. FROM transactions).");
  }
  const allowed = new Set<string>(MCP_SQL_ALLOWED_TABLES);
  const denied = tables.filter((t) => !allowed.has(t));
  if (denied.length) {
    throw new Error(
      `Table(s) not allowed: ${denied.join(", ")}. Allowed: ${MCP_SQL_ALLOWED_TABLES.join(", ")}.`,
    );
  }

  return sql;
}

function ensureLimit(sql: string, limit: number): string {
  // If caller already has LIMIT, keep it but still wrap with an outer cap.
  return `SELECT * FROM (${sql}) AS _finn_mcp_q LIMIT ${limit}`;
}

export function runMcpSql(rawSql: string, limitArg?: number): McpSqlResult {
  const sql = assertSafeMcpSql(rawSql);
  // Ledger tables live in the attached `ledger` schema; qualify for execution.
  const executableSql = qualifyLedgerTables(sql);
  const limitRaw = Number(limitArg);
  const limit =
    Number.isFinite(limitRaw) && limitRaw > 0
      ? Math.min(MCP_SQL_LIMITS.maxRows, Math.floor(limitRaw))
      : MCP_SQL_LIMITS.defaultLimit;

  const wrapped = ensureLimit(executableSql, limit);
  const db = getDb();
  const rows = db.prepare(wrapped).all() as Array<Record<string, unknown>>;
  const columns = rows.length ? Object.keys(rows[0]!) : inferColumns(db, executableSql);

  return {
    columns,
    rows,
    rowCount: rows.length,
    returned: rows.length,
    capped: rows.length >= limit,
    sql: wrapped,
  };
}

function inferColumns(db: ReturnType<typeof getDb>, sql: string): string[] {
  try {
    // LIMIT 0 still prepares a statement shape on node:sqlite for most SELECTs.
    const probe = db.prepare(`SELECT * FROM (${sql}) AS _finn_mcp_probe LIMIT 0`).all() as Array<
      Record<string, unknown>
    >;
    if (probe.length && probe[0]) return Object.keys(probe[0]);
  } catch {
    // ignore: empty result with unknown columns is fine
  }
  return [];
}

type FieldDef = {
  name: string;
  type: string;
  description: string;
  values?: string[];
};

type TableDef = {
  name: string;
  description: string;
  primary_key: string | string[];
  fields: FieldDef[];
  joins?: string[];
  tips?: string[];
};

/** Curated meanings for ledger columns (merged onto live PRAGMA types). */
const FIELD_DOCS: Record<string, Record<string, Omit<FieldDef, "name" | "type"> & { type?: string }>> = {
  transactions: {
    id: { description: "Transaction primary key." },
    date: { type: "TEXT", description: "Booked date YYYY-MM-DD. Filter with >= / <= or substr for year/month." },
    title: { description: "Display / edited merchant title." },
    original_title: { description: "Bank feed title before edits; use with title when auditing miscategorization." },
    amount: {
      type: "REAL",
      description:
        "Signed USD. Expenses negative, income positive. Spend = SUM(CASE WHEN amount < 0 THEN -amount ELSE 0 END).",
    },
    category_id: { description: "FK → categories.id (nullable = uncategorized)." },
    account: { description: "Account nickname string (matches accounts.name), not accounts.id." },
    notes: { description: "User notes; often empty. Useful for category-audit mismatches." },
    feed_memo: { description: "SimpleFIN Bridge memo from the last sync; often empty. May contain a holdings ticker." },
    asset_code: { description: "Holdings ticker / asset code when the feed provides one (nullable empty). Distinct codes mean distinct holdings." },
    pending: { type: "INTEGER", description: "1 = pending / not settled.", values: ["0", "1"] },
    posted_at: { description: "Unix ms when posted (nullable)." },
    transacted_at: { description: "Unix ms when transacted (nullable)." },
    created_at: { description: "Unix ms when inserted locally." },
    parent_id: { description: "FK → transactions.id when this row is a split child; NULL for top-level." },
    split_index: { description: "Child order within a split (nullable)." },
    deleted_at: { description: "Unix ms soft-delete; NULL = active. Leaf filter requires deleted_at IS NULL." },
    external_id: {
      description:
        "Bank/feed unique id (nullable). Prefix: sf: SimpleFIN, plaid: Plaid, copilot: Copilot CSV. Split children keep the parent id plus #sN. NULL usually means manual.",
    },
  },
  categories: {
    id: { description: "Category primary key. Prefer finn_list_categories before hard-coding." },
    name: { description: "Display name, e.g. 'Personal Care'. Filter spend with c.name = '…'." },
    icon: { description: "Emoji / icon glyph." },
    kind: { description: "Cash-flow kind.", values: ["expense", "income", "transfer"] },
    sort: { description: "UI sort order." },
    excluded: {
      type: "INTEGER",
      description: "1 = excluded from soft budgets / default spend reports.",
      values: ["0", "1"],
    },
    notes: { description: "Category notes (rarely used)." },
  },
  accounts: {
    id: { description: "Account primary key." },
    name: { description: "Nickname; joins to transactions.account." },
    bank_name: { description: "Institution label." },
    provider_name: { description: "Feed provider label (e.g. SimpleFIN or Plaid)." },
    account_type: { description: "Account type enum used by Finn UI." },
    balance: { description: "Current balance (desk value; not historical)." },
    statement_balance: { description: "Credit card last statement balance from Plaid Liabilities (nullable)." },
    statement_date: { description: "Credit card last statement date YYYY-MM-DD (nullable)." },
    payment_due_date: { description: "Credit card next payment due date YYYY-MM-DD (nullable)." },
    minimum_payment: { description: "Credit card minimum payment from Plaid Liabilities (nullable)." },
    last_payment_amount: { description: "Credit card last payment amount from Plaid Liabilities (nullable)." },
    last_payment_date: { description: "Credit card last payment date YYYY-MM-DD (nullable)." },
    liability_overdue: {
      type: "INTEGER",
      description: "1 when Plaid reports the credit card payment overdue.",
      values: ["0", "1"],
    },
    liabilities_synced_at: { description: "Unix ms when Plaid Liabilities last wrote this card (nullable)." },
    archived: { type: "INTEGER", description: "1 = archived / hidden by default.", values: ["0", "1"] },
    color: { description: "UI color hex." },
    sort: { description: "UI sort order." },
    bank_domain: { description: "Institution domain for logos (optional)." },
    sync_transactions: { type: "INTEGER", description: "1 = sync txs from feed.", values: ["0", "1"] },
    external_id: {
      description:
        "Primary feed account id (nullable). sf: SimpleFIN, plaid: Plaid-only. Mapped SimpleFIN cards keep sf:; Plaid identity lives in account_provider_links.",
    },
  },
  tags: {
    id: { description: "Tag primary key." },
    name: { description: "Tag label." },
    color: { description: "UI color hex." },
  },
  transaction_tags: {
    transaction_id: { description: "FK → transactions.id." },
    tag_id: { description: "FK → tags.id." },
  },
  budgets: {
    id: { description: "Budget row primary key." },
    category_id: { description: "FK → categories.id (one budget amount per category)." },
    amount: { description: "Soft monthly budget amount (positive USD)." },
  },
  recurrings: {
    id: { description: "Recurring template primary key." },
    name: { description: "Display name." },
    icon: { description: "Emoji / icon." },
    amount: { description: "Expected amount (signed like transactions)." },
    frequency: { description: "Cadence.", values: ["weekly", "biweekly", "monthly", "annually"] },
    category_id: { description: "FK → categories.id (nullable)." },
    account: { description: "Account nickname (matches accounts.name)." },
    next_date: { description: "Next expected date YYYY-MM-DD (nullable)." },
    archived: { type: "INTEGER", description: "1 = archived.", values: ["0", "1"] },
    match_min: { description: "Optional amount match floor." },
    match_max: { description: "Optional amount match ceiling." },
    match_days: { description: "Day window for matching posted txs.", values: ["1", "2", "3"] },
    notes: { description: "Notes." },
    created_at: { description: "Unix ms created." },
  },
  holdings: {
    id: { description: "Holding row primary key." },
    account_id: { description: "FK → accounts.id." },
    external_id: { description: "Feed position id." },
    symbol: { description: "Ticker / symbol." },
    description: { description: "Position description." },
    currency: { description: "Currency code." },
    shares: { description: "Share quantity." },
    market_value: { description: "Mark-to-market value." },
    cost_basis: { description: "Cost basis if known." },
    purchase_price: { description: "Purchase price if known." },
    created_at: { description: "Unix ms created." },
    synced_at: { description: "Unix ms last sync." },
  },
  balance_snapshots: {
    day: { description: "Snapshot day YYYY-MM-DD." },
    account_id: { description: "FK → accounts.id." },
    balance: { description: "Balance on that day." },
  },
  account_provider_links: {
    id: { description: "Link row primary key." },
    account_id: { description: "FK → accounts.id." },
    provider: { description: "Backup feed provider.", values: ["plaid"] },
    provider_account_id: { description: "Plaid account id." },
    item_id: { description: "Plaid Item id for the institution connection." },
    institution_id: { description: "Plaid institution id." },
    mask: { description: "Account mask / last4 when known." },
    created_at: { description: "Unix ms created." },
    updated_at: { description: "Unix ms last mapped." },
  },
};

const TABLE_META: Record<
  string,
  { description: string; primary_key: string | string[]; joins?: string[]; tips?: string[] }
> = {
  transactions: {
    description: "Ledger lines (bank txs + split children). Primary fact table for spend analysis.",
    primary_key: "id",
    joins: [
      "LEFT JOIN categories c ON c.id = t.category_id",
      "LEFT JOIN accounts a ON a.name = t.account",
      "LEFT JOIN transaction_tags tt ON tt.transaction_id = t.id LEFT JOIN tags g ON g.id = tt.tag_id",
    ],
    tips: [
      "Always alias as t and apply leaf_rows.filter unless auditing split parents.",
      "Category filter: c.name = 'Personal Care' or t.category_id = 17 (after finn_list_categories).",
      "Year: substr(t.date, 1, 4) = '2021' · Month: substr(t.date, 1, 7) = '2021-06'.",
      "Feed source: t.external_id LIKE 'sf:%' SimpleFIN, 'plaid:%' Plaid, 'copilot:%' Copilot CSV. Split children use the parent prefix before #.",
    ],
  },
  categories: {
    description: "Spend / income / transfer taxonomy.",
    primary_key: "id",
    tips: [
      "Default reports: COALESCE(c.excluded, 0) = 0 unless the user wants excluded categories.",
      "Resolve names/ids with finn_list_categories before hard-coding.",
    ],
  },
  accounts: {
    description: "Account nicknames, institutions, current balances, and Plaid credit-card bill fields.",
    primary_key: "id",
    joins: ["LEFT JOIN account_provider_links l ON l.account_id = a.id AND l.provider = 'plaid'"],
    tips: [
      "Join from transactions via a.name = t.account (not id).",
      "Hide archived: COALESCE(a.archived, 0) = 0.",
      "Credit card dues: a.account_type = 'credit_card' AND a.payment_due_date IS NOT NULL.",
      "Plaid mapping: EXISTS (SELECT 1 FROM account_provider_links l WHERE l.account_id = a.id AND l.provider = 'plaid').",
    ],
  },
  tags: {
    description: "Free-form tags.",
    primary_key: "id",
  },
  transaction_tags: {
    description: "Many-to-many link between transactions and tags.",
    primary_key: ["transaction_id", "tag_id"],
  },
  budgets: {
    description: "Soft budget amount per category (set once, not per month).",
    primary_key: "id",
  },
  recurrings: {
    description: "Expected recurring bills / income templates.",
    primary_key: "id",
  },
  holdings: {
    description: "Brokerage / investment positions from the feed.",
    primary_key: "id",
    joins: ["LEFT JOIN accounts a ON a.id = h.account_id"],
  },
  balance_snapshots: {
    description: "Historical end-of-day account balances.",
    primary_key: ["day", "account_id"],
    joins: ["LEFT JOIN accounts a ON a.id = b.account_id"],
  },
  account_provider_links: {
    description: "Plaid account mappings onto Finn accounts. No access tokens.",
    primary_key: "id",
    joins: ["LEFT JOIN accounts a ON a.id = l.account_id"],
    tips: ["provider is currently plaid. One Finn account can keep a SimpleFIN external_id and a Plaid link."],
  },
};

function liveColumns(table: string): Array<{ name: string; type: string; notnull: number; pk: number }> {
  const db = getDb();
  return db.prepare(`PRAGMA table_info(${table})`).all() as Array<{
    name: string;
    type: string;
    notnull: number;
    pk: number;
  }>;
}

function buildTableDef(table: string): TableDef {
  const meta = TABLE_META[table] || {
    description: table,
    primary_key: "id",
  };
  const docs = FIELD_DOCS[table] || {};
  let cols: Array<{ name: string; type: string }> = [];
  try {
    cols = liveColumns(table).map((c) => ({ name: c.name, type: c.type || "UNKNOWN" }));
  } catch {
    cols = Object.keys(docs).map((name) => ({ name, type: docs[name]?.type || "UNKNOWN" }));
  }

  // Ensure documented fields appear even if PRAGMA somehow misses (shouldn't).
  const seen = new Set(cols.map((c) => c.name));
  for (const name of Object.keys(docs)) {
    if (!seen.has(name)) cols.push({ name, type: docs[name]?.type || "UNKNOWN" });
  }

  const fields: FieldDef[] = cols.map((c) => {
    const doc = docs[c.name];
    return {
      name: c.name,
      type: (doc?.type || c.type || "UNKNOWN").toUpperCase(),
      description: doc?.description || `${table}.${c.name}`,
      ...(doc?.values ? { values: doc.values } : {}),
    };
  });

  return {
    name: table,
    description: meta.description,
    primary_key: meta.primary_key,
    fields,
    ...(meta.joins ? { joins: meta.joins } : {}),
    ...(meta.tips ? { tips: meta.tips } : {}),
  };
}

export function mcpSqlSchemaPayload() {
  const tables: Record<string, TableDef> = {};
  for (const name of MCP_SQL_ALLOWED_TABLES) {
    tables[name] = buildTableDef(name);
  }

  return {
    dialect: "SQLite (read-only).",
    tool: "finn_sql",
    how_to_query: [
      "1) Call finn_sql_schema (this payload) or finn_list_categories / finn_list_accounts to resolve names.",
      "2) Write a single SELECT / WITH … SELECT using only allowed_tables and field names below.",
      "3) Call finn_sql with { sql, limit? }. On error, fix SQL using fields/joins here and retry.",
    ],
    limits: MCP_SQL_LIMITS,
    allowed_tables: [...MCP_SQL_ALLOWED_TABLES],
    blocked:
      "No INSERT/UPDATE/DELETE/DROP/ALTER/PRAGMA/ATTACH. No settings/chats/rules tables. Single statement only.",
    signed_amounts:
      "transactions.amount: expenses are negative, income positive. Spend: SUM(CASE WHEN t.amount < 0 THEN -t.amount ELSE 0 END) or SUM(ABS(t.amount)) with t.amount < 0.",
    common_expressions: {
      year: "substr(t.date, 1, 4)",
      month: "substr(t.date, 1, 7)",
      day: "substr(t.date, 9, 2)",
      spent: "SUM(CASE WHEN t.amount < 0 THEN -t.amount ELSE 0 END)",
      income: "SUM(CASE WHEN t.amount > 0 THEN t.amount ELSE 0 END)",
      category_included: "COALESCE(c.excluded, 0) = 0",
      feed_source:
        "CASE WHEN t.external_id LIKE 'sf:%' THEN 'simplefin' WHEN t.external_id LIKE 'plaid:%' THEN 'plaid' WHEN t.external_id LIKE 'copilot:%' THEN 'copilot' ELSE 'manual' END",
    },
    leaf_rows: {
      why: "Split parents are bank shells; count leaf rows only (unsplit txs + split children).",
      filter: LEAF_FILTER_DOC,
      alias_required: "Alias transactions as t when using the leaf filter (it references t.id / t.deleted_at).",
    },
    relationships: [
      "transactions.category_id → categories.id",
      "transactions.account → accounts.name (string nickname, not id)",
      "transaction_tags.transaction_id → transactions.id",
      "transaction_tags.tag_id → tags.id",
      "budgets.category_id → categories.id",
      "recurrings.category_id → categories.id",
      "holdings.account_id → accounts.id",
      "balance_snapshots.account_id → accounts.id",
      "account_provider_links.account_id → accounts.id",
      "transactions.parent_id → transactions.id (split children)",
    ],
    tables,
    examples: [
      `SELECT substr(t.date, 1, 4) AS year,
        SUM(CASE WHEN t.amount < 0 THEN -t.amount ELSE 0 END) AS spent,
        COUNT(*) AS n
FROM transactions t
LEFT JOIN categories c ON c.id = t.category_id
WHERE c.name = 'Personal Care'
  AND t.amount < 0
  AND t.date >= '2020-01-01'
  AND ${LEAF_FILTER_DOC}
GROUP BY year
ORDER BY year`,
      `SELECT t.date, t.title, t.original_title, t.notes, t.amount, c.name AS category
FROM transactions t
LEFT JOIN categories c ON c.id = t.category_id
WHERE c.name = 'Personal Care'
  AND t.amount < 0
  AND t.date >= '2020-01-01'
  AND ${LEAF_FILTER_DOC}
ORDER BY t.date DESC
LIMIT 200`,
      `SELECT c.name AS category,
        SUM(CASE WHEN t.amount < 0 THEN -t.amount ELSE 0 END) AS spent
FROM transactions t
LEFT JOIN categories c ON c.id = t.category_id
WHERE substr(t.date, 1, 4) = '2021'
  AND t.amount < 0
  AND COALESCE(c.excluded, 0) = 0
  AND ${LEAF_FILTER_DOC}
GROUP BY c.name
ORDER BY spent DESC
LIMIT 25`,
      `SELECT a.name, a.payment_due_date, a.statement_date, a.statement_balance, a.minimum_payment, a.liability_overdue
FROM accounts a
WHERE COALESCE(a.archived, 0) = 0
  AND a.account_type = 'credit_card'
  AND a.payment_due_date IS NOT NULL
ORDER BY a.payment_due_date, a.name`,
    ],
    tool_choice: {
      prefer_snapshot: "Year / rolling totals → finn_ledger_snapshot first.",
      prefer_sql: "Ad-hoc filters, title/notes audits, CASE/COUNT(*), multi-join analysis → finn_sql.",
      lists: "Resolve names with finn_list_categories / finn_list_accounts before hard-coding.",
    },
  };
}

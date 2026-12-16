import { ledgerContext } from "@/lib/ai";
import { getDb, type Account, type Category } from "@/lib/db";
import { isMcpEnabled, mcpRequiresBearer, validateMcpBearer } from "@/lib/mcp-tokens";
import { mcpSqlSchemaPayload, runMcpSql } from "@/lib/mcp-sql";
import { LEAF_TX_SQL } from "@/lib/tx-splits";

export type McpToolDef = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
};

/**
 * Tool catalog advertised on tools/list.
 * Descriptions are written for LLM callers (Quorum / Cursor / etc.): which tool to
 * pick, argument shapes, signed-amount rules, and common failure modes.
 */
export const FINN_MCP_TOOLS: McpToolDef[] = [
  {
    name: "finn_sql_schema",
    description: [
      "Return Finn’s read-only SQLite schema for finn_sql: every allowed table with field name/type/description, relationships, common expressions (year/month/spent), leaf-row filter, limits, and copy-paste examples.",
      "WHEN TO CALL: Always before the first finn_sql in a task (or after a SQL error). Use field definitions to build queries; do not invent column names.",
      "ARGUMENTS: none.",
      "RETURNS: JSON { tables.<name>.fields[], relationships, common_expressions, leaf_rows.filter, examples, how_to_query }.",
    ].join("\n"),
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "finn_sql",
    description: [
      "Run a read-only SQLite SELECT against the household ledger. Preferred for custom analysis (category audits, title/notes mismatches, CASE expressions, COUNT(*), multi-join).",
      "WHEN TO CALL: Anything beyond finn_ledger_snapshot: yearly trends for one category, list txs with title/notes, ranked merchants, tag joins, etc.",
      "WHEN NOT TO CALL: Simple year/rolling totals → finn_ledger_snapshot. Resolve category/account names → finn_list_categories / finn_list_accounts first.",
      "ARGUMENTS: sql (required string): single SELECT or WITH … SELECT. Optional limit (number, default 500, max 2000; MCP response still caps at 200 rows; page with ORDER BY + LIMIT/OFFSET or tighter filters).",
      "RULES:",
      "• Expenses are negative; income positive. Spend: SUM(CASE WHEN t.amount < 0 THEN -t.amount ELSE 0 END).",
      "• Alias transactions as t and include the leaf filter from finn_sql_schema (skips soft-deleted + split parents).",
      "• Default spend reports: COALESCE(c.excluded, 0) = 0 unless the user wants excluded categories.",
      "• JOINs: categories c ON c.id = t.category_id; accounts a ON a.name = t.account; tags via transaction_tags.",
      "• When returning individual transactions (not aggregates), include t.id, t.date, t.title, t.amount, t.account, t.category_id, and c.name AS category so the UI can tabulate and deep-link into Transactions.",
      "• Allowed tables only (transactions, categories, accounts, tags, transaction_tags, budgets, recurrings, holdings, balance_snapshots). No writes/DDL/PRAGMA.",
      "IF UNSURE: call finn_sql_schema, then retry. On error, fix SQL and retry; do not stop mid-audit.",
    ].join("\n"),
    inputSchema: {
      type: "object",
      properties: {
        sql: {
          type: "string",
          description:
            "Read-only SQLite SELECT. Example: SELECT substr(t.date,1,4) AS year, SUM(CASE WHEN t.amount < 0 THEN -t.amount ELSE 0 END) AS spent, COUNT(*) AS n FROM transactions t LEFT JOIN categories c ON c.id = t.category_id WHERE c.name = 'Personal Care' AND t.amount < 0 AND t.deleted_at IS NULL GROUP BY year ORDER BY year",
        },
        limit: {
          type: "number",
          description: "Max rows to return (default 500, max 2000).",
        },
      },
      required: ["sql"],
      additionalProperties: false,
    },
  },
  {
    name: "finn_ledger_snapshot",
    description: [
      "Compact household ledger overview; preferred first call for most money questions.",
      "WHEN TO CALL: Year or rolling-window totals; “where did I spend”; monthly spend/income; top categories; budgets/recurrings context; recent activity. Use this before inventing a finn_sql query.",
      "ARGUMENTS (mutually exclusive preference):",
      "• year (string 'YYYY'): calendar-year summary with totals.spent, totals.income, totals.n, months[], spending_by_category[].",
      "• months (number, default 6, max 36): rolling window ending today. Ignored when year is set.",
      "RETURNS: JSON overview (currency USD). Read totals / spending_by_category / months; do not invent numbers.",
      "EXAMPLES: {\"year\":\"2021\"} for “total 2021 spend”; {\"months\":12} for last year rolling.",
      "FAILURES: invalid year (must be 4 digits).",
    ].join("\n"),
    inputSchema: {
      type: "object",
      properties: {
        months: {
          type: "number",
          description:
            "Rolling months of history ending today (default 6, max 36). Ignored when year is set.",
        },
        year: {
          type: "string",
          description:
            "Calendar year as a 4-digit string, e.g. '2021'. Prefer this for “in 2021” questions.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "finn_list_accounts",
    description: [
      "List Finn accounts: id, nickname (name), bank_name, provider_name, account_type, balance, archived, color.",
      "WHEN TO CALL: Resolve nicknames, check balances, filter queries by account, confirm which accounts exist. Call before assuming account names in finn_sql.",
      "ARGUMENTS: include_archived (boolean, default false).",
      "NOTE: Balances are current desk values; historical spend still comes from transactions via snapshot/sql.",
    ].join("\n"),
    inputSchema: {
      type: "object",
      properties: {
        include_archived: {
          type: "boolean",
          description: "Include archived accounts (default false).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "finn_list_categories",
    description: [
      "List Finn categories: id, name, icon, kind, excluded.",
      "WHEN TO CALL: Learn taxonomy before grouping spend; see which categories are excluded from soft budgets / default spend views (excluded=true → use COALESCE(c.excluded, 0) = 0 in SQL unless the user wants them).",
      "ARGUMENTS: none.",
    ].join("\n"),
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
];

export function mcpTextResult(obj: unknown) {
  const text = typeof obj === "string" ? obj : JSON.stringify(obj, null, 2);
  return { content: [{ type: "text", text }] };
}

function yearLedgerSnapshot(year: string) {
  const y = String(year || "").trim();
  if (!/^\d{4}$/.test(y)) throw new Error("year must be a 4-digit calendar year, e.g. '2021'.");
  const db = getDb();
  const start = `${y}-01-01`;
  const end = `${y}-12-31`;

  const cats = db
    .prepare("SELECT name, kind, excluded FROM categories ORDER BY sort, name")
    .all() as { name: string; kind: string; excluded: number }[];

  const byMonth = db
    .prepare(
      `SELECT substr(t.date, 1, 7) AS month,
              SUM(CASE WHEN t.amount < 0 THEN -t.amount ELSE 0 END) AS spent,
              SUM(CASE WHEN t.amount > 0 THEN t.amount ELSE 0 END) AS income,
              COUNT(*) AS n
       FROM ledger.transactions t
       LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.date >= ? AND t.date <= ?
         AND COALESCE(c.excluded, 0) = 0
         AND ${LEAF_TX_SQL}
       GROUP BY substr(t.date, 1, 7)
       ORDER BY month`,
    )
    .all(start, end) as { month: string; spent: number; income: number; n: number }[];

  const byCategory = db
    .prepare(
      `SELECT c.name, c.kind, c.excluded,
              SUM(CASE WHEN t.amount < 0 THEN -t.amount ELSE 0 END) AS spent,
              COUNT(*) AS n
       FROM ledger.transactions t
       JOIN categories c ON c.id = t.category_id
       WHERE t.date >= ? AND t.date <= ? AND ${LEAF_TX_SQL}
       GROUP BY c.id
       ORDER BY spent DESC
       LIMIT 40`,
    )
    .all(start, end) as {
    name: string;
    kind: string;
    excluded: number;
    spent: number;
    n: number;
  }[];

  const totals = db
    .prepare(
      `SELECT
         SUM(CASE WHEN t.amount < 0 THEN -t.amount ELSE 0 END) AS spent,
         SUM(CASE WHEN t.amount > 0 THEN t.amount ELSE 0 END) AS income,
         COUNT(*) AS n
       FROM ledger.transactions t
       LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.date >= ? AND t.date <= ?
         AND COALESCE(c.excluded, 0) = 0
         AND ${LEAF_TX_SQL}`,
    )
    .get(start, end) as { spent: number; income: number; n: number };

  return {
    today: new Date().toISOString().slice(0, 10),
    currency: "USD",
    year: y,
    range: { start, end },
    totals: {
      spent: Math.round((totals?.spent || 0) * 100) / 100,
      income: Math.round((totals?.income || 0) * 100) / 100,
      n: totals?.n || 0,
    },
    categories: cats.map((c) => ({
      name: c.name,
      kind: c.kind,
      excluded: !!c.excluded,
    })),
    months: byMonth.map((m) => ({
      month: m.month,
      spent: Math.round(m.spent * 100) / 100,
      income: Math.round(m.income * 100) / 100,
      n: m.n,
    })),
    spending_by_category: byCategory.map((c) => ({
      name: c.name,
      kind: c.kind,
      excluded: !!c.excluded,
      spent: Math.round(c.spent * 100) / 100,
      n: c.n,
    })),
  };
}

export function callFinnMcpTool(name: string, args: Record<string, unknown> = {}) {
  // Vault lock is UI-only. MCP reads the on-disk ledger without a browser session.
  const tool = String(name || "").trim();

  if (tool === "finn_sql_schema") {
    return mcpSqlSchemaPayload();
  }

  if (tool === "finn_sql") {
    const sql = String(args.sql || "").trim();
    if (!sql) throw new Error("sql is required.");
    const out = runMcpSql(sql, args.limit != null ? Number(args.limit) : undefined);
    const maxRows = 200;
    const rows = out.rows.slice(0, maxRows);
    return {
      columns: out.columns,
      rowCount: out.rowCount,
      returned: rows.length,
      capped: out.capped || out.rows.length > maxRows,
      rows,
      sql: out.sql,
    };
  }

  if (tool === "finn_ledger_snapshot") {
    const year = args.year != null ? String(args.year).trim() : "";
    if (year) return yearLedgerSnapshot(year);
    const monthsRaw = Number(args.months);
    const months =
      Number.isFinite(monthsRaw) && monthsRaw > 0 ? Math.min(36, Math.floor(monthsRaw)) : 6;
    return ledgerContext(months);
  }

  if (tool === "finn_list_accounts") {
    const includeArchived = args.include_archived === true;
    const db = getDb();
    const rows = db
      .prepare(
        includeArchived
          ? `SELECT id, name, bank_name, provider_name, account_type, balance, archived, color
             FROM accounts ORDER BY sort, name`
          : `SELECT id, name, bank_name, provider_name, account_type, balance, archived, color
             FROM accounts WHERE COALESCE(archived, 0) = 0 ORDER BY sort, name`,
      )
      .all() as Account[];
    return {
      accounts: rows.map((a) => ({
        id: a.id,
        name: a.name,
        bank_name: a.bank_name,
        provider_name: a.provider_name,
        account_type: a.account_type,
        balance: a.balance,
        archived: !!a.archived,
        color: a.color,
      })),
    };
  }

  if (tool === "finn_list_categories") {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT id, name, icon, kind, sort, excluded FROM categories ORDER BY sort, name`,
      )
      .all() as Category[];
    return {
      categories: rows.map((c) => ({
        id: c.id,
        name: c.name,
        icon: c.icon,
        kind: c.kind,
        excluded: !!c.excluded,
      })),
    };
  }

  throw new Error(`Unknown tool: ${tool}`);
}

function isLoopbackHostname(hostname: string) {
  const h = String(hostname || "")
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  return h === "127.0.0.1" || h === "localhost" || h === "::1" || h === "0:0:0:0:0:0:0:1";
}

function isLoopbackIp(value: string) {
  const v = String(value || "").trim().toLowerCase();
  if (!v) return false;
  if (isLoopbackHostname(v)) return true;
  if (v === ":ffff:127.0.0.1" || v.endsWith("127.0.0.1")) return true;
  return false;
}

/** Authorize MCP callers: enabled flag, named tokens / FINN_MCP_TOKEN, else loopback-only. */
export function authorizeMcpRequest(req: Request): { ok: true } | { ok: false; status: number; error: string } {
  if (!isMcpEnabled()) {
    return {
      ok: false,
      status: 503,
      error: "Finn MCP is turned off in Settings → MCP.",
    };
  }

  const auth = String(req.headers.get("authorization") || "");
  const bearer = auth.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() || "";

  if (mcpRequiresBearer()) {
    if (bearer && validateMcpBearer(bearer)) return { ok: true };
    return {
      ok: false,
      status: 401,
      error:
        "Unauthorized: send Authorization: Bearer <token> using an active Finn MCP token (Settings → MCP) or FINN_MCP_TOKEN.",
    };
  }

  // No tokens configured: allow local desk callers. Next often stamps x-forwarded-for with a
  // non-loopback value even for 127.0.0.1 fetches, so Host/URL loopback is enough.
  const host = String(req.headers.get("host") || "");
  const hostName = host.replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
  let urlHost = "";
  try {
    urlHost = new URL(req.url).hostname;
  } catch {
    urlHost = "";
  }
  const forwarded = String(req.headers.get("x-forwarded-for") || "")
    .split(",")[0]
    ?.trim();
  const realIp = String(req.headers.get("x-real-ip") || "").trim();

  const isLocal =
    isLoopbackHostname(hostName) ||
    isLoopbackHostname(urlHost) ||
    isLoopbackIp(forwarded) ||
    isLoopbackIp(realIp) ||
    /^127\.0\.0\.1(?::\d+)?$/i.test(host) ||
    /^localhost(?::\d+)?$/i.test(host) ||
    /^\[::1\](?::\d+)?$/i.test(host);

  if (isLocal) return { ok: true };
  return {
    ok: false,
    status: 403,
    error: "Finn MCP is local-only unless you create an access token in Settings → MCP.",
  };
}

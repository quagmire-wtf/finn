import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { inferAccountType, isAccountType, isManualAccount } from "./account-types";
import {
  isLedgerReadOnly,
  readBootstrap,
  writeBootstrap,
  type BootstrapConfig,
} from "./bootstrap";
import {
  escapeSqlPath,
  migrateMonolithToSplit,
  needsMonolithSplit,
} from "./db-split-migrate";
import { LT } from "./ledger-tables";
import { DEFAULT_TAG_COLOR, TAG_PALETTE } from "./tag-colors";

const globalForDb = globalThis as unknown as {
  __finnDb?: DatabaseSync;
  __finnSettingsPath?: string;
  __finnLedgerPath?: string;
  __finnLedgerAttached?: boolean;
  __finnInitKey?: string;
};

export function getSettingsPath() {
  return readBootstrap().settingsPath;
}

export function getTransactionsPath() {
  return readBootstrap().transactionsPath;
}

export function getLiveTransactionsPath() {
  return readBootstrap().liveTransactionsPath;
}

/** @deprecated Prefer getSettingsPath(); kept for callers that mean “primary DB file”. */
export function getDbPath() {
  return getSettingsPath();
}

export function getDataDir() {
  return path.dirname(getSettingsPath());
}

export function isActiveLedgerReadOnly() {
  return isLedgerReadOnly(readBootstrap());
}

/** True when the configured settings SQLite file is already on disk (does not create it). */
export function dbFileExists(dbFile = getSettingsPath()) {
  return fs.existsSync(dbFile);
}

export function ledgerFileExists(dbFile = getTransactionsPath()) {
  return fs.existsSync(dbFile);
}

function ensureDbParent(dbFile: string) {
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
}

const CLEAN_COPILOT_NOTES_MIGRATION_KEY = "migration_clean_copilot_notes_v1";
const MANUAL_SIMPLEFIN_MERGE_HEAL_KEY = "migration_manual_simplefin_merge_v1";

function stripLegacyCopilotSuffixes(notes: string) {
  let next = String(notes || "").trim();
  if (!next) return "";
  next = next.replace(/\s*·\s*Excluded in Copilot\s*$/i, "");
  next = next.replace(/\s*·\s*Recurring:\s*[^·]*\s*$/i, "");
  if (/^Excluded in Copilot\s*$/i.test(next)) return "";
  if (/^Recurring:\s*[^·]*\s*$/i.test(next)) return "";
  next = next.replace(/\s*·\s*$/g, "").trim();
  return next;
}

function migrateLegacyCopilotNotes(db: DatabaseSync, ledgerAttached: boolean) {
  const done = db
    .prepare("SELECT value FROM settings WHERE key = ?")
    .get(CLEAN_COPILOT_NOTES_MIGRATION_KEY) as { value: string } | undefined;
  if (done?.value === "1") return;

  const tx = ledgerAttached ? LT.transactions : "transactions";
  const rows = db
    .prepare(
      `SELECT id, notes FROM ${tx}
       WHERE notes LIKE '%Excluded in Copilot%'
          OR notes LIKE '%Recurring:%'`,
    )
    .all() as { id: number; notes: string }[];
  if (rows.length) {
    const update = db.prepare(`UPDATE ${tx} SET notes = ? WHERE id = ?`);
    for (const row of rows) {
      const cleaned = stripLegacyCopilotSuffixes(row.notes);
      if (cleaned !== row.notes) update.run(cleaned, row.id);
    }
  }
  db.prepare(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(CLEAN_COPILOT_NOTES_MIGRATION_KEY, "1");
}

/**
 * Undo accidental merges of Manual assets into SimpleFIN rows (fuzzy alias dedupe).
 * Reclassifies the linked row and restores a Manual asset when a prior positive
 * balance snapshot still has the old asset value.
 */
function healManualSimplefinMerges(db: DatabaseSync) {
  const done = db
    .prepare("SELECT value FROM settings WHERE key = ?")
    .get(MANUAL_SIMPLEFIN_MERGE_HEAL_KEY) as { value: string } | undefined;
  if (done?.value === "1") return;

  const bad = db
    .prepare(
      `SELECT * FROM accounts
       WHERE account_type = 'manual'
         AND external_id IS NOT NULL AND trim(external_id) != ''
         AND COALESCE(archived, 0) = 0`,
    )
    .all() as Account[];

  const setType = db.prepare("UPDATE accounts SET account_type = ? WHERE id = ?");
  const insertManual = db.prepare(
    `INSERT INTO accounts (name, bank_name, bank_domain, provider_name, external_id, balance, account_type, sort, archived, color)
     VALUES (?, 'Manual', '', ?, NULL, ?, 'manual', ?, 0, ?)`,
  );

  for (const row of bad) {
    const inferred = inferAccountType(`${row.bank_name} ${row.provider_name} ${row.name}`);
    const nextType =
      inferred === "manual" || inferred === "other"
        ? /\b(loan|auto\s*finance|mortgage|heloc)\b/i.test(
            `${row.bank_name} ${row.provider_name} ${row.name}`,
          )
          ? "loan"
          : inferred === "manual"
            ? "other"
            : inferred
        : inferred;
    setType.run(nextType, row.id);

    const snap = db
      .prepare(
        `SELECT balance FROM balance_snapshots
         WHERE account_id = ? AND balance > 0
         ORDER BY day DESC
         LIMIT 1`,
      )
      .get(row.id) as { balance: number } | undefined;
    const assetBal = snap ? Number(snap.balance) : NaN;
    if (!Number.isFinite(assetBal) || assetBal <= 0) continue;

    // Prefer a car-style label from the Bridge name (drop trailing last-4).
    const fromProvider = String(row.provider_name || "")
      .replace(/\s*\(\d{4}\)\s*$/, "")
      .trim();
    let assetName = fromProvider || `${row.name} (asset)`;
    if (
      db.prepare("SELECT id FROM accounts WHERE name = ?").get(assetName) ||
      assetName === row.name
    ) {
      assetName = `${assetName} (asset)`;
    }
    if (db.prepare("SELECT id FROM accounts WHERE name = ?").get(assetName)) continue;

    const sort = (
      db.prepare("SELECT COALESCE(MAX(sort), -1) + 1 AS n FROM accounts").get() as { n: number }
    ).n;
    insertManual.run(assetName, assetName, assetBal, sort, nextAccountColor(db));
  }

  db.prepare(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(MANUAL_SIMPLEFIN_MERGE_HEAL_KEY, "1");
}

function seedDefaultCategories(db: DatabaseSync) {
  const count = db.prepare("SELECT COUNT(*) AS n FROM categories").get() as { n: number };
  if (count.n === 0) {
    const seed = db.prepare(
      "INSERT INTO categories (name, icon, kind, sort, color) VALUES (?, ?, ?, ?, ?)",
    );
    const rows: [string, string, string, number, string][] = [
      ["Groceries", "🛒", "expense", 0, TAG_PALETTE[0]],
      ["Dining", "🍜", "expense", 1, TAG_PALETTE[1]],
      ["Transport", "⛽", "expense", 2, TAG_PALETTE[2]],
      ["Shopping", "🛍️", "expense", 3, TAG_PALETTE[3]],
      ["Housing", "🏠", "expense", 4, TAG_PALETTE[4]],
      ["Bills", "💡", "expense", 5, TAG_PALETTE[5]],
      ["Health", "💊", "expense", 6, TAG_PALETTE[6]],
      ["Other", "📦", "expense", 7, TAG_PALETTE[7]],
      ["Income", "💵", "income", 8, TAG_PALETTE[8]],
      ["Transfer", "↔️", "transfer", 9, TAG_PALETTE[9]],
    ];
    for (const row of rows) seed.run(...row);
  }
}

/** Settings.db schema (operational). Exported for monolith migration. */
export function ensureSettingsSchema(db: DatabaseSync) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      icon TEXT NOT NULL DEFAULT '📦',
      kind TEXT NOT NULL DEFAULT 'expense' CHECK (kind IN ('expense', 'income', 'transfer')),
      sort INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS budgets (
      id INTEGER PRIMARY KEY,
      category_id INTEGER NOT NULL UNIQUE REFERENCES categories(id),
      amount REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
  ensureSettingsExtras(db);
  seedDefaultCategories(db);
}

/** Ledger schema (transactions only). No cross-file FK enforcement. */
export function ensureLedgerSchema(db: DatabaseSync) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY,
      date TEXT NOT NULL,
      title TEXT NOT NULL,
      original_title TEXT,
      amount REAL NOT NULL,
      category_id INTEGER,
      account TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      feed_memo TEXT NOT NULL DEFAULT '',
      asset_code TEXT NOT NULL DEFAULT '',
      external_id TEXT UNIQUE,
      created_at INTEGER NOT NULL,
      posted_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS tx_date ON transactions(date);
    CREATE INDEX IF NOT EXISTS tx_category ON transactions(category_id);

    CREATE TABLE IF NOT EXISTS transaction_tags (
      transaction_id INTEGER NOT NULL,
      tag_id INTEGER NOT NULL,
      PRIMARY KEY (transaction_id, tag_id)
    );

    CREATE TABLE IF NOT EXISTS duplicate_findings (
      id INTEGER PRIMARY KEY,
      group_key TEXT NOT NULL UNIQUE,
      keep_id INTEGER NOT NULL,
      member_ids TEXT NOT NULL,
      account TEXT NOT NULL DEFAULT '',
      amount REAL NOT NULL DEFAULT 0,
      sample_title TEXT NOT NULL DEFAULT '',
      date_min TEXT NOT NULL DEFAULT '',
      date_max TEXT NOT NULL DEFAULT '',
      loose_at INTEGER NOT NULL,
      loose_fingerprint TEXT NOT NULL,
      ai_status TEXT NOT NULL DEFAULT 'unreviewed'
        CHECK (ai_status IN ('unreviewed', 'confirmed', 'rejected', 'error')),
      ai_at INTEGER,
      ai_reason TEXT,
      ai_model TEXT
    );
    CREATE INDEX IF NOT EXISTS dup_findings_ai_status ON duplicate_findings(ai_status);
    CREATE INDEX IF NOT EXISTS dup_findings_loose_at ON duplicate_findings(loose_at);
  `);
  ensureLedgerExtras(db);
}

/** Collapse per-month budgets into one ongoing amount per category. */
function migrateBudgetsToSetOnce(db: DatabaseSync) {
  const cols = db.prepare("PRAGMA table_info(budgets)").all() as { name: string }[];
  if (!cols.length) return;
  if (!cols.some((c) => c.name === "month")) return;

  db.exec(`
    CREATE TABLE IF NOT EXISTS budgets_set_once (
      id INTEGER PRIMARY KEY,
      category_id INTEGER NOT NULL UNIQUE REFERENCES categories(id),
      amount REAL NOT NULL DEFAULT 0
    );
  `);

  const rows = db
    .prepare(
      `SELECT category_id, amount FROM budgets b
       WHERE amount > 0
         AND month = (
           SELECT MAX(month) FROM budgets b2
           WHERE b2.category_id = b.category_id AND b2.amount > 0
         )`,
    )
    .all() as { category_id: number; amount: number }[];

  const insert = db.prepare(
    `INSERT INTO budgets_set_once (category_id, amount) VALUES (?, ?)
     ON CONFLICT(category_id) DO UPDATE SET amount = excluded.amount`,
  );
  for (const r of rows) insert.run(r.category_id, r.amount);

  db.exec(`
    DROP TABLE budgets;
    ALTER TABLE budgets_set_once RENAME TO budgets;
  `);
}

function ensureLedgerExtras(db: DatabaseSync) {
  const txCols = db.prepare("PRAGMA table_info(transactions)").all() as { name: string }[];
  if (!txCols.length) return;

  if (txCols.some((c) => c.name === "payee") && !txCols.some((c) => c.name === "title")) {
    db.exec("ALTER TABLE transactions RENAME COLUMN payee TO title");
  }
  if (!txCols.some((c) => c.name === "posted_at")) {
    db.exec("ALTER TABLE transactions ADD COLUMN posted_at INTEGER");
  }
  if (!txCols.some((c) => c.name === "transacted_at")) {
    db.exec("ALTER TABLE transactions ADD COLUMN transacted_at INTEGER");
  }
  if (!txCols.some((c) => c.name === "pending")) {
    db.exec("ALTER TABLE transactions ADD COLUMN pending INTEGER NOT NULL DEFAULT 0");
    db.exec(
      `UPDATE transactions SET pending = 1
       WHERE (posted_at IS NULL OR posted_at = 0)
         AND external_id IS NOT NULL AND trim(external_id) != ''`,
    );
  }
  if (!txCols.some((c) => c.name === "original_title")) {
    db.exec("ALTER TABLE transactions ADD COLUMN original_title TEXT");
    db.exec(
      `UPDATE transactions
       SET original_title = title
       WHERE (original_title IS NULL OR trim(original_title) = '')
         AND external_id IS NOT NULL
         AND trim(external_id) != ''
         AND trim(title) != ''`,
    );
  }
  if (!txCols.some((c) => c.name === "parent_id")) {
    db.exec(
      "ALTER TABLE transactions ADD COLUMN parent_id INTEGER REFERENCES transactions(id) ON DELETE CASCADE",
    );
  }
  if (!txCols.some((c) => c.name === "split_index")) {
    db.exec("ALTER TABLE transactions ADD COLUMN split_index INTEGER");
  }
  if (!txCols.some((c) => c.name === "deleted_at")) {
    db.exec("ALTER TABLE transactions ADD COLUMN deleted_at INTEGER");
  }
  if (!txCols.some((c) => c.name === "feed_memo")) {
    db.exec("ALTER TABLE transactions ADD COLUMN feed_memo TEXT NOT NULL DEFAULT ''");
  }
  if (!txCols.some((c) => c.name === "asset_code")) {
    db.exec("ALTER TABLE transactions ADD COLUMN asset_code TEXT NOT NULL DEFAULT ''");
  }
  db.exec("CREATE INDEX IF NOT EXISTS tx_parent ON transactions(parent_id)");
  db.exec("CREATE INDEX IF NOT EXISTS tx_deleted_at ON transactions(deleted_at)");
  // Composite & partial indexes for fast period scans, category breakdowns, and LEAF_TX_SQL checks.
  db.exec(
    "CREATE INDEX IF NOT EXISTS tx_active_parent ON transactions(parent_id) WHERE deleted_at IS NULL AND parent_id IS NOT NULL",
  );
  db.exec(
    "CREATE INDEX IF NOT EXISTS tx_active_date_id ON transactions(date DESC, id DESC) WHERE deleted_at IS NULL",
  );
  db.exec(
    "CREATE INDEX IF NOT EXISTS tx_active_cat_date ON transactions(category_id, date) WHERE deleted_at IS NULL",
  );
  db.exec(
    "CREATE INDEX IF NOT EXISTS tx_active_account ON transactions(account) WHERE deleted_at IS NULL",
  );

  db.exec(`
    CREATE TABLE IF NOT EXISTS transaction_tags (
      transaction_id INTEGER NOT NULL,
      tag_id INTEGER NOT NULL,
      PRIMARY KEY (transaction_id, tag_id)
    );
    CREATE INDEX IF NOT EXISTS tx_tags_tag ON transaction_tags(tag_id, transaction_id);
    CREATE TABLE IF NOT EXISTS duplicate_findings (
      id INTEGER PRIMARY KEY,
      group_key TEXT NOT NULL UNIQUE,
      keep_id INTEGER NOT NULL,
      member_ids TEXT NOT NULL,
      account TEXT NOT NULL DEFAULT '',
      amount REAL NOT NULL DEFAULT 0,
      sample_title TEXT NOT NULL DEFAULT '',
      date_min TEXT NOT NULL DEFAULT '',
      date_max TEXT NOT NULL DEFAULT '',
      loose_at INTEGER NOT NULL,
      loose_fingerprint TEXT NOT NULL,
      ai_status TEXT NOT NULL DEFAULT 'unreviewed'
        CHECK (ai_status IN ('unreviewed', 'confirmed', 'rejected', 'error')),
      ai_at INTEGER,
      ai_reason TEXT,
      ai_model TEXT
    );
    CREATE INDEX IF NOT EXISTS dup_findings_ai_status ON duplicate_findings(ai_status);
    CREATE INDEX IF NOT EXISTS dup_findings_loose_at ON duplicate_findings(loose_at);
  `);
}

function ensureSettingsExtras(db: DatabaseSync) {
  const catCols = db.prepare("PRAGMA table_info(categories)").all() as { name: string }[];
  if (!catCols.some((c) => c.name === "excluded")) {
    db.exec("ALTER TABLE categories ADD COLUMN excluded INTEGER NOT NULL DEFAULT 0");
  }
  if (!catCols.some((c) => c.name === "notes")) {
    db.exec("ALTER TABLE categories ADD COLUMN notes TEXT NOT NULL DEFAULT ''");
  }
  if (!catCols.some((c) => c.name === "color")) {
    db.exec(
      `ALTER TABLE categories ADD COLUMN color TEXT NOT NULL DEFAULT '${DEFAULT_TAG_COLOR}'`,
    );
    const existing = db
      .prepare("SELECT id FROM categories ORDER BY sort, id")
      .all() as { id: number }[];
    const setColor = db.prepare("UPDATE categories SET color = ? WHERE id = ?");
    existing.forEach((row, i) => {
      setColor.run(TAG_PALETTE[i % TAG_PALETTE.length], row.id);
    });
  }

  const recurringCols = db.prepare("PRAGMA table_info(recurrings)").all() as { name: string }[];
  if (recurringCols.length && !recurringCols.some((c) => c.name === "match_days")) {
    db.exec("ALTER TABLE recurrings ADD COLUMN match_days INTEGER NOT NULL DEFAULT 2");
  }

  migrateBudgetsToSetOnce(db);

  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      bank_name TEXT NOT NULL DEFAULT '',
      external_id TEXT UNIQUE,
      balance REAL,
      account_type TEXT NOT NULL DEFAULT 'other',
      sort INTEGER NOT NULL DEFAULT 0,
      color TEXT NOT NULL DEFAULT '#e8f0fe',
      statement_balance REAL,
      statement_date TEXT,
      payment_due_date TEXT,
      minimum_payment REAL,
      last_payment_amount REAL,
      last_payment_date TEXT,
      liability_overdue INTEGER NOT NULL DEFAULT 0,
      liabilities_synced_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS accounts_sort ON accounts(sort);

    CREATE TABLE IF NOT EXISTS tags (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      color TEXT NOT NULL DEFAULT '#e8f0fe'
    );

    CREATE TABLE IF NOT EXISTS recurrings (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      icon TEXT NOT NULL DEFAULT '🔁',
      amount REAL NOT NULL DEFAULT 0,
      frequency TEXT NOT NULL DEFAULT 'monthly'
        CHECK (frequency IN ('weekly', 'biweekly', 'monthly', 'annually')),
      category_id INTEGER REFERENCES categories(id),
      account TEXT NOT NULL DEFAULT '',
      next_date TEXT,
      archived INTEGER NOT NULL DEFAULT 0,
      match_min REAL,
      match_max REAL,
      match_days INTEGER NOT NULL DEFAULT 2
        CHECK (match_days IN (1, 2, 3)),
      notes TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS recurrings_next ON recurrings(next_date);

    CREATE TABLE IF NOT EXISTS chats (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT 'New chat',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      deleted INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS chats_updated ON chats(updated_at DESC);

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
      content TEXT NOT NULL DEFAULT '',
      thinking TEXT NOT NULL DEFAULT '',
      meta TEXT NOT NULL DEFAULT '',
      stopped INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      sort INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS chat_messages_chat ON chat_messages(chat_id, sort);

    CREATE TABLE IF NOT EXISTS rules (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      sort INTEGER NOT NULL DEFAULT 0,
      title_contains TEXT NOT NULL DEFAULT '',
      amount_min REAL,
      amount_max REAL,
      account TEXT NOT NULL DEFAULT '',
      category_id INTEGER REFERENCES categories(id),
      set_kind TEXT CHECK (set_kind IS NULL OR set_kind IN ('expense', 'income', 'transfer')),
      set_title TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS rules_sort ON rules(sort);

    CREATE TABLE IF NOT EXISTS rule_tags (
      rule_id INTEGER NOT NULL REFERENCES rules(id) ON DELETE CASCADE,
      tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
      PRIMARY KEY (rule_id, tag_id)
    );

    CREATE TABLE IF NOT EXISTS category_suggestion_cache (
      title_key TEXT PRIMARY KEY,
      category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
      source TEXT NOT NULL DEFAULT 'ai' CHECK (source IN ('ai', 'user', 'history')),
      confidence REAL NOT NULL DEFAULT 0.5,
      shown_count INTEGER NOT NULL DEFAULT 0,
      accepted_count INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS category_suggestion_cache_cat
      ON category_suggestion_cache(category_id);

    CREATE TABLE IF NOT EXISTS balance_snapshots (
      day TEXT NOT NULL,
      account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      balance REAL NOT NULL,
      PRIMARY KEY (day, account_id)
    );
    CREATE INDEX IF NOT EXISTS balance_snapshots_day ON balance_snapshots(day);

    CREATE TABLE IF NOT EXISTS holdings (
      id INTEGER PRIMARY KEY,
      account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      external_id TEXT NOT NULL UNIQUE,
      symbol TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      currency TEXT NOT NULL DEFAULT '',
      shares REAL,
      market_value REAL,
      cost_basis REAL,
      purchase_price REAL,
      created_at INTEGER,
      synced_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS holdings_account ON holdings(account_id);

    CREATE TABLE IF NOT EXISTS account_provider_links (
      id INTEGER PRIMARY KEY,
      account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      provider_account_id TEXT NOT NULL,
      item_id TEXT NOT NULL DEFAULT '',
      institution_id TEXT NOT NULL DEFAULT '',
      mask TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE (provider, provider_account_id)
    );
    CREATE INDEX IF NOT EXISTS account_provider_links_account
      ON account_provider_links(account_id);
    CREATE INDEX IF NOT EXISTS account_provider_links_item
      ON account_provider_links(provider, item_id);

    CREATE TABLE IF NOT EXISTS projection_scenario (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      income_pct REAL NOT NULL DEFAULT 0,
      income_delta_monthly REAL NOT NULL DEFAULT 0,
      variable_expense_pct REAL NOT NULL DEFAULT 0,
      investment_annual_return_pct REAL NOT NULL DEFAULT 0,
      model TEXT NOT NULL DEFAULT 'hybrid'
        CHECK (model IN ('hybrid', 'rolling', 'seasonal', 'budget')),
      smooth_outliers INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS projection_one_offs (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      month TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('income', 'expense')),
      amount REAL NOT NULL,
      sort INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS projection_one_offs_month
      ON projection_one_offs(month, sort);

    CREATE TABLE IF NOT EXISTS projection_saved_scenarios (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      income_pct REAL NOT NULL DEFAULT 0,
      income_delta_monthly REAL NOT NULL DEFAULT 0,
      variable_expense_pct REAL NOT NULL DEFAULT 0,
      investment_annual_return_pct REAL NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS projection_saved_one_offs (
      id TEXT PRIMARY KEY,
      scenario_id INTEGER NOT NULL REFERENCES projection_saved_scenarios(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      month TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('income', 'expense')),
      amount REAL NOT NULL,
      sort INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS projection_saved_one_offs_scenario
      ON projection_saved_one_offs(scenario_id, sort);
  `);

  const projCols = db.prepare("PRAGMA table_info(projection_scenario)").all() as {
    name: string;
  }[];
  if (projCols.length && !projCols.some((c) => c.name === "active_saved_id")) {
    db.exec("ALTER TABLE projection_scenario ADD COLUMN active_saved_id INTEGER");
  }

  const ruleCols = db.prepare("PRAGMA table_info(rules)").all() as { name: string }[];
  if (ruleCols.length && !ruleCols.some((c) => c.name === "set_title")) {
    db.exec("ALTER TABLE rules ADD COLUMN set_title TEXT NOT NULL DEFAULT ''");
  }

  const cols = db.prepare("PRAGMA table_info(accounts)").all() as { name: string }[];
  if (!cols.some((c) => c.name === "balance")) {
    db.exec("ALTER TABLE accounts ADD COLUMN balance REAL");
  }
  let addedAccountType = false;
  if (!cols.some((c) => c.name === "account_type")) {
    db.exec("ALTER TABLE accounts ADD COLUMN account_type TEXT NOT NULL DEFAULT 'other'");
    addedAccountType = true;
  }
  if (!cols.some((c) => c.name === "bank_domain")) {
    db.exec("ALTER TABLE accounts ADD COLUMN bank_domain TEXT NOT NULL DEFAULT ''");
  }
  if (!cols.some((c) => c.name === "provider_name")) {
    db.exec("ALTER TABLE accounts ADD COLUMN provider_name TEXT NOT NULL DEFAULT ''");
    db.exec(
      `UPDATE accounts SET provider_name = name
       WHERE external_id IS NOT NULL AND trim(external_id) != '' AND trim(provider_name) = ''`,
    );
  }
  if (!cols.some((c) => c.name === "archived")) {
    db.exec("ALTER TABLE accounts ADD COLUMN archived INTEGER NOT NULL DEFAULT 0");
  }
  if (!cols.some((c) => c.name === "sync_transactions")) {
    db.exec("ALTER TABLE accounts ADD COLUMN sync_transactions INTEGER NOT NULL DEFAULT 1");
  }
  if (!cols.some((c) => c.name === "statement_balance")) {
    db.exec("ALTER TABLE accounts ADD COLUMN statement_balance REAL");
  }
  if (!cols.some((c) => c.name === "statement_date")) {
    db.exec("ALTER TABLE accounts ADD COLUMN statement_date TEXT");
  }
  if (!cols.some((c) => c.name === "payment_due_date")) {
    db.exec("ALTER TABLE accounts ADD COLUMN payment_due_date TEXT");
  }
  if (!cols.some((c) => c.name === "minimum_payment")) {
    db.exec("ALTER TABLE accounts ADD COLUMN minimum_payment REAL");
  }
  if (!cols.some((c) => c.name === "last_payment_amount")) {
    db.exec("ALTER TABLE accounts ADD COLUMN last_payment_amount REAL");
  }
  if (!cols.some((c) => c.name === "last_payment_date")) {
    db.exec("ALTER TABLE accounts ADD COLUMN last_payment_date TEXT");
  }
  if (!cols.some((c) => c.name === "liability_overdue")) {
    db.exec("ALTER TABLE accounts ADD COLUMN liability_overdue INTEGER NOT NULL DEFAULT 0");
  }
  if (!cols.some((c) => c.name === "liabilities_synced_at")) {
    db.exec("ALTER TABLE accounts ADD COLUMN liabilities_synced_at INTEGER");
  }
  if (!cols.some((c) => c.name === "color")) {
    db.exec(
      `ALTER TABLE accounts ADD COLUMN color TEXT NOT NULL DEFAULT '${DEFAULT_TAG_COLOR}'`,
    );
    const existing = db.prepare("SELECT id FROM accounts ORDER BY id").all() as { id: number }[];
    const setColor = db.prepare("UPDATE accounts SET color = ? WHERE id = ?");
    existing.forEach((row, i) => {
      setColor.run(TAG_PALETTE[i % TAG_PALETTE.length], row.id);
    });
  }

  if (addedAccountType) {
    const untyped = db.prepare(`SELECT id, name, bank_name FROM accounts`).all() as {
      id: number;
      name: string;
      bank_name: string;
    }[];
    const setType = db.prepare("UPDATE accounts SET account_type = ? WHERE id = ?");
    for (const a of untyped) {
      setType.run(inferAccountType(a.bank_name || a.name), a.id);
    }
  }

  healManualSimplefinMerges(db);
}

function backfillAccountsFromLedger(db: DatabaseSync) {
  const missing = db
    .prepare(
      `SELECT DISTINCT trim(account) AS name FROM ${LT.transactions}
       WHERE trim(account) != ''
         AND trim(account) NOT IN (SELECT name FROM accounts)`,
    )
    .all() as { name: string }[];
  if (!missing.length) return;
  const sortBase = (
    db.prepare("SELECT COALESCE(MAX(sort), -1) AS n FROM accounts").get() as { n: number }
  ).n;
  const ins = db.prepare(
    "INSERT OR IGNORE INTO accounts (name, bank_name, account_type, sort, color) VALUES (?, ?, ?, ?, ?)",
  );
  missing.forEach((row, i) =>
    ins.run(
      row.name,
      row.name,
      inferAccountType(row.name),
      sortBase + 1 + i,
      TAG_PALETTE[(sortBase + 1 + i) % TAG_PALETTE.length],
    ),
  );
}

function closeFinnDb() {
  if (globalForDb.__finnDb) {
    try {
      globalForDb.__finnDb.close();
    } catch {
      /* ignore */
    }
  }
  globalForDb.__finnDb = undefined;
  globalForDb.__finnSettingsPath = undefined;
  globalForDb.__finnLedgerPath = undefined;
  globalForDb.__finnLedgerAttached = false;
  globalForDb.__finnInitKey = undefined;
}

function attachLedger(db: DatabaseSync, ledgerPath: string) {
  const list = db.prepare("PRAGMA database_list").all() as {
    name: string;
    file: string;
  }[];
  const existing = list.find((r) => r.name === "ledger");
  const resolved = path.resolve(ledgerPath);
  if (existing) {
    const current = path.resolve(existing.file || "");
    if (current === resolved) {
      globalForDb.__finnLedgerAttached = true;
      return;
    }
    db.exec("DETACH DATABASE ledger");
  }
  ensureDbParent(ledgerPath);
  if (!fs.existsSync(ledgerPath)) {
    const fresh = new DatabaseSync(ledgerPath);
    try {
      ensureLedgerSchema(fresh);
    } finally {
      fresh.close();
    }
  } else {
    const side = new DatabaseSync(ledgerPath);
    try {
      ensureLedgerSchema(side);
    } finally {
      side.close();
    }
  }
  db.exec(`ATTACH DATABASE '${escapeSqlPath(resolved)}' AS ledger`);
  globalForDb.__finnLedgerPath = resolved;
  globalForDb.__finnLedgerAttached = true;
}

function runMonolithSplitIfNeeded() {
  let boot = readBootstrap();
  if (!needsMonolithSplit(boot)) return boot;
  closeFinnDb();
  boot = migrateMonolithToSplit(boot, ensureSettingsSchema, ensureLedgerSchema);
  return boot;
}

export function getDb() {
  const fastBoot = readBootstrap();
  const fastKey = `${fastBoot.settingsPath}\0${path.resolve(fastBoot.transactionsPath)}`;
  if (globalForDb.__finnDb && globalForDb.__finnInitKey === fastKey) {
    ensureSettingsSchema(globalForDb.__finnDb);
    return globalForDb.__finnDb;
  }

  const boot = runMonolithSplitIfNeeded();
  const settingsPath = boot.settingsPath;
  const ledgerPath = boot.transactionsPath;
  const resolvedLedger = path.resolve(ledgerPath);

  if (
    globalForDb.__finnDb &&
    (globalForDb.__finnSettingsPath !== settingsPath ||
      globalForDb.__finnLedgerPath !== resolvedLedger)
  ) {
    closeFinnDb();
  }

  if (!globalForDb.__finnDb) {
    ensureDbParent(settingsPath);
    const db = new DatabaseSync(settingsPath);
    ensureSettingsSchema(db);
    globalForDb.__finnDb = db;
    globalForDb.__finnSettingsPath = settingsPath;
  }

  attachLedger(globalForDb.__finnDb, ledgerPath);
  ensureSettingsSchema(globalForDb.__finnDb);
  backfillAccountsFromLedger(globalForDb.__finnDb);
  migrateLegacyCopilotNotes(globalForDb.__finnDb, true);
  globalForDb.__finnInitKey = `${settingsPath}\0${resolvedLedger}`;
  return globalForDb.__finnDb;
}

/** Close and reopen after bootstrap path change or factory reset. */
export function reopenDb() {
  closeFinnDb();
  return getDb();
}

/** Switch the active ledger file without rewriting settings. */
export function reopenLedger(nextLedgerPath: string, opts?: { asLive?: boolean }) {
  const boot = readBootstrap();
  const transactionsPath = path.resolve(nextLedgerPath);
  const next: BootstrapConfig = {
    ...boot,
    transactionsPath,
    liveTransactionsPath: opts?.asLive
      ? transactionsPath
      : boot.liveTransactionsPath || transactionsPath,
  };
  writeBootstrap(next);
  closeFinnDb();
  return getDb();
}

/** Delete settings + live ledger bundles and reopen empty files. */
export function wipeDbBundle() {
  const boot = readBootstrap();
  closeFinnDb();
  for (const dbFile of [boot.settingsPath, boot.liveTransactionsPath]) {
    for (const suffix of ["", "-wal", "-shm"] as const) {
      const p = dbFile + suffix;
      if (fs.existsSync(p)) fs.rmSync(p);
    }
  }
  writeBootstrap({
    settingsPath: boot.settingsPath,
    transactionsPath: boot.liveTransactionsPath,
    liveTransactionsPath: boot.liveTransactionsPath,
    setupComplete: false,
  });
  return reopenDb();
}

/** Throws when the active ledger is a read-only archive shelf. */
export function assertLedgerWritable() {
  if (isActiveLedgerReadOnly()) {
    throw new Error(
      "This ledger is a read-only archive. Switch back to the live database to make changes.",
    );
  }
}

/** node:sqlite has no db.transaction(); use BEGIN/COMMIT/ROLLBACK. */
export function withTransaction<T>(fn: () => T): T {
  const db = getDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (e) {
    try {
      db.exec("ROLLBACK");
    } catch {
      /* ignore rollback errors */
    }
    throw e;
  }
}

export function getSetting(key: string, fallback = "") {
  const row = getDb().prepare("SELECT value FROM settings WHERE key = ?").get(key) as
    | { value: string }
    | undefined;
  return row?.value ?? fallback;
}

export function setSetting(key: string, value: string) {
  getDb()
    .prepare(
      "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    )
    .run(key, value);
}

export type Category = {
  id: number;
  name: string;
  icon: string;
  kind: "expense" | "income" | "transfer";
  sort: number;
  /** Copilot-style: omit from monthly spend totals and soft budgets. */
  excluded: number;
  /** Optional user notes about this category. */
  notes: string;
  /** Soft tag-style color for Sankey nodes, chips, and pickers. */
  color: string;
};

export type Account = {
  id: number;
  name: string;
  bank_name: string;
  bank_domain: string;
  provider_name: string;
  external_id: string | null;
  balance: number | null;
  account_type: string;
  sort: number;
  /** Soft tag-style color for cards, pills, and pickers. */
  color: string;
  /** Soft-hide: ignored by feed sync; restorable. */
  archived: number;
  /** When 0, feed sync skips transaction pulls for this account. */
  sync_transactions: number;
  statement_balance?: number | null;
  statement_date?: string | null;
  payment_due_date?: string | null;
  minimum_payment?: number | null;
  last_payment_amount?: number | null;
  last_payment_date?: string | null;
  liability_overdue?: number | null;
  liabilities_synced_at?: number | null;
};

/** Investment position from SimpleFIN Bridge `holdings`. */
export type Holding = {
  id: number;
  account_id: number;
  external_id: string;
  symbol: string;
  description: string;
  currency: string;
  shares: number | null;
  market_value: number | null;
  cost_basis: number | null;
  purchase_price: number | null;
  created_at: number | null;
  synced_at: number;
};

export type HoldingInput = {
  external_id: string;
  symbol?: string | null;
  description?: string | null;
  currency?: string | null;
  shares?: number | null;
  market_value?: number | null;
  cost_basis?: number | null;
  purchase_price?: number | null;
  created_at?: number | null;
};

/**
 * Replace an account's holdings with the latest Bridge snapshot.
 * Pass the full list for that account; rows not in `rows` are removed.
 */
export function replaceAccountHoldings(accountId: number, rows: HoldingInput[]) {
  const db = getDb();
  const now = Date.now();
  const upsert = db.prepare(
    `INSERT INTO holdings (
       account_id, external_id, symbol, description, currency,
       shares, market_value, cost_basis, purchase_price, created_at, synced_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(external_id) DO UPDATE SET
       account_id = excluded.account_id,
       symbol = excluded.symbol,
       description = excluded.description,
       currency = excluded.currency,
       shares = excluded.shares,
       market_value = excluded.market_value,
       cost_basis = excluded.cost_basis,
       purchase_price = excluded.purchase_price,
       created_at = COALESCE(excluded.created_at, holdings.created_at),
       synced_at = excluded.synced_at`,
  );
  const seen: string[] = [];
  withTransaction(() => {
    for (const row of rows) {
      const external_id = String(row.external_id || "").trim();
      if (!external_id) continue;
      seen.push(external_id);
      upsert.run(
        accountId,
        external_id,
        String(row.symbol || "").trim(),
        String(row.description || "").trim(),
        String(row.currency || "").trim(),
        row.shares ?? null,
        row.market_value ?? null,
        row.cost_basis ?? null,
        row.purchase_price ?? null,
        row.created_at ?? null,
        now,
      );
    }
    if (seen.length) {
      const placeholders = seen.map(() => "?").join(", ");
      db.prepare(
        `DELETE FROM holdings WHERE account_id = ? AND external_id NOT IN (${placeholders})`,
      ).run(accountId, ...seen);
    } else {
      db.prepare("DELETE FROM holdings WHERE account_id = ?").run(accountId);
    }
  });
  return seen.length;
}

export function listHoldings(opts?: { accountId?: number | null }) {
  const db = getDb();
  const accountId = opts?.accountId;
  if (accountId != null && Number.isFinite(accountId)) {
    return db
      .prepare(
        `SELECT * FROM holdings
         WHERE account_id = ?
         ORDER BY COALESCE(market_value, 0) DESC, symbol, description`,
      )
      .all(accountId) as Holding[];
  }
  return db
    .prepare(
      `SELECT * FROM holdings
       ORDER BY account_id, COALESCE(market_value, 0) DESC, symbol, description`,
    )
    .all() as Holding[];
}

/** Bridge account id from a stored `sf:…` external_id. */
export function bridgeAccountIdFromExternalId(externalId: string | null | undefined): string | null {
  const raw = String(externalId || "").trim();
  if (!raw.startsWith("sf:")) return null;
  const id = raw.slice(3).trim();
  return id || null;
}

/** Plaid account id from a stored `plaid:…` external_id (Plaid-only accounts). */
export function plaidAccountIdFromExternalId(externalId: string | null | undefined): string | null {
  const raw = String(externalId || "").trim();
  if (!raw.startsWith("plaid:")) return null;
  const id = raw.slice(6).trim();
  return id || null;
}

export function isSimplefinExternalId(externalId: string | null | undefined) {
  return Boolean(bridgeAccountIdFromExternalId(externalId));
}

export function isPlaidExternalId(externalId: string | null | undefined) {
  return Boolean(plaidAccountIdFromExternalId(externalId));
}

/** True when SimpleFIN should pull transactions for this linked account. */
export function isAccountSyncTransactionsEnabled(
  account: Pick<Account, "sync_transactions"> | null | undefined,
) {
  return Number(account?.sync_transactions ?? 1) !== 0;
}

/**
 * Bridge account ids for active SimpleFIN rows that still pull transactions.
 * Empty when every linked account opted out (or none exist).
 */
export function listSimplefinTransactionSyncBridgeIds(db: DatabaseSync = getDb()): string[] {
  const rows = db
    .prepare(
      `SELECT external_id FROM accounts
       WHERE COALESCE(archived, 0) = 0
         AND external_id IS NOT NULL AND trim(external_id) != ''
         AND COALESCE(sync_transactions, 1) = 1`,
    )
    .all() as { external_id: string }[];
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const id = bridgeAccountIdFromExternalId(row.external_id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

export function countLinkedSimplefinAccounts(db: DatabaseSync = getDb()) {
  return (
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM accounts
         WHERE COALESCE(archived, 0) = 0
           AND external_id LIKE 'sf:%'`,
      )
      .get() as { n: number }
  ).n;
}

export type AccountProviderLink = {
  id: number;
  account_id: number;
  provider: string;
  provider_account_id: string;
  item_id: string;
  institution_id: string;
  mask: string;
  created_at: number;
  updated_at: number;
};

export function listAccountProviderLinks(
  provider = "plaid",
  db: DatabaseSync = getDb(),
): AccountProviderLink[] {
  return db
    .prepare("SELECT * FROM account_provider_links WHERE provider = ? ORDER BY id")
    .all(provider) as AccountProviderLink[];
}

export function getAccountProviderLink(
  provider: string,
  providerAccountId: string,
  db: DatabaseSync = getDb(),
): AccountProviderLink | undefined {
  return db
    .prepare(
      "SELECT * FROM account_provider_links WHERE provider = ? AND provider_account_id = ?",
    )
    .get(provider, providerAccountId) as AccountProviderLink | undefined;
}

export function listPlaidLinksForAccount(accountId: number, db: DatabaseSync = getDb()) {
  return db
    .prepare(
      "SELECT * FROM account_provider_links WHERE provider = 'plaid' AND account_id = ?",
    )
    .all(accountId) as AccountProviderLink[];
}

export function accountHasPlaidLink(accountId: number, db: DatabaseSync = getDb()) {
  return Boolean(
    db
      .prepare(
        "SELECT 1 AS n FROM account_provider_links WHERE provider = 'plaid' AND account_id = ? LIMIT 1",
      )
      .get(accountId),
  );
}

export function upsertAccountProviderLink(opts: {
  accountId: number;
  provider: string;
  providerAccountId: string;
  itemId?: string;
  institutionId?: string;
  mask?: string;
}) {
  const db = getDb();
  const now = Date.now();
  const existing = getAccountProviderLink(opts.provider, opts.providerAccountId, db);
  if (existing) {
    db.prepare(
      `UPDATE account_provider_links SET
         account_id = ?, item_id = ?, institution_id = ?, mask = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      opts.accountId,
      String(opts.itemId || existing.item_id || ""),
      String(opts.institutionId || existing.institution_id || ""),
      String(opts.mask || existing.mask || ""),
      now,
      existing.id,
    );
    return getAccountProviderLink(opts.provider, opts.providerAccountId, db)!;
  }
  db.prepare(
    `INSERT INTO account_provider_links (
       account_id, provider, provider_account_id, item_id, institution_id, mask, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    opts.accountId,
    opts.provider,
    opts.providerAccountId,
    String(opts.itemId || ""),
    String(opts.institutionId || ""),
    String(opts.mask || ""),
    now,
    now,
  );
  return getAccountProviderLink(opts.provider, opts.providerAccountId, db)!;
}

export function countAccountHoldings(accountId: number, db: DatabaseSync = getDb()) {
  return (
    db.prepare("SELECT COUNT(*) AS n FROM holdings WHERE account_id = ?").get(accountId) as {
      n: number;
    }
  ).n;
}

export function isFeedLinkedAccount(
  account: Pick<Account, "id" | "external_id"> | null | undefined,
  db: DatabaseSync = getDb(),
) {
  if (!account) return false;
  const ext = String(account.external_id || "").trim();
  if (ext) return true;
  return accountHasPlaidLink(account.id, db);
}

/** Next unused palette color, or cycle when the palette is exhausted. */
export function nextAccountColor(db: DatabaseSync = getDb()): string {
  const used = new Set(
    (db.prepare("SELECT lower(color) AS c FROM accounts").all() as { c: string }[]).map(
      (r) => r.c,
    ),
  );
  const free = TAG_PALETTE.find((c) => !used.has(c.toLowerCase()));
  if (free) return free;
  const n = (db.prepare("SELECT COUNT(*) AS n FROM accounts").get() as { n: number }).n;
  return TAG_PALETTE[n % TAG_PALETTE.length] || DEFAULT_TAG_COLOR;
}

/** Next unused category palette color, or cycle when exhausted. */
export function nextCategoryColor(db: DatabaseSync = getDb()): string {
  const used = new Set(
    (db.prepare("SELECT lower(color) AS c FROM categories").all() as { c: string }[]).map(
      (r) => r.c,
    ),
  );
  const free = TAG_PALETTE.find((c) => !used.has(c.toLowerCase()));
  if (free) return free;
  const n = (db.prepare("SELECT COUNT(*) AS n FROM categories").get() as { n: number }).n;
  return TAG_PALETTE[n % TAG_PALETTE.length] || DEFAULT_TAG_COLOR;
}

export function isAccountArchived(account: Pick<Account, "archived"> | null | undefined) {
  return Number(account?.archived) === 1;
}

/** True when an archived row already covers this Bridge id or display/provider name. */
export function findArchivedAccount(opts: {
  external_id?: string | null;
  name?: string | null;
  provider_name?: string | null;
}): Account | undefined {
  const db = getDb();
  const external_id = opts.external_id?.trim() || "";
  if (external_id) {
    const byExt = db
      .prepare("SELECT * FROM accounts WHERE external_id = ? AND archived = 1")
      .get(external_id) as Account | undefined;
    if (byExt) return byExt;
  }
  const name = (opts.name || "").trim();
  const provider = (opts.provider_name || "").trim();
  if (name || provider) {
    return db
      .prepare(
        `SELECT * FROM accounts
         WHERE archived = 1
           AND (
             (? != '' AND name = ?)
             OR (? != '' AND provider_name = ?)
             OR (? != '' AND name = ?)
             OR (? != '' AND provider_name = ?)
           )
         LIMIT 1`,
      )
      .get(name, name, name, name, provider, provider, provider, provider) as Account | undefined;
  }
  return undefined;
}

function extractLast4(label: string): string | null {
  const m = String(label || "").match(/\((\d{4})\)\s*$/);
  return m ? m[1] : null;
}

function accountKind(name: string, type: string): "checking" | "savings" | "credit" | "invest" | "other" {
  const n = `${name} ${type}`.toLowerCase();
  if (/\b(credit|visa|mastercard|card|amex|discover)\b/.test(n) || type === "credit_card") return "credit";
  if (/\b(saving|savings|money\s*market)\b/.test(n)) return "savings";
  if (/\b(checking|spend|spending|deposit)\b/.test(n) || type === "depository") return "checking";
  if (type === "investment" || /\b(ira|401|broker|robinhood|hsa)\b/.test(n)) return "invest";
  return "other";
}

function distinctiveTokens(label: string): string[] {
  const stop = new Set([
    "account",
    "visa",
    "card",
    "rewards",
    "credit",
    "debit",
    "checking",
    "savings",
    "spending",
    "money",
    "prime",
    "signature",
    "mastercard",
    "preferred",
    "platinum",
    "select",
    "world",
    "elite",
    "bank",
    "the",
    "and",
    "for",
    "with",
    "from",
    "individual",
    "managed",
    "traditional",
    "roth",
    "anywhere",
    "coop",
    "co-op",
    "model",
    "auto",
    "loan",
    "finance",
  ]);
  return String(label || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/[\s/-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 4 && !stop.has(t) && !/^\d+$/.test(t));
}

/**
 * After a Bridge reconnect, move a Finn row off a vanished Bridge id onto the new one.
 * Matches the Bridge account name first, then last-4 within the same institution.
 * Returns null unless exactly one active row holding a stale id matches.
 */
export function relinkSimplefinAccount(opts: {
  newExternalId: string;
  providerName: string;
  bankName: string;
  staleBridgeIds: Set<string>;
}): Account | null {
  const db = getDb();
  const newExternalId = opts.newExternalId.trim();
  if (!newExternalId) return null;
  if (db.prepare("SELECT 1 AS n FROM accounts WHERE external_id = ?").get(newExternalId)) return null;

  const stale = (
    db
      .prepare(
        `SELECT * FROM accounts
         WHERE COALESCE(archived, 0) = 0
           AND external_id IS NOT NULL AND trim(external_id) != ''`,
      )
      .all() as Account[]
  ).filter((a) => {
    const id = bridgeAccountIdFromExternalId(a.external_id);
    return id != null && opts.staleBridgeIds.has(id);
  });
  if (!stale.length) return null;

  const provider = opts.providerName.trim();
  let hits = provider ? stale.filter((a) => (a.provider_name || "").trim() === provider) : [];
  if (hits.length !== 1) {
    const last4 = extractLast4(provider);
    hits = last4
      ? stale.filter(
          (a) =>
            extractLast4(a.provider_name || "") === last4 &&
            (a.bank_name || "").trim() === opts.bankName.trim(),
        )
      : [];
  }
  if (hits.length !== 1) return null;

  const row = hits[0];
  const oldExternalId = String(row.external_id);
  const oldPrefix = `${oldExternalId}:`;
  withTransaction(() => {
    db.prepare("UPDATE accounts SET external_id = ? WHERE id = ?").run(newExternalId, row.id);
    // Bridge may keep transaction ids across a reconnect; re-key them so they aren't imported twice.
    db.prepare(
      `UPDATE ledger.transactions
       SET external_id = ? || substr(external_id, ?)
       WHERE substr(external_id, 1, ?) = ?`,
    ).run(newExternalId, oldExternalId.length + 1, oldPrefix.length, oldPrefix);
  });
  return db.prepare("SELECT * FROM accounts WHERE id = ?").get(row.id) as Account;
}

/** Absorb donor into keeper: keep keeper display name, take SimpleFIN link + balance. */
export function mergeAccounts(keeperId: number, donorId: number) {
  if (keeperId === donorId) return;
  const db = getDb();
  const keeper = db.prepare("SELECT * FROM accounts WHERE id = ?").get(keeperId) as Account | undefined;
  const donor = db.prepare("SELECT * FROM accounts WHERE id = ?").get(donorId) as Account | undefined;
  if (!keeper || !donor) return;
  // Never merge into/from archived tombstones.
  if (isAccountArchived(keeper) || isAccountArchived(donor)) return;
  // Manual assets are never SimpleFIN rename aliases.
  if (isManualAccount(keeper) || isManualAccount(donor)) return;

  db.prepare("UPDATE ledger.transactions SET account = ? WHERE account = ?").run(keeper.name, donor.name);
  // Move Bridge holdings onto the surviving account before the donor row is deleted.
  db.prepare("UPDATE holdings SET account_id = ? WHERE account_id = ?").run(keeper.id, donor.id);
  db.prepare("UPDATE account_provider_links SET account_id = ? WHERE account_id = ?").run(
    keeper.id,
    donor.id,
  );

  const external_id = keeper.external_id || donor.external_id;
  const balance = donor.balance != null ? donor.balance : keeper.balance;
  const bank_name =
    donor.bank_name && donor.bank_name !== donor.name ? donor.bank_name : keeper.bank_name || donor.bank_name;
  const bank_domain = donor.bank_domain || keeper.bank_domain || "";
  const provider_name = donor.provider_name || donor.name || keeper.provider_name || "";
  // Prefer the linked SimpleFIN type when absorbing a Bridge row.
  const account_type =
    donor.external_id && donor.account_type && donor.account_type !== "manual"
      ? donor.account_type
      : keeper.account_type || donor.account_type;

  // Free the unique external_id before assigning it to the keeper.
  db.prepare("UPDATE accounts SET external_id = NULL WHERE id = ?").run(donor.id);
  // Keep the surviving row's sync preference; fall back to donor if keeper never set one.
  const sync_transactions =
    Number(keeper.sync_transactions ?? 1) === 0 || Number(donor.sync_transactions ?? 1) === 0
      ? 0
      : 1;

  db.prepare(
    `UPDATE accounts SET
       external_id = ?,
       balance = ?,
       bank_name = ?,
       bank_domain = ?,
       provider_name = ?,
       account_type = ?,
       sync_transactions = ?,
       statement_balance = COALESCE(?, statement_balance),
       statement_date = COALESCE(?, statement_date),
       payment_due_date = COALESCE(?, payment_due_date),
       minimum_payment = COALESCE(?, minimum_payment),
       last_payment_amount = COALESCE(?, last_payment_amount),
       last_payment_date = COALESCE(?, last_payment_date),
       liability_overdue = CASE WHEN ? IS NOT NULL THEN ? ELSE liability_overdue END,
       liabilities_synced_at = COALESCE(?, liabilities_synced_at)
     WHERE id = ?`,
  ).run(
    external_id,
    balance,
    bank_name,
    bank_domain,
    provider_name,
    account_type,
    sync_transactions,
    donor.statement_balance ?? null,
    donor.statement_date ?? null,
    donor.payment_due_date ?? null,
    donor.minimum_payment ?? null,
    donor.last_payment_amount ?? null,
    donor.last_payment_date ?? null,
    donor.liabilities_synced_at ?? null,
    donor.liability_overdue ?? 0,
    donor.liabilities_synced_at ?? null,
    keeper.id,
  );

  db.prepare("DELETE FROM accounts WHERE id = ?").run(donor.id);
}

/**
 * Collapse renamed local rows with their SimpleFIN twins (same Bridge account).
 * Prefers the custom display name; moves external_id + balance onto it.
 */
export function dedupeSimplefinAliases() {
  const db = getDb();
  // Idempotent repair for Manual assets that fuzzy-merged into SimpleFIN rows.
  healManualSimplefinMerges(db);
  // Ensure linked rows remember the Bridge name as the reset target.
  db.exec(
    `UPDATE accounts SET provider_name = name
     WHERE external_id LIKE 'sf:%'
       AND trim(COALESCE(provider_name, '')) = ''`,
  );
  const rows = db.prepare("SELECT * FROM accounts ORDER BY id").all() as Account[];
  const linked = rows.filter(
    (a) => isSimplefinExternalId(a.external_id) && !isAccountArchived(a),
  );
  let merged = 0;

  for (const sf of linked) {
    const still = db.prepare("SELECT * FROM accounts WHERE id = ?").get(sf.id) as Account | undefined;
    if (!still || isAccountArchived(still)) continue; // already absorbed or archived

    const provider = (still.provider_name || still.name || "").trim();
    const last4 = extractLast4(provider) || extractLast4(still.name);
    const tokens = distinctiveTokens(provider || still.name);
    const kind = accountKind(still.name, still.account_type);
    const domain = (still.bank_domain || "").toLowerCase();

    const candidates = (
      db.prepare("SELECT * FROM accounts WHERE external_id IS NULL OR external_id = ''").all() as Account[]
    ).filter((u) => u.id !== still.id && !isAccountArchived(u) && !isManualAccount(u));

    let alias: Account | undefined;

    alias = candidates.find(
      (u) =>
        (u.provider_name && provider && u.provider_name === provider) ||
        (provider && u.bank_name === provider) ||
        (provider && u.name === provider),
    );

    if (!alias && last4) {
      alias = candidates.find((u) => u.name.includes(`(${last4})`) || u.name.endsWith(last4));
    }

    // Require 2+ distinctive token overlaps; a single shared word (e.g. "tesla")
    // is not enough to treat a local row as a SimpleFIN rename alias.
    if (!alias && tokens.length >= 2) {
      alias = candidates.find((u) => {
        if (domain && u.bank_domain && u.bank_domain !== domain) return false;
        const ut = distinctiveTokens(u.name);
        const hay = u.name.toLowerCase();
        const hits = tokens.filter((t) => ut.includes(t) || hay.includes(t));
        return hits.length >= 2;
      });
    }

    if (!alias && domain) {
      const sameBank = candidates.filter((u) => (u.bank_domain || "") === domain);
      const kindMatches = sameBank.filter((u) => accountKind(u.name, u.account_type) === kind);
      if (kindMatches.length === 1) alias = kindMatches[0];
      // Sole remaining unlinked row at this institution (e.g. "Ally-K").
      else if (sameBank.length === 1 && still.name === provider) alias = sameBank[0];
    }

    if (!alias) continue;

    // Keep custom/local name (unlinked), absorb SimpleFIN row.
    mergeAccounts(alias.id, still.id);
    merged += 1;
  }

  return { merged };
}

/** Find or create an account; returns the row (use `.name` on transactions). */
export function ensureAccount(opts: {
  name: string;
  external_id?: string | null;
  bank_name?: string;
  bank_domain?: string | null;
  provider_name?: string | null;
  balance?: number | null;
  account_type?: string | null;
}) {
  const db = getDb();
  const name = opts.name.trim() || "Account";
  const external_id = opts.external_id?.trim() || null;
  const bank_name = (opts.bank_name || name).trim() || name;
  const bank_domain = String(opts.bank_domain || "").trim().toLowerCase();
  const provider_name = String(opts.provider_name || (external_id ? name : "")).trim();
  const balance = opts.balance != null && Number.isFinite(opts.balance) ? opts.balance : null;
  const account_type =
    opts.account_type && isAccountType(opts.account_type)
      ? opts.account_type
      : inferAccountType(bank_name || name);

  const touch = (id: number) => {
    const row = db.prepare("SELECT * FROM accounts WHERE id = ?").get(id) as Account | undefined;
    if (!row) throw new Error("Account not found.");
    // Archived tombstones are immutable (sync / heal must not revive fields).
    if (isAccountArchived(row)) return row;
    if (balance != null) {
      db.prepare("UPDATE accounts SET balance = ? WHERE id = ?").run(balance, id);
    }
    // provider_name is the immutable Bridge/original label; set once, never overwrite.
    if (provider_name) {
      db.prepare(
        `UPDATE accounts SET provider_name = ? WHERE id = ? AND trim(COALESCE(provider_name, '')) = ''`,
      ).run(provider_name, id);
    }
    if (bank_name) {
      const cur = db.prepare("SELECT bank_name, name FROM accounts WHERE id = ?").get(id) as
        | { bank_name: string; name: string }
        | undefined;
      if (cur && bank_name !== cur.bank_name && bank_name !== cur.name) {
        db.prepare("UPDATE accounts SET bank_name = ? WHERE id = ?").run(bank_name, id);
      }
    }
    if (bank_domain) {
      db.prepare("UPDATE accounts SET bank_domain = ? WHERE id = ?").run(bank_domain, id);
    }
    return db.prepare("SELECT * FROM accounts WHERE id = ?").get(id) as Account;
  };

  if (external_id) {
    const byExt = db.prepare("SELECT * FROM accounts WHERE external_id = ?").get(external_id) as
      | Account
      | undefined;
    if (byExt) {
      if (isAccountArchived(byExt)) return byExt;
      if (provider_name && !byExt.provider_name) {
        db.prepare("UPDATE accounts SET provider_name = ? WHERE id = ?").run(provider_name, byExt.id);
      }
      return touch(byExt.id);
    }
  }

  // Renamed local row that still remembers the Bridge account name.
  // Manual assets are never Bridge aliases; skip them so sync creates/finds the real row.
  if (provider_name || name) {
    const byProvider = db
      .prepare(
        `SELECT * FROM accounts
         WHERE account_type != 'manual'
           AND (
             provider_name = ? OR name = ?
             OR (bank_name = ? AND (external_id IS NULL OR external_id = ''))
           )
         ORDER BY CASE WHEN external_id IS NOT NULL AND external_id != '' THEN 0 ELSE 1 END, id
         LIMIT 1`,
      )
      .get(provider_name || name, name, provider_name || name) as Account | undefined;
    if (byProvider) {
      if (isAccountArchived(byProvider)) return byProvider;
      if (external_id && !byProvider.external_id) {
        db.prepare(
          `UPDATE accounts SET external_id = ?, provider_name = COALESCE(NULLIF(provider_name, ''), ?),
             bank_name = ?, bank_domain = COALESCE(NULLIF(?, ''), bank_domain) WHERE id = ?`,
        ).run(external_id, provider_name || name, bank_name, bank_domain, byProvider.id);
      }
      return touch(byProvider.id);
    }
  }

  const byName = db.prepare("SELECT * FROM accounts WHERE name = ?").get(name) as Account | undefined;
  if (byName) {
    if (isAccountArchived(byName)) return byName;
    if (isManualAccount(byName)) {
      // Name collision with a Manual asset: never attach SimpleFIN to it.
      if (!external_id) return touch(byName.id);
      // Fall through and insert the Bridge row under a free display name.
    } else {
      if (external_id && !byName.external_id) {
        db.prepare(
          `UPDATE accounts SET external_id = ?, bank_name = ?,
             bank_domain = COALESCE(NULLIF(?, ''), bank_domain),
             provider_name = COALESCE(NULLIF(provider_name, ''), ?) WHERE id = ?`,
        ).run(external_id, bank_name, bank_domain, provider_name || name, byName.id);
      }
      return touch(byName.id);
    }
  }

  // Last-ditch: last-4 match against an unlinked renamed account (never Manual).
  const last4 = extractLast4(name);
  if (external_id && last4) {
    const byLast4 = db
      .prepare(
        `SELECT * FROM accounts
         WHERE (external_id IS NULL OR external_id = '')
           AND archived = 0
           AND account_type != 'manual'
           AND (name LIKE ? OR name LIKE ?)
         LIMIT 1`,
      )
      .get(`%(${last4})%`, `%${last4}`) as Account | undefined;
    if (byLast4) {
      db.prepare(
        `UPDATE accounts SET external_id = ?, provider_name = ?, bank_name = ?,
           bank_domain = COALESCE(NULLIF(?, ''), bank_domain) WHERE id = ?`,
      ).run(external_id, provider_name || name, bank_name, bank_domain, byLast4.id);
      return touch(byLast4.id);
    }
  }

  // Do not create a twin when an archived tombstone already covers this Bridge account / name.
  const archivedHit = findArchivedAccount({ external_id, name, provider_name });
  if (archivedHit) return archivedHit;

  let insertName = name;
  if (db.prepare("SELECT id FROM accounts WHERE name = ?").get(insertName)) {
    const withBank = bank_name && bank_name !== name ? `${name} (${bank_name})` : "";
    if (withBank && !db.prepare("SELECT id FROM accounts WHERE name = ?").get(withBank)) {
      insertName = withBank;
    } else {
      let n = 2;
      while (db.prepare("SELECT id FROM accounts WHERE name = ?").get(`${name} (${n})`)) n += 1;
      insertName = `${name} (${n})`;
    }
  }

  const sort = (db.prepare("SELECT COALESCE(MAX(sort), -1) + 1 AS n FROM accounts").get() as { n: number }).n;
  const color = nextAccountColor(db);
  const r = db
    .prepare(
      `INSERT INTO accounts (name, bank_name, bank_domain, provider_name, external_id, balance, account_type, sort, archived, color)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
    )
    .run(insertName, bank_name, bank_domain, provider_name, external_id, balance, account_type, sort, color);
  return db.prepare("SELECT * FROM accounts WHERE id = ?").get(Number(r.lastInsertRowid)) as Account;
}

export type Recurring = {
  id: number;
  name: string;
  icon: string;
  amount: number;
  frequency: "weekly" | "biweekly" | "monthly" | "annually";
  category_id: number | null;
  account: string;
  next_date: string | null;
  archived: number;
  match_min: number | null;
  match_max: number | null;
  /** ± days around an occurrence that still count as paying it (1–3). */
  match_days: number;
  notes: string;
  created_at: number;
};

export type Tag = {
  id: number;
  name: string;
  color: string;
};

export type RuleKind = "expense" | "income" | "transfer";

export type Rule = {
  id: number;
  name: string;
  enabled: number;
  sort: number;
  title_contains: string;
  amount_min: number | null;
  amount_max: number | null;
  account: string;
  category_id: number | null;
  set_kind: RuleKind | null;
  set_title: string;
  created_at: number;
};

export type Tx = {
  id: number;
  date: string;
  title: string;
  /** Bank/import payee captured on first sync; never overwritten by renames. */
  original_title: string | null;
  amount: number;
  category_id: number | null;
  account: string;
  notes: string;
  /** SimpleFIN Bridge memo / extra text from the last feed sync. */
  feed_memo?: string;
  /** Holdings ticker or asset code when the feed provides one. */
  asset_code?: string;
  external_id: string | null;
  created_at: number;
  /** Bank/SimpleFIN posted time as unix seconds, when known. */
  posted_at: number | null;
  /** Bank/SimpleFIN transacted_at as unix seconds, when known. */
  transacted_at: number | null;
  /** 1 while the bank still marks the transaction pending. */
  pending: number;
  /** Soft-delete timestamp (ms); null when active. */
  deleted_at?: number | null;
  /** Split child → parent shell id; null for top-level rows. */
  parent_id?: number | null;
  /** 1-based index among siblings when this row is a split child. */
  split_index?: number | null;
  /** Present on split parents when API attaches children. */
  split_count?: number;
  children?: Tx[];
  /** Parent shell title when this leaf was returned without nesting (filtered lists). */
  split_parent_title?: string | null;
  category_name?: string | null;
  category_icon?: string | null;
  tags?: Tag[];
};

export function money(n: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(n);
}

export function monthKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

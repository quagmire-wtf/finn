import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { type BootstrapConfig, writeBootstrap } from "@/lib/bootstrap";

const SETTINGS_TABLES = [
  "categories",
  "budgets",
  "settings",
  "accounts",
  "tags",
  "recurrings",
  "chats",
  "chat_messages",
  "rules",
  "rule_tags",
  "category_suggestion_cache",
  "balance_snapshots",
  "holdings",
  "projection_scenario",
  "projection_one_offs",
  "projection_saved_scenarios",
  "projection_saved_one_offs",
] as const;

const LEDGER_TABLES = ["transactions", "transaction_tags", "duplicate_findings"] as const;

export function escapeSqlPath(p: string) {
  return p.replace(/'/g, "''");
}

function tableExists(db: DatabaseSync, name: string) {
  const row = db
    .prepare(`SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(name) as { ok: number } | undefined;
  return Boolean(row);
}

export function isMonolithDbFile(dbFile: string) {
  if (!fs.existsSync(dbFile)) return false;
  try {
    // Node accepts options; bundled typings for DatabaseSync often lag the runtime.
    const OpenDb = DatabaseSync as unknown as new (
      path: string,
      options?: { readOnly?: boolean },
    ) => InstanceType<typeof DatabaseSync>;
    const db = new OpenDb(dbFile, { readOnly: true });
    try {
      return tableExists(db, "settings") && tableExists(db, "transactions");
    } finally {
      db.close();
    }
  } catch {
    return false;
  }
}

export function needsMonolithSplit(boot: BootstrapConfig) {
  const same =
    path.resolve(boot.settingsPath) === path.resolve(boot.transactionsPath);
  if (!same) return false;
  return isMonolithDbFile(boot.settingsPath);
}

function copyTable(from: DatabaseSync, to: DatabaseSync, table: string) {
  if (!tableExists(from, table)) return;
  const cols = (
    from.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
  ).map((c) => c.name);
  if (!cols.length) return;
  if (!tableExists(to, table)) return;
  const colList = cols.join(", ");
  const rows = from.prepare(`SELECT ${colList} FROM ${table}`).all() as Record<
    string,
    unknown
  >[];
  if (!rows.length) return;
  const placeholders = cols.map(() => "?").join(", ");
  const insert = to.prepare(
    `INSERT OR REPLACE INTO ${table} (${colList}) VALUES (${placeholders})`,
  );
  for (const row of rows) {
    insert.run(...cols.map((c) => row[c]));
  }
}

function rmDbBundle(dbFile: string) {
  for (const suffix of ["", "-wal", "-shm"] as const) {
    const p = dbFile + suffix;
    if (fs.existsSync(p)) fs.rmSync(p);
  }
}

/**
 * Split a legacy single-file Finn DB into settings.db + transactions.db.
 * Leaves a timestamped .bak next to the monolith. Updates bootstrap paths.
 */
export function migrateMonolithToSplit(
  boot: BootstrapConfig,
  ensureSettingsSchema: (db: DatabaseSync) => void,
  ensureLedgerSchema: (db: DatabaseSync) => void,
): BootstrapConfig {
  const mono = path.resolve(boot.settingsPath);
  if (!fs.existsSync(mono)) {
    throw new Error("Monolith database file not found.");
  }

  const dir = path.dirname(mono);
  const finalSettings = path.join(dir, "settings.db");
  const finalLedger = path.join(dir, "transactions.db");

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const bak = `${mono}.bak-${stamp}`;
  fs.copyFileSync(mono, bak);
  for (const suffix of ["-wal", "-shm"] as const) {
    const side = mono + suffix;
    if (fs.existsSync(side)) fs.copyFileSync(side, bak + suffix);
  }

  try {
    const srcWal = new DatabaseSync(bak);
    try {
      srcWal.exec("PRAGMA wal_checkpoint(FULL)");
    } finally {
      srcWal.close();
    }
  } catch {
    /* ignore */
  }

  // If destinations collide with the monolith path, remove monolith after backup.
  if (path.resolve(finalSettings) === mono || path.resolve(finalLedger) === mono) {
    rmDbBundle(mono);
  } else {
    rmDbBundle(finalSettings);
    rmDbBundle(finalLedger);
  }

  fs.mkdirSync(dir, { recursive: true });

  const source = new DatabaseSync(bak);
  const settingsDb = new DatabaseSync(finalSettings);
  const ledgerDb = new DatabaseSync(finalLedger);
  try {
    ensureSettingsSchema(settingsDb);
    ensureLedgerSchema(ledgerDb);

    settingsDb.exec("BEGIN IMMEDIATE");
    ledgerDb.exec("BEGIN IMMEDIATE");
    try {
      for (const t of SETTINGS_TABLES) copyTable(source, settingsDb, t);
      for (const t of LEDGER_TABLES) copyTable(source, ledgerDb, t);
      settingsDb
        .prepare(
          `INSERT INTO settings (key, value) VALUES (?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        )
        .run("migration_settings_ledger_v1", "1");
      settingsDb
        .prepare(
          `INSERT INTO settings (key, value) VALUES (?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        )
        .run("migration_monolith_bak", bak);
      ledgerDb.exec("COMMIT");
      settingsDb.exec("COMMIT");
    } catch (e) {
      try {
        ledgerDb.exec("ROLLBACK");
      } catch {
        /* ignore */
      }
      try {
        settingsDb.exec("ROLLBACK");
      } catch {
        /* ignore */
      }
      throw e;
    }
  } finally {
    try {
      source.close();
    } catch {
      /* ignore */
    }
    try {
      settingsDb.close();
    } catch {
      /* ignore */
    }
    try {
      ledgerDb.close();
    } catch {
      /* ignore */
    }
  }

  return writeBootstrap({
    settingsPath: finalSettings,
    transactionsPath: finalLedger,
    liveTransactionsPath: finalLedger,
    setupComplete: boot.setupComplete,
  });
}

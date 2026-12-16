import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import {
  archivesDir,
  assertSafeDbPath,
  isLedgerReadOnly,
  readBootstrap,
  writeBootstrap,
} from "@/lib/bootstrap";
import {
  assertLedgerWritable,
  ensureLedgerSchema,
  getDb,
  reopenDb,
  reopenLedger,
  withTransaction,
} from "@/lib/db";
import { LT } from "@/lib/ledger-tables";
import { buildTxWhere, type TxListFilters } from "@/lib/tx-query";

export type ArchiveInfo = {
  name: string;
  path: string;
  sizeBytes: number;
  mtimeMs: number;
  isActive: boolean;
  isLive: boolean;
};

function rmBundle(dbFile: string) {
  for (const suffix of ["", "-wal", "-shm"] as const) {
    const p = dbFile + suffix;
    if (fs.existsSync(p)) fs.rmSync(p);
  }
}

function fileSize(p: string) {
  try {
    return fs.statSync(p).size;
  } catch {
    return 0;
  }
}

export function listArchiveLedgers(): ArchiveInfo[] {
  const boot = readBootstrap();
  const dir = archivesDir(boot.settingsPath);
  const out: ArchiveInfo[] = [];
  if (fs.existsSync(dir)) {
    for (const name of fs.readdirSync(dir)) {
      if (!name.toLowerCase().endsWith(".db") || name.startsWith(".")) continue;
      const full = path.join(dir, name);
      let st: fs.Stats;
      try {
        st = fs.statSync(full);
      } catch {
        continue;
      }
      if (!st.isFile()) continue;
      out.push({
        name,
        path: full,
        sizeBytes: st.size,
        mtimeMs: st.mtimeMs,
        isActive: path.resolve(full) === path.resolve(boot.transactionsPath),
        isLive: path.resolve(full) === path.resolve(boot.liveTransactionsPath),
      });
    }
  }
  out.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return out;
}

export function storageStatus() {
  const boot = readBootstrap();
  const settingsPath = boot.settingsPath;
  const transactionsPath = boot.transactionsPath;
  const liveTransactionsPath = boot.liveTransactionsPath;
  const settingsMain = fileSize(settingsPath);
  const settingsWal = fileSize(`${settingsPath}-wal`);
  const ledgerMain = fileSize(transactionsPath);
  const ledgerWal = fileSize(`${transactionsPath}-wal`);
  return {
    settingsPath,
    transactionsPath,
    liveTransactionsPath,
    dbPath: settingsPath,
    dbBootstrapPath: settingsPath,
    readOnly: isLedgerReadOnly(boot),
    archivesDir: archivesDir(settingsPath),
    archives: listArchiveLedgers(),
    settingsSizeBytes: settingsMain + settingsWal,
    dbMainSizeBytes: ledgerMain,
    dbWalSizeBytes: ledgerWal,
    dbTotalSizeBytes: ledgerMain + ledgerWal,
  };
}

/** Expand matched ids to full split trees (parent + all siblings/children). */
export function expandSplitTrees(ids: number[]): number[] {
  const db = getDb();
  const set = new Set(ids.filter((n) => Number.isInteger(n) && n > 0));
  if (!set.size) return [];

  const idList = [...set];
  const placeholders = idList.map(() => "?").join(",");
  const rows = db
    .prepare(
      `SELECT id, parent_id FROM ${LT.transactions}
       WHERE id IN (${placeholders}) OR parent_id IN (${placeholders})`,
    )
    .all(...idList, ...idList) as { id: number; parent_id: number | null }[];

  const parents = new Set<number>();
  for (const r of rows) {
    set.add(r.id);
    if (r.parent_id != null && Number(r.parent_id) > 0) parents.add(Number(r.parent_id));
  }
  for (const pid of parents) {
    set.add(pid);
    const children = db
      .prepare(`SELECT id FROM ${LT.transactions} WHERE parent_id = ?`)
      .all(pid) as { id: number }[];
    for (const c of children) set.add(c.id);
  }
  return [...set];
}

const PREVIEW_SPLIT_MAX_ROWS = 10_000;

export function previewSplitFilters(
  filters: TxListFilters,
  opts?: { limit?: number },
) {
  assertLedgerWritable();
  const db = getDb();
  const { sql, params } = buildTxWhere(filters);
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n FROM ${LT.transactions} t
       LEFT JOIN categories c ON c.id = t.category_id
       WHERE ${sql}`,
    )
    .get(...params) as { n: number };
  const limit = Math.min(
    Math.max(1, Math.floor(opts?.limit ?? PREVIEW_SPLIT_MAX_ROWS)),
    PREVIEW_SPLIT_MAX_ROWS,
  );
  const sample = db
    .prepare(
      `SELECT t.id, t.date, t.title, t.amount, t.account
       FROM ${LT.transactions} t
       LEFT JOIN categories c ON c.id = t.category_id
       WHERE ${sql}
       ORDER BY t.date DESC, t.id DESC
       LIMIT ?`,
    )
    .all(...params, limit) as {
    id: number;
    date: string;
    title: string;
    amount: number;
    account: string;
  }[];
  return { count: Number(row?.n || 0), sample, limit };
}

function ledgerTableColumns(db: DatabaseSync, table: string) {
  return (
    db
      .prepare(`SELECT name FROM pragma_table_info(?, 'ledger')`)
      .all(table) as { name: string }[]
  ).map((c) => c.name);
}

function copyTxRowsToLedgerFile(destPath: string, ids: number[]) {
  if (!ids.length) throw new Error("No transactions to move.");
  ensureDbParent(destPath);
  if (fs.existsSync(destPath)) {
    throw new Error("A database with that name already exists.");
  }
  const dest = new DatabaseSync(destPath);
  try {
    ensureLedgerSchema(dest);
    const db = getDb();
    const placeholders = ids.map(() => "?").join(",");
    const cols = ledgerTableColumns(db, "transactions");
    if (!cols.length) throw new Error("Ledger transactions table missing.");
    const colList = cols.join(", ");
    const rows = db
      .prepare(`SELECT ${colList} FROM ${LT.transactions} WHERE id IN (${placeholders})`)
      .all(...ids) as Record<string, unknown>[];
    dest.exec("BEGIN IMMEDIATE");
    try {
      const insert = dest.prepare(
        `INSERT INTO transactions (${colList}) VALUES (${cols.map(() => "?").join(", ")})`,
      );
      for (const row of rows) insert.run(...cols.map((c) => row[c]));

      const tagCols = ledgerTableColumns(db, "transaction_tags");
      if (tagCols.length) {
        const tagList = tagCols.join(", ");
        const tags = db
          .prepare(
            `SELECT ${tagList} FROM ${LT.transaction_tags}
             WHERE transaction_id IN (${placeholders})`,
          )
          .all(...ids) as Record<string, unknown>[];
        const insTag = dest.prepare(
          `INSERT OR IGNORE INTO transaction_tags (${tagList}) VALUES (${tagCols.map(() => "?").join(", ")})`,
        );
        for (const row of tags) insTag.run(...tagCols.map((c) => row[c]));
      }

      dest.exec("COMMIT");
    } catch (e) {
      try {
        dest.exec("ROLLBACK");
      } catch {
        /* ignore */
      }
      throw e;
    }
  } finally {
    dest.close();
  }
}

function ensureDbParent(dbFile: string) {
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
}

export function splitLedgerToArchive(opts: {
  fileName: string;
  filters?: TxListFilters;
  ids?: number[];
}) {
  assertLedgerWritable();
  const boot = readBootstrap();
  const base = String(opts.fileName || "").trim();
  const withExt = base.toLowerCase().endsWith(".db") ? base : `${base}.db`;
  const dest = assertSafeDbPath(path.join(archivesDir(boot.settingsPath), withExt));
  if (path.resolve(dest) === path.resolve(boot.liveTransactionsPath)) {
    throw new Error("Choose a different name than the live ledger.");
  }
  if (fs.existsSync(dest)) throw new Error("A database with that name already exists.");

  const explicitIds = (opts.ids || [])
    .map((n) => Number(n))
    .filter((n) => Number.isInteger(n) && n > 0);
  let matchedIds: number[];
  if (explicitIds.length) {
    matchedIds = explicitIds;
  } else {
    const filters = opts.filters || {};
    const preview = previewSplitFilters(filters, { limit: 1 });
    if (!preview.count) throw new Error("No matching transactions to split.");
    const db = getDb();
    const { sql, params } = buildTxWhere(filters);
    matchedIds = (
      db
        .prepare(
          `SELECT t.id FROM ${LT.transactions} t
           LEFT JOIN categories c ON c.id = t.category_id
           WHERE ${sql}`,
        )
        .all(...params) as { id: number }[]
    ).map((r) => r.id);
  }
  const ids = expandSplitTrees(matchedIds);
  if (!ids.length) throw new Error("No matching transactions to split.");

  fs.mkdirSync(path.dirname(dest), { recursive: true });
  copyTxRowsToLedgerFile(dest, ids);

  withTransaction(() => {
    const placeholders = ids.map(() => "?").join(",");
    getDb()
      .prepare(`DELETE FROM ${LT.transaction_tags} WHERE transaction_id IN (${placeholders})`)
      .run(...ids);
    getDb()
      .prepare(`DELETE FROM ${LT.transactions} WHERE id IN (${placeholders})`)
      .run(...ids);
    // Remove dup findings that mention moved members (JSON text contains ids).
    try {
      getDb().prepare(`DELETE FROM ${LT.duplicate_findings}`).run();
    } catch {
      /* optional table */
    }
  });

  return {
    ok: true as const,
    path: dest,
    moved: ids.length,
    archive: listArchiveLedgers().find((a) => a.path === dest) || null,
    storage: storageStatus(),
  };
}

export function switchLedger(targetPath: string) {
  const boot = readBootstrap();
  const next = assertSafeDbPath(targetPath);
  if (!fs.existsSync(next)) throw new Error("Ledger file not found.");
  const live = path.resolve(boot.liveTransactionsPath);
  const asLive = path.resolve(next) === live;
  writeBootstrap({
    settingsPath: boot.settingsPath,
    transactionsPath: next,
    liveTransactionsPath: live,
    setupComplete: boot.setupComplete,
  });
  reopenDb();
  void asLive;
  return storageStatus();
}

export function switchToLiveLedger() {
  const boot = readBootstrap();
  reopenLedger(boot.liveTransactionsPath, { asLive: true });
  return storageStatus();
}

/**
 * Move all rows from an archive shelf back into the live ledger, then delete the shelf file.
 */
export function bringBackArchive(archivePath: string) {
  assertLedgerWritable();
  const boot = readBootstrap();
  const srcPath = assertSafeDbPath(archivePath);
  if (path.resolve(srcPath) === path.resolve(boot.liveTransactionsPath)) {
    throw new Error("Already on the live ledger.");
  }
  if (!fs.existsSync(srcPath)) throw new Error("Archive not found.");

  // Ensure we are on live
  if (path.resolve(boot.transactionsPath) !== path.resolve(boot.liveTransactionsPath)) {
    switchToLiveLedger();
  }

  // Node accepts options; bundled typings for DatabaseSync often lag the runtime.
  const OpenDb = DatabaseSync as unknown as new (
    path: string,
    options?: { readOnly?: boolean },
  ) => InstanceType<typeof DatabaseSync>;
  const src = new OpenDb(srcPath, { readOnly: true });
  let moved = 0;
  try {
    const cols = (
      src.prepare(`PRAGMA table_info(transactions)`).all() as { name: string }[]
    ).map((c) => c.name);
    if (!cols.length) throw new Error("Archive has no transactions table.");
    const colList = cols.join(", ");
    const rows = src.prepare(`SELECT ${colList} FROM transactions`).all() as Record<
      string,
      unknown
    >[];
    const tagCols = (
      src.prepare(`PRAGMA table_info(transaction_tags)`).all() as { name: string }[]
    ).map((c) => c.name);
    const tags = tagCols.length
      ? (src.prepare(`SELECT ${tagCols.join(", ")} FROM transaction_tags`).all() as Record<
          string,
          unknown
        >[])
      : [];

    withTransaction(() => {
      const db = getDb();
      const insertCols = cols.filter((c) => c !== "id");
      const insert = db.prepare(
        `INSERT INTO ${LT.transactions} (${insertCols.join(", ")}) VALUES (${insertCols.map(() => "?").join(", ")})`,
      );
      const idMap = new Map<number, number>();
      const ordered = [...rows].sort((a, b) => {
        const ap = a.parent_id == null || a.parent_id === "" ? 0 : 1;
        const bp = b.parent_id == null || b.parent_id === "" ? 0 : 1;
        return ap - bp;
      });
      for (const row of ordered) {
        const ext = row.external_id != null ? String(row.external_id).trim() : "";
        if (ext) {
          const existing = db
            .prepare(`SELECT id FROM ${LT.transactions} WHERE external_id = ?`)
            .get(ext) as { id: number } | undefined;
          if (existing) {
            idMap.set(Number(row.id), existing.id);
            continue;
          }
        }
        const values = insertCols.map((c) => {
          if (c === "parent_id" && row.parent_id != null && row.parent_id !== "") {
            const mapped = idMap.get(Number(row.parent_id));
            return mapped ?? null;
          }
          return row[c];
        });
        const r = insert.run(...values);
        const newId = Number(r.lastInsertRowid);
        idMap.set(Number(row.id), newId);
        moved++;
      }
      if (tagCols.length && tags.length) {
        const insTag = db.prepare(
          `INSERT OR IGNORE INTO ${LT.transaction_tags} (transaction_id, tag_id) VALUES (?, ?)`,
        );
        for (const t of tags) {
          const oldTx = Number(t.transaction_id);
          const newTx = idMap.get(oldTx);
          if (!newTx) continue;
          insTag.run(newTx, Number(t.tag_id));
        }
      }
    });
  } finally {
    src.close();
  }

  // Detach if this archive was somehow attached, then delete.
  const active = readBootstrap();
  if (path.resolve(active.transactionsPath) === path.resolve(srcPath)) {
    switchToLiveLedger();
  }
  rmBundle(srcPath);
  return { ok: true as const, moved, storage: storageStatus() };
}

export function setSettingsPath(nextSettingsPath: string, setupComplete: boolean) {
  const settingsPath = assertSafeDbPath(nextSettingsPath);
  const live = path.join(path.dirname(settingsPath), "transactions.db");
  writeBootstrap({
    settingsPath,
    transactionsPath: live,
    liveTransactionsPath: live,
    setupComplete,
  });
  reopenDb();
  return readBootstrap();
}

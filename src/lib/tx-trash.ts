/** Soft-delete / trash for transactions (30-day retention). */

import { getDb, withTransaction, type Tx } from "@/lib/db";

export const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
export const TRASH_SUFFIX = "#trash:";

const globalTrash = globalThis as unknown as { __finnTrashPurgedAt?: number };

export function trashCutoffMs(now = Date.now()) {
  return now - TRASH_RETENTION_MS;
}

export function isTrashedExternalId(externalId: string | null | undefined) {
  return String(externalId || "").includes(TRASH_SUFFIX);
}

/** Park unique external_id so SimpleFIN/Copilot can reuse the live id. */
export function parkExternalId(externalId: string | null | undefined, id: number) {
  const ext = String(externalId || "").trim();
  if (!ext || isTrashedExternalId(ext)) return ext || null;
  return `${ext}${TRASH_SUFFIX}${id}`.slice(0, 240);
}

export function unparkExternalId(externalId: string | null | undefined) {
  const ext = String(externalId || "").trim();
  if (!ext) return null;
  const idx = ext.lastIndexOf(TRASH_SUFFIX);
  if (idx < 0) return ext;
  return ext.slice(0, idx) || null;
}

export type TrashTx = Tx & {
  deleted_at: number;
  category_name?: string | null;
  expires_at: number;
  days_remaining: number;
};

function collectIdsWithChildren(ids: number[]): number[] {
  const db = getDb();
  const out = new Set<number>();
  const childIds = db.prepare(
    `SELECT id FROM ledger.transactions WHERE parent_id = ? AND deleted_at IS NULL`,
  );
  for (const id of ids) {
    if (!Number.isInteger(id) || id <= 0) continue;
    out.add(id);
    for (const row of childIds.all(id) as { id: number }[]) out.add(row.id);
  }
  return [...out];
}

/** Soft-delete transactions (and active split children). Returns count of rows trashed. */
export function softDeleteTransactions(ids: number[], at = Date.now()): number {
  const targets = collectIdsWithChildren(ids);
  if (!targets.length) return 0;
  const db = getDb();
  const getExt = db.prepare(
    `SELECT id, external_id FROM ledger.transactions WHERE id = ? AND deleted_at IS NULL`,
  );
  const mark = db.prepare(
    `UPDATE ledger.transactions
     SET deleted_at = ?, external_id = ?
     WHERE id = ? AND deleted_at IS NULL`,
  );

  return withTransaction(() => {
    let n = 0;
    for (const id of targets) {
      const row = getExt.get(id) as { id: number; external_id: string | null } | undefined;
      if (!row) continue;
      mark.run(at, parkExternalId(row.external_id, id), id);
      n += 1;
    }
    return n;
  });
}

/** Restore trashed transactions (and trashed children of restored parents). */
export function restoreTransactions(ids: number[]): number {
  const unique = [...new Set(ids.filter((n) => Number.isInteger(n) && n > 0))];
  if (!unique.length) return 0;
  const db = getDb();
  const getOne = db.prepare(`SELECT * FROM ledger.transactions WHERE id = ? AND deleted_at IS NOT NULL`);
  const childTrash = db.prepare(
    `SELECT id, external_id FROM ledger.transactions WHERE parent_id = ? AND deleted_at IS NOT NULL`,
  );
  const taken = db.prepare(
    `SELECT id FROM ledger.transactions
     WHERE external_id = ? AND deleted_at IS NULL AND id != ?`,
  );
  const clear = db.prepare(
    `UPDATE ledger.transactions SET deleted_at = NULL, external_id = ? WHERE id = ?`,
  );

  return withTransaction(() => {
    const restoreOne = (id: number, externalId: string | null) => {
      let nextExt = unparkExternalId(externalId);
      if (nextExt && taken.get(nextExt, id)) {
        // Live row already owns this bank id; keep parked / clear to avoid UNIQUE clash.
        nextExt = null;
      }
      clear.run(nextExt, id);
    };

    let n = 0;
    for (const id of unique) {
      const row = getOne.get(id) as Tx | undefined;
      if (!row) continue;
      restoreOne(id, row.external_id);
      n += 1;
      for (const child of childTrash.all(id) as { id: number; external_id: string | null }[]) {
        restoreOne(child.id, child.external_id);
        n += 1;
      }
    }
    return n;
  });
}

/** Permanently delete selected trash rows (and their trashed children). */
export function permanentlyDeleteTransactions(ids: number[]): number {
  const unique = [...new Set(ids.filter((n) => Number.isInteger(n) && n > 0))];
  if (!unique.length) return 0;
  const db = getDb();
  const getOne = db.prepare(`SELECT id FROM ledger.transactions WHERE id = ? AND deleted_at IS NOT NULL`);
  const childTrash = db.prepare(
    `SELECT id FROM ledger.transactions WHERE parent_id = ? AND deleted_at IS NOT NULL`,
  );
  const delTags = db.prepare(`DELETE FROM ledger.transaction_tags WHERE transaction_id = ?`);
  const delTx = db.prepare(`DELETE FROM ledger.transactions WHERE id = ? AND deleted_at IS NOT NULL`);

  return withTransaction(() => {
    const doomed = new Set<number>();
    for (const id of unique) {
      if (!getOne.get(id)) continue;
      doomed.add(id);
      for (const c of childTrash.all(id) as { id: number }[]) doomed.add(c.id);
    }
    let n = 0;
    for (const id of doomed) {
      delTags.run(id);
      const r = delTx.run(id);
      n += Number(r.changes) || 0;
    }
    return n;
  });
}

/** Hard-delete trash older than the retention window. */
export function purgeExpiredTrash(now = Date.now()): number {
  const cutoff = trashCutoffMs(now);
  const db = getDb();
  const rows = db
    .prepare(`SELECT id FROM ledger.transactions WHERE deleted_at IS NOT NULL AND deleted_at < ?`)
    .all(cutoff) as { id: number }[];
  if (!rows.length) return 0;
  return permanentlyDeleteTransactions(rows.map((r) => r.id));
}

/** At most once per hour per process. */
export function maybePurgeExpiredTrash() {
  const now = Date.now();
  const last = globalTrash.__finnTrashPurgedAt || 0;
  if (now - last < 60 * 60 * 1000) return 0;
  globalTrash.__finnTrashPurgedAt = now;
  return purgeExpiredTrash(now);
}

export function listTrash(limit = 500): {
  rows: TrashTx[];
  total: number;
  truncated: boolean;
} {
  maybePurgeExpiredTrash();
  const db = getDb();
  const total = (
    db.prepare(`SELECT COUNT(*) AS n FROM ledger.transactions WHERE deleted_at IS NOT NULL`).get() as {
      n: number;
    }
  ).n;
  const rows = db
    .prepare(
      `SELECT t.*, c.name AS category_name, c.icon AS category_icon
       FROM ledger.transactions t
       LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.deleted_at IS NOT NULL
       ORDER BY t.deleted_at DESC, t.id DESC
       LIMIT ?`,
    )
    .all(Math.min(2000, Math.max(1, limit))) as (Tx & {
    deleted_at: number;
    category_name?: string | null;
  })[];

  const now = Date.now();
  const mapped: TrashTx[] = rows.map((r) => {
    const deletedAt = Number(r.deleted_at) || 0;
    const expiresAt = deletedAt + TRASH_RETENTION_MS;
    const daysRemaining = Math.max(0, Math.ceil((expiresAt - now) / 86_400_000));
    return {
      ...r,
      deleted_at: deletedAt,
      expires_at: expiresAt,
      days_remaining: daysRemaining,
    };
  });

  return {
    rows: mapped,
    total,
    truncated: total > mapped.length,
  };
}

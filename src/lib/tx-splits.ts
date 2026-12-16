/** Transaction split helpers: parent shell + full child legs. */

import { getDb, withTransaction, type Tx } from "@/lib/db";
import { LT } from "@/lib/ledger-tables";

export const SPLIT_AMOUNT_TOLERANCE = 0.005;

export type SplitLegInput = {
  title: string;
  amount: number;
  category_id?: number | null;
  notes?: string;
  tag_ids?: number[];
};

/** Active (not soft-deleted) rows. */
export const ACTIVE_TX_SQL = "(t.deleted_at IS NULL)";

/** Rows that should count in budgets/charts (unsplit parents + all children). */
export const LEAF_TX_SQL = `(t.deleted_at IS NULL) AND NOT EXISTS (
  SELECT 1 FROM ${LT.transactions} ch
  WHERE ch.parent_id = t.id AND ch.deleted_at IS NULL
)`;

/** Top-level list rows (bank shells + unsplit txs). */
export const TOP_LEVEL_TX_SQL = "(t.parent_id IS NULL AND t.deleted_at IS NULL)";

export function childExternalId(parent: Pick<Tx, "id" | "external_id">, index: number) {
  const ext = String(parent.external_id || "").trim();
  if (ext) return `${ext}#s${index}`;
  return `split:${parent.id}:${index}`;
}

export function validateSplitLegs(parentAmount: number, legs: SplitLegInput[]): string | null {
  if (legs.length < 2) return "Add at least two split legs.";
  const parentSign = Math.sign(parentAmount) || -1;
  let sum = 0;
  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i]!;
    const title = String(leg.title || "").trim();
    const amount = Number(leg.amount);
    if (!title) return `Leg ${i + 1}: enter a title.`;
    if (!Number.isFinite(amount) || amount === 0) {
      return `Leg ${i + 1}: enter a non-zero amount.`;
    }
    if (Math.sign(amount) !== parentSign) {
      return `Leg ${i + 1}: amount must match the parent sign.`;
    }
    sum += amount;
  }
  if (Math.abs(sum - parentAmount) > SPLIT_AMOUNT_TOLERANCE) {
    return `Split amounts must sum to ${parentAmount.toFixed(2)} (currently ${sum.toFixed(2)}).`;
  }
  return null;
}

function replaceTags(txId: number, tagIds: number[]) {
  const db = getDb();
  db.prepare(`DELETE FROM ${LT.transaction_tags} WHERE transaction_id = ?`).run(txId);
  const insert = db.prepare(
    `INSERT OR IGNORE INTO ${LT.transaction_tags} (transaction_id, tag_id) VALUES (?, ?)`,
  );
  for (const tagId of [...new Set(tagIds.filter((n) => Number.isInteger(n)))]) {
    insert.run(txId, tagId);
  }
}

function loadTx(id: number): Tx | undefined {
  return getDb().prepare(`SELECT * FROM ${LT.transactions} WHERE id = ?`).get(id) as
    | Tx
    | undefined;
}

export function listChildren(parentId: number): Tx[] {
  return getDb()
    .prepare(
      `SELECT t.*, c.name AS category_name, c.icon AS category_icon
       FROM ${LT.transactions} t
       LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.parent_id = ? AND t.deleted_at IS NULL
       ORDER BY t.split_index ASC, t.id ASC`,
    )
    .all(parentId) as Tx[];
}

export function countChildren(parentId: number): number {
  const row = getDb()
    .prepare(
      `SELECT COUNT(*) AS n FROM ${LT.transactions} WHERE parent_id = ? AND deleted_at IS NULL`,
    )
    .get(parentId) as { n: number };
  return Number(row?.n || 0);
}

export function isSplitParent(id: number): boolean {
  return countChildren(id) > 0;
}

export function isSplitChild(tx: Pick<Tx, "parent_id">): boolean {
  return tx.parent_id != null && Number(tx.parent_id) > 0;
}

/** Sync child date/account/timestamps from the parent shell after bank updates. */
export function syncChildrenFromParent(parentId: number) {
  const parent = loadTx(parentId);
  if (!parent) return;
  getDb()
    .prepare(
      `UPDATE ${LT.transactions}
       SET date = ?, account = ?, pending = ?, posted_at = ?, transacted_at = ?
       WHERE parent_id = ?`,
    )
    .run(
      parent.date,
      parent.account,
      parent.pending ?? 0,
      parent.posted_at,
      parent.transacted_at,
      parentId,
    );
}

/**
 * Create or replace split legs under a parent shell.
 * Clears parent category/tags; children carry Finn fields.
 */
export function applySplit(parentId: number, legs: SplitLegInput[]): { parent: Tx; children: Tx[] } {
  const parent = loadTx(parentId);
  if (!parent) throw new Error("Transaction not found.");
  if (isSplitChild(parent)) throw new Error("Cannot split a split leg. Edit the parent instead.");

  const normalized = legs.map((leg) => {
    const rawCat = leg.category_id;
    const category_id =
      rawCat == null || rawCat === ("" as unknown) || !Number.isFinite(Number(rawCat))
        ? null
        : Number(rawCat);
    return {
      title: String(leg.title || "").trim(),
      amount: Number(leg.amount),
      category_id,
      notes: String(leg.notes || "").trim(),
      tag_ids: Array.isArray(leg.tag_ids)
        ? leg.tag_ids.map(Number).filter((n) => Number.isInteger(n))
        : [],
    };
  });

  const err = validateSplitLegs(parent.amount, normalized);
  if (err) throw new Error(err);

  withTransaction(() => {
    const db = getDb();
    db.prepare(`DELETE FROM ${LT.transactions} WHERE parent_id = ?`).run(parentId);
    db.prepare(`UPDATE ${LT.transactions} SET category_id = NULL WHERE id = ?`).run(parentId);
    db.prepare(`DELETE FROM ${LT.transaction_tags} WHERE transaction_id = ?`).run(parentId);

    const insert = db.prepare(
      `INSERT INTO ${LT.transactions} (
         date, title, original_title, amount, category_id, account, notes,
         external_id, created_at, posted_at, transacted_at, pending, parent_id, split_index
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    const now = Date.now();
    for (let i = 0; i < normalized.length; i++) {
      const leg = normalized[i]!;
      const index = i + 1;
      const externalId = childExternalId(parent, index);
      const r = insert.run(
        parent.date,
        leg.title,
        leg.title,
        leg.amount,
        leg.category_id,
        parent.account,
        leg.notes,
        externalId,
        now,
        parent.posted_at,
        parent.transacted_at,
        parent.pending ?? 0,
        parentId,
        index,
      );
      const childId = Number(r.lastInsertRowid);
      if (leg.tag_ids.length) replaceTags(childId, leg.tag_ids);
    }
  });

  const refreshed = loadTx(parentId)!;
  const children = listChildren(parentId);
  return {
    parent: { ...refreshed, split_count: children.length, children },
    children,
  };
}

/** Remove children; parent shell remains (uncategorized). */
export function unsplit(parentId: number): Tx {
  const parent = loadTx(parentId);
  if (!parent) throw new Error("Transaction not found.");
  if (isSplitChild(parent)) {
    throw new Error("Cannot unsplit a leg. Unsplit from the parent transaction.");
  }
  if (!isSplitParent(parentId)) throw new Error("This transaction is not split.");

  withTransaction(() => {
    getDb().prepare(`DELETE FROM ${LT.transactions} WHERE parent_id = ?`).run(parentId);
  });

  return loadTx(parentId)!;
}

/** Attach children[] + split_count onto top-level rows. */
export function attachSplitChildren<T extends Tx>(rows: T[]): T[] {
  const db = getDb();
  const parentIds = rows.filter((r) => r.parent_id == null).map((r) => r.id);
  const orphanParentIds = [
    ...new Set(
      rows
        .filter((r) => r.parent_id != null)
        .map((r) => Number(r.parent_id))
        .filter((id) => Number.isInteger(id) && id > 0),
    ),
  ];

  const byParent = new Map<number, Tx[]>();
  if (parentIds.length) {
    const placeholders = parentIds.map(() => "?").join(",");
    const childRows = db
      .prepare(
        `SELECT t.*, c.name AS category_name, c.icon AS category_icon
         FROM ${LT.transactions} t
         LEFT JOIN categories c ON c.id = t.category_id
         WHERE t.parent_id IN (${placeholders})
           AND t.deleted_at IS NULL
         ORDER BY t.parent_id ASC, t.split_index ASC, t.id ASC`,
      )
      .all(...parentIds) as Tx[];

    for (const ch of childRows) {
      const pid = Number(ch.parent_id);
      const list = byParent.get(pid) || [];
      list.push(ch);
      byParent.set(pid, list);
    }
  }

  const parentTitleById = new Map<number, string>();
  if (orphanParentIds.length) {
    const placeholders = orphanParentIds.map(() => "?").join(",");
    const parents = db
      .prepare(
        `SELECT id, title FROM ${LT.transactions}
         WHERE id IN (${placeholders}) AND deleted_at IS NULL`,
      )
      .all(...orphanParentIds) as { id: number; title: string }[];
    for (const p of parents) parentTitleById.set(p.id, p.title);
  }

  return rows.map((r) => {
    if (r.parent_id != null) {
      const title = parentTitleById.get(Number(r.parent_id)) || null;
      return { ...r, split_count: 0, children: [], split_parent_title: title };
    }
    const children = byParent.get(r.id) || [];
    return { ...r, split_count: children.length, children };
  });
}

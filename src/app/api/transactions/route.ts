import { NextRequest, NextResponse } from "next/server";
import { rememberUserCategoryPick } from "@/lib/category-suggestion-cache";
import { assertLedgerWritable, getDb, withTransaction, type Tx } from "@/lib/db";
import {
  annotateTransactionsWithRecurring,
  loadActiveRecurringRules,
} from "@/lib/recurrings";
import {
  annotateTransactionsWithPossibleDuplicate,
  loadDuplicateHintSets,
} from "@/lib/tx-dedupe";
import {
  attachSplitChildren,
  isSplitChild,
  isSplitParent,
  SPLIT_AMOUNT_TOLERANCE,
  syncChildrenFromParent,
} from "@/lib/tx-splits";
import {
  attachTags,
  buildOrderBy,
  buildTxWhere,
  parseTxListParams,
} from "@/lib/tx-query";

export const runtime = "nodejs";

function loadTagsForTxIds(ids: number[]) {
  if (!ids.length) return [] as { transaction_id: number; id: number; name: string; color: string }[];
  const db = getDb();
  const placeholders = ids.map(() => "?").join(",");
  return db
    .prepare(
      `SELECT tt.transaction_id, tg.id, tg.name, tg.color
       FROM ledger.transaction_tags tt
       JOIN tags tg ON tg.id = tt.tag_id
       WHERE tt.transaction_id IN (${placeholders})
       ORDER BY lower(tg.name)`,
    )
    .all(...ids) as { transaction_id: number; id: number; name: string; color: string }[];
}

function replaceTags(txId: number, tagIds: number[]) {
  const db = getDb();
  db.prepare("DELETE FROM ledger.transaction_tags WHERE transaction_id = ?").run(txId);
  const insert = db.prepare(
    "INSERT OR IGNORE INTO ledger.transaction_tags (transaction_id, tag_id) VALUES (?, ?)",
  );
  const unique = [...new Set(tagIds.filter((n) => Number.isInteger(n)))];
  for (const tagId of unique) insert.run(txId, tagId);
}

function addTags(txId: number, tagIds: number[]) {
  const db = getDb();
  const insert = db.prepare(
    "INSERT OR IGNORE INTO ledger.transaction_tags (transaction_id, tag_id) VALUES (?, ?)",
  );
  for (const tagId of [...new Set(tagIds.filter((n) => Number.isInteger(n)))]) {
    insert.run(txId, tagId);
  }
}

function removeTags(txId: number, tagIds: number[]) {
  const db = getDb();
  const del = db.prepare(
    "DELETE FROM ledger.transaction_tags WHERE transaction_id = ? AND tag_id = ?",
  );
  for (const tagId of [...new Set(tagIds.filter((n) => Number.isInteger(n)))]) {
    del.run(txId, tagId);
  }
}

function annotateTxTree(rows: Tx[]) {
  if (!rows.length) return [];
  const withSplits = attachSplitChildren(rows);
  const allIds = [
    ...withSplits.map((r) => r.id),
    ...withSplits.flatMap((r) => (r.children || []).map((c) => c.id)),
  ];
  const tagRows = loadTagsForTxIds(allIds);
  const rules = loadActiveRecurringRules();
  const dupHints = loadDuplicateHintSets();
  const withTags = attachTags(withSplits, tagRows).map((r) => ({
    ...r,
    children: r.children?.length
      ? attachTags(r.children, tagRows)
      : r.children || [],
  }));
  const withRecurring = annotateTransactionsWithRecurring(withTags, rules).map((r) => ({
    ...r,
    children: r.children?.length
      ? annotateTransactionsWithRecurring(r.children, rules)
      : r.children || [],
  }));
  return annotateTransactionsWithPossibleDuplicate(withRecurring, dupHints).map((r) => ({
    ...r,
    children: r.children?.length
      ? annotateTransactionsWithPossibleDuplicate(r.children, dupHints)
      : r.children || [],
  }));
}

function loadTxById(id: number): Tx | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT t.*, c.name AS category_name, c.icon AS category_icon
       FROM ledger.transactions t
       LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.id = ? AND t.deleted_at IS NULL`,
    )
    .get(id) as Tx | undefined;
  return row || null;
}

export async function GET(req: NextRequest) {
  const { maybePurgeExpiredTrash } = await import("@/lib/tx-trash");
  maybePurgeExpiredTrash();

  const singleId = Number(req.nextUrl.searchParams.get("id"));
  if (Number.isInteger(singleId) && singleId > 0) {
    const row = loadTxById(singleId);
    if (!row) return NextResponse.json({ error: "Not found." }, { status: 404 });

    let parent: Tx | null = null;
    if (isSplitChild(row)) {
      const parentRow = loadTxById(Number(row.parent_id));
      if (parentRow) {
        const [annotatedParent] = annotateTxTree([parentRow]);
        parent = annotatedParent || null;
        const child =
          (parent?.children || []).find((c) => c.id === singleId) ||
          annotateTxTree([row])[0] ||
          row;
        return NextResponse.json({ transaction: child, parent });
      }
    }

    const [transaction] = annotateTxTree([row]);
    return NextResponse.json({ transaction: transaction || row, parent: null });
  }

  const query = parseTxListParams(req.nextUrl.searchParams);
  const { sql: whereSql, params } = buildTxWhere(query);
  const orderBy = buildOrderBy(query.sort, query.dir);
  const db = getDb();

  const fromJoin = `FROM ledger.transactions t
       LEFT JOIN categories c ON c.id = t.category_id
       WHERE ${whereSql}`;

  const totalRow = db.prepare(`SELECT COUNT(*) AS n ${fromJoin}`).get(...params) as {
    n: number;
  };
  const total = Number(totalRow?.n || 0);

  const limit = query.limit ?? 200;
  const offset = query.offset ?? 0;
  const listSql = `SELECT t.*, c.name AS category_name, c.icon AS category_icon
       ${fromJoin}
       ORDER BY ${orderBy}
       LIMIT ? OFFSET ?`;
  const listParams = [...params, limit, offset];

  const rows = db.prepare(listSql).all(...listParams) as Tx[];
  const withDupHint = annotateTxTree(rows);

  return NextResponse.json({
    transactions: withDupHint,
    total,
    limit,
    offset,
  });
}

export async function POST(req: NextRequest) {
  try {
    assertLedgerWritable();
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 403 },
    );
  }
  const body = await req.json();
  const date = String(body.date || "").slice(0, 10);
  const title = String(body.title ?? "").trim();
  const amount = Number(body.amount);
  const category_id = body.category_id == null || body.category_id === "" ? null : Number(body.category_id);
  const account = String(body.account || "").trim();
  const notes = String(body.notes || "").trim();
  const tag_ids = Array.isArray(body.tag_ids)
    ? (body.tag_ids as unknown[]).map(Number).filter((n) => Number.isInteger(n))
    : undefined;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ error: "Pick a date." }, { status: 400 });
  }
  if (!title) return NextResponse.json({ error: "Enter a title." }, { status: 400 });
  if (!Number.isFinite(amount) || amount === 0) {
    return NextResponse.json({ error: "Enter a non-zero amount (negative = money out)." }, { status: 400 });
  }

  const id = withTransaction(() => {
    const r = getDb()
      .prepare(
        `INSERT INTO ledger.transactions (date, title, original_title, amount, category_id, account, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(date, title, title, amount, category_id, account, notes, Date.now());
    const txId = Number(r.lastInsertRowid);
    if (tag_ids) replaceTags(txId, tag_ids);
    if (category_id != null) rememberUserCategoryPick(title, category_id);
    return txId;
  });

  return NextResponse.json({ id });
}

export async function PATCH(req: NextRequest) {
  try {
    assertLedgerWritable();
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 403 },
    );
  }
  const body = await req.json();
  const ids = Array.isArray(body.ids)
    ? (body.ids as unknown[]).map(Number).filter((n) => Number.isInteger(n))
    : Number.isInteger(Number(body.id))
      ? [Number(body.id)]
      : [];
  if (!ids.length) return NextResponse.json({ error: "Missing id." }, { status: 400 });

  const db = getDb();
  const getOne = db.prepare("SELECT * FROM ledger.transactions WHERE id = ?");
  const update = db.prepare(
    `UPDATE ledger.transactions SET date = ?, title = ?, amount = ?, category_id = ?, account = ?, notes = ? WHERE id = ?`,
  );
  const freezeOriginal = db.prepare(
    `UPDATE ledger.transactions SET original_title = ? WHERE id = ? AND trim(COALESCE(original_title, '')) = ''`,
  );
  const resetTitle = db.prepare(`UPDATE ledger.transactions SET title = ? WHERE id = ?`);

  // Restore display title from the frozen bank/import payee.
  if (body.resetTitle) {
    if (ids.length !== 1) {
      return NextResponse.json({ error: "Reset title one transaction at a time." }, { status: 400 });
    }
    const cur = getOne.get(ids[0]) as Tx | undefined;
    if (!cur) return NextResponse.json({ error: "Not found." }, { status: 404 });
    const original = (cur.original_title || "").trim();
    if (!original) {
      return NextResponse.json({ error: "No original title saved for this transaction." }, { status: 400 });
    }
    if (original !== cur.title) resetTitle.run(original, cur.id);
    return NextResponse.json({ ok: true, title: original });
  }

  const tag_ids = Array.isArray(body.tag_ids)
    ? (body.tag_ids as unknown[]).map(Number).filter((n) => Number.isInteger(n))
    : undefined;
  const add_tag_ids = Array.isArray(body.add_tag_ids)
    ? (body.add_tag_ids as unknown[]).map(Number).filter((n) => Number.isInteger(n) && n > 0)
    : undefined;
  const remove_tag_ids = Array.isArray(body.remove_tag_ids)
    ? (body.remove_tag_ids as unknown[]).map(Number).filter((n) => Number.isInteger(n) && n > 0)
    : undefined;

  try {
    const updated = withTransaction(() => {
      let n = 0;
      for (const id of ids) {
        const cur = getOne.get(id) as Tx | undefined;
        if (!cur) continue;
        const splitParent = isSplitParent(id);
        const splitChild = isSplitChild(cur);

        const nextCategoryId =
          body.category_id !== undefined
            ? body.category_id === "" || body.category_id == null
              ? null
              : Number(body.category_id)
            : cur.category_id;
        const nextAmount = body.amount !== undefined ? Number(body.amount) : cur.amount;
        const nextDate =
          body.date !== undefined ? String(body.date).slice(0, 10) : cur.date;
        const nextAccount =
          body.account !== undefined ? String(body.account).trim() : cur.account;

        // Locked fields: only reject when the client tries to change them.
        // Detail saves often resend the full row; unchanged values must succeed.
        if (splitParent && body.category_id !== undefined && nextCategoryId != null) {
          throw new Error("Split parents have no category; edit the legs instead.");
        }
        if (
          splitParent &&
          body.amount !== undefined &&
          Math.abs(Number(nextAmount) - Number(cur.amount)) > SPLIT_AMOUNT_TOLERANCE
        ) {
          throw new Error("Split parent amount comes from the bank row; edit the legs instead.");
        }
        if (
          splitChild &&
          body.amount !== undefined &&
          Math.abs(Number(nextAmount) - Number(cur.amount)) > SPLIT_AMOUNT_TOLERANCE
        ) {
          throw new Error("Change split amounts via Edit split on the parent.");
        }
        if (splitChild && body.date !== undefined && nextDate !== cur.date) {
          throw new Error("Split leg dates follow the parent.");
        }
        if (splitChild && body.account !== undefined && nextAccount !== String(cur.account || "").trim()) {
          throw new Error("Split leg accounts follow the parent.");
        }

        const date = splitChild ? cur.date : nextDate;
        const title = body.title !== undefined ? String(body.title).trim() : cur.title;
        const amount = splitChild || splitParent ? cur.amount : nextAmount;
        const category_id = splitParent ? null : nextCategoryId;
        const account = splitChild ? cur.account : nextAccount;
        const notes = body.notes !== undefined ? String(body.notes).trim() : cur.notes;
        // Freeze current title once if we never captured an original (older/manual rows).
        if (body.title !== undefined && title !== cur.title) {
          freezeOriginal.run(cur.title, id);
        }
        update.run(date, title, amount, category_id, account, notes, id);
        if (tag_ids !== undefined) replaceTags(id, tag_ids);
        if (add_tag_ids?.length) addTags(id, add_tag_ids);
        if (remove_tag_ids?.length) removeTags(id, remove_tag_ids);
        if (body.category_id !== undefined && category_id !== cur.category_id) {
          rememberUserCategoryPick(title, category_id);
        }
        if (
          splitParent &&
          (body.date !== undefined || body.account !== undefined)
        ) {
          syncChildrenFromParent(id);
        }
        n += 1;
      }
      return n;
    });

    if (!updated) return NextResponse.json({ error: "Not found." }, { status: 404 });
    return NextResponse.json({ ok: true, updated });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 400 },
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    assertLedgerWritable();
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 403 },
    );
  }
  try {
    const single = Number(req.nextUrl.searchParams.get("id"));
    const multi = (req.nextUrl.searchParams.get("ids") || "")
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0);
    const ids =
      multi.length > 0
        ? multi
        : Number.isInteger(single) && single > 0
          ? [single]
          : [];
    if (!ids.length) return NextResponse.json({ error: "Missing id." }, { status: 400 });

    const db = getDb();
    const getOne = db.prepare(
      "SELECT * FROM ledger.transactions WHERE id = ? AND deleted_at IS NULL",
    );
    for (const id of ids) {
      const cur = getOne.get(id) as Tx | undefined;
      if (cur && isSplitChild(cur)) {
        return NextResponse.json(
          { error: "Cannot delete a split leg. Edit or unsplit the parent transaction." },
          { status: 400 },
        );
      }
    }
    const { softDeleteTransactions, maybePurgeExpiredTrash } = await import("@/lib/tx-trash");
    maybePurgeExpiredTrash();
    const deleted = softDeleteTransactions(ids);
    return NextResponse.json({ ok: true, deleted, soft: true });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 400 },
    );
  }
}

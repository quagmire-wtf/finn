import type { Tag } from "@/lib/db";
import {
  duplicateStatusWhere,
  type DuplicateFilterStatus,
} from "@/lib/tx-dedupe";
import { LEAF_TX_SQL, TOP_LEVEL_TX_SQL } from "@/lib/tx-splits";

export type TxListSort = "date" | "title" | "amount" | "category_name" | "account";
export type TxListDir = "ASC" | "DESC";

export type TxListFilters = {
  q?: string;
  accounts?: string[]; // account names or "__none__" (empty account)
  categoryIds?: string[]; // numeric ids or "__none__"
  dateFrom?: string;
  dateTo?: string;
  types?: string[]; // expense | income | transfer
  directions?: string[]; // credit | debit
  /** with = non-empty notes; without = blank notes */
  notes?: Array<"with" | "without">;
  amountOp?: "gt" | "lt" | "between";
  amountMin?: number;
  amountMax?: number;
  /** yes / no; both selected means no constraint */
  recurring?: Array<"yes" | "no">;
  /** pending = possible not AI-confirmed; confirmed = AI confirmed; none = not flagged */
  duplicateStatuses?: DuplicateFilterStatus[];
  /** plaid | simplefin | copilot */
  sources?: Array<"plaid" | "simplefin" | "copilot">;
  /** hide = omit excluded categories; only = excluded categories alone. Both means no constraint. */
  excludedModes?: Array<"hide" | "only">;
  tagIds?: number[];
  /**
   * top: bank shells + unsplit (default list pagination).
   * leaf: rows that count in budgets (unsplit + children).
   * all: no parent/child restriction.
   */
  splitScope?: "top" | "leaf" | "all";
};

export { LEAF_TX_SQL, TOP_LEVEL_TX_SQL };

export type TxListQuery = TxListFilters & {
  sort: TxListSort;
  dir: TxListDir;
  limit?: number;
  offset?: number;
};

const TYPE_EXPR = `CASE
  WHEN c.kind IN ('income', 'expense', 'transfer') THEN c.kind
  WHEN t.amount > 0 THEN 'income'
  WHEN t.amount < 0 THEN 'expense'
  ELSE 'transfer'
END`;

/**
 * Category / type / tag / search can match split legs. In that case list leaf
 * rows directly so a matching child appears alone, not the parent shell and
 * every sibling.
 */
function usesLeafSplitScope(filters: TxListFilters): boolean {
  if (filters.splitScope === "leaf") return true;
  if (filters.splitScope === "top" || filters.splitScope === "all") return false;
  return !!(
    (filters.q || "").trim() ||
    filters.categoryIds?.length ||
    filters.types?.length ||
    filters.tagIds?.length
  );
}

export function buildTxWhere(filters: TxListFilters): { sql: string; params: unknown[] } {
  const clauses: string[] = ["1=1"];
  const params: unknown[] = [];

  const leaf = usesLeafSplitScope(filters);
  const scope = filters.splitScope || (leaf ? "leaf" : "top");
  if (scope === "top") clauses.push(TOP_LEVEL_TX_SQL);
  else if (scope === "leaf") clauses.push(LEAF_TX_SQL);

  const q = (filters.q || "").trim();
  if (q) {
    const like = `%${q.toLowerCase()}%`;
    // Strip currency noise so "$24.50" / "1,234" still hit amounts.
    const amountLike = `%${q.toLowerCase().replace(/[$,\s]/g, "")}%`;
    if (leaf) {
      // Match the leaf row itself; also hit legs when the parent bank title matches.
      clauses.push(`(
        lower(t.title) LIKE ?
        OR lower(COALESCE(t.original_title, '')) LIKE ?
        OR lower(t.account) LIKE ?
        OR lower(t.notes) LIKE ?
        OR lower(COALESCE(c.name, '')) LIKE ?
        OR printf('%.2f', t.amount) LIKE ?
        OR printf('%.2f', ABS(t.amount)) LIKE ?
        OR CAST(t.amount AS TEXT) LIKE ?
        OR EXISTS (
          SELECT 1 FROM ledger.transaction_tags ttq
          JOIN tags tgq ON tgq.id = ttq.tag_id
          WHERE ttq.transaction_id = t.id AND lower(tgq.name) LIKE ?
        )
        OR EXISTS (
          SELECT 1 FROM ledger.transactions p
          WHERE p.id = t.parent_id
            AND p.deleted_at IS NULL
            AND (
              lower(p.title) LIKE ?
              OR lower(COALESCE(p.original_title, '')) LIKE ?
            )
        )
      )`);
      params.push(
        like,
        like,
        like,
        like,
        like,
        amountLike,
        amountLike,
        amountLike,
        like,
        like,
        like,
      );
    } else {
      clauses.push(`(
        lower(t.title) LIKE ?
        OR lower(COALESCE(t.original_title, '')) LIKE ?
        OR lower(t.account) LIKE ?
        OR lower(t.notes) LIKE ?
        OR lower(COALESCE(c.name, '')) LIKE ?
        OR printf('%.2f', t.amount) LIKE ?
        OR printf('%.2f', ABS(t.amount)) LIKE ?
        OR CAST(t.amount AS TEXT) LIKE ?
        OR EXISTS (
          SELECT 1 FROM ledger.transaction_tags ttq
          JOIN tags tgq ON tgq.id = ttq.tag_id
          WHERE ttq.transaction_id = t.id AND lower(tgq.name) LIKE ?
        )
        OR EXISTS (
          SELECT 1 FROM ledger.transactions ch
          LEFT JOIN categories cc ON cc.id = ch.category_id
          WHERE ch.parent_id = t.id
            AND ch.deleted_at IS NULL
            AND (
              lower(ch.title) LIKE ?
              OR lower(ch.notes) LIKE ?
              OR lower(COALESCE(cc.name, '')) LIKE ?
            )
        )
      )`);
      params.push(
        like,
        like,
        like,
        like,
        like,
        amountLike,
        amountLike,
        amountLike,
        like,
        like,
        like,
        like,
      );
    }
  }

  if (filters.accounts?.length) {
    const hasNone = filters.accounts.includes("__none__");
    const names = filters.accounts.filter((a) => a !== "__none__");
    const parts: string[] = [];
    if (names.length) {
      parts.push(`t.account IN (${names.map(() => "?").join(",")})`);
      params.push(...names);
    }
    if (hasNone) parts.push(`trim(t.account) = ''`);
    if (parts.length) clauses.push(`(${parts.join(" OR ")})`);
  }

  if (filters.categoryIds?.length) {
    const hasNone = filters.categoryIds.includes("__none__");
    const ids = filters.categoryIds
      .filter((v) => v !== "__none__")
      .map(Number)
      .filter((n) => Number.isInteger(n));
    const parts: string[] = [];
    if (leaf) {
      // Direct leaf match: matching legs only, never the whole split family.
      if (ids.length) {
        parts.push(`t.category_id IN (${ids.map(() => "?").join(",")})`);
        params.push(...ids);
      }
      if (hasNone) parts.push(`t.category_id IS NULL`);
    } else {
      // Top-level browse: unsplit parent category OR any child leg category.
      if (ids.length) {
        const inList = ids.map(() => "?").join(",");
        parts.push(
          `(
            (t.category_id IN (${inList}) AND ${LEAF_TX_SQL})
            OR EXISTS (
              SELECT 1 FROM ledger.transactions ch
              WHERE ch.parent_id = t.id
                AND ch.deleted_at IS NULL
                AND ch.category_id IN (${inList})
            )
          )`,
        );
        params.push(...ids, ...ids);
      }
      if (hasNone) {
        parts.push(
          `(
            (t.category_id IS NULL AND ${LEAF_TX_SQL})
            OR EXISTS (
              SELECT 1 FROM ledger.transactions ch
              WHERE ch.parent_id = t.id
                AND ch.deleted_at IS NULL
                AND ch.category_id IS NULL
            )
          )`,
        );
      }
    }
    if (parts.length) clauses.push(`(${parts.join(" OR ")})`);
  }

  if (filters.dateFrom) {
    clauses.push("t.date >= ?");
    params.push(filters.dateFrom);
  }
  if (filters.dateTo) {
    clauses.push("t.date <= ?");
    params.push(filters.dateTo);
  }

  if (filters.types?.length) {
    const typeIn = filters.types.map(() => "?").join(",");
    if (leaf) {
      clauses.push(`(${TYPE_EXPR}) IN (${typeIn})`);
      params.push(...filters.types);
    } else {
      // Unsplit row type, or any child leg type under a split parent.
      clauses.push(
        `(
          ((${TYPE_EXPR}) IN (${typeIn}) AND ${LEAF_TX_SQL})
          OR EXISTS (
            SELECT 1 FROM ledger.transactions ch
            LEFT JOIN categories c2 ON c2.id = ch.category_id
            WHERE ch.parent_id = t.id
              AND ch.deleted_at IS NULL
              AND (
                CASE
                  WHEN c2.kind IN ('income', 'expense', 'transfer') THEN c2.kind
                  WHEN ch.amount > 0 THEN 'income'
                  WHEN ch.amount < 0 THEN 'expense'
                  ELSE 'transfer'
                END
              ) IN (${typeIn})
          )
        )`,
      );
      params.push(...filters.types, ...filters.types);
    }
  }

  if (filters.directions?.length) {
    const parts: string[] = [];
    if (filters.directions.includes("credit")) parts.push("t.amount > 0");
    if (filters.directions.includes("debit")) parts.push("t.amount < 0");
    if (parts.length) clauses.push(`(${parts.join(" OR ")})`);
  }

  if (filters.notes?.length) {
    const parts: string[] = [];
    if (filters.notes.includes("with")) {
      parts.push("trim(COALESCE(t.notes, '')) != ''");
    }
    if (filters.notes.includes("without")) {
      parts.push("trim(COALESCE(t.notes, '')) = ''");
    }
    if (parts.length) clauses.push(`(${parts.join(" OR ")})`);
  }

  if (filters.amountOp && Number.isFinite(filters.amountMin)) {
    const abs = "ABS(t.amount)";
    if (filters.amountOp === "lt") {
      clauses.push(`${abs} < ?`);
      params.push(filters.amountMin);
    } else if (filters.amountOp === "between" && Number.isFinite(filters.amountMax)) {
      clauses.push(`${abs} >= ? AND ${abs} <= ?`);
      params.push(filters.amountMin, filters.amountMax);
    } else {
      clauses.push(`${abs} > ?`);
      params.push(filters.amountMin);
    }
  }

  if (filters.recurring?.length) {
    const wantYes = filters.recurring.includes("yes");
    const wantNo = filters.recurring.includes("no");
    const recurringExistsSql = `EXISTS (
      SELECT 1 FROM recurrings r
      WHERE COALESCE(r.archived, 0) = 0
        AND trim(r.name) != ''
        AND lower(t.title) LIKE '%' || lower(trim(r.name)) || '%'
    )`;
    if (wantYes && !wantNo) clauses.push(recurringExistsSql);
    else if (wantNo && !wantYes) clauses.push(`NOT ${recurringExistsSql}`);
  }

  if (filters.tagIds?.length) {
    const tagIn = filters.tagIds.map(() => "?").join(",");
    if (leaf) {
      clauses.push(`EXISTS (
        SELECT 1 FROM ledger.transaction_tags ttf
        WHERE ttf.transaction_id = t.id
          AND ttf.tag_id IN (${tagIn})
      )`);
      params.push(...filters.tagIds);
    } else {
      clauses.push(`(
        EXISTS (
          SELECT 1 FROM ledger.transaction_tags ttf
          WHERE ttf.transaction_id = t.id
            AND ttf.tag_id IN (${tagIn})
        )
        OR EXISTS (
          SELECT 1 FROM ledger.transactions ch
          JOIN ledger.transaction_tags ttc ON ttc.transaction_id = ch.id
          WHERE ch.parent_id = t.id
            AND ch.deleted_at IS NULL
            AND ttc.tag_id IN (${tagIn})
        )
      )`);
      params.push(...filters.tagIds, ...filters.tagIds);
    }
  }

  if (filters.duplicateStatuses?.length) {
    const dup = duplicateStatusWhere(filters.duplicateStatuses);
    if (dup) {
      clauses.push(dup.sql);
      params.push(...dup.params);
    }
  }

  if (filters.excludedModes?.length) {
    const hide = filters.excludedModes.includes("hide");
    const only = filters.excludedModes.includes("only");
    if (hide && !only) clauses.push("COALESCE(c.excluded, 0) = 0");
    else if (only && !hide) clauses.push("COALESCE(c.excluded, 0) = 1");
  }

  if (filters.sources?.length) {
    const prefixes: Record<"plaid" | "simplefin" | "copilot", string> = {
      simplefin: "sf:%",
      plaid: "plaid:%",
      copilot: "copilot:%",
    };
    const parts: string[] = [];
    for (const source of filters.sources) {
      const prefix = prefixes[source];
      if (!prefix) continue;
      parts.push("t.external_id LIKE ?");
      params.push(prefix);
    }
    if (parts.length) clauses.push(`(${parts.join(" OR ")})`);
  }

  return { sql: clauses.join(" AND "), params };
}

export function orderExpr(sort: TxListSort): string {
  if (sort === "category_name") return "c.name";
  if (sort === "title") return "t.title";
  if (sort === "amount") return "ABS(t.amount)";
  if (sort === "account") return "t.account";
  return "t.date";
}

/** Pending first, then requested order. */
export function buildOrderBy(sort: TxListSort, dir: TxListDir): string {
  return `COALESCE(t.pending, 0) DESC, ${orderExpr(sort)} ${dir}, t.id DESC`;
}

export function attachTags<T extends { id: number }>(
  rows: T[],
  tagRows: { transaction_id: number; id: number; name: string; color: string }[],
): (T & { tags: Tag[] })[] {
  const byTx = new Map<number, Tag[]>();
  for (const row of tagRows) {
    const list = byTx.get(row.transaction_id) || [];
    list.push({ id: row.id, name: row.name, color: row.color });
    byTx.set(row.transaction_id, list);
  }
  return rows.map((r) => ({
    ...r,
    tags: byTx.get(r.id) || [],
  }));
}

export function parseTxListParams(sp: URLSearchParams): TxListQuery {
  const sortRaw = sp.get("sort") || "date";
  const allowed = new Set(["date", "title", "amount", "category_name", "account"]);
  const sort = (allowed.has(sortRaw) ? sortRaw : "date") as TxListSort;
  const dir: TxListDir = sp.get("dir") === "asc" ? "ASC" : "DESC";

  const limitRaw = sp.get("limit");
  const offsetRaw = sp.get("offset");
  // Always bound list queries; omitting limit used to load the entire ledger.
  const limit =
    limitRaw != null && limitRaw !== ""
      ? Math.min(500, Math.max(1, Number(limitRaw) || 100))
      : 200;
  const offset =
    offsetRaw != null && offsetRaw !== ""
      ? Math.max(0, Number(offsetRaw) || 0)
      : 0;

  const split = (key: string) =>
    (sp.get(key) || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

  const amountMin = sp.get("amount_min");
  const amountMax = sp.get("amount_max");
  const amountOpRaw = sp.get("amount_op");
  const amountOp =
    amountOpRaw === "lt" || amountOpRaw === "between" || amountOpRaw === "gt"
      ? amountOpRaw
      : undefined;

  const recurring = split("recurring").filter(
    (s): s is "yes" | "no" => s === "yes" || s === "no",
  );

  const notes = split("notes").filter(
    (s): s is "with" | "without" => s === "with" || s === "without",
  );

  const duplicateStatuses = split("duplicate").filter(
    (s): s is DuplicateFilterStatus =>
      s === "pending" || s === "confirmed" || s === "none",
  );

  const sources = split("source").filter(
    (s): s is "plaid" | "simplefin" | "copilot" =>
      s === "plaid" || s === "simplefin" || s === "copilot",
  );

  const excludedModes = split("excluded").filter(
    (s): s is "hide" | "only" => s === "hide" || s === "only",
  );

  const tagIds = split("tag_id")
    .map(Number)
    .filter((n) => Number.isInteger(n));

  return {
    sort,
    dir,
    limit,
    offset: limit != null ? offset ?? 0 : undefined,
    q: sp.get("q") || undefined,
    accounts: split("account"),
    categoryIds: split("category_id"),
    dateFrom: sp.get("date_from") || undefined,
    dateTo: sp.get("date_to") || undefined,
    types: split("type"),
    directions: split("direction"),
    notes: notes.length ? notes : undefined,
    amountOp,
    amountMin: amountMin != null && amountMin !== "" ? Number(amountMin) : undefined,
    amountMax: amountMax != null && amountMax !== "" ? Number(amountMax) : undefined,
    recurring: recurring.length ? recurring : undefined,
    duplicateStatuses: duplicateStatuses.length ? duplicateStatuses : undefined,
    sources: sources.length ? sources : undefined,
    excludedModes: excludedModes.length ? excludedModes : undefined,
    tagIds: tagIds.length ? tagIds : undefined,
  };
}

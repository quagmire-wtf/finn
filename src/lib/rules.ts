import { getDb, type Rule, type RuleKind, type Tag } from "./db";
import {
  accountMatchesAny,
  coerceMatchField,
  titleMatchesAny,
} from "./rule-match";

export type RuleWithMeta = Rule & {
  category_name: string | null;
  category_icon: string | null;
  category_kind: string | null;
  tags: Tag[];
};

export type RuleInput = {
  name: string;
  enabled?: boolean;
  title_contains?: string;
  amount_min?: number | null;
  amount_max?: number | null;
  account?: string;
  category_id?: number | null;
  set_kind?: RuleKind | null;
  set_title?: string;
  tag_ids?: number[];
};

type TxMatch = {
  id: number;
  title: string;
  amount: number;
  account: string;
  category_id: number | null;
};

const KIND_DEFAULT_NAME: Record<RuleKind, string> = {
  expense: "Other",
  income: "Income",
  transfer: "Transfer",
};

function parseKind(v: unknown): RuleKind | null {
  if (v === "expense" || v === "income" || v === "transfer") return v;
  return null;
}

function loadRuleTags(ruleIds: number[]): Map<number, Tag[]> {
  const map = new Map<number, Tag[]>();
  if (!ruleIds.length) return map;
  const db = getDb();
  const placeholders = ruleIds.map(() => "?").join(",");
  const rows = db
    .prepare(
      `SELECT rt.rule_id AS rule_id, t.id, t.name, t.color
       FROM rule_tags rt
       JOIN tags t ON t.id = rt.tag_id
       WHERE rt.rule_id IN (${placeholders})
       ORDER BY t.name`,
    )
    .all(...ruleIds) as (Tag & { rule_id: number })[];
  for (const row of rows) {
    const list = map.get(row.rule_id) || [];
    list.push({ id: row.id, name: row.name, color: row.color });
    map.set(row.rule_id, list);
  }
  return map;
}

export function listRules(): { rules: RuleWithMeta[] } {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT r.*,
              c.name AS category_name,
              c.icon AS category_icon,
              c.kind AS category_kind
       FROM rules r
       LEFT JOIN categories c ON c.id = r.category_id
       ORDER BY r.sort ASC, r.id ASC`,
    )
    .all() as (Rule & {
    category_name: string | null;
    category_icon: string | null;
    category_kind: string | null;
  })[];

  const tagsByRule = loadRuleTags(rows.map((r) => r.id));
  return {
    rules: rows.map((r) => ({
      ...r,
      set_kind: parseKind(r.set_kind),
      tags: tagsByRule.get(r.id) || [],
    })),
  };
}

export function getRule(id: number): RuleWithMeta | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT r.*,
              c.name AS category_name,
              c.icon AS category_icon,
              c.kind AS category_kind
       FROM rules r
       LEFT JOIN categories c ON c.id = r.category_id
       WHERE r.id = ?`,
    )
    .get(id) as
    | (Rule & {
        category_name: string | null;
        category_icon: string | null;
        category_kind: string | null;
      })
    | undefined;
  if (!row) return null;
  const tags = loadRuleTags([id]).get(id) || [];
  return { ...row, set_kind: parseKind(row.set_kind), tags };
}

function hasMatchFields(input: {
  title_contains: string;
  amount_min: number | null;
  amount_max: number | null;
  account: string;
}) {
  if (input.title_contains.trim()) return true;
  if (input.account.trim()) return true;
  if (input.amount_min != null || input.amount_max != null) return true;
  return false;
}

function hasActionFields(input: {
  category_id: number | null;
  set_kind: RuleKind | null;
  set_title: string;
  tag_ids: number[];
}) {
  if (input.category_id != null) return true;
  if (input.set_kind) return true;
  if (input.set_title.trim()) return true;
  if (input.tag_ids.length) return true;
  return false;
}

function normalizeAmountBounds(
  minRaw: unknown,
  maxRaw: unknown,
): { amount_min: number | null; amount_max: number | null; error?: string } {
  const hasMin = minRaw !== undefined && minRaw !== null && String(minRaw).trim() !== "";
  const hasMax = maxRaw !== undefined && maxRaw !== null && String(maxRaw).trim() !== "";
  if (!hasMin && !hasMax) return { amount_min: null, amount_max: null };

  const amount_min = hasMin ? Number(minRaw) : null;
  const amount_max = hasMax ? Number(maxRaw) : null;
  if (hasMin && !Number.isFinite(amount_min)) {
    return { amount_min: null, amount_max: null, error: "Amount min must be a number." };
  }
  if (hasMax && !Number.isFinite(amount_max)) {
    return { amount_min: null, amount_max: null, error: "Amount max must be a number." };
  }
  if (amount_min != null && amount_max != null && amount_min > amount_max) {
    return { amount_min: null, amount_max: null, error: "Amount min cannot exceed amount max." };
  }
  return { amount_min, amount_max };
}

function normalizeTagIds(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  return [
    ...new Set(
      raw
        .map((n) => Number(n))
        .filter((n) => Number.isInteger(n) && n > 0),
    ),
  ];
}

function replaceRuleTags(ruleId: number, tagIds: number[]) {
  const db = getDb();
  db.prepare("DELETE FROM rule_tags WHERE rule_id = ?").run(ruleId);
  if (!tagIds.length) return;
  const ins = db.prepare("INSERT OR IGNORE INTO rule_tags (rule_id, tag_id) VALUES (?, ?)");
  for (const tagId of tagIds) {
    const exists = db.prepare("SELECT 1 AS n FROM tags WHERE id = ?").get(tagId);
    if (!exists) continue;
    ins.run(ruleId, tagId);
  }
}

export function validateRuleInput(body: Partial<RuleInput> & Record<string, unknown>): {
  ok: true;
  value: {
    name: string;
    enabled: number;
    title_contains: string;
    amount_min: number | null;
    amount_max: number | null;
    account: string;
    category_id: number | null;
    set_kind: RuleKind | null;
    set_title: string;
    tag_ids: number[];
  };
} | { ok: false; error: string } {
  const name = String(body.name || "").trim();
  if (!name) return { ok: false, error: "Name required." };

  const title_contains = coerceMatchField(body.title_contains);
  const account = coerceMatchField(body.account);
  const amounts = normalizeAmountBounds(body.amount_min, body.amount_max);
  if (amounts.error) return { ok: false, error: amounts.error };

  let category_id: number | null = null;
  const rawCategoryId = (body as Record<string, unknown>).category_id;
  if (rawCategoryId !== undefined && rawCategoryId !== null && rawCategoryId !== "") {
    const n = Number(rawCategoryId);
    if (!Number.isInteger(n) || n <= 0) return { ok: false, error: "Invalid category." };
    category_id = n;
  }

  const rawKind = (body as Record<string, unknown>).set_kind;
  const set_kind =
    rawKind === null || rawKind === undefined || rawKind === ""
      ? null
      : parseKind(rawKind);
  if (rawKind != null && rawKind !== "" && !set_kind) {
    return { ok: false, error: "Type must be expense, income, or transfer." };
  }

  const set_title = String(body.set_title ?? "").trim();
  const tag_ids = normalizeTagIds(body.tag_ids);
  const enabled = body.enabled === undefined ? 1 : body.enabled ? 1 : 0;

  if (!hasMatchFields({ title_contains, amount_min: amounts.amount_min, amount_max: amounts.amount_max, account })) {
    return { ok: false, error: "Add at least one match: title, amount, or account." };
  }
  if (!hasActionFields({ category_id, set_kind, set_title, tag_ids })) {
    return { ok: false, error: "Add at least one action: title, category, type, or tags." };
  }

  if (category_id != null) {
    const cat = getDb().prepare("SELECT id FROM categories WHERE id = ?").get(category_id);
    if (!cat) return { ok: false, error: "Category not found." };
  }

  return {
    ok: true,
    value: {
      name,
      enabled,
      title_contains,
      amount_min: amounts.amount_min,
      amount_max: amounts.amount_max,
      account,
      category_id,
      set_kind,
      set_title,
      tag_ids,
    },
  };
}

export function createRule(body: Partial<RuleInput> & Record<string, unknown>) {
  const parsed = validateRuleInput(body);
  if (!parsed.ok) return parsed;

  const db = getDb();
  const sort = (
    db.prepare("SELECT COALESCE(MAX(sort), -1) + 1 AS n FROM rules").get() as { n: number }
  ).n;
  const r = db
    .prepare(
      `INSERT INTO rules
        (name, enabled, sort, title_contains, amount_min, amount_max, account, category_id, set_kind, set_title, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      parsed.value.name,
      parsed.value.enabled,
      sort,
      parsed.value.title_contains,
      parsed.value.amount_min,
      parsed.value.amount_max,
      parsed.value.account,
      parsed.value.category_id,
      parsed.value.set_kind,
      parsed.value.set_title,
      Date.now(),
    );
  const id = Number(r.lastInsertRowid);
  replaceRuleTags(id, parsed.value.tag_ids);
  return { ok: true as const, id, ...listRules() };
}

export function updateRule(id: number, body: Partial<RuleInput> & Record<string, unknown>) {
  const db = getDb();
  const cur = db.prepare("SELECT * FROM rules WHERE id = ?").get(id) as Rule | undefined;
  if (!cur) return { ok: false as const, error: "Not found." };

  const curTags = (loadRuleTags([id]).get(id) || []).map((t) => t.id);
  const merged: Partial<RuleInput> & Record<string, unknown> = {
    name: body.name !== undefined ? body.name : cur.name,
    enabled: body.enabled !== undefined ? Boolean(body.enabled) : Boolean(cur.enabled),
    title_contains: body.title_contains !== undefined ? body.title_contains : cur.title_contains,
    amount_min: body.amount_min !== undefined ? body.amount_min : cur.amount_min,
    amount_max: body.amount_max !== undefined ? body.amount_max : cur.amount_max,
    account: body.account !== undefined ? body.account : cur.account,
    category_id: body.category_id !== undefined ? body.category_id : cur.category_id,
    set_kind: body.set_kind !== undefined ? body.set_kind : cur.set_kind,
    set_title: body.set_title !== undefined ? body.set_title : cur.set_title || "",
    tag_ids: body.tag_ids !== undefined ? body.tag_ids : curTags,
  };

  const parsed = validateRuleInput(merged);
  if (!parsed.ok) return parsed;

  db.prepare(
    `UPDATE rules SET
      name = ?, enabled = ?, title_contains = ?, amount_min = ?, amount_max = ?,
      account = ?, category_id = ?, set_kind = ?, set_title = ?
     WHERE id = ?`,
  ).run(
    parsed.value.name,
    parsed.value.enabled,
    parsed.value.title_contains,
    parsed.value.amount_min,
    parsed.value.amount_max,
    parsed.value.account,
    parsed.value.category_id,
    parsed.value.set_kind,
    parsed.value.set_title,
    id,
  );
  replaceRuleTags(id, parsed.value.tag_ids);
  return { ok: true as const, ...listRules() };
}

export function setRuleEnabled(id: number, enabled: boolean) {
  const db = getDb();
  const cur = db.prepare("SELECT id FROM rules WHERE id = ?").get(id);
  if (!cur) return { ok: false as const, error: "Not found." };
  db.prepare("UPDATE rules SET enabled = ? WHERE id = ?").run(enabled ? 1 : 0, id);
  return { ok: true as const, ...listRules() };
}

export function deleteRules(ids: number[]) {
  const db = getDb();
  const delTags = db.prepare("DELETE FROM rule_tags WHERE rule_id = ?");
  const del = db.prepare("DELETE FROM rules WHERE id = ?");
  let deleted = 0;
  for (const id of ids) {
    const exists = db.prepare("SELECT 1 AS n FROM rules WHERE id = ?").get(id);
    if (!exists) continue;
    delTags.run(id);
    del.run(id);
    deleted += 1;
  }
  return deleted;
}

export function reorderRules(order: number[]) {
  const ids = [...new Set(order.filter((n) => Number.isInteger(n) && n > 0))];
  if (!ids.length) return { ok: false as const, error: "Pass rule ids in order." };

  const db = getDb();
  const existing = (
    db.prepare("SELECT id FROM rules ORDER BY sort ASC, id ASC").all() as { id: number }[]
  ).map((r) => r.id);
  if (ids.length !== existing.length || ids.some((id) => !existing.includes(id))) {
    return { ok: false as const, error: "Order must include every rule exactly once." };
  }

  const upd = db.prepare("UPDATE rules SET sort = ? WHERE id = ?");
  ids.forEach((id, i) => upd.run(i, id));
  return { ok: true as const, ...listRules() };
}

export function ruleMatches(
  tx: Pick<TxMatch, "title" | "amount" | "account">,
  rule: Pick<Rule, "title_contains" | "amount_min" | "amount_max" | "account">,
) {
  if (!titleMatchesAny(tx.title, rule.title_contains)) return false;
  if (!accountMatchesAny(tx.account, rule.account)) return false;

  if (rule.amount_min != null && tx.amount < rule.amount_min) return false;
  if (rule.amount_max != null && tx.amount > rule.amount_max) return false;

  return true;
}

export function resolveKindCategory(kind: RuleKind): number | null {
  const db = getDb();
  const preferred = KIND_DEFAULT_NAME[kind];
  const byName = db
    .prepare("SELECT id FROM categories WHERE kind = ? AND name = ? LIMIT 1")
    .get(kind, preferred) as { id: number } | undefined;
  if (byName) return byName.id;
  const any = db
    .prepare("SELECT id FROM categories WHERE kind = ? ORDER BY sort ASC, id ASC LIMIT 1")
    .get(kind) as { id: number } | undefined;
  return any?.id ?? null;
}

type LoadedRule = Rule & { tag_ids: number[] };

function loadEnabledRules(): LoadedRule[] {
  const db = getDb();
  const rows = db
    .prepare("SELECT * FROM rules WHERE enabled = 1 ORDER BY sort ASC, id ASC")
    .all() as Rule[];
  const tagsByRule = loadRuleTags(rows.map((r) => r.id));
  return rows.map((r) => ({
    ...r,
    set_kind: parseKind(r.set_kind),
    tag_ids: (tagsByRule.get(r.id) || []).map((t) => t.id),
  }));
}

/** Apply stacked rules to the given transactions. Returns how many rows were updated. */
export function applyRulesToTransactionIds(ids: number[]): { applied: number; scanned: number } {
  const unique = [...new Set(ids.filter((n) => Number.isInteger(n) && n > 0))];
  if (!unique.length) return { applied: 0, scanned: 0 };

  const db = getDb();
  const rules = loadEnabledRules();
  if (!rules.length) return { applied: 0, scanned: unique.length };

  const getTx = db.prepare(
    `SELECT id, title, amount, account, category_id FROM ledger.transactions WHERE id = ?`,
  );
  const setCategory = db.prepare("UPDATE ledger.transactions SET category_id = ? WHERE id = ?");
  const setTitle = db.prepare("UPDATE ledger.transactions SET title = ? WHERE id = ?");
  const insertTag = db.prepare(
    "INSERT OR IGNORE INTO ledger.transaction_tags (transaction_id, tag_id) VALUES (?, ?)",
  );

  let applied = 0;
  for (const id of unique) {
    const tx = getTx.get(id) as TxMatch | undefined;
    if (!tx) continue;

    let categoryId: number | null | undefined = undefined;
    let nextTitle: string | undefined = undefined;
    const tagIds = new Set<number>();
    let matched = false;

    for (const rule of rules) {
      if (!ruleMatches(tx, rule)) continue;
      matched = true;
      if (rule.category_id != null) {
        categoryId = rule.category_id;
      } else if (rule.set_kind) {
        const resolved = resolveKindCategory(rule.set_kind);
        if (resolved != null) categoryId = resolved;
      }
      const rename = String(rule.set_title || "").trim();
      if (rename) nextTitle = rename;
      for (const tagId of rule.tag_ids) tagIds.add(tagId);
    }

    if (!matched) continue;

    let changed = false;
    if (categoryId !== undefined && categoryId !== tx.category_id) {
      setCategory.run(categoryId, id);
      changed = true;
    }
    if (nextTitle !== undefined && nextTitle !== tx.title) {
      setTitle.run(nextTitle, id);
      changed = true;
    }
    for (const tagId of tagIds) {
      const r = insertTag.run(id, tagId);
      if (Number(r.changes) > 0) changed = true;
    }
    if (changed) applied += 1;
  }

  return { applied, scanned: unique.length };
}

/** Apply rules to uncategorized transactions (newest first). */
export function applyRulesToUncategorized(limit = 5000) {
  const db = getDb();
  const cap = Math.min(Math.max(1, Math.floor(limit)), 10_000);
  const rows = db
    .prepare(
      `SELECT id FROM ledger.transactions
       WHERE category_id IS NULL
       ORDER BY date DESC, id DESC
       LIMIT ?`,
    )
    .all(cap) as { id: number }[];
  return applyRulesToTransactionIds(rows.map((r) => r.id));
}

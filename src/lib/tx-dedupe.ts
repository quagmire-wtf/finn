import { createHash } from "node:crypto";
import { inferAccountType } from "@/lib/account-types";
import { completeJsonChat, loadDuplicateDetectSystemPrompt } from "@/lib/ai";
import { getDb, getSetting, setSetting } from "@/lib/db";
import { assetCodesConflict } from "@/lib/tx-asset";

/** Same fingerprint used by Copilot import content dedupe (exact). */
export function txContentDedupeKey(input: {
  date: string;
  originalTitle: string;
  amount: number;
  account?: string;
  notes?: string;
}) {
  return [
    String(input.date || "").slice(0, 10),
    String(input.originalTitle || "").trim(),
    String(input.amount),
    String(input.account || "").trim(),
    String(input.notes || "").trim(),
  ].join("\u0001");
}

export type DuplicateAiStatus = "unreviewed" | "confirmed" | "rejected" | "error";

export type DuplicateTxMember = {
  id: number;
  date: string;
  title: string;
  original_title: string;
  amount: number;
  account: string;
  notes: string;
  feed_memo: string;
  asset_code: string;
  external_id: string | null;
  created_at: number;
  pending: number;
  category_id: number | null;
  category_name: string | null;
  source: "copilot" | "simplefin" | "plaid" | "other";
  isKeeper: boolean;
};

export type DuplicateGroup = {
  key: string;
  findingId?: number;
  date: string;
  title: string;
  amount: number;
  account: string;
  notes: string;
  copies: number;
  keepId: number;
  members: DuplicateTxMember[];
  ai_status?: DuplicateAiStatus;
  ai_reason?: string | null;
  ai_model?: string | null;
  ai_at?: number | null;
};

/** Row shape used by Pass 1 (DB load + unit fixtures). */
export type DedupeScanRow = {
  id: number;
  date: string;
  title: string;
  original_title: string;
  amount: number;
  account: string;
  notes: string;
  feed_memo: string;
  asset_code: string;
  account_type: string;
  external_id: string | null;
  created_at: number;
  pending: number;
  category_id: number | null;
  category_name: string | null;
};

type DedupeRow = DedupeScanRow;

export type FindingRow = {
  id: number;
  group_key: string;
  keep_id: number;
  member_ids: string;
  account: string;
  amount: number;
  sample_title: string;
  date_min: string;
  date_max: string;
  loose_at: number;
  loose_fingerprint: string;
  ai_status: DuplicateAiStatus;
  ai_at: number | null;
  ai_reason: string | null;
  ai_model: string | null;
};

/** Same/adjacent-day window for cross-source amount matches (posted-date drift). */
const DATE_SLACK_DAYS = 1;
/** AI verifies this many groups per batch; callers loop until the pending queue is empty. */
const AI_VERIFY_CAP = 100;
const AI_TIMEOUT_MS = 45_000;

/** Location / processor suffixes that shouldn't block a merchant prefix match. */
const WEAK_TITLE_TOKENS = new Set([
  "naperville",
  "bolingbrook",
  "chicago",
  "us",
  "usa",
  "il",
  "mobile",
  "edi",
  "pymnts",
  "pymt",
  "payment",
  "payments",
  "simplefin",
  "br",
  "llc",
  "inc",
  "corp",
  "com",
  "www",
  "online",
  "purchase",
  "pos",
  "debit",
  "credit",
  "card",
  "autopay",
  "loan",
  "ach",
  "thank",
  "you",
]);

let hintCache: {
  at: number;
  possible: Set<number>;
  confirmed: Set<number>;
} | null = null;

export function invalidatePossibleDuplicateCache() {
  hintCache = null;
}

export function isDupAiEnabled() {
  return getSetting("dup_ai_enabled", "0") === "1";
}

export function setDupAiEnabled(on: boolean) {
  setSetting("dup_ai_enabled", on ? "1" : "0");
}

function sourceFromExternalId(externalId: string | null | undefined): DuplicateTxMember["source"] {
  const id = String(externalId || "");
  if (id.startsWith("copilot:")) return "copilot";
  if (id.startsWith("sf:")) return "simplefin";
  if (id.startsWith("plaid:")) return "plaid";
  return "other";
}

function rowAccountType(row: { account: string; account_type?: string | null }) {
  const stored = String(row.account_type || "").trim();
  if (stored) return stored;
  return inferAccountType(row.account);
}

function isInvestmentIncomeTitle(title: string) {
  const n = normalizeDedupeTitle(title);
  return /\b(stock lending|securities lending|dividend|reinvestment)\b/.test(n);
}

function isInvestmentActivityRow(row: {
  account: string;
  account_type?: string | null;
  original_title?: string;
  title?: string;
}) {
  if (rowAccountType(row) === "investment") return true;
  return isInvestmentIncomeTitle(row.original_title || row.title || "");
}

function isPostedProviderFeedRow(row: {
  external_id: string | null;
  pending: number;
}) {
  const source = sourceFromExternalId(row.external_id);
  if (source !== "simplefin" && source !== "plaid") return false;
  if (row.pending) return false;
  return Boolean(String(row.external_id || "").trim());
}

/** Posted SimpleFIN/Plaid rows with different provider ids are separate feed events. */
function distinctSameSourcePostedFeedPair(
  a: { external_id: string | null; pending: number },
  b: { external_id: string | null; pending: number },
) {
  if (!isPostedProviderFeedRow(a) || !isPostedProviderFeedRow(b)) return false;
  if (sourceFromExternalId(a.external_id) !== sourceFromExternalId(b.external_id)) return false;
  return String(a.external_id).trim() !== String(b.external_id).trim();
}

/**
 * Brokerage income often posts one tiny credit per holding with no ticker on the feed.
 * Distinct SimpleFIN/Plaid ids on those rows are separate positions, not re-imports.
 */
export function isDistinctInvestmentFeedGroup(
  members: {
    account: string;
    account_type?: string | null;
    original_title?: string;
    title?: string;
    external_id: string | null;
    pending: number;
  }[],
) {
  if (members.length < 2) return false;
  if (!members.every((m) => isPostedProviderFeedRow(m))) return false;
  const sources = new Set(members.map((m) => sourceFromExternalId(m.external_id)));
  if (sources.size !== 1) return false;
  const ids = members.map((m) => String(m.external_id || "").trim());
  if (new Set(ids).size !== ids.length) return false;
  return members.every((m) => isInvestmentActivityRow(m));
}

function sourceRank(source: DuplicateTxMember["source"]) {
  if (source === "simplefin") return 0;
  if (source === "copilot") return 1;
  if (source === "plaid") return 2;
  return 3;
}

function isCrossImport(
  a: DuplicateTxMember["source"] | ReturnType<typeof sourceFromExternalId>,
  b: DuplicateTxMember["source"] | ReturnType<typeof sourceFromExternalId>,
) {
  const feed = new Set(["simplefin", "copilot", "plaid"]);
  return a !== b && feed.has(a) && feed.has(b);
}

/** Normalize merchant strings so Copilot, SimpleFIN, and Plaid titles can collide. */
export function normalizeDedupeTitle(title: string): string {
  return String(title || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function titleTokens(normalized: string): string[] {
  return normalized.split(" ").filter((t) => t.length >= 2);
}

function isWeakOrNumericToken(t: string): boolean {
  return WEAK_TITLE_TOKENS.has(t) || /^\d+$/.test(t);
}

/**
 * Loose title match for possible duplicates.
 * Exact normalize, weak-suffix prefix (Metra / Metra Mobile), one filler token,
 * or any number of unique tokens when all are weak/numeric (LLC / city / US).
 * Avoids merging distinct same-day gifts or passenger-specific airline fees.
 */
export function titlesLooselyMatch(a: string, b: string): boolean {
  const na = normalizeDedupeTitle(a);
  const nb = normalizeDedupeTitle(b);
  if (!na || !nb) return false;
  if (na === nb) return true;

  const shorter = na.length <= nb.length ? na : nb;
  const longer = na.length <= nb.length ? nb : na;
  if (longer === shorter || longer.startsWith(`${shorter} `)) {
    const extra = longer.slice(shorter.length).trim();
    if (!extra) return true;
    const extras = titleTokens(extra);
    if (extras.length > 0 && extras.every(isWeakOrNumericToken)) {
      return true;
    }
  }

  const ta = titleTokens(na);
  const tb = titleTokens(nb);
  if (ta.length < 2 || tb.length < 2) return false;
  const setA = new Set(ta);
  const setB = new Set(tb);
  const uniqueA = ta.filter((t) => !setB.has(t));
  const uniqueB = tb.filter((t) => !setA.has(t));
  const shared = ta.length - uniqueA.length;
  if (shared < 2) return false;
  if (uniqueA.length + uniqueB.length === 0) return true;
  if (uniqueA.length + uniqueB.length === 1) {
    const filler = uniqueA[0] || uniqueB[0] || "";
    return isWeakOrNumericToken(filler) || filler.length <= 2;
  }
  const uniques = [...uniqueA, ...uniqueB];
  return uniques.every(isWeakOrNumericToken);
}

/** Empty notes never block; otherwise case-insensitive equality. */
export function notesLooselyMatch(a: string, b: string): boolean {
  const na = String(a || "")
    .trim()
    .toLowerCase();
  const nb = String(b || "")
    .trim()
    .toLowerCase();
  if (!na || !nb) return true;
  return na === nb;
}

function dayNumber(iso: string): number {
  const [y, m, d] = String(iso || "")
    .slice(0, 10)
    .split("-")
    .map(Number);
  if (!y || !m || !d) return NaN;
  return Date.UTC(y, m - 1, d) / 86_400_000;
}

function daysApart(a: string, b: string): number {
  return Math.abs(dayNumber(a) - dayNumber(b));
}

function hashKey(input: string): string {
  return createHash("sha256").update(input).digest("hex").slice(0, 32);
}

class UnionFind {
  private parent = new Map<number, number>();

  add(id: number) {
    if (!this.parent.has(id)) this.parent.set(id, id);
  }

  find(id: number): number {
    let cur = id;
    while (this.parent.get(cur) !== cur) {
      const p = this.parent.get(cur)!;
      const gp = this.parent.get(p)!;
      this.parent.set(cur, gp);
      cur = p;
    }
    return cur;
  }

  union(a: number, b: number) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return;
    if (ra < rb) this.parent.set(rb, ra);
    else this.parent.set(ra, rb);
  }

  sizeOf(id: number, cache: Map<number, number>): number {
    const root = this.find(id);
    const hit = cache.get(root);
    if (hit != null) return hit;
    let n = 0;
    for (const x of this.parent.keys()) {
      if (this.find(x) === root) n += 1;
    }
    cache.set(root, n);
    return n;
  }

  groups(): Map<number, number[]> {
    const out = new Map<number, number[]>();
    for (const id of this.parent.keys()) {
      const root = this.find(id);
      let list = out.get(root);
      if (!list) {
        list = [];
        out.set(root, list);
      }
      list.push(id);
    }
    return out;
  }
}

function loadDedupeRows(): DedupeRow[] {
  return getDb()
    .prepare(
      `SELECT
         t.id,
         t.date,
         t.title,
         COALESCE(NULLIF(trim(t.original_title), ''), t.title) AS original_title,
         t.amount,
         t.account,
         COALESCE(t.notes, '') AS notes,
         COALESCE(t.feed_memo, '') AS feed_memo,
         COALESCE(t.asset_code, '') AS asset_code,
         COALESCE(a.account_type, '') AS account_type,
         t.external_id,
         t.created_at,
         COALESCE(t.pending, 0) AS pending,
         t.category_id,
         c.name AS category_name
       FROM ledger.transactions t
       LEFT JOIN categories c ON c.id = t.category_id
       LEFT JOIN accounts a ON a.name = t.account
       WHERE t.parent_id IS NULL
         AND t.deleted_at IS NULL
       ORDER BY t.date DESC, t.id ASC`,
    )
    .all() as DedupeRow[];
}

function sameDayLooseMatch(a: DedupeRow, b: DedupeRow): boolean {
  if (a.account.trim() !== b.account.trim()) return false;
  if (Number(a.amount) !== Number(b.amount)) return false;
  if (a.date.slice(0, 10) !== b.date.slice(0, 10)) return false;
  if (!titlesLooselyMatch(a.original_title || a.title, b.original_title || b.title)) {
    return false;
  }
  if (!notesLooselyMatch(a.notes, b.notes)) return false;
  if (assetCodesConflict(a.asset_code, b.asset_code)) return false;
  if (
    distinctSameSourcePostedFeedPair(a, b) &&
    (isInvestmentActivityRow(a) || isInvestmentActivityRow(b))
  ) {
    return false;
  }
  return true;
}

/**
 * Cross-source candidates in a ±1 day window: account + amount + notes only.
 * Title is intentionally ignored so bank vs Copilot/Plaid wording still surfaces in Pass 1.
 */
function crossImportWindowMatch(a: DedupeRow, b: DedupeRow): boolean {
  if (a.account.trim() !== b.account.trim()) return false;
  if (Number(a.amount) !== Number(b.amount)) return false;
  const days = daysApart(a.date, b.date);
  if (Number.isNaN(days) || days < 0 || days > DATE_SLACK_DAYS) return false;
  const sa = sourceFromExternalId(a.external_id);
  const sb = sourceFromExternalId(b.external_id);
  if (!isCrossImport(sa, sb)) return false;
  if (!notesLooselyMatch(a.notes, b.notes)) return false;
  if (assetCodesConflict(a.asset_code, b.asset_code)) return false;
  return true;
}

function groupKeyForMembers(ids: number[]): string {
  return hashKey(ids.slice().sort((a, b) => a - b).join(","));
}

function fingerprintForMembers(members: DuplicateTxMember[]): string {
  const parts = members
    .slice()
    .sort((a, b) => a.id - b.id)
    .map((m) =>
      [
        m.id,
        m.date.slice(0, 10),
        m.original_title || m.title,
        String(m.amount),
        m.account,
        m.notes,
        m.feed_memo,
        m.asset_code,
        m.external_id || "",
      ].join("\u0001"),
    );
  return hashKey(parts.join("\u0002"));
}

function rowsToGroup(sorted: DedupeRow[]): DuplicateGroup {
  const ranked = sorted.slice().sort((a, b) => {
    const rank =
      sourceRank(sourceFromExternalId(a.external_id)) -
      sourceRank(sourceFromExternalId(b.external_id));
    return rank || a.id - b.id;
  });
  const keepId = ranked[0]!.id;
  const keeper = ranked[0]!;
  const members: DuplicateTxMember[] = ranked.map((m) => ({
    id: m.id,
    date: m.date,
    title: m.title,
    original_title: m.original_title,
    amount: m.amount,
    account: m.account,
    notes: m.notes,
    feed_memo: m.feed_memo || "",
    asset_code: m.asset_code || "",
    external_id: m.external_id,
    created_at: m.created_at,
    pending: m.pending,
    category_id: m.category_id,
    category_name: m.category_name,
    source: sourceFromExternalId(m.external_id),
    isKeeper: m.id === keepId,
  }));
  const key = groupKeyForMembers(members.map((m) => m.id));
  return {
    key,
    date: keeper.date,
    title: keeper.original_title || keeper.title,
    amount: keeper.amount,
    account: keeper.account,
    notes: keeper.notes,
    copies: members.length,
    keepId,
    members,
  };
}

/**
 * Pure Pass 1 over an in-memory row set (used by findDuplicateGroups + unit tests).
 */
export function findDuplicateGroupsFromRows(
  rows: DedupeRow[],
  limitGroups = 500,
): {
  groups: DuplicateGroup[];
  groupCount: number;
  extraCount: number;
  truncated: boolean;
} {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const uf = new UnionFind();
  for (const row of rows) uf.add(row.id);

  const buckets = new Map<string, DedupeRow[]>();
  for (const row of rows) {
    const key = `${row.amount}\u0001${String(row.account || "").trim()}`;
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
    }
    list.push(row);
  }

  for (const members of buckets.values()) {
    if (members.length < 2) continue;
    for (let i = 0; i < members.length; i++) {
      const a = members[i]!;
      for (let j = i + 1; j < members.length; j++) {
        const b = members[j]!;
        if (sameDayLooseMatch(a, b)) uf.union(a.id, b.id);
      }
    }
  }

  for (const members of buckets.values()) {
    if (members.length < 2) continue;
    const sorted = [...members].sort(
      (a, b) => a.date.localeCompare(b.date) || a.id - b.id,
    );
    for (let i = 0; i < sorted.length; i++) {
      const a = sorted[i]!;
      for (let j = i + 1; j < sorted.length; j++) {
        const b = sorted[j]!;
        if (daysApart(a.date, b.date) > DATE_SLACK_DAYS) break;
        if (!crossImportWindowMatch(a, b)) continue;
        // Keep adjacent/cross unions to singleton pairs so one SF row cannot bridge
        // two unrelated Copilot rows that share amount across consecutive days.
        const sizeCache = new Map<number, number>();
        if (uf.sizeOf(a.id, sizeCache) !== 1 || uf.sizeOf(b.id, sizeCache) !== 1) continue;
        uf.union(a.id, b.id);
      }
    }
  }

  const allGroups: DuplicateGroup[] = [];
  for (const ids of uf.groups().values()) {
    if (ids.length < 2) continue;
    const sorted = ids
      .map((id) => byId.get(id)!)
      .filter(Boolean)
      .sort((a, b) => a.id - b.id);
    if (sorted.length < 2) continue;
    if (isDistinctInvestmentFeedGroup(sorted)) continue;
    allGroups.push(rowsToGroup(sorted));
  }

  allGroups.sort((a, b) => b.copies - a.copies || b.date.localeCompare(a.date));
  const truncated = allGroups.length > limitGroups;
  const groups = truncated ? allGroups.slice(0, limitGroups) : allGroups;
  const extraCount = allGroups.reduce((n, g) => n + (g.copies - 1), 0);

  return {
    groups,
    groupCount: allGroups.length,
    extraCount,
    truncated,
  };
}

/**
 * Find possible-duplicate transaction groups (loose pass only, not persisted).
 */
export function findDuplicateGroups(limitGroups = 500): {
  groups: DuplicateGroup[];
  groupCount: number;
  extraCount: number;
  truncated: boolean;
} {
  return findDuplicateGroupsFromRows(loadDedupeRows(), limitGroups);
}

function parseMemberIds(raw: string): number[] {
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(Number).filter((n) => Number.isInteger(n) && n > 0);
  } catch {
    return [];
  }
}

/** Upsert loose groups into duplicate_findings; preserve AI when fingerprint unchanged. */
export function reconcileLooseFindings(groups: DuplicateGroup[]): {
  upserted: number;
  removed: number;
  resetAi: number;
} {
  const db = getDb();
  const now = Date.now();
  const existing = db
    .prepare(
      `SELECT id, group_key, loose_fingerprint, ai_status, ai_at, ai_reason, ai_model
       FROM ledger.duplicate_findings`,
    )
    .all() as {
    id: number;
    group_key: string;
    loose_fingerprint: string;
    ai_status: DuplicateAiStatus;
    ai_at: number | null;
    ai_reason: string | null;
    ai_model: string | null;
  }[];
  const byKey = new Map(existing.map((r) => [r.group_key, r]));
  const seen = new Set<string>();

  const insert = db.prepare(
    `INSERT INTO ledger.duplicate_findings (
       group_key, keep_id, member_ids, account, amount, sample_title, date_min, date_max,
       loose_at, loose_fingerprint, ai_status, ai_at, ai_reason, ai_model
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unreviewed', NULL, NULL, NULL)`,
  );
  const updateSame = db.prepare(
    `UPDATE ledger.duplicate_findings
     SET keep_id = ?, member_ids = ?, account = ?, amount = ?, sample_title = ?,
         date_min = ?, date_max = ?, loose_at = ?
     WHERE id = ?`,
  );
  const updateResetAi = db.prepare(
    `UPDATE ledger.duplicate_findings
     SET keep_id = ?, member_ids = ?, account = ?, amount = ?, sample_title = ?,
         date_min = ?, date_max = ?, loose_at = ?, loose_fingerprint = ?,
         ai_status = 'unreviewed', ai_at = NULL, ai_reason = NULL, ai_model = NULL
     WHERE id = ?`,
  );

  let upserted = 0;
  let resetAi = 0;
  for (const g of groups) {
    const ids = g.members.map((m) => m.id).sort((a, b) => a - b);
    const groupKey = groupKeyForMembers(ids);
    const fingerprint = fingerprintForMembers(g.members);
    const dates = g.members.map((m) => m.date).sort();
    const dateMin = dates[0] || g.date;
    const dateMax = dates[dates.length - 1] || g.date;
    const memberJson = JSON.stringify(ids);
    seen.add(groupKey);

    const prev = byKey.get(groupKey);
    if (!prev) {
      insert.run(
        groupKey,
        g.keepId,
        memberJson,
        g.account,
        g.amount,
        g.title,
        dateMin,
        dateMax,
        now,
        fingerprint,
      );
      upserted += 1;
      continue;
    }

    if (prev.loose_fingerprint === fingerprint) {
      updateSame.run(
        g.keepId,
        memberJson,
        g.account,
        g.amount,
        g.title,
        dateMin,
        dateMax,
        now,
        prev.id,
      );
    } else {
      updateResetAi.run(
        g.keepId,
        memberJson,
        g.account,
        g.amount,
        g.title,
        dateMin,
        dateMax,
        now,
        fingerprint,
        prev.id,
      );
      resetAi += 1;
    }
    upserted += 1;
  }

  let removed = 0;
  const del = db.prepare("DELETE FROM ledger.duplicate_findings WHERE id = ?");
  for (const row of existing) {
    if (seen.has(row.group_key)) continue;
    del.run(row.id);
    removed += 1;
  }

  invalidatePossibleDuplicateCache();
  return { upserted, removed, resetAi };
}

export function loadFindingRows(): FindingRow[] {
  return getDb()
    .prepare(
      `SELECT id, group_key, keep_id, member_ids, account, amount, sample_title,
              date_min, date_max, loose_at, loose_fingerprint,
              ai_status, ai_at, ai_reason, ai_model
       FROM ledger.duplicate_findings
       ORDER BY loose_at DESC, id DESC`,
    )
    .all() as FindingRow[];
}

/** Pending AI rows + hydrated groups for a capped batch (skips excludeIds). */
export function hydrateFindingsForAiBatch(
  aiCap = 100,
  excludeIds?: Set<number>,
): {
  pending: FindingRow[];
  hydrated: DuplicateGroup[];
} {
  const pending = loadFindingRows().filter(
    (f) =>
      (f.ai_status === "unreviewed" || f.ai_status === "error") &&
      !excludeIds?.has(f.id),
  );
  const batch = pending.slice(0, aiCap);
  const hydrated = hydrateGroupsFromFindings(batch, aiCap).groups;
  return { pending, hydrated };
}

function hydrateGroupsFromFindings(
  findings: FindingRow[],
  limitGroups = 500,
): {
  groups: DuplicateGroup[];
  groupCount: number;
  extraCount: number;
  truncated: boolean;
} {
  if (!findings.length) {
    return { groups: [], groupCount: 0, extraCount: 0, truncated: false };
  }

  const allIds = new Set<number>();
  const parsed = findings.map((f) => {
    const ids = parseMemberIds(f.member_ids);
    for (const id of ids) allIds.add(id);
    return { finding: f, ids };
  });

  const idList = [...allIds];
  const byId = new Map<number, DedupeRow>();
  if (idList.length) {
    const db = getDb();
    const chunk = 400;
    for (let i = 0; i < idList.length; i += chunk) {
      const slice = idList.slice(i, i + chunk);
      const placeholders = slice.map(() => "?").join(",");
      const rows = db
        .prepare(
          `SELECT
             t.id,
             t.date,
             t.title,
             COALESCE(NULLIF(trim(t.original_title), ''), t.title) AS original_title,
             t.amount,
             t.account,
             COALESCE(t.notes, '') AS notes,
             COALESCE(t.feed_memo, '') AS feed_memo,
             COALESCE(t.asset_code, '') AS asset_code,
             COALESCE(a.account_type, '') AS account_type,
             t.external_id,
             t.created_at,
             COALESCE(t.pending, 0) AS pending,
             t.category_id,
             c.name AS category_name
           FROM ledger.transactions t
           LEFT JOIN categories c ON c.id = t.category_id
           LEFT JOIN accounts a ON a.name = t.account
           WHERE t.id IN (${placeholders})
             AND t.parent_id IS NULL
             AND t.deleted_at IS NULL`,
        )
        .all(...slice) as DedupeRow[];
      for (const r of rows) byId.set(r.id, r);
    }
  }

  const groups: DuplicateGroup[] = [];
  for (const { finding, ids } of parsed) {
    const sorted = ids
      .map((id) => byId.get(id))
      .filter((r): r is DedupeRow => !!r)
      .sort((a, b) => a.id - b.id);
    if (sorted.length < 2) continue;
    const g = rowsToGroup(sorted);
    groups.push({
      ...g,
      key: finding.group_key,
      findingId: finding.id,
      ai_status: finding.ai_status,
      ai_reason: finding.ai_reason,
      ai_model: finding.ai_model,
      ai_at: finding.ai_at,
    });
  }

  groups.sort(
    (a, b) =>
      b.copies - a.copies ||
      String(b.date).localeCompare(String(a.date)) ||
      (b.findingId || 0) - (a.findingId || 0),
  );
  const truncated = groups.length > limitGroups;
  const limited = truncated ? groups.slice(0, limitGroups) : groups;
  const extraCount = groups.reduce((n, g) => n + (g.copies - 1), 0);
  return {
    groups: limited,
    groupCount: groups.length,
    extraCount,
    truncated,
  };
}

/**
 * Drop already-flagged groups whose members now carry different holdings asset codes.
 * Those rows are separate positions, even if an earlier AI pass confirmed them.
 */
export function dropFindingsWithConflictingAssetCodes(): number {
  const db = getDb();
  const findings = loadFindingRows();
  if (!findings.length) return 0;

  const allIds = new Set<number>();
  const parsed = findings.map((f) => {
    const ids = parseMemberIds(f.member_ids);
    for (const id of ids) allIds.add(id);
    return { finding: f, ids };
  });

  const codes = new Map<number, string>();
  const idList = [...allIds];
  const chunk = 400;
  for (let i = 0; i < idList.length; i += chunk) {
    const slice = idList.slice(i, i + chunk);
    const placeholders = slice.map(() => "?").join(",");
    const rows = db
      .prepare(
        `SELECT id, COALESCE(asset_code, '') AS asset_code
         FROM ledger.transactions
         WHERE id IN (${placeholders})
           AND deleted_at IS NULL`,
      )
      .all(...slice) as { id: number; asset_code: string }[];
    for (const row of rows) codes.set(row.id, row.asset_code);
  }

  const del = db.prepare("DELETE FROM ledger.duplicate_findings WHERE id = ?");
  let removed = 0;
  for (const { finding, ids } of parsed) {
    const present = ids.map((id) => codes.get(id) || "").filter((code) => code.trim());
    const unique = new Set(present.map((code) => code.trim().toUpperCase()));
    if (unique.size < 2) continue;
    del.run(finding.id);
    removed += 1;
  }

  if (removed) {
    invalidatePossibleDuplicateCache();
    refreshHintCacheFromFindings();
  }
  return removed;
}

/**
 * Drop already-flagged investment groups whose members are distinct posted
 * SimpleFIN/Plaid events. Brokerage feeds often omit the holdings ticker.
 */
export function dropFindingsForDistinctInvestmentFeedIds(): number {
  const db = getDb();
  const findings = loadFindingRows();
  if (!findings.length) return 0;

  const allIds = new Set<number>();
  const parsed = findings.map((f) => {
    const ids = parseMemberIds(f.member_ids);
    for (const id of ids) allIds.add(id);
    return { finding: f, ids };
  });

  const byId = new Map<
    number,
    {
      account: string;
      account_type: string;
      original_title: string;
      title: string;
      external_id: string | null;
      pending: number;
    }
  >();
  const idList = [...allIds];
  const chunk = 400;
  for (let i = 0; i < idList.length; i += chunk) {
    const slice = idList.slice(i, i + chunk);
    const placeholders = slice.map(() => "?").join(",");
    const rows = db
      .prepare(
        `SELECT
           t.id,
           t.account,
           COALESCE(a.account_type, '') AS account_type,
           COALESCE(NULLIF(trim(t.original_title), ''), t.title) AS original_title,
           t.title,
           t.external_id,
           COALESCE(t.pending, 0) AS pending
         FROM ledger.transactions t
         LEFT JOIN accounts a ON a.name = t.account
         WHERE t.id IN (${placeholders})
           AND t.deleted_at IS NULL`,
      )
      .all(...slice) as {
      id: number;
      account: string;
      account_type: string;
      original_title: string;
      title: string;
      external_id: string | null;
      pending: number;
    }[];
    for (const row of rows) byId.set(row.id, row);
  }

  const del = db.prepare("DELETE FROM ledger.duplicate_findings WHERE id = ?");
  let removed = 0;
  for (const { finding, ids } of parsed) {
    const members = ids.map((id) => byId.get(id)).filter((row) => !!row);
    if (members.length < 2) continue;
    if (!isDistinctInvestmentFeedGroup(members)) continue;
    del.run(finding.id);
    removed += 1;
  }

  if (removed) {
    invalidatePossibleDuplicateCache();
    refreshHintCacheFromFindings();
  }
  return removed;
}

/** Drop findings that later evidence shows are not duplicates. */
export function dropStaleDuplicateFindings(): number {
  return dropFindingsWithConflictingAssetCodes() + dropFindingsForDistinctInvestmentFeedIds();
}

/** Load persisted findings as UI groups (no rescan). */
export function listPersistedDuplicateGroups(limitGroups = 500) {
  dropStaleDuplicateFindings();
  return hydrateGroupsFromFindings(loadFindingRows(), limitGroups);
}

/** Count live duplicate groups waiting for review (no group payload). */
export function persistedDuplicateSummary() {
  const listed = listPersistedDuplicateGroups(0);
  return {
    groupCount: listed.groupCount,
    extraCount: listed.extraCount,
  };
}

function refreshHintCacheFromFindings() {
  const rows = loadFindingRows();
  const possible = new Set<number>();
  const confirmed = new Set<number>();
  for (const f of rows) {
    if (f.ai_status === "rejected") continue;
    const ids = parseMemberIds(f.member_ids);
    for (const id of ids) {
      possible.add(id);
      if (f.ai_status === "confirmed") confirmed.add(id);
    }
  }
  hintCache = { at: Date.now(), possible, confirmed };
  return hintCache;
}

export function loadDuplicateHintSets(): {
  possible: Set<number>;
  confirmed: Set<number>;
} {
  dropStaleDuplicateFindings();
  if (hintCache && Date.now() - hintCache.at < 60_000) {
    return { possible: hintCache.possible, confirmed: hintCache.confirmed };
  }
  return refreshHintCacheFromFindings();
}

export type DuplicateFilterStatus = "pending" | "confirmed" | "none";

function idInSql(column: string, ids: number[], params: unknown[]): string {
  if (!ids.length) return "0 = 1";
  const chunks: string[] = [];
  const size = 400;
  for (let i = 0; i < ids.length; i += size) {
    const slice = ids.slice(i, i + size);
    chunks.push(`${column} IN (${slice.map(() => "?").join(",")})`);
    params.push(...slice);
  }
  return chunks.length === 1 ? chunks[0]! : `(${chunks.join(" OR ")})`;
}

/** SQL clause for transaction-list duplicate status filters (OR across selected statuses). */
export function duplicateStatusWhere(
  statuses: DuplicateFilterStatus[],
): { sql: string; params: unknown[] } | null {
  const wanted = [
    ...new Set(
      statuses.filter(
        (s): s is DuplicateFilterStatus =>
          s === "pending" || s === "confirmed" || s === "none",
      ),
    ),
  ];
  if (!wanted.length) return null;

  const { possible, confirmed } = loadDuplicateHintSets();
  const pendingIds = [...possible].filter((id) => !confirmed.has(id));
  const confirmedIds = [...confirmed];
  const flaggedIds = [...possible];

  const parts: string[] = [];
  const params: unknown[] = [];

  if (wanted.includes("pending")) {
    parts.push(idInSql("t.id", pendingIds, params));
  }
  if (wanted.includes("confirmed")) {
    parts.push(idInSql("t.id", confirmedIds, params));
  }
  if (wanted.includes("none")) {
    if (!flaggedIds.length) {
      parts.push("1 = 1");
    } else {
      const notParts: string[] = [];
      const size = 400;
      for (let i = 0; i < flaggedIds.length; i += size) {
        const slice = flaggedIds.slice(i, i + size);
        notParts.push(`t.id NOT IN (${slice.map(() => "?").join(",")})`);
        params.push(...slice);
      }
      parts.push(notParts.length === 1 ? notParts[0]! : `(${notParts.join(" AND ")})`);
    }
  }

  return { sql: `(${parts.join(" OR ")})`, params };
}

/** @deprecated Prefer loadDuplicateHintSets: kept for older imports. */
export function loadPossibleDuplicateIds(): Set<number> {
  return loadDuplicateHintSets().possible;
}

export function annotateTransactionsWithPossibleDuplicate<T extends { id: number }>(
  rows: T[],
  preloadedHints?: { possible: Set<number>; confirmed: Set<number> },
): (T & { possible_duplicate: boolean; duplicate_confirmed: boolean })[] {
  if (!rows.length) {
    return rows.map((row) => ({
      ...row,
      possible_duplicate: false,
      duplicate_confirmed: false,
    }));
  }
  const { possible, confirmed } = preloadedHints ?? loadDuplicateHintSets();
  return rows.map((row) => ({
    ...row,
    possible_duplicate: possible.has(row.id),
    duplicate_confirmed: confirmed.has(row.id),
  }));
}

export async function verifyFindingWithAi(group: DuplicateGroup): Promise<{
  status: Exclude<DuplicateAiStatus, "unreviewed">;
  reason: string;
  model: string;
}> {
  const payload = {
    transactions: group.members.map((m) => ({
      id: m.id,
      date: m.date,
      title: m.original_title || m.title,
      amount: Math.round(m.amount * 100) / 100,
      account: m.account,
      notes: (m.notes || "").slice(0, 160),
      feed_memo: (m.feed_memo || "").slice(0, 160),
      asset_code: (m.asset_code || "").trim() || null,
      feed_id: m.external_id || null,
      source: m.source,
      pending: !!m.pending,
    })),
  };

  const system = `${loadDuplicateDetectSystemPrompt()}
If asset_code values are present and differ, duplicate must be false. Each holdings asset code is a separate position.
If feed_id values differ and every row is a posted SimpleFIN or Plaid investment credit, duplicate must be false. Brokerage feeds often omit the ticker on stock lending and similar per-holding credits.`;

  const { parsed, model } = await completeJsonChat({
    system,
    user: `Are these the same transaction?\n${JSON.stringify(payload)}`,
    temperature: 0,
    maxTokens: 256,
    timeoutMs: AI_TIMEOUT_MS,
  });

  const obj = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  const dup = obj.duplicate === true || obj.duplicate === "true";
  const reason = String(obj.reason || "").trim().slice(0, 280) || (dup ? "AI confirmed duplicate." : "AI rejected duplicate.");
  return {
    status: dup ? "confirmed" : "rejected",
    reason,
    model,
  };
}

export type DuplicateRescanResult = {
  groups: DuplicateGroup[];
  groupCount: number;
  extraCount: number;
  truncated: boolean;
  aiEnabled: boolean;
  looseGroups: number;
  aiChecked: number;
  aiConfirmed: number;
  aiRejected: number;
  aiErrors: number;
  aiRemaining: number;
  aiCap: number;
};

/**
 * Pass 1 loose match → persist findings.
 * Pass 2 (optional): AI-verify all unreviewed/error findings in batches of AI_VERIFY_CAP.
 */
export async function runDuplicateRescan(opts?: {
  runAi?: boolean;
  limitGroups?: number;
  aiCap?: number;
}): Promise<DuplicateRescanResult> {
  const limitGroups = opts?.limitGroups ?? 500;
  const aiCap = opts?.aiCap ?? AI_VERIFY_CAP;
  const aiEnabled = opts?.runAi ?? isDupAiEnabled();

  const loose = findDuplicateGroups(10_000);
  reconcileLooseFindings(loose.groups);
  dropStaleDuplicateFindings();

  let aiChecked = 0;
  let aiConfirmed = 0;
  let aiRejected = 0;
  let aiErrors = 0;

  if (aiEnabled) {
    const attempted = new Set<number>();
    const update = getDb().prepare(
      `UPDATE ledger.duplicate_findings
       SET ai_status = ?, ai_at = ?, ai_reason = ?, ai_model = ?
       WHERE id = ?`,
    );

    for (;;) {
      const pending = loadFindingRows().filter(
        (f) =>
          (f.ai_status === "unreviewed" || f.ai_status === "error") && !attempted.has(f.id),
      );
      if (!pending.length) break;
      const batch = pending.slice(0, aiCap);
      const hydrated = hydrateGroupsFromFindings(batch, aiCap).groups;
      const byFindingId = new Map(
        hydrated.filter((g) => g.findingId != null).map((g) => [g.findingId!, g]),
      );

      for (const finding of batch) {
        attempted.add(finding.id);
        const group = byFindingId.get(finding.id);
        if (!group) {
          update.run("error", Date.now(), "Members missing or deleted.", null, finding.id);
          aiErrors += 1;
          aiChecked += 1;
          continue;
        }
        try {
          const result = await verifyFindingWithAi(group);
          update.run(result.status, Date.now(), result.reason, result.model, finding.id);
          if (result.status === "confirmed") aiConfirmed += 1;
          else aiRejected += 1;
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          update.run("error", Date.now(), msg.slice(0, 280), null, finding.id);
          aiErrors += 1;
        }
        aiChecked += 1;
      }
    }
    invalidatePossibleDuplicateCache();
  }

  const listed = listPersistedDuplicateGroups(limitGroups);
  refreshHintCacheFromFindings();

  return {
    ...listed,
    aiEnabled,
    looseGroups: loose.groupCount,
    aiChecked,
    aiConfirmed,
    aiRejected,
    aiErrors,
    aiRemaining: 0,
    aiCap,
  };
}

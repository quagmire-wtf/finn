import fs from "node:fs";
import path from "node:path";
import { domainFromUrl } from "./bank-logo";
import { captureBalanceSnapshot } from "./balance-snapshots";
import {
  assertLedgerWritable,
  countLinkedSimplefinAccounts,
  dedupeSimplefinAliases,
  ensureAccount,
  findArchivedAccount,
  getDb,
  getSetting,
  isAccountArchived,
  isAccountSyncTransactionsEnabled,
  listHoldings,
  listSimplefinTransactionSyncBridgeIds,
  relinkSimplefinAccount,
  replaceAccountHoldings,
  setSetting,
  type HoldingInput,
} from "./db";
import { applyRulesToTransactionIds } from "./rules";
import { getUnlockDek } from "./session-sync";
import { extractTxAssetCode } from "./tx-asset";
import { dropStaleDuplicateFindings } from "./tx-dedupe";
import { syncChildrenFromParent } from "./tx-splits";
import {
  loadEncryptedSimplefinUrl,
  saveEncryptedSimplefinUrl,
  vaultConfigured,
} from "./vault";

const CONFIG_PATH = () =>
  process.env.FINN_SIMPLEFIN_CONFIG || path.join(process.cwd(), "config", "simplefin.json");

const DAY = 86_400;
/**
 * Bridge warns (and may later hard-cap) when start→end exceeds ~45 days.
 * Hard protocol limit is 90; we stay under the recommended 45.
 */
const MAX_SPAN_DAYS = 44;
/** Lookback per /accounts request (under the 45-day recommendation). */
const WINDOW_DAYS = 40;
/** Overlap between adjacent first-sync windows so edge transactions aren't missed. */
const WINDOW_OVERLAP_DAYS = 5;
/** Soft ceiling before scheduled syncs back off; Bridge expects ≤24 /accounts calls per day. */
const DAILY_REQUEST_SOFT = 20;
const DAILY_REQUEST_HARD = 24;
const REQ_LOG_KEY = "simplefin_req_log";
/** Last unfiltered re-link pass (epoch sec); throttles the extra Bridge request. */
const RELINK_KEY = "simplefin_relink_at";

/** Calendar day in local timezone from epoch ms. */
function localDay(ms: number) {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
/**
 * First sync walks back in chunks. Most Bridge connections only return the newest window;
 * extra older windows stay cheap (empty) and help when an institution does expose more.
 */
const FIRST_SYNC_WINDOWS = 3;

export type SimplefinBridgeError = {
  code: string;
  msg: string;
  conn_id?: string;
  account_id?: string;
};

export type SyncSimplefinOpts = {
  /** Cron backs off near the daily quota; manual sync still tries and warns. */
  source?: "manual" | "cron";
  /**
   * Optional inclusive calendar range (YYYY-MM-DD, local).
   * Ignored for cron. Long ranges are chunked into ≤44-day windows with overlap.
   */
  startDate?: string;
  endDate?: string;
};

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Local midnight epoch seconds for YYYY-MM-DD. */
function dayStartSec(iso: string): number | null {
  if (!DAY_RE.test(iso)) return null;
  const [y, m, d] = iso.split("-").map(Number);
  if (![y, m, d].every((n) => Number.isFinite(n))) return null;
  return Math.floor(new Date(y, m - 1, d, 0, 0, 0, 0).getTime() / 1000);
}

/** Exclusive end: local midnight of the day after YYYY-MM-DD. */
function dayEndExclusiveSec(iso: string): number | null {
  const start = dayStartSec(iso);
  if (start == null) return null;
  return start + DAY;
}

/** Split [start, end) into Bridge-safe windows with ~5-day overlap. */
function windowsForRange(startSec: number, endSec: number): [number, number][] {
  if (!(endSec > startSec)) return [];
  const maxSpan = MAX_SPAN_DAYS * DAY;
  const overlap = WINDOW_OVERLAP_DAYS * DAY;
  const out: [number, number][] = [];
  let cursor = startSec;
  let guard = 0;
  while (cursor < endSec && guard < 64) {
    guard += 1;
    const chunkEnd = Math.min(cursor + maxSpan, endSec);
    out.push([cursor, chunkEnd]);
    if (chunkEnd >= endSec) break;
    const next = chunkEnd - overlap;
    cursor = next > cursor ? next : chunkEnd;
  }
  return out;
}

/** Strip markup / control chars before showing Bridge messages to users. */
export function sanitizeSimplefinMessage(raw: string, maxLen = 280) {
  let s = String(raw || "")
    .replace(/<[^>]*>/g, "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (s.length > maxLen) s = `${s.slice(0, maxLen - 1)}…`;
  return s;
}

function readRequestLog(): number[] {
  const now = Math.floor(Date.now() / 1000);
  let arr: number[] = [];
  try {
    const parsed = JSON.parse(getSetting(REQ_LOG_KEY, "[]"));
    if (Array.isArray(parsed)) arr = parsed.map(Number).filter((n) => Number.isFinite(n));
  } catch {
    arr = [];
  }
  return arr.filter((t) => now - t < DAY);
}

function noteSimplefinRequest() {
  const now = Math.floor(Date.now() / 1000);
  const next = [...readRequestLog(), now];
  setSetting(REQ_LOG_KEY, JSON.stringify(next));
  return next.length;
}

export function simplefinRequestCount24h() {
  return readRequestLog().length;
}

export function loadSimplefinAccessUrl() {
  try {
    const dek = getUnlockDek();
    if (dek && vaultConfigured()) {
      const fromVault = loadEncryptedSimplefinUrl(dek);
      if (fromVault) return fromVault;
    }
  } catch {
    /* fall through to legacy plaintext */
  }
  try {
    const raw = fs.readFileSync(CONFIG_PATH(), "utf8");
    const j = JSON.parse(raw);
    if (j?.accessUrl) return String(j.accessUrl).trim();
  } catch {
    /* ignore */
  }
  return getSetting("simplefin_access_url", "").trim();
}

export function saveSimplefinAccessUrl(url: string) {
  const accessUrl = url.trim();
  try {
    const dek = getUnlockDek();
    if (dek && vaultConfigured()) {
      saveEncryptedSimplefinUrl(dek, accessUrl);
      setSetting("simplefin_access_url", "");
      return;
    }
  } catch {
    /* fall through */
  }
  setSetting("simplefin_access_url", accessUrl);
  fs.mkdirSync(path.dirname(CONFIG_PATH()), { recursive: true });
  fs.writeFileSync(CONFIG_PATH(), `${JSON.stringify({ accessUrl }, null, 2)}\n`, "utf8");
}

/** Exchange a one-time SimpleFIN setup token for an access URL. */
export async function claimSetupToken(setupToken: string) {
  const raw = setupToken.trim();
  // Accept either the base64 setup token or a pasted claim URL.
  let claimUrl = raw;
  if (!/^https?:\/\//i.test(raw)) {
    try {
      claimUrl = Buffer.from(raw, "base64").toString("utf8");
    } catch {
      throw new Error("That doesn't look like a SimpleFIN setup token.");
    }
  }
  if (!/^https:\/\//i.test(claimUrl)) {
    throw new Error("That doesn't look like a SimpleFIN setup token.");
  }
  const res = await fetch(claimUrl, {
    method: "POST",
    headers: { "Content-Length": "0" },
    redirect: "manual",
  });
  if (res.status === 403) {
    throw new Error(
      "That setup token was already used or may be compromised. Create a new token in SimpleFIN Bridge for Finn, and disable the old one if you did not claim it yourself.",
    );
  }
  const text = (await res.text()).trim();
  const loc = res.headers.get("location") || "";
  const accessUrl = text.startsWith("http") ? text : loc;
  if (!accessUrl.startsWith("http")) {
    throw new Error(
      "SimpleFIN did not return an access URL. The setup token may already be used or compromised; create a new one in Bridge.",
    );
  }
  saveSimplefinAccessUrl(accessUrl);
  setSetting("simplefin_last_sync", "");
  return accessUrl;
}

type SfOrg = {
  domain?: string;
  name?: string;
  id?: string;
  "sfin-url"?: string;
  url?: string;
};

type SfConnection = {
  conn_id?: string;
  name?: string;
  org_id?: string;
  org_name?: string;
  org_url?: string;
  sfin_url?: string;
};

type SfHolding = {
  id?: string;
  created?: number | string;
  currency?: string;
  cost_basis?: string | number;
  description?: string;
  market_value?: string | number;
  purchase_price?: string | number;
  shares?: string | number;
  symbol?: string;
};

type SfAccount = {
  id?: string;
  name?: string;
  currency?: string;
  balance?: string | number;
  "available-balance"?: string | number;
  "balance-date"?: number | string;
  conn_id?: string;
  conn_name?: string;
  org?: SfOrg;
  holdings?: SfHolding[];
  transactions?: {
    id?: string;
    posted?: number | string;
    amount?: string | number;
    description?: string;
    payee?: string;
    memo?: string;
    extra?: unknown;
    pending?: boolean;
    transacted_at?: number | string;
  }[];
};

type SfAccountSet = {
  errlist?: unknown;
  errors?: unknown;
  accounts?: SfAccount[];
  connections?: SfConnection[];
};

function collectBridgeErrors(data: SfAccountSet | null | undefined): SimplefinBridgeError[] {
  const out: SimplefinBridgeError[] = [];
  const seen = new Set<string>();
  const push = (code: string, msg: string, extra?: { conn_id?: string; account_id?: string }) => {
    const clean = sanitizeSimplefinMessage(msg);
    if (!clean) return;
    const key = `${code}|${clean}|${extra?.conn_id || ""}|${extra?.account_id || ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      code: sanitizeSimplefinMessage(code, 64) || "gen.",
      msg: clean,
      ...(extra?.conn_id ? { conn_id: String(extra.conn_id) } : {}),
      ...(extra?.account_id ? { account_id: String(extra.account_id) } : {}),
    });
  };

  const list = Array.isArray(data?.errlist) ? data!.errlist : [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const e = item as Record<string, unknown>;
    push(String(e.code || "gen."), String(e.msg || e.message || ""), {
      conn_id: e.conn_id != null ? String(e.conn_id) : undefined,
      account_id: e.account_id != null ? String(e.account_id) : undefined,
    });
  }

  // Deprecated string list: still surface if Bridge sends it.
  const legacy = Array.isArray(data?.errors) ? data!.errors : [];
  for (const item of legacy) {
    if (typeof item === "string") push("gen.", item);
    else if (item && typeof item === "object") {
      const e = item as Record<string, unknown>;
      push(String(e.code || "gen."), String(e.msg || e.message || item));
    }
  }
  return out;
}

/** Normalize SimpleFIN epoch (sec or ms) to unix seconds. */
function epochSeconds(raw: number | string | null | undefined) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n > 1e12 ? Math.floor(n / 1000) : Math.floor(n);
}

function numericOrNull(raw: string | number | null | undefined) {
  if (raw == null || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/** Persist Bridge holdings when the account payload includes the array. */
function syncAccountHoldings(accountId: number, acct: SfAccount) {
  if (!Array.isArray(acct.holdings)) return;
  const bridgeAcctId = String(acct.id || "").trim() || String(accountId);
  const rows: HoldingInput[] = [];
  for (const h of acct.holdings) {
    const holdingId = String(h?.id || "").trim();
    if (!holdingId) continue;
    rows.push({
      external_id: `sf:${bridgeAcctId}:${holdingId}`,
      symbol: h.symbol,
      description: h.description,
      currency: h.currency,
      shares: numericOrNull(h.shares),
      market_value: numericOrNull(h.market_value),
      cost_basis: numericOrNull(h.cost_basis),
      purchase_price: numericOrNull(h.purchase_price),
      created_at: epochSeconds(h.created),
    });
  }
  replaceAccountHoldings(accountId, rows);
}

function connectionLabel(
  acct: SfAccount,
  connections: Map<string, SfConnection>,
): string {
  const conn = acct.conn_id ? connections.get(String(acct.conn_id)) : undefined;
  const fromConn = (conn?.org_name || conn?.name || "").trim();
  if (fromConn) return fromConn;
  const fromAccount = String(acct.conn_name || "").trim();
  if (fromAccount) return fromAccount;
  const fromOrg = (acct.org?.name || acct.org?.domain || "").trim();
  if (fromOrg) return fromOrg;
  return "";
}

function connectionsMap(data: { connections?: SfConnection[] }): Map<string, SfConnection> {
  const map = new Map<string, SfConnection>();
  for (const c of Array.isArray(data?.connections) ? data.connections : []) {
    if (c?.conn_id) map.set(String(c.conn_id), c);
  }
  return map;
}

async function fetchAccountSet(accessUrl: string, query: string): Promise<SfAccountSet> {
  const used = simplefinRequestCount24h();
  if (used >= DAILY_REQUEST_HARD) {
    throw new Error(
      `SimpleFIN daily request limit reached (${used}/${DAILY_REQUEST_HARD}). Try again later; Bridge may disable access if you keep exceeding the quota.`,
    );
  }

  const u = new URL(accessUrl);
  const auth =
    u.username || u.password
      ? "Basic " +
        Buffer.from(
          `${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`,
        ).toString("base64")
      : "";
  u.username = "";
  u.password = "";
  const endpoint = `${u.toString().replace(/\/+$/, "")}/accounts?${query}`;
  const res = await fetch(endpoint, {
    headers: auth ? { Authorization: auth } : {},
    signal: AbortSignal.timeout(60_000),
  });
  noteSimplefinRequest();
  if (res.status === 403) {
    throw new Error("SimpleFIN refused the connection. Reconnect with a new setup token.");
  }
  if (res.status === 402) {
    throw new Error(
      "SimpleFIN requires payment for this access URL (HTTP 402). Check your Bridge plan or reconnect.",
    );
  }
  if (!res.ok) throw new Error(`SimpleFIN answered ${res.status}.`);
  return (await res.json()) as SfAccountSet;
}

/**
 * Write institution labels from a Bridge account-set onto local accounts.
 * Also updates renamed/local aliases that still point at the Bridge account name.
 */
function applyConnectionLabels(payload: SfAccountSet) {
  const accounts: SfAccount[] = Array.isArray(payload?.accounts) ? payload.accounts : [];
  const connections = connectionsMap(payload);
  const db = getDb();
  const byExt = db.prepare(
    "SELECT id, bank_name, bank_domain, provider_name, archived FROM accounts WHERE external_id = ?",
  );
  const setMeta = db.prepare(
    `UPDATE accounts SET bank_name = ?, bank_domain = ?,
       provider_name = CASE WHEN trim(COALESCE(provider_name, '')) = '' THEN ? ELSE provider_name END
     WHERE id = ? AND archived = 0`,
  );
  // Link renamed locals that still know the Bridge account name.
  const setAliasMeta = db.prepare(
    `UPDATE accounts SET bank_name = ?, bank_domain = ?,
       provider_name = CASE WHEN trim(COALESCE(provider_name, '')) = '' THEN ? ELSE provider_name END
     WHERE id != ?
       AND archived = 0
       AND (
         provider_name = ?
         OR name = ?
         OR bank_name = ?
       )`,
  );
  const setDomainByLabel = db.prepare(
    `UPDATE accounts SET bank_domain = ?
     WHERE bank_name = ? AND bank_domain != ? AND archived = 0`,
  );

  let updated = 0;
  for (const acct of accounts) {
    const accountName = String(acct.name || "").trim();
    const conn = acct.conn_id ? connections.get(String(acct.conn_id)) : undefined;
    const label = connectionLabel(acct, connections);
    const domain =
      domainFromUrl(conn?.org_url) ||
      domainFromUrl(acct.org?.domain) ||
      domainFromUrl(acct.org?.url) ||
      "";
    if (!accountName || !label) continue;
    const externalId = acct.id ? `sf:${acct.id}` : null;
    if (!externalId) continue;

    const row = byExt.get(externalId) as
      | {
          id: number;
          bank_name: string;
          bank_domain: string;
          provider_name: string;
          archived: number;
        }
      | undefined;
    // Archived tombstones: ignore Bridge updates entirely.
    if (row && Number(row.archived) === 1) continue;
    if (
      findArchivedAccount({
        external_id: externalId,
        name: accountName,
        provider_name: accountName,
      })
    ) {
      continue;
    }
    const nextDomain = domain || row?.bank_domain || "";
    if (row) {
      setMeta.run(label, nextDomain, accountName, row.id);
      updated += 1;
      updated += Number(
        setAliasMeta.run(
          label,
          nextDomain,
          accountName,
          row.id,
          accountName,
          accountName,
          accountName,
        ).changes || 0,
      );
    } else {
      // Ensure aliases get provider_name + institution even before external_id is attached.
      updated += Number(
        db
          .prepare(
            `UPDATE accounts SET bank_name = ?, bank_domain = ?,
               provider_name = CASE WHEN trim(COALESCE(provider_name, '')) = '' THEN ? ELSE provider_name END
             WHERE archived = 0 AND (name = ? OR provider_name = ? OR bank_name = ?)`,
          )
          .run(label, domain, accountName, accountName, accountName, accountName).changes || 0,
      );
    }
    if (nextDomain) {
      updated += Number(setDomainByLabel.run(nextDomain, label, nextDomain).changes || 0);
    }
  }

  return { updated };
}

/**
 * Cheap balances-only label refresh (separate from full sync; costs a quota unit).
 */
export async function refreshConnectionLabels() {
  const accessUrl = loadSimplefinAccessUrl();
  if (!accessUrl) return { updated: 0, errors: [] as SimplefinBridgeError[] };

  let payload: SfAccountSet;
  try {
    payload = await fetchAccountSet(accessUrl, "version=2&balances-only=1");
  } catch {
    const now = Math.floor(Date.now() / 1000);
    payload = await fetchAccounts(accessUrl, now - DAY, now + DAY);
  }

  const { updated } = applyConnectionLabels(payload);
  // Balances-only payloads still include Bridge holdings; refresh positions here too.
  const connections = connectionsMap(payload);
  for (const acct of Array.isArray(payload?.accounts) ? payload.accounts : []) {
    const accountName = String(acct.name || "Account");
    const conn = acct.conn_id ? connections.get(String(acct.conn_id)) : undefined;
    const bankName = connectionLabel(acct, connections) || accountName;
    const bankDomain =
      domainFromUrl(conn?.org_url) ||
      domainFromUrl(acct.org?.domain) ||
      domainFromUrl(acct.org?.url) ||
      "";
    const externalId = acct.id ? `sf:${acct.id}` : null;
    if (
      findArchivedAccount({
        external_id: externalId,
        name: accountName,
        provider_name: accountName,
      })
    ) {
      continue;
    }
    const bal = Number(acct.balance);
    const account = ensureAccount({
      name: accountName,
      bank_name: bankName,
      bank_domain: bankDomain,
      provider_name: accountName,
      external_id: externalId,
      balance: Number.isFinite(bal) ? bal : null,
    });
    if (isAccountArchived(account)) continue;
    syncAccountHoldings(account.id, acct);
  }
  const deduped = dedupeSimplefinAliases();
  return { updated, merged: deduped.merged, errors: collectBridgeErrors(payload) };
}

async function fetchAccounts(
  accessUrl: string,
  startSec: number,
  endSec: number,
  bridgeAccountIds?: string[],
) {
  const params = new URLSearchParams({
    version: "2",
    pending: "1",
    "start-date": String(startSec),
    "end-date": String(endSec),
  });
  for (const id of bridgeAccountIds || []) {
    const clean = String(id || "").trim();
    if (clean) params.append("account", clean);
  }
  return fetchAccountSet(accessUrl, params.toString());
}

/** Banks often replace a pending id with a new posted id; allow a few days of date drift. */
const PENDING_MATCH_DAY_SLACK = 7;
const PENDING_AMOUNT_EPS = 0.005;

type PendingTxRow = {
  id: number;
  date: string;
  title: string;
  original_title: string | null;
  amount: number;
  account: string;
  notes: string;
  category_id: number | null;
  external_id: string;
};

type PostedCandidate = PendingTxRow & { external_id: string };

function normalizePayee(title: string) {
  return String(title || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Prefer frozen bank payee so user renames don't break pending→posted matching. */
function bankPayee(row: { original_title?: string | null; title: string }) {
  const original = String(row.original_title || "").trim();
  return original || String(row.title || "").trim();
}

function titlesSimilar(a: string, b: string) {
  const na = normalizePayee(a);
  const nb = normalizePayee(b);
  if (!na || !nb) return true;
  if (na === nb) return true;
  if (na.includes(nb) || nb.includes(na)) return true;
  const ta = new Set(na.split(/\s+/).filter((t) => t.length > 2));
  const tb = new Set(nb.split(/\s+/).filter((t) => t.length > 2));
  if (!ta.size || !tb.size) return na.slice(0, 8) === nb.slice(0, 8);
  for (const t of ta) if (tb.has(t)) return true;
  return false;
}

function dayDiff(a: string, b: string) {
  const [ay, am, ad] = a.split("-").map(Number);
  const [by, bm, bd] = b.split("-").map(Number);
  if (![ay, am, ad, by, bm, bd].every((n) => Number.isFinite(n))) return Infinity;
  return Math.abs(Date.UTC(ay, am - 1, ad) - Date.UTC(by, bm - 1, bd)) / 86_400_000;
}

function scorePendingMatch(
  candidate: PendingTxRow,
  pending: PendingTxRow,
  seenIds: Set<string>,
) {
  const days = dayDiff(candidate.date, pending.date);
  const candPayee = bankPayee(candidate);
  const pendingPayee = bankPayee(pending);
  const exactTitle = normalizePayee(candPayee) === normalizePayee(pendingPayee);
  const seenBoost = seenIds.has(candidate.external_id) ? 0 : 2;
  return days + (exactTitle ? 0 : 0.5) + seenBoost;
}

/**
 * When Bridge retires a pending id and emits a new posted id, absorb the pending
 * row into the posted twin (same account/amount, close date, similar *bank* payee).
 * Matching uses original_title so user renames don't create duplicates / drop edits.
 * Remaining unseen pending SimpleFIN rows are dropped (cancelled auths, etc.).
 * Only touches accounts included in this sync (skips archived / ignored).
 */
function reconcilePendingTransactions(
  seenIds: Set<string>,
  syncedAccounts: Set<string>,
): {
  matched: number;
  dropped: number;
  skipRuleIds: number[];
} {
  const db = getDb();
  const pendingRows = db
    .prepare(
      `SELECT id, date, title, original_title, amount, account, notes, category_id, external_id
       FROM ledger.transactions
       WHERE pending = 1
         AND parent_id IS NULL
         AND deleted_at IS NULL
         AND external_id IS NOT NULL
         AND trim(external_id) != ''
         AND external_id LIKE 'sf:%'
         AND instr(external_id, '#s') = 0`,
    )
    .all() as PendingTxRow[];

  const unseen = pendingRows.filter(
    (row) => !seenIds.has(row.external_id) && syncedAccounts.has(row.account),
  );
  if (!unseen.length) return { matched: 0, dropped: 0, skipRuleIds: [] };

  const findCandidates = db.prepare(
    `SELECT id, date, title, original_title, amount, account, notes, category_id, external_id
     FROM ledger.transactions
     WHERE pending = 0
       AND parent_id IS NULL
       AND deleted_at IS NULL
       AND account = ?
       AND ABS(amount - ?) < ?
       AND external_id IS NOT NULL
       AND trim(external_id) != ''
       AND external_id LIKE 'sf:%'
       AND instr(external_id, '#s') = 0
       AND id != ?`,
  );
  const patchKeeper = db.prepare(
    `UPDATE ledger.transactions SET
       category_id = CASE WHEN ? IS NOT NULL THEN ? ELSE category_id END,
       notes = CASE
         WHEN trim(COALESCE(notes, '')) = '' AND trim(?) != '' THEN ?
         ELSE notes
       END,
       -- Keep the user's rename from the pending row when they changed display title.
       title = CASE WHEN ? IS NOT NULL THEN ? ELSE title END,
       original_title = CASE
         WHEN trim(COALESCE(original_title, '')) = '' AND trim(?) != '' THEN ?
         ELSE original_title
       END
     WHERE id = ?`,
  );
  const moveTags = db.prepare(
    `INSERT OR IGNORE INTO ledger.transaction_tags (transaction_id, tag_id)
     SELECT ?, tag_id FROM ledger.transaction_tags WHERE transaction_id = ?`,
  );
  const delTx = db.prepare("DELETE FROM ledger.transactions WHERE id = ?");

  let matched = 0;
  let dropped = 0;
  const skipRuleIds: number[] = [];
  const usedKeepers = new Set<number>();

  for (const pending of unseen) {
    const pendingPayee = bankPayee(pending);
    const candidates = (findCandidates.all(
      pending.account,
      pending.amount,
      PENDING_AMOUNT_EPS,
      pending.id,
    ) as PostedCandidate[])
      .filter((c) => !usedKeepers.has(c.id))
      .filter((c) => dayDiff(c.date, pending.date) <= PENDING_MATCH_DAY_SLACK)
      .filter((c) => titlesSimilar(bankPayee(c), pendingPayee))
      .map((c) => ({ c, score: scorePendingMatch(c, pending, seenIds) }))
      .sort((a, b) => a.score - b.score || a.c.id - b.c.id);

    const best = candidates[0]?.c;
    if (best) {
      usedKeepers.add(best.id);
      const cat = pending.category_id;
      const renamed =
        normalizePayee(pending.title) !== normalizePayee(pendingPayee)
          ? pending.title
          : null;
      const pendingOriginal = String(pending.original_title || "").trim();
      patchKeeper.run(
        cat,
        cat,
        pending.notes || "",
        pending.notes || "",
        renamed,
        renamed,
        pendingOriginal,
        pendingOriginal,
        best.id,
      );
      moveTags.run(best.id, pending.id);
      delTx.run(pending.id);
      matched += 1;
      // User already categorized the pending row; don't let import rules overwrite it.
      if (cat != null) skipRuleIds.push(best.id);
    } else {
      delTx.run(pending.id);
      dropped += 1;
    }
  }

  return { matched, dropped, skipRuleIds };
}

/**
 * Banks often emit a new posted id while the pending row still exists.
 * Rewrite the pending row onto the posted id (preserve user title/category)
 * instead of inserting a duplicate.
 */
function claimPendingTwin(input: {
  newExternalId: string;
  account: string;
  amount: number;
  date: string;
  bankTitle: string;
  postedAt: number | null;
  transactedAt: number | null;
  feedMemo: string;
  assetCode: string;
  usedPendingIds: Set<number>;
}): { id: number; oldExternalId: string; category_id: number | null } | null {
  const db = getDb();
  if (
    db
      .prepare("SELECT 1 AS n FROM ledger.transactions WHERE external_id = ? AND deleted_at IS NULL")
      .get(input.newExternalId)
  ) {
    return null;
  }
  const candidates = db
    .prepare(
      `SELECT id, date, title, original_title, amount, account, notes, category_id, external_id
       FROM ledger.transactions
       WHERE pending = 1
         AND parent_id IS NULL
         AND deleted_at IS NULL
         AND account = ?
         AND ABS(amount - ?) < ?
         AND external_id IS NOT NULL
         AND trim(external_id) != ''
         AND external_id LIKE 'sf:%'
         AND instr(external_id, '#s') = 0`,
    )
    .all(input.account, input.amount, PENDING_AMOUNT_EPS) as PendingTxRow[];

  const ranked = candidates
    .filter((c) => !input.usedPendingIds.has(c.id))
    .filter((c) => dayDiff(c.date, input.date) <= PENDING_MATCH_DAY_SLACK)
    .filter((c) => titlesSimilar(bankPayee(c), input.bankTitle))
    .map((c) => {
      const days = dayDiff(c.date, input.date);
      const exact = normalizePayee(bankPayee(c)) === normalizePayee(input.bankTitle);
      return { c, score: days + (exact ? 0 : 0.5) };
    })
    .sort((a, b) => a.score - b.score || a.c.id - b.c.id);

  const best = ranked[0]?.c;
  if (!best) return null;

  db.prepare(
    `UPDATE ledger.transactions SET
       external_id = ?,
       pending = 0,
       posted_at = COALESCE(?, posted_at),
       transacted_at = COALESCE(?, transacted_at),
       date = ?,
       original_title = CASE
         WHEN trim(COALESCE(original_title, '')) = '' THEN ?
         ELSE original_title
       END,
       feed_memo = CASE
         WHEN trim(?) != '' THEN ?
         ELSE feed_memo
       END,
       asset_code = CASE
         WHEN trim(?) != '' THEN ?
         ELSE asset_code
       END
     WHERE id = ?`,
  ).run(
    input.newExternalId,
    input.postedAt,
    input.transactedAt,
    input.date,
    input.bankTitle,
    input.feedMemo,
    input.feedMemo,
    input.assetCode,
    input.assetCode,
    best.id,
  );

  return {
    id: best.id,
    oldExternalId: best.external_id,
    category_id: best.category_id,
  };
}

export async function syncSimplefin(opts: SyncSimplefinOpts = {}) {
  assertLedgerWritable();
  const source = opts.source === "cron" ? "cron" : "manual";
  const accessUrl = loadSimplefinAccessUrl();
  if (!accessUrl) throw new Error("Connect SimpleFIN in Settings first.");

  const usedBefore = simplefinRequestCount24h();
  if (source === "cron" && usedBefore >= DAILY_REQUEST_SOFT) {
    return {
      skipped: true,
      reason: "rate_limit",
      accounts: 0,
      imported: 0,
      pending_matched: 0,
      pending_dropped: 0,
      rules_applied: 0,
      windows: 0,
      merged: 0,
      requests_24h: usedBefore,
      errors: [
        {
          code: "gen.api",
          msg: sanitizeSimplefinMessage(
            `Scheduled sync skipped: ${usedBefore}/${DAILY_REQUEST_HARD} SimpleFIN requests used in the last 24h.`,
          ),
        },
      ] as SimplefinBridgeError[],
      warnings: [] as string[],
    };
  }

  const now = Math.floor(Date.now() / 1000);
  const last = Number(getSetting("simplefin_last_sync", "0")) || 0;
  // last_sync is stored as ms; normalize to seconds if needed.
  const lastSec = last > 1e12 ? Math.floor(last / 1000) : last;
  const stepDays = Math.max(1, WINDOW_DAYS - WINDOW_OVERLAP_DAYS);

  const customStart = source === "manual" ? String(opts.startDate || "").trim() : "";
  const customEnd = source === "manual" ? String(opts.endDate || "").trim() : "";
  const hasCustomRange = Boolean(customStart || customEnd);

  const windows: [number, number][] = [];
  if (hasCustomRange) {
    if (!customStart || !customEnd) {
      throw new Error("Choose both a From and To date for a custom sync range.");
    }
    const rangeStart = dayStartSec(customStart);
    const rangeEnd = dayEndExclusiveSec(customEnd);
    if (rangeStart == null || rangeEnd == null) {
      throw new Error("Dates must be YYYY-MM-DD.");
    }
    if (rangeEnd <= rangeStart) {
      throw new Error("To date must be on or after From date.");
    }
    windows.push(...windowsForRange(rangeStart, rangeEnd));
    if (!windows.length) {
      throw new Error("That date range produced no sync windows.");
    }
    const remaining = DAILY_REQUEST_HARD - usedBefore;
    if (windows.length > remaining) {
      throw new Error(
        `That range needs ${windows.length} SimpleFIN requests, but only ${Math.max(0, remaining)} remain today (${usedBefore}/${DAILY_REQUEST_HARD} used). Narrow the dates or try tomorrow.`,
      );
    }
  } else if (!lastSec) {
    // Walk back in WINDOW_DAYS chunks; adjacent windows overlap by ~5 days.
    for (let i = FIRST_SYNC_WINDOWS; i > 0; i--) {
      const end = now - (i - 1) * stepDays * DAY + (i === 1 ? DAY : 0);
      const start = end - WINDOW_DAYS * DAY;
      windows.push([start, end]);
    }
  } else {
    // Re-pull a recent window each sync (already overlaps prior runs; no extra padding).
    windows.push([now - WINDOW_DAYS * DAY, now + DAY]);
  }

  // Cron uses a single window to stay near Bridge's ~24/day expectation.
  if (source === "cron" && windows.length > 1) {
    windows.splice(0, windows.length - 1);
  }

  const db = getDb();
  const linkedCount = countLinkedSimplefinAccounts(db);
  const syncBridgeIds = listSimplefinTransactionSyncBridgeIds(db);
  // First discovery (no linked rows yet): fetch all. Otherwise only query opted-in accounts.
  const accountFilter = linkedCount > 0 ? syncBridgeIds : undefined;
  if (linkedCount > 0 && syncBridgeIds.length === 0) {
    return {
      skipped: true,
      reason: "no_sync_accounts",
      accounts: 0,
      imported: 0,
      pending_matched: 0,
      pending_dropped: 0,
      rules_applied: 0,
      windows: 0,
      merged: 0,
      requests_24h: usedBefore,
      errors: [
        {
          code: "gen.api",
          msg: sanitizeSimplefinMessage(
            "No accounts have SimpleFIN transaction sync enabled. Turn it on from the Accounts page.",
          ),
        },
      ] as SimplefinBridgeError[],
      warnings: [] as string[],
    };
  }

  const exists = db.prepare(
    "SELECT 1 AS n FROM ledger.transactions WHERE external_id = ? AND deleted_at IS NULL",
  );
  const insert = db.prepare(
    `INSERT INTO ledger.transactions (date, title, original_title, amount, category_id, account, notes, feed_memo, asset_code, external_id, created_at, posted_at, transacted_at, pending)
     VALUES (?, ?, ?, ?, NULL, ?, '', ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(external_id) DO UPDATE SET
       pending = excluded.pending,
       -- Capture bank payee once if we never stored it; never clobber display title.
       original_title = CASE
         WHEN trim(COALESCE(transactions.original_title, '')) = '' THEN excluded.original_title
         ELSE transactions.original_title
       END,
       feed_memo = CASE
         WHEN trim(excluded.feed_memo) != '' THEN excluded.feed_memo
         ELSE transactions.feed_memo
       END,
       asset_code = CASE
         WHEN trim(excluded.asset_code) != '' THEN excluded.asset_code
         ELSE transactions.asset_code
       END,
       posted_at = CASE
         WHEN excluded.posted_at IS NOT NULL THEN excluded.posted_at
         ELSE transactions.posted_at
       END,
       transacted_at = CASE
         WHEN excluded.transacted_at IS NOT NULL THEN excluded.transacted_at
         ELSE transactions.transacted_at
       END,
       date = CASE
         WHEN excluded.posted_at IS NOT NULL THEN excluded.date
         WHEN excluded.pending = 1 THEN excluded.date
         ELSE transactions.date
       END`,
  );

  let imported = 0;
  let accountsSeen = 0;
  const createdAt = Date.now();
  const accountIds = new Set<string>();
  const syncedAccountNames = new Set<string>();
  const newTxIds: number[] = [];
  const seenExternalIds = new Set<string>();
  /** Pending external_ids rewritten onto a posted id this sync; skip if the bank still sends them. */
  const absorbedPendingExternalIds = new Set<string>();
  const usedPendingClaimIds = new Set<number>();
  const bridgeErrors: SimplefinBridgeError[] = [];
  const warnings: string[] = [];

  const returnedBridgeIds = new Set<string>();
  const relinkedNames: string[] = [];

  /**
   * Import one /accounts payload. With `relinkStale`, only Bridge accounts that replace a
   * vanished link (reconnect issued new ids) are adopted; every other account is ignored.
   */
  const ingest = (data: SfAccountSet, relinkStale?: Set<string>) => {
    bridgeErrors.push(...collectBridgeErrors(data));
    // Labels come from the same /accounts payloads as transactions (no extra balances-only hit).
    if (!relinkStale) applyConnectionLabels(data);
    const accounts: SfAccount[] = Array.isArray(data?.accounts) ? data.accounts : [];
    const connections = connectionsMap(data);
    for (const acct of accounts) {
      if (acct.id) returnedBridgeIds.add(String(acct.id));
      const accountName = String(acct.name || "Account");
      const conn = acct.conn_id ? connections.get(String(acct.conn_id)) : undefined;
      const bankName = connectionLabel(acct, connections) || accountName;
      const bankDomain =
        domainFromUrl(conn?.org_url) ||
        domainFromUrl(acct.org?.domain) ||
        domainFromUrl(acct.org?.url) ||
        "";
      const externalId = acct.id ? `sf:${acct.id}` : null;
      if (relinkStale) {
        if (!externalId) continue;
        const relinked = relinkSimplefinAccount({
          newExternalId: externalId,
          providerName: accountName,
          bankName,
          staleBridgeIds: relinkStale,
        });
        if (!relinked) continue;
        relinkedNames.push(relinked.name);
      }
      if (
        findArchivedAccount({
          external_id: externalId,
          name: accountName,
          provider_name: accountName,
        })
      ) {
        continue;
      }
      const bal = Number(acct.balance);
      const account = ensureAccount({
        name: accountName,
        bank_name: bankName,
        bank_domain: bankDomain,
        provider_name: accountName,
        external_id: externalId,
        balance: Number.isFinite(bal) ? bal : null,
      });
      if (isAccountArchived(account)) continue;
      // Holdings are independent of transaction sync preference.
      syncAccountHoldings(account.id, acct);
      // Belt-and-suspenders: never import txs when the account opted out.
      if (!isAccountSyncTransactionsEnabled(account)) continue;
      accountIds.add(String(account.id));
      syncedAccountNames.add(account.name);
      const holdingSymbols = listHoldings({ accountId: account.id }).map((h) => h.symbol);
      for (const t of acct.transactions || []) {
        const id = t.id ? `sf:${acct.id || accountName}:${t.id}` : null;
        if (!id) continue;
        if (absorbedPendingExternalIds.has(id)) {
          seenExternalIds.add(id);
          continue;
        }
        seenExternalIds.add(id);
        const pending = t.pending === true || Number(t.posted) === 0;
        const postedAt = pending ? null : epochSeconds(t.posted);
        const transactedAt = epochSeconds(t.transacted_at);
        // Transaction date = posted day when settled; else transacted_at; else today.
        const date = postedAt
          ? localDay(postedAt * 1000)
          : transactedAt
            ? localDay(transactedAt * 1000)
            : localDay(Date.now());
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
        const amount = Number(t.amount);
        if (!Number.isFinite(amount)) continue;
        // SimpleFIN's field is still called payee; keep a frozen copy as original_title.
        const title = String(t.payee || t.description || "Transaction").trim() || "Transaction";
        const feedMemo = String(t.memo || "").trim();
        const assetCode = extractTxAssetCode({
          memo: feedMemo,
          extra: t.extra,
          description: t.description,
          payee: t.payee,
          holdingSymbols,
        });

        // Posted id replaces a pending authorization: reuse the pending row so a user
        // rename/categorization doesn't leave a twin.
        if (!pending && !exists.get(id)) {
          const claimed = claimPendingTwin({
            newExternalId: id,
            account: account.name,
            amount,
            date,
            bankTitle: title,
            postedAt,
            transactedAt,
            feedMemo,
            assetCode,
            usedPendingIds: usedPendingClaimIds,
          });
          if (claimed) {
            usedPendingClaimIds.add(claimed.id);
            absorbedPendingExternalIds.add(claimed.oldExternalId);
            seenExternalIds.add(claimed.oldExternalId);
            // Reused the pending row (keeps title/category); not a new import for rules.
            syncChildrenFromParent(claimed.id);
            continue;
          }
        }

        // Use display name so renames stick across syncs.
        const wasNew = !exists.get(id);
        insert.run(
          date,
          title,
          title,
          amount,
          account.name,
          feedMemo,
          assetCode,
          id,
          createdAt,
          postedAt,
          transactedAt,
          pending ? 1 : 0,
        );
        const row = db
          .prepare("SELECT id FROM ledger.transactions WHERE external_id = ? AND deleted_at IS NULL")
          .get(id) as { id: number } | undefined;
        const rowId = Number(row?.id);
        if (wasNew) {
          imported += 1;
          if (Number.isInteger(rowId) && rowId > 0) newTxIds.push(rowId);
        } else if (Number.isInteger(rowId) && rowId > 0) {
          // Keep split legs aligned with the bank shell's date/account/timestamps.
          syncChildrenFromParent(rowId);
        }
      }
    }
    accountsSeen = Math.max(accountsSeen, accountIds.size);
  };

  for (const [start, end] of windows) {
    // Stay under Bridge's recommended ~45-day range (hard cap is 90).
    const span = end - start;
    const safeEnd = span > MAX_SPAN_DAYS * DAY ? start + MAX_SPAN_DAYS * DAY : end;
    ingest(await fetchAccounts(accessUrl, start, safeEnd, accountFilter));
  }

  // A filtered request silently drops ids Bridge no longer knows (e.g. after deleting and
  // re-adding a connection). Pull once unfiltered so those Finn rows can adopt the new ids.
  const missingBridgeIds = (accountFilter || []).filter((id) => !returnedBridgeIds.has(id));
  if (missingBridgeIds.length) {
    const lastRelink = Number(getSetting(RELINK_KEY, "0")) || 0;
    const minGap = source === "cron" ? DAY : 600;
    const budget = source === "cron" ? DAILY_REQUEST_SOFT : DAILY_REQUEST_HARD;
    if (now - lastRelink >= minGap && simplefinRequestCount24h() < budget) {
      setSetting(RELINK_KEY, String(now));
      ingest(
        await fetchAccounts(accessUrl, now - WINDOW_DAYS * DAY, now + DAY),
        new Set(missingBridgeIds),
      );
    }
  }
  if (relinkedNames.length) {
    warnings.push(
      sanitizeSimplefinMessage(
        `Re-linked ${relinkedNames.join(", ")} to ${relinkedNames.length === 1 ? "its" : "their"} reconnected SimpleFIN account${relinkedNames.length === 1 ? "" : "s"}.`,
      ),
    );
  }

  const reconciled = reconcilePendingTransactions(seenExternalIds, syncedAccountNames);
  const skipRules = new Set(reconciled.skipRuleIds);
  const ruleTargets = newTxIds.filter((id) => !skipRules.has(id));
  const rulesApplied = ruleTargets.length ? applyRulesToTransactionIds(ruleTargets).applied : 0;

  const deduped = dedupeSimplefinAliases();
  dropStaleDuplicateFindings();
  captureBalanceSnapshot();
  setSetting("simplefin_last_sync", String(now));

  const requests24h = simplefinRequestCount24h();
  if (requests24h >= DAILY_REQUEST_SOFT) {
    warnings.push(
      sanitizeSimplefinMessage(
        `SimpleFIN usage is high: ${requests24h}/${DAILY_REQUEST_HARD} requests in the last 24h.`,
      ),
    );
  }

  // Dedupe bridge errors by message.
  const uniqueErrors: SimplefinBridgeError[] = [];
  const seenMsg = new Set<string>();
  for (const e of bridgeErrors) {
    const k = `${e.code}|${e.msg}`;
    if (seenMsg.has(k)) continue;
    seenMsg.add(k);
    uniqueErrors.push(e);
  }
  if (uniqueErrors.length) {
    setSetting("simplefin_last_errors", JSON.stringify(uniqueErrors.slice(0, 20)));
  } else {
    setSetting("simplefin_last_errors", "[]");
  }

  return {
    accounts: accountsSeen,
    imported,
    pending_matched: reconciled.matched,
    pending_dropped: reconciled.dropped,
    rules_applied: rulesApplied,
    windows: windows.length,
    merged: deduped.merged,
    requests_24h: requests24h,
    errors: uniqueErrors,
    warnings,
  };
}

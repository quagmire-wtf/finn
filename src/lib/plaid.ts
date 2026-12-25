import { inferAccountType, isManualAccount } from "./account-types";
import { captureBalanceSnapshot } from "./balance-snapshots";
import {
  assertLedgerWritable,
  countAccountHoldings,
  ensureAccount,
  getAccountProviderLink,
  getDb,
  getSetting,
  isAccountArchived,
  isAccountSyncTransactionsEnabled,
  isSimplefinExternalId,
  listAccountProviderLinks,
  replaceAccountHoldings,
  setSetting,
  upsertAccountProviderLink,
  type Account,
  type HoldingInput,
} from "./db";
import { plaidEnabled } from "./plaid-flag";
import { applyRulesToTransactionIds } from "./rules";
import { getUnlockDek } from "./session-sync";
import { titlesLooselyMatch } from "./tx-dedupe";
import { syncChildrenFromParent } from "./tx-splits";
import { softDeleteTransactions } from "./tx-trash";
import {
  loadEncryptedPlaidSecret,
  loadEncryptedPlaidTokens,
  saveEncryptedPlaidSecret,
  saveEncryptedPlaidTokens,
  vaultConfigured,
} from "./vault";

const FETCH_TIMEOUT_MS = 20_000;
const TRIAL_ITEM_LIMIT = 10;
const ITEMS_KEY = "plaid_items";
const PENDING_KEY = "plaid_pending_maps";
const CREATED_KEY = "plaid_items_created";

export type PlaidEnv = "sandbox" | "production";

export type PlaidItemRecord = {
  itemId: string;
  institutionId: string;
  institutionName: string;
  cursor: string;
  createdAt: number;
};

export type PlaidPendingAccount = {
  itemId: string;
  institutionId: string;
  institutionName: string;
  accountId: string;
  name: string;
  officialName: string;
  mask: string;
  type: string;
  subtype: string;
  suggestedAccountId: number | null;
};

type TokenMap = Record<string, string>;

type PlaidErrorBody = {
  error_code?: string;
  error_message?: string;
  display_message?: string;
};

function hostFor(env: PlaidEnv) {
  return env === "sandbox" ? "https://sandbox.plaid.com" : "https://production.plaid.com";
}

export function loadPlaidEnv(): PlaidEnv {
  const raw = String(process.env.FINN_PLAID_ENV || getSetting("plaid_env", "production"))
    .trim()
    .toLowerCase();
  return raw === "sandbox" ? "sandbox" : "production";
}

export function savePlaidEnv(env: string) {
  setSetting("plaid_env", env === "sandbox" ? "sandbox" : "production");
}

export function loadPlaidClientId() {
  return String(process.env.FINN_PLAID_CLIENT_ID || getSetting("plaid_client_id", "")).trim();
}

export function savePlaidClientId(clientId: string) {
  setSetting("plaid_client_id", clientId.trim());
}

export function loadPlaidSecret() {
  const env = String(process.env.FINN_PLAID_SECRET || "").trim();
  if (env) return env;
  try {
    const dek = getUnlockDek();
    if (dek && vaultConfigured()) {
      const fromVault = loadEncryptedPlaidSecret(dek);
      if (fromVault) return fromVault;
    }
  } catch {
    /* fall through */
  }
  return getSetting("plaid_secret", "").trim();
}

export function savePlaidSecret(secret: string) {
  const value = secret.trim();
  try {
    const dek = getUnlockDek();
    if (dek && vaultConfigured()) {
      saveEncryptedPlaidSecret(dek, value);
      return;
    }
  } catch {
    /* fall through */
  }
  setSetting("plaid_secret", value);
}

function loadTokenMap(): TokenMap {
  let raw = "";
  try {
    const dek = getUnlockDek();
    if (dek && vaultConfigured()) raw = loadEncryptedPlaidTokens(dek);
  } catch {
    raw = "";
  }
  if (!raw) raw = getSetting("plaid_access_tokens", "");
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as TokenMap;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveTokenMap(map: TokenMap) {
  const json = JSON.stringify(map);
  try {
    const dek = getUnlockDek();
    if (dek && vaultConfigured()) {
      saveEncryptedPlaidTokens(dek, json);
      return;
    }
  } catch {
    /* fall through */
  }
  setSetting("plaid_access_tokens", json);
}

export function loadPlaidItems(): PlaidItemRecord[] {
  try {
    const parsed = JSON.parse(getSetting(ITEMS_KEY, "[]"));
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((row) => ({
        itemId: String(row?.itemId || "").trim(),
        institutionId: String(row?.institutionId || "").trim(),
        institutionName: String(row?.institutionName || "").trim(),
        cursor: String(row?.cursor || ""),
        createdAt: Number(row?.createdAt) || 0,
      }))
      .filter((row) => row.itemId);
  } catch {
    return [];
  }
}

function savePlaidItems(items: PlaidItemRecord[]) {
  setSetting(ITEMS_KEY, JSON.stringify(items));
}

export function loadPlaidPendingMaps(): PlaidPendingAccount[] {
  try {
    const parsed = JSON.parse(getSetting(PENDING_KEY, "[]"));
    return Array.isArray(parsed) ? (parsed as PlaidPendingAccount[]) : [];
  } catch {
    return [];
  }
}

function savePlaidPendingMaps(rows: PlaidPendingAccount[]) {
  setSetting(PENDING_KEY, JSON.stringify(rows));
}

export function plaidItemsCreatedCount() {
  const stored = loadPlaidItems().length;
  const lifetime = Number(getSetting(CREATED_KEY, "0")) || 0;
  return Math.max(stored, lifetime);
}

export function plaidConfigured() {
  return Boolean(loadPlaidClientId() && loadPlaidSecret());
}

export function plaidStatusPayload() {
  if (!plaidEnabled()) return { enabled: false as const };
  const items = loadPlaidItems();
  const pending = loadPlaidPendingMaps();
  return {
    enabled: true as const,
    configured: plaidConfigured(),
    clientId: loadPlaidClientId(),
    hasSecret: Boolean(loadPlaidSecret()),
    env: loadPlaidEnv(),
    items: items.map((item) => ({
      itemId: item.itemId,
      institutionId: item.institutionId,
      institutionName: item.institutionName,
    })),
    itemCount: items.length,
    itemsCreated: plaidItemsCreatedCount(),
    itemLimit: TRIAL_ITEM_LIMIT,
    lastSync: getSetting("plaid_last_sync", ""),
    lastError: getSetting("plaid_last_error", ""),
    pending,
    configPath: vaultConfigured() ? "encrypted in database" : "settings database",
  };
}

function sanitizePlaidMessage(raw: string, maxLen = 280) {
  let s = String(raw || "")
    .replace(/<[^>]*>/g, "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (s.length > maxLen) s = `${s.slice(0, maxLen - 1)}...`;
  return s;
}

async function plaidPost<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const clientId = loadPlaidClientId();
  const secret = loadPlaidSecret();
  if (!clientId || !secret) throw new Error("Add Plaid keys in Settings first.");
  const res = await fetch(`${hostFor(loadPlaidEnv())}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: clientId, secret, ...body }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  const json = (await res.json().catch(() => ({}))) as T & PlaidErrorBody;
  if (!res.ok) {
    const msg =
      json.display_message || json.error_message || json.error_code || `Plaid answered ${res.status}.`;
    const err = new Error(sanitizePlaidMessage(String(msg))) as Error & { code?: string };
    err.code = String(json.error_code || "");
    throw err;
  }
  return json;
}

function plaidErrorCode(err: unknown) {
  if (err && typeof err === "object" && "code" in err) return String((err as { code?: string }).code || "");
  return "";
}

function plaidAccountType(type: string, subtype: string, name: string) {
  const t = `${type} ${subtype}`.toLowerCase();
  if (t.includes("credit")) return "credit_card";
  if (t.includes("loan") || t.includes("mortgage")) return "loan";
  if (t.includes("investment") || t.includes("brokerage") || t.includes("401") || t.includes("ira")) {
    return "investment";
  }
  if (t.includes("depository") || t.includes("checking") || t.includes("savings")) return "depository";
  return inferAccountType(name);
}

function extractLast4(raw: string) {
  const m = String(raw || "").match(/(\d{4})(?!.*\d)/);
  return m ? m[1] : "";
}

function daysApart(a: string, b: string) {
  const da = Date.parse(`${String(a).slice(0, 10)}T00:00:00`);
  const db = Date.parse(`${String(b).slice(0, 10)}T00:00:00`);
  if (!Number.isFinite(da) || !Number.isFinite(db)) return Number.NaN;
  return Math.abs(Math.round((da - db) / 86_400_000));
}

function localDayFromIso(raw: string | null | undefined) {
  const s = String(raw || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : "";
}

function finnAmountFromPlaid(amount: number) {
  return Math.round(-Number(amount) * 100) / 100;
}

function finnBalanceFromPlaid(accountType: string, current: number | null | undefined) {
  if (current == null || !Number.isFinite(Number(current))) return null;
  const n = Number(current);
  if (accountType === "credit_card" || accountType === "loan") return -n;
  return n;
}

function suggestFinnAccount(opts: {
  name: string;
  officialName: string;
  mask: string;
  type: string;
  institutionName: string;
}): number | null {
  const db = getDb();
  const rows = db
    .prepare("SELECT * FROM accounts WHERE COALESCE(archived, 0) = 0")
    .all() as Account[];
  const wantType = plaidAccountType(opts.type, "", opts.name);
  const last4 = opts.mask || extractLast4(opts.name) || extractLast4(opts.officialName);
  const inst = opts.institutionName.trim().toLowerCase();
  let best: { id: number; score: number } | null = null;
  for (const row of rows) {
    if (isManualAccount(row)) continue;
    let score = 0;
    const hay = `${row.name} ${row.provider_name} ${row.bank_name}`.toLowerCase();
    if (last4 && (hay.includes(last4) || row.name.endsWith(last4))) score += 3;
    if (wantType && row.account_type === wantType) score += 1;
    if (inst && (row.bank_name || "").toLowerCase().includes(inst)) score += 2;
    const names = [opts.name, opts.officialName].map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (names.some((n) => n === row.name.toLowerCase() || n === (row.provider_name || "").toLowerCase())) {
      score += 4;
    }
    if (score >= 4 && (!best || score > best.score)) best = { id: row.id, score };
  }
  return best?.id ?? null;
}

async function institutionMeta(institutionId: string) {
  if (!institutionId) return { name: "", domain: "" };
  try {
    const data = await plaidPost<{
      institution?: { name?: string; url?: string };
    }>("/institutions/get_by_id", {
      institution_id: institutionId,
      country_codes: ["US"],
    });
    const name = String(data.institution?.name || "").trim();
    let domain = "";
    const url = String(data.institution?.url || "").trim();
    if (url) {
      try {
        domain = new URL(url.startsWith("http") ? url : `https://${url}`).hostname.replace(/^www\./, "");
      } catch {
        domain = "";
      }
    }
    return { name, domain };
  } catch {
    return { name: "", domain: "" };
  }
}

export async function createPlaidLinkToken(opts?: { itemId?: string }) {
  if (!plaidEnabled()) throw new Error("Plaid is disabled.");
  if (!plaidConfigured()) throw new Error("Add Plaid keys in Settings first.");
  const itemId = String(opts?.itemId || "").trim();
  const body: Record<string, unknown> = {
    user: { client_user_id: "finn-local" },
    client_name: "Finn",
    country_codes: ["US"],
    language: "en",
  };
  if (itemId) {
    const token = loadTokenMap()[itemId];
    if (!token) throw new Error("That Plaid connection is missing its access token.");
    body.access_token = token;
    body.additional_consented_products = ["liabilities"];
  } else {
    if (plaidItemsCreatedCount() >= TRIAL_ITEM_LIMIT) {
      throw new Error(
        "Plaid Trial allows 10 connections. Removing a connection does not free a Trial slot.",
      );
    }
    body.products = ["transactions"];
    body.optional_products = ["investments"];
    body.required_if_supported_products = ["liabilities"];
    body.transactions = { days_requested: 90 };
  }
  const data = await plaidPost<{ link_token?: string }>("/link/token/create", body);
  const linkToken = String(data.link_token || "").trim();
  if (!linkToken) throw new Error("Plaid did not return a Link token.");
  return { linkToken };
}

export async function exchangePlaidPublicToken(publicToken: string) {
  if (!plaidEnabled()) throw new Error("Plaid is disabled.");
  const token = publicToken.trim();
  if (!token) throw new Error("Missing Plaid public token.");
  const exchanged = await plaidPost<{ access_token?: string; item_id?: string }>(
    "/item/public_token/exchange",
    { public_token: token },
  );
  const accessToken = String(exchanged.access_token || "").trim();
  const itemId = String(exchanged.item_id || "").trim();
  if (!accessToken || !itemId) throw new Error("Plaid did not return an access token.");

  const tokens = loadTokenMap();
  const isNew = !tokens[itemId];
  tokens[itemId] = accessToken;
  saveTokenMap(tokens);

  const item = await plaidPost<{ item?: { institution_id?: string } }>("/item/get", {
    access_token: accessToken,
  });
  const institutionId = String(item.item?.institution_id || "").trim();
  const meta = await institutionMeta(institutionId);
  const accounts = await plaidPost<{
    accounts?: Array<{
      account_id?: string;
      name?: string;
      official_name?: string;
      mask?: string;
      type?: string;
      subtype?: string;
    }>;
  }>("/accounts/get", { access_token: accessToken });

  const items = loadPlaidItems().filter((row) => row.itemId !== itemId);
  items.push({
    itemId,
    institutionId,
    institutionName: meta.name || "Plaid",
    cursor: "",
    createdAt: Date.now(),
  });
  savePlaidItems(items);
  if (isNew) {
    setSetting(CREATED_KEY, String((Number(getSetting(CREATED_KEY, "0")) || 0) + 1));
  }

  const pending = (accounts.accounts || [])
    .map((acct) => {
      const accountId = String(acct.account_id || "").trim();
      if (!accountId) return null;
      const name = String(acct.name || acct.official_name || "Account").trim() || "Account";
      const officialName = String(acct.official_name || "").trim();
      const mask = String(acct.mask || "").trim();
      const type = String(acct.type || "").trim();
      const subtype = String(acct.subtype || "").trim();
      return {
        itemId,
        institutionId,
        institutionName: meta.name || "Plaid",
        accountId,
        name,
        officialName,
        mask,
        type,
        subtype,
        suggestedAccountId: suggestFinnAccount({
          name,
          officialName,
          mask,
          type,
          institutionName: meta.name,
        }),
      } satisfies PlaidPendingAccount;
    })
    .filter((row): row is PlaidPendingAccount => Boolean(row));

  const others = loadPlaidPendingMaps().filter((row) => row.itemId !== itemId);
  savePlaidPendingMaps([...others, ...pending]);
  return { itemId, institutionName: meta.name || "Plaid", pending };
}

export function mapPlaidAccounts(
  maps: Array<{ accountId: string; finnAccountId?: number | null; createNew?: boolean }>,
) {
  if (!plaidEnabled()) throw new Error("Plaid is disabled.");
  const pending = loadPlaidPendingMaps();
  const byId = new Map(pending.map((row) => [row.accountId, row]));
  const db = getDb();
  for (const map of maps) {
    const pendingRow = byId.get(String(map.accountId || "").trim());
    if (!pendingRow) continue;
    let account: Account | undefined;
    if (map.createNew || !map.finnAccountId) {
      const display = pendingRow.mask
        ? `${pendingRow.name} (${pendingRow.mask})`
        : pendingRow.name;
      account = ensureAccount({
        name: display,
        bank_name: pendingRow.institutionName || pendingRow.name,
        provider_name: pendingRow.officialName || pendingRow.name,
        external_id: `plaid:${pendingRow.accountId}`,
        account_type: plaidAccountType(pendingRow.type, pendingRow.subtype, pendingRow.name),
      });
    } else {
      account = db.prepare("SELECT * FROM accounts WHERE id = ?").get(Number(map.finnAccountId)) as
        | Account
        | undefined;
      if (!account) throw new Error("Choose an existing Finn account to map onto.");
      if (isAccountArchived(account)) throw new Error("Restore that account before mapping Plaid.");
      if (isManualAccount(account)) throw new Error("Manual assets cannot take a Plaid mapping.");
    }
    upsertAccountProviderLink({
      accountId: account.id,
      provider: "plaid",
      providerAccountId: pendingRow.accountId,
      itemId: pendingRow.itemId,
      institutionId: pendingRow.institutionId,
      mask: pendingRow.mask,
    });
  }
  const mappedIds = new Set(maps.map((m) => String(m.accountId || "").trim()));
  savePlaidPendingMaps(pending.filter((row) => !mappedIds.has(row.accountId)));
  return { pending: loadPlaidPendingMaps() };
}

type GapTwin = {
  id: number;
  date: string;
  title: string;
  original_title: string;
  amount: number;
  pending: number;
  external_id: string | null;
};

function findGapFillTwin(opts: {
  account: string;
  amount: number;
  date: string;
  title: string;
}): GapTwin | null {
  const rows = getDb()
    .prepare(
      `SELECT id, date, title, original_title, amount, pending, external_id
       FROM ledger.transactions
       WHERE parent_id IS NULL AND deleted_at IS NULL AND account = ?
         AND ABS(amount - ?) < 0.005`,
    )
    .all(opts.account, opts.amount) as GapTwin[];
  const ranked = rows
    .filter((row) => daysApart(row.date, opts.date) <= 1)
    .filter((row) => titlesLooselyMatch(row.original_title || row.title, opts.title))
    .sort((a, b) => daysApart(a.date, opts.date) - daysApart(b.date, opts.date) || a.id - b.id);
  return ranked[0] || null;
}

function resolveMappedAccount(providerAccountId: string): Account | null {
  const link = getAccountProviderLink("plaid", providerAccountId);
  if (!link) return null;
  const row = getDb().prepare("SELECT * FROM accounts WHERE id = ?").get(link.account_id) as
    | Account
    | undefined;
  return row || null;
}

async function syncItemHoldings(item: PlaidItemRecord, accessToken: string) {
  let data: {
    holdings?: Array<{
      account_id?: string;
      security_id?: string;
      quantity?: number;
      institution_value?: number;
      cost_basis?: number | null;
      institution_price?: number | null;
    }>;
    securities?: Array<{
      security_id?: string;
      ticker_symbol?: string | null;
      name?: string | null;
      iso_currency_code?: string | null;
    }>;
  };
  try {
    data = await plaidPost("/investments/holdings/get", { access_token: accessToken });
  } catch {
    return;
  }
  const securities = new Map(
    (data.securities || []).map((s) => [String(s.security_id || ""), s]),
  );
  const byAccount = new Map<string, HoldingInput[]>();
  const agg = new Map<string, HoldingInput>();
  for (const h of data.holdings || []) {
    const accountId = String(h.account_id || "").trim();
    const securityId = String(h.security_id || "").trim();
    if (!accountId || !securityId) continue;
    const key = `${accountId}:${securityId}`;
    const sec = securities.get(securityId);
    const prev = agg.get(key);
    const shares = Number(h.quantity);
    const market = Number(h.institution_value);
    const cost = h.cost_basis == null ? null : Number(h.cost_basis);
    if (prev) {
      prev.shares = (Number(prev.shares) || 0) + (Number.isFinite(shares) ? shares : 0);
      prev.market_value = (Number(prev.market_value) || 0) + (Number.isFinite(market) ? market : 0);
      if (cost != null && Number.isFinite(cost)) {
        prev.cost_basis = (Number(prev.cost_basis) || 0) + cost;
      }
    } else {
      agg.set(key, {
        external_id: `plaid:${accountId}:${securityId}`,
        symbol: String(sec?.ticker_symbol || "").trim(),
        description: String(sec?.name || "").trim(),
        currency: String(sec?.iso_currency_code || "").trim(),
        shares: Number.isFinite(shares) ? shares : null,
        market_value: Number.isFinite(market) ? market : null,
        cost_basis: cost != null && Number.isFinite(cost) ? cost : null,
        purchase_price:
          h.institution_price != null && Number.isFinite(Number(h.institution_price))
            ? Number(h.institution_price)
            : null,
      });
    }
  }
  for (const [key, row] of agg) {
    const accountId = key.split(":")[0]!;
    const list = byAccount.get(accountId) || [];
    list.push(row);
    byAccount.set(accountId, list);
  }
  for (const [providerAccountId, rows] of byAccount) {
    const account = resolveMappedAccount(providerAccountId);
    if (!account || isAccountArchived(account)) continue;
    if (isSimplefinExternalId(account.external_id) && countAccountHoldings(account.id) > 0) {
      continue;
    }
    replaceAccountHoldings(account.id, rows);
  }
}

function isoDayOrNull(raw: unknown) {
  const s = String(raw || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function finiteOrNull(raw: unknown) {
  if (raw == null || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

function itemHasMappedCreditCard(itemId: string) {
  const db = getDb();
  for (const link of listAccountProviderLinks("plaid")) {
    if (link.item_id !== itemId) continue;
    const account = db.prepare("SELECT * FROM accounts WHERE id = ?").get(link.account_id) as
      | Account
      | undefined;
    if (account && !isAccountArchived(account) && account.account_type === "credit_card") return true;
  }
  return false;
}

/** Best-effort credit card bill dates. Failures stay on the Plaid item and never throw. */
async function syncItemLiabilities(item: PlaidItemRecord, accessToken: string): Promise<string[]> {
  if (!itemHasMappedCreditCard(item.itemId)) return [];
  let data: {
    liabilities?: {
      credit?: Array<{
        account_id?: string | null;
        is_overdue?: boolean | null;
        last_payment_amount?: number | null;
        last_payment_date?: string | null;
        last_statement_issue_date?: string | null;
        last_statement_balance?: number | null;
        minimum_payment_amount?: number | null;
        next_payment_due_date?: string | null;
      }> | null;
    } | null;
  };
  try {
    data = await plaidPost("/liabilities/get", { access_token: accessToken });
  } catch (e) {
    const code = plaidErrorCode(e);
    const label = item.institutionName || "Plaid";
    if (
      /ADDITIONAL_CONSENT_REQUIRED|PRODUCTS_NOT_SUPPORTED|INVALID_PRODUCT|NO_LIABILITY_ACCOUNTS/i.test(
        code,
      )
    ) {
      if (/NO_LIABILITY_ACCOUNTS/i.test(code)) return [];
      return [`${label}: Update this Plaid connection to pull credit card bill dates.`];
    }
    const msg = e instanceof Error ? e.message : String(e);
    return [`${label}: ${sanitizePlaidMessage(msg)}`];
  }

  const db = getDb();
  const now = Date.now();
  const update = db.prepare(
    `UPDATE accounts SET
       statement_balance = ?,
       statement_date = ?,
       payment_due_date = ?,
       minimum_payment = ?,
       last_payment_amount = ?,
       last_payment_date = ?,
       liability_overdue = ?,
       liabilities_synced_at = ?
     WHERE id = ?`,
  );
  for (const row of data.liabilities?.credit || []) {
    const providerAccountId = String(row.account_id || "").trim();
    if (!providerAccountId) continue;
    const account = resolveMappedAccount(providerAccountId);
    if (!account || isAccountArchived(account)) continue;
    if (account.account_type !== "credit_card") continue;
    update.run(
      finiteOrNull(row.last_statement_balance),
      isoDayOrNull(row.last_statement_issue_date),
      isoDayOrNull(row.next_payment_due_date),
      finiteOrNull(row.minimum_payment_amount),
      finiteOrNull(row.last_payment_amount),
      isoDayOrNull(row.last_payment_date),
      row.is_overdue ? 1 : 0,
      now,
      account.id,
    );
  }
  return [];
}

async function syncOneItem(item: PlaidItemRecord): Promise<{
  imported: number;
  skippedTwins: number;
  errors: string[];
}> {
  const accessToken = loadTokenMap()[item.itemId];
  if (!accessToken) throw new Error(`Missing access token for ${item.institutionName || "Plaid"}.`);
  const errors: string[] = [];
  let imported = 0;
  let skippedTwins = 0;
  const db = getDb();

  const accountsPayload = await plaidPost<{
    accounts?: Array<{
      account_id?: string;
      name?: string;
      official_name?: string;
      mask?: string;
      type?: string;
      subtype?: string;
      balances?: { current?: number | null };
    }>;
  }>("/accounts/get", { access_token: accessToken });

  for (const acct of accountsPayload.accounts || []) {
    const providerAccountId = String(acct.account_id || "").trim();
    if (!providerAccountId) continue;
    const account = resolveMappedAccount(providerAccountId);
    if (!account || isAccountArchived(account)) continue;
    const type = plaidAccountType(String(acct.type || ""), String(acct.subtype || ""), account.name);
    const bal = finnBalanceFromPlaid(type, acct.balances?.current ?? null);
    const simplefinOwnsBalance =
      isSimplefinExternalId(account.external_id) && account.balance != null;
    if (!simplefinOwnsBalance && bal != null) {
      db.prepare("UPDATE accounts SET balance = ? WHERE id = ?").run(bal, account.id);
    }
  }

  errors.push(...(await syncItemLiabilities(item, accessToken)));
  await syncItemHoldings(item, accessToken);

  const exists = db.prepare(
    "SELECT 1 AS n FROM ledger.transactions WHERE external_id = ? AND deleted_at IS NULL",
  );
  const insert = db.prepare(
    `INSERT INTO ledger.transactions (date, title, original_title, amount, category_id, account, notes, external_id, created_at, posted_at, transacted_at, pending)
     VALUES (?, ?, ?, ?, NULL, ?, '', ?, ?, ?, ?, ?)
     ON CONFLICT(external_id) DO UPDATE SET
       pending = excluded.pending,
       original_title = CASE
         WHEN trim(COALESCE(transactions.original_title, '')) = '' THEN excluded.original_title
         ELSE transactions.original_title
       END,
       posted_at = CASE WHEN excluded.posted_at IS NOT NULL THEN excluded.posted_at ELSE transactions.posted_at END,
       transacted_at = CASE WHEN excluded.transacted_at IS NOT NULL THEN excluded.transacted_at ELSE transactions.transacted_at END,
       date = CASE
         WHEN excluded.posted_at IS NOT NULL THEN excluded.date
         WHEN excluded.pending = 1 THEN excluded.date
         ELSE transactions.date
       END`,
  );

  const createdAt = Date.now();
  const newTxIds: number[] = [];
  let cursor = item.cursor || "";
  let hasMore = true;
  let guard = 0;
  const originalCursor = cursor;

  const applyAddedOrModified = (
    tx: {
      transaction_id?: string;
      account_id?: string;
      amount?: number;
      date?: string;
      authorized_date?: string | null;
      name?: string;
      merchant_name?: string | null;
      pending?: boolean;
      pending_transaction_id?: string | null;
    },
    modified: boolean,
  ) => {
    const providerAccountId = String(tx.account_id || "").trim();
    const txId = String(tx.transaction_id || "").trim();
    if (!providerAccountId || !txId) return;
    const account = resolveMappedAccount(providerAccountId);
    if (!account || isAccountArchived(account)) return;
    if (!isAccountSyncTransactionsEnabled(account)) return;
    const amountRaw = Number(tx.amount);
    if (!Number.isFinite(amountRaw)) return;
    const amount = finnAmountFromPlaid(amountRaw);
    const pending = Boolean(tx.pending);
    const date =
      localDayFromIso(tx.authorized_date) || localDayFromIso(tx.date) || localDayFromIso(new Date().toISOString());
    if (!date) return;
    const title =
      String(tx.merchant_name || tx.name || "Transaction").trim() || "Transaction";
    const externalId = `plaid:${txId}`;
    const pendingTwinId = String(tx.pending_transaction_id || "").trim();

    if (!pending && pendingTwinId) {
      const oldId = `plaid:${pendingTwinId}`;
      const pendingRow = db
        .prepare(
          "SELECT id FROM ledger.transactions WHERE external_id = ? AND deleted_at IS NULL",
        )
        .get(oldId) as { id: number } | undefined;
      if (pendingRow && !exists.get(externalId)) {
        db.prepare(
          `UPDATE ledger.transactions SET external_id = ?, pending = 0, date = ? WHERE id = ?`,
        ).run(externalId, date, pendingRow.id);
        syncChildrenFromParent(pendingRow.id);
        return;
      }
    }

    const gapFill = isSimplefinExternalId(account.external_id);
    if (gapFill && !exists.get(externalId) && !modified) {
      const twin = findGapFillTwin({ account: account.name, amount, date, title });
      if (twin) {
        skippedTwins += 1;
        return;
      }
    }

    const wasNew = !exists.get(externalId);
    insert.run(
      date,
      title,
      title,
      amount,
      account.name,
      externalId,
      createdAt,
      pending ? null : Math.floor(Date.now() / 1000),
      null,
      pending ? 1 : 0,
    );
    const row = db
      .prepare("SELECT id FROM ledger.transactions WHERE external_id = ? AND deleted_at IS NULL")
      .get(externalId) as { id: number } | undefined;
    const rowId = Number(row?.id);
    if (wasNew) {
      imported += 1;
      if (Number.isInteger(rowId) && rowId > 0) newTxIds.push(rowId);
    } else if (Number.isInteger(rowId) && rowId > 0) {
      syncChildrenFromParent(rowId);
    }
  };

  while (hasMore && guard < 40) {
    guard += 1;
    let page: {
      added?: unknown[];
      modified?: unknown[];
      removed?: Array<{ transaction_id?: string }>;
      next_cursor?: string;
      has_more?: boolean;
      error_code?: string;
    };
    try {
      page = await plaidPost("/transactions/sync", {
        access_token: accessToken,
        cursor: cursor || undefined,
        count: 500,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/MUTATION_DURING_PAGINATION/i.test(msg) && cursor !== originalCursor) {
        cursor = originalCursor;
        continue;
      }
      throw e;
    }
    for (const tx of page.added || []) applyAddedOrModified(tx as never, false);
    for (const tx of page.modified || []) applyAddedOrModified(tx as never, true);
    for (const removed of page.removed || []) {
      const txId = String(removed.transaction_id || "").trim();
      if (!txId) continue;
      const row = db
        .prepare(
          `SELECT id, account FROM ledger.transactions
           WHERE external_id = ? AND deleted_at IS NULL`,
        )
        .get(`plaid:${txId}`) as { id: number; account: string } | undefined;
      if (!row) continue;
      const acct = db.prepare("SELECT * FROM accounts WHERE name = ?").get(row.account) as
        | Account
        | undefined;
      if (acct && isSimplefinExternalId(acct.external_id)) continue;
      softDeleteTransactions([row.id]);
    }
    cursor = String(page.next_cursor || cursor);
    hasMore = Boolean(page.has_more);
  }

  const items = loadPlaidItems().map((row) =>
    row.itemId === item.itemId ? { ...row, cursor } : row,
  );
  savePlaidItems(items);

  if (newTxIds.length) applyRulesToTransactionIds(newTxIds);
  return { imported, skippedTwins, errors };
}

export async function syncPlaidBestEffort(): Promise<{
  skipped: boolean;
  reason?: string;
  imported: number;
  skippedTwins: number;
  errors: string[];
}> {
  if (!plaidEnabled()) {
    return { skipped: true, reason: "disabled", imported: 0, skippedTwins: 0, errors: [] };
  }
  if (!plaidConfigured()) {
    return { skipped: true, reason: "not_configured", imported: 0, skippedTwins: 0, errors: [] };
  }
  const items = loadPlaidItems();
  if (!items.length) {
    return { skipped: true, reason: "not_connected", imported: 0, skippedTwins: 0, errors: [] };
  }
  if (loadPlaidPendingMaps().length) {
    return {
      skipped: true,
      reason: "mapping_required",
      imported: 0,
      skippedTwins: 0,
      errors: ["Map Plaid accounts in Settings before syncing."],
    };
  }

  try {
    assertLedgerWritable();
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    setSetting("plaid_last_error", sanitizePlaidMessage(msg));
    return { skipped: true, reason: "read_only", imported: 0, skippedTwins: 0, errors: [msg] };
  }

  let imported = 0;
  let skippedTwins = 0;
  const errors: string[] = [];
  for (const item of items) {
    try {
      const result = await syncOneItem(item);
      imported += result.imported;
      skippedTwins += result.skippedTwins;
      errors.push(...result.errors);
    } catch (e) {
      const msg = sanitizePlaidMessage(
        `${item.institutionName || "Plaid"}: ${e instanceof Error ? e.message : String(e)}`,
      );
      errors.push(msg);
    }
  }
  captureBalanceSnapshot();
  setSetting("plaid_last_sync", String(Date.now()));
  setSetting("plaid_last_error", errors[0] || "");
  return { skipped: false, imported, skippedTwins, errors };
}

export function listPlaidLinkedAccountIds() {
  return new Set(listAccountProviderLinks("plaid").map((row) => row.account_id));
}

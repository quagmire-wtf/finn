/** Copilot Money CSV export → Finn ledger helpers. */

import { inferAccountType, isAccountType, type AccountType } from "@/lib/account-types";

/** Settings keys (I/O lives in the API route; keep this module browser-safe). */
export const COPILOT_CATEGORY_MAPPING_SETTING = "copilot_category_mapping";
export const COPILOT_ACCOUNT_MAPPING_SETTING = "copilot_account_mapping";

/** sessionStorage handoff from setup → Settings → Import after the desk boots. */
export const FINN_PENDING_COPILOT_IMPORT_KEY = "finn.pendingCopilotImport";

export type PendingCopilotImport = {
  fileName: string;
  csv: string;
};

export function stashPendingCopilotImport(fileName: string, csv: string) {
  if (typeof window === "undefined") return;
  try {
    const payload: PendingCopilotImport = {
      fileName: fileName.trim() || "copilot-export.csv",
      csv,
    };
    window.sessionStorage.setItem(FINN_PENDING_COPILOT_IMPORT_KEY, JSON.stringify(payload));
  } catch {
    /* quota / private mode */
  }
}

export function readPendingCopilotImport(): PendingCopilotImport | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(FINN_PENDING_COPILOT_IMPORT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingCopilotImport;
    if (!parsed?.csv || typeof parsed.csv !== "string") return null;
    return {
      fileName: String(parsed.fileName || "copilot-export.csv"),
      csv: parsed.csv,
    };
  } catch {
    return null;
  }
}

export function clearPendingCopilotImport() {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(FINN_PENDING_COPILOT_IMPORT_KEY);
  } catch {
    /* ignore */
  }
}

export type CopilotRow = {
  date: string;
  name: string;
  /** Original Copilot amount (positive = outflow). */
  amount: number;
  status: string;
  category: string;
  parentCategory: string;
  excluded: boolean;
  tags: string;
  type: string;
  account: string;
  accountMask: string;
  note: string;
  recurring: string;
  /** 0-based data row index in the file. */
  index: number;
};

export type CopilotSourceCategory = {
  key: string;
  name: string;
  parent: string;
  count: number;
  types: Record<string, number>;
  suggestedKind: "expense" | "income" | "transfer";
};

export type CopilotSourceAccount = {
  key: string;
  name: string;
  mask: string;
  count: number;
  suggestedType: AccountType;
};

export type CopilotMapping =
  | { action: "existing"; categoryId: number }
  | { action: "create"; name: string; icon?: string; kind?: "expense" | "income" | "transfer" }
  | { action: "skip" };

export type CopilotAccountMapping =
  | { action: "existing"; accountId: number }
  | { action: "create"; name: string; account_type?: AccountType; archived?: boolean }
  | { action: "skip" };

const UNCATEGORIZED_KEY = "__uncategorized__";
const NO_ACCOUNT_KEY = "__none__";

export function uncategorizedKey() {
  return UNCATEGORIZED_KEY;
}

export function noAccountKey() {
  return NO_ACCOUNT_KEY;
}

/** Stable, JSON-safe key (avoid null bytes; they break some transports). */
export function categoryKey(category: string, parent: string) {
  const name = category.trim();
  if (!name) return UNCATEGORIZED_KEY;
  return JSON.stringify([name, parent.trim()]);
}

export function categoryLabel(key: string, name: string, parent: string) {
  if (key === UNCATEGORIZED_KEY) return "Uncategorized";
  return parent.trim() ? `${name} · ${parent}` : name;
}

/** Stable key for Copilot account labels (empty → no account). */
export function accountKey(account: string) {
  const name = account.trim();
  if (!name) return NO_ACCOUNT_KEY;
  return JSON.stringify([name]);
}

export function accountLabel(key: string, name: string) {
  if (key === NO_ACCOUNT_KEY) return "No account";
  return name.trim() || "No account";
}

/** Minimal RFC4180-ish CSV parser (quoted fields, commas, CRLF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let i = 0;
  let inQuotes = false;
  const s = String(text || "").replace(/^\uFEFF/, "");

  while (i < s.length) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (ch === ",") {
      row.push(field);
      field = "";
      i += 1;
      continue;
    }
    if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i += 1;
      row.push(field);
      field = "";
      if (row.some((c) => c.trim() !== "") || rows.length === 0) rows.push(row);
      row = [];
      i += 1;
      continue;
    }
    field += ch;
    i += 1;
  }
  if (field.length || row.length) {
    row.push(field);
    if (row.some((c) => c.trim() !== "")) rows.push(row);
  }
  return rows;
}

function headerIndex(headers: string[]) {
  const map = new Map(headers.map((h, i) => [h.trim().toLowerCase(), i]));
  const need = (name: string) => {
    const i = map.get(name);
    if (i == null) throw new Error(`Missing CSV column: ${name}`);
    return i;
  };
  return {
    date: need("date"),
    name: need("name"),
    amount: need("amount"),
    status: map.get("status") ?? -1,
    category: map.get("category") ?? -1,
    parent: map.get("parent category") ?? -1,
    excluded: map.get("excluded") ?? -1,
    tags: map.get("tags") ?? -1,
    type: map.get("type") ?? -1,
    account: map.get("account") ?? -1,
    mask: map.get("account mask") ?? -1,
    note: map.get("note") ?? -1,
    recurring: map.get("recurring") ?? -1,
  };
}

function cell(row: string[], idx: number) {
  if (idx < 0 || idx >= row.length) return "";
  return String(row[idx] ?? "").trim();
}

function parseBool(raw: string) {
  const v = raw.trim().toLowerCase();
  return v === "true" || v === "1" || v === "yes";
}

export function parseCopilotCsv(text: string): CopilotRow[] {
  const table = parseCsv(text);
  if (table.length < 2) throw new Error("CSV has no data rows.");
  const idx = headerIndex(table[0]);
  const out: CopilotRow[] = [];

  for (let r = 1; r < table.length; r++) {
    const row = table[r];
    const date = cell(row, idx.date).slice(0, 10);
    const name = cell(row, idx.name);
    const amountRaw = cell(row, idx.amount);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    if (!name) continue;
    const amount = Number(amountRaw);
    if (!Number.isFinite(amount)) continue;

    out.push({
      date,
      name,
      amount,
      status: cell(row, idx.status).toLowerCase(),
      category: cell(row, idx.category),
      parentCategory: cell(row, idx.parent),
      excluded: parseBool(cell(row, idx.excluded)),
      tags: cell(row, idx.tags),
      type: cell(row, idx.type).toLowerCase(),
      account: cell(row, idx.account),
      accountMask: cell(row, idx.mask),
      note: cell(row, idx.note),
      recurring: cell(row, idx.recurring),
      index: r - 1,
    });
  }

  if (!out.length) throw new Error("No valid Copilot Money transactions found in CSV.");
  return out;
}

export function summarizeCopilotCategories(rows: CopilotRow[]): CopilotSourceCategory[] {
  const map = new Map<string, CopilotSourceCategory>();
  for (const row of rows) {
    const key = categoryKey(row.category, row.parentCategory);
    const name = row.category.trim() || "Uncategorized";
    const parent = row.parentCategory.trim();
    let cur = map.get(key);
    if (!cur) {
      cur = { key, name, parent, count: 0, types: {}, suggestedKind: "expense" };
      map.set(key, cur);
    }
    cur.count += 1;
    const t = row.type || "regular";
    cur.types[t] = (cur.types[t] || 0) + 1;
  }

  for (const cur of map.values()) {
    cur.suggestedKind = suggestKind(cur);
  }

  return [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

export function summarizeCopilotAccounts(rows: CopilotRow[]): CopilotSourceAccount[] {
  const map = new Map<string, CopilotSourceAccount & { masks: Record<string, number> }>();
  for (const row of rows) {
    const key = accountKey(row.account);
    const name = row.account.trim() || "No account";
    let cur = map.get(key);
    if (!cur) {
      cur = {
        key,
        name,
        mask: "",
        count: 0,
        suggestedType: "other",
        masks: {},
      };
      map.set(key, cur);
    }
    cur.count += 1;
    const mask = row.accountMask.trim();
    if (mask) cur.masks[mask] = (cur.masks[mask] || 0) + 1;
  }

  return [...map.values()]
    .map((cur) => {
      const topMask =
        Object.entries(cur.masks).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ||
        "";
      const suggestedType =
        cur.key === NO_ACCOUNT_KEY ? "other" : inferAccountType(`${cur.name} ${topMask}`);
      return {
        key: cur.key,
        name: cur.name,
        mask: topMask,
        count: cur.count,
        suggestedType,
      };
    })
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

function suggestKind(cat: CopilotSourceCategory): "expense" | "income" | "transfer" {
  const income = cat.types.income || 0;
  const transfer = cat.types["internal transfer"] || 0;
  const regular = cat.types.regular || 0;
  if (cat.key === UNCATEGORIZED_KEY) {
    if (income >= transfer && income >= regular) return "income";
    if (transfer >= income && transfer >= regular) return "transfer";
    return "expense";
  }
  if (transfer > income && transfer > regular) return "transfer";
  if (income > regular && income >= transfer) return "income";
  return "expense";
}

/** Copilot: +out / −in → Finn: −out / +in */
export function toFinnAmount(copilotAmount: number) {
  return Math.round(-copilotAmount * 100) / 100;
}

/**
 * Stable id for a Copilot row. Omits CSV row index so re-exports / reshuffled
 * files still collide on the same external_id.
 */
export function copilotExternalId(row: CopilotRow) {
  const parts = [
    row.date,
    row.name,
    String(row.amount),
    row.account,
    row.note,
    row.category,
    row.type,
  ];
  return `copilot:${parts.join("|")}`.slice(0, 240);
}

/**
 * Content fingerprint for import dedupe: date + original title + amount.
 * Account + notes are included so same-day lookalikes (e.g. two school lunches)
 * stay distinct when those fields differ.
 */
export function copilotContentDedupeKey(input: {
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

export function matchExistingCategory(
  source: CopilotSourceCategory,
  categories: { id: number; name: string; kind: string }[],
): number | null {
  const needle = source.name.trim().toLowerCase();
  if (!needle || source.key === UNCATEGORIZED_KEY) {
    if (source.suggestedKind === "income") {
      const income = categories.find((c) => c.kind === "income" && c.name.toLowerCase() === "income");
      if (income) return income.id;
    }
    if (source.suggestedKind === "transfer") {
      const transfer = categories.find(
        (c) => c.kind === "transfer" && c.name.toLowerCase() === "transfer",
      );
      if (transfer) return transfer.id;
    }
    return null;
  }

  const exact = categories.find((c) => c.name.toLowerCase() === needle);
  if (exact) return exact.id;

  // Light aliases for Finn seeds.
  const aliases: Record<string, string[]> = {
    groceries: ["groceries"],
    dining: ["restaurants", "restaurant", "dining"],
    transport: ["office commute", "gas", "transport", "auto"],
    shopping: ["shopping", "shopping @ amazon", "shopping @ costco"],
    housing: ["mortgage", "rent", "housing"],
    bills: ["utilities", "subscriptions", "bills"],
    health: ["medical & dental", "healthcare products", "health"],
  };
  for (const [finnName, keys] of Object.entries(aliases)) {
    if (keys.some((k) => needle === k || needle.includes(k))) {
      const hit = categories.find((c) => c.name.toLowerCase() === finnName);
      if (hit) return hit.id;
    }
  }
  return null;
}

export function defaultMapping(
  sources: CopilotSourceCategory[],
  categories: { id: number; name: string; kind: string }[],
): Record<string, CopilotMapping> {
  const out: Record<string, CopilotMapping> = {};
  for (const src of sources) {
    const id = matchExistingCategory(src, categories);
    if (id != null) {
      out[src.key] = { action: "existing", categoryId: id };
    } else if (src.key === UNCATEGORIZED_KEY) {
      out[src.key] = { action: "skip" };
    } else {
      out[src.key] = {
        action: "create",
        name: src.name,
        kind: src.suggestedKind,
        icon: defaultIcon(src.suggestedKind),
      };
    }
  }
  return out;
}

type AccountMatchRow = {
  id: number;
  name: string;
  provider_name?: string | null;
  bank_name?: string | null;
  archived?: boolean | number | null;
};

function isArchivedAccount(a: AccountMatchRow) {
  return Number(a.archived) === 1;
}

/** Prefer active rows when the same label exists twice. */
function preferActive(accounts: AccountMatchRow[]) {
  return [...accounts].sort((a, b) => Number(isArchivedAccount(a)) - Number(isArchivedAccount(b)));
}

function findAccountMatch(needle: string, accounts: AccountMatchRow[], mask: string) {
  const ordered = preferActive(accounts);

  const exactName = ordered.find((a) => a.name.toLowerCase() === needle);
  if (exactName) return exactName.id;

  const byProvider = ordered.find((a) => (a.provider_name || "").toLowerCase() === needle);
  if (byProvider) return byProvider.id;

  const byBank = ordered.find((a) => (a.bank_name || "").toLowerCase() === needle);
  if (byBank) return byBank.id;

  const last4 = mask.replace(/\D/g, "").slice(-4);
  if (last4.length === 4) {
    const byMask = ordered.find((a) => {
      const hay = `${a.name} ${a.provider_name || ""}`.toLowerCase();
      return hay.includes(`(${last4})`) || hay.endsWith(last4);
    });
    if (byMask) return byMask.id;
  }

  return null;
}

export function matchExistingAccount(
  source: CopilotSourceAccount,
  accounts: AccountMatchRow[],
): number | null {
  if (source.key === NO_ACCOUNT_KEY) return null;
  const needle = source.name.trim().toLowerCase();
  if (!needle) return null;
  return findAccountMatch(needle, accounts, source.mask);
}

export function defaultAccountMapping(
  sources: CopilotSourceAccount[],
  accounts: AccountMatchRow[],
): Record<string, CopilotAccountMapping> {
  const out: Record<string, CopilotAccountMapping> = {};
  for (const src of sources) {
    const id = matchExistingAccount(src, accounts);
    if (id != null) {
      out[src.key] = { action: "existing", accountId: id };
    } else if (src.key === NO_ACCOUNT_KEY) {
      out[src.key] = { action: "skip" };
    } else {
      out[src.key] = {
        action: "create",
        name: src.name,
        account_type: src.suggestedType,
        archived: false,
      };
    }
  }
  return out;
}

function sanitizeCategoryMapping(raw: unknown): Record<string, CopilotMapping> {
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, CopilotMapping> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue;
    const v = value as CopilotMapping;
    if (v.action === "skip") {
      out[key] = { action: "skip" };
      continue;
    }
    if (v.action === "existing" && Number.isInteger(Number(v.categoryId))) {
      out[key] = { action: "existing", categoryId: Number(v.categoryId) };
      continue;
    }
    if (v.action === "create") {
      const name = String(v.name || "").trim();
      const kind =
        v.kind === "income" || v.kind === "transfer" || v.kind === "expense" ? v.kind : "expense";
      out[key] = {
        action: "create",
        name: name || "Imported",
        icon: String(v.icon || "").trim() || undefined,
        kind,
      };
    }
  }
  return out;
}

function sanitizeAccountMapping(raw: unknown): Record<string, CopilotAccountMapping> {
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, CopilotAccountMapping> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue;
    const v = value as CopilotAccountMapping;
    if (v.action === "skip") {
      out[key] = { action: "skip" };
      continue;
    }
    if (v.action === "existing" && Number.isInteger(Number(v.accountId))) {
      out[key] = { action: "existing", accountId: Number(v.accountId) };
      continue;
    }
    if (v.action === "create") {
      const name = String(v.name || "").trim();
      out[key] = {
        action: "create",
        name: name || "Imported account",
        account_type: normalizeAccountType(v.account_type, "other"),
        archived: !!v.archived,
      };
    }
  }
  return out;
}

export function loadSavedCopilotCategoryMappings(raw = "{}"): Record<string, CopilotMapping> {
  try {
    return sanitizeCategoryMapping(JSON.parse(raw || "{}"));
  } catch {
    return {};
  }
}

export function loadSavedCopilotAccountMappings(raw = "{}"): Record<string, CopilotAccountMapping> {
  try {
    return sanitizeAccountMapping(JSON.parse(raw || "{}"));
  } catch {
    return {};
  }
}

/** Prefer remembered choices over auto-match when still valid. */
export function applySavedCategoryMappings(
  sources: CopilotSourceCategory[],
  auto: Record<string, CopilotMapping>,
  saved: Record<string, CopilotMapping>,
  categories: { id: number; name: string }[],
): Record<string, CopilotMapping> {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const byName = new Map(categories.map((c) => [c.name.toLowerCase(), c]));
  const out: Record<string, CopilotMapping> = { ...auto };
  for (const src of sources) {
    const s = saved[src.key];
    if (!s) continue;
    if (s.action === "skip") {
      out[src.key] = { action: "skip" };
      continue;
    }
    if (s.action === "existing") {
      if (byId.has(s.categoryId)) {
        out[src.key] = { action: "existing", categoryId: s.categoryId };
      }
      continue;
    }
    if (s.action === "create") {
      const hit = byName.get(s.name.trim().toLowerCase());
      if (hit) {
        out[src.key] = { action: "existing", categoryId: hit.id };
      } else {
        out[src.key] = {
          action: "create",
          name: s.name,
          icon: s.icon,
          kind: s.kind || src.suggestedKind,
        };
      }
    }
  }
  return out;
}

export function applySavedAccountMappings(
  sources: CopilotSourceAccount[],
  auto: Record<string, CopilotAccountMapping>,
  saved: Record<string, CopilotAccountMapping>,
  accounts: AccountMatchRow[],
): Record<string, CopilotAccountMapping> {
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const byName = new Map(
    preferActive(accounts).map((a) => [a.name.toLowerCase(), a] as const),
  );
  const out: Record<string, CopilotAccountMapping> = { ...auto };
  for (const src of sources) {
    const s = saved[src.key];
    if (!s) continue;
    if (s.action === "skip") {
      out[src.key] = { action: "skip" };
      continue;
    }
    if (s.action === "existing") {
      if (byId.has(s.accountId)) {
        out[src.key] = { action: "existing", accountId: s.accountId };
      }
      continue;
    }
    if (s.action === "create") {
      const hit = byName.get(s.name.trim().toLowerCase());
      if (hit) {
        out[src.key] = { action: "existing", accountId: hit.id };
      } else {
        out[src.key] = {
          action: "create",
          name: s.name,
          account_type: normalizeAccountType(s.account_type, src.suggestedType),
          archived: !!s.archived,
        };
      }
    }
  }
  return out;
}

/** Merge remembered choices; returns JSON for settings storage. */
export function rememberCopilotCategoryMappings(
  existingRaw: string,
  next: Record<string, CopilotMapping>,
): string {
  const merged = {
    ...loadSavedCopilotCategoryMappings(existingRaw),
    ...sanitizeCategoryMapping(next),
  };
  return JSON.stringify(merged);
}

export function rememberCopilotAccountMappings(
  existingRaw: string,
  next: Record<string, CopilotAccountMapping>,
): string {
  const merged = {
    ...loadSavedCopilotAccountMappings(existingRaw),
    ...sanitizeAccountMapping(next),
  };
  return JSON.stringify(merged);
}

/** Collapse this import’s choices to stable existing/skip entries for storage. */
export function categoryMappingsToRemember(
  sources: CopilotSourceCategory[],
  mapping: Record<string, CopilotMapping>,
  resolved: Map<string, number | null>,
): Record<string, CopilotMapping> {
  const out: Record<string, CopilotMapping> = {};
  for (const src of sources) {
    const m = mapping[src.key];
    if (!m) continue;
    if (m.action === "skip") {
      out[src.key] = { action: "skip" };
      continue;
    }
    const id = resolved.get(src.key);
    if (id != null) {
      out[src.key] = { action: "existing", categoryId: id };
    } else if (m.action === "create") {
      out[src.key] = {
        action: "create",
        name: m.name,
        icon: m.icon,
        kind: m.kind,
      };
    }
  }
  return out;
}

export function accountMappingsToRemember(
  sources: CopilotSourceAccount[],
  mapping: Record<string, CopilotAccountMapping>,
  resolvedNames: Map<string, string>,
  accounts: AccountMatchRow[],
): Record<string, CopilotAccountMapping> {
  const byName = new Map(
    preferActive(accounts).map((a) => [a.name.toLowerCase(), a] as const),
  );
  const out: Record<string, CopilotAccountMapping> = {};
  for (const src of sources) {
    const m = mapping[src.key];
    if (!m) continue;
    if (m.action === "skip") {
      out[src.key] = { action: "skip" };
      continue;
    }
    const name = (resolvedNames.get(src.key) || "").trim();
    const hit = name ? byName.get(name.toLowerCase()) : undefined;
    if (hit) {
      out[src.key] = { action: "existing", accountId: hit.id };
    } else if (m.action === "create") {
      out[src.key] = {
        action: "create",
        name: m.name,
        account_type: m.account_type,
        archived: !!m.archived,
      };
    } else if (m.action === "existing") {
      out[src.key] = m;
    }
  }
  return out;
}

export function defaultIcon(kind: "expense" | "income" | "transfer") {
  if (kind === "income") return "💵";
  if (kind === "transfer") return "↔️";
  return "📦";
}

export function normalizeAccountType(v: unknown, fallback: AccountType = "other"): AccountType {
  return isAccountType(v) ? v : fallback;
}

export function buildNotes(row: CopilotRow) {
  const bits: string[] = [];
  if (row.note) bits.push(row.note);
  // Keep imported notes as user-authored text only.
  return bits.join(" · ").slice(0, 500);
}

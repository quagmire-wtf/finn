import { NextRequest, NextResponse } from "next/server";
import { ACCOUNT_TYPE_LABELS, type AccountType } from "@/lib/account-types";
import {
  accountKey,
  accountLabel,
  accountMappingsToRemember,
  applySavedAccountMappings,
  applySavedCategoryMappings,
  buildNotes,
  categoryKey,
  categoryLabel,
  categoryMappingsToRemember,
  COPILOT_ACCOUNT_MAPPING_SETTING,
  COPILOT_CATEGORY_MAPPING_SETTING,
  copilotContentDedupeKey,
  copilotExternalId,
  defaultAccountMapping,
  defaultMapping,
  loadSavedCopilotAccountMappings,
  loadSavedCopilotCategoryMappings,
  normalizeAccountType,
  parseCopilotCsv,
  rememberCopilotAccountMappings,
  rememberCopilotCategoryMappings,
  summarizeCopilotAccounts,
  summarizeCopilotCategories,
  toFinnAmount,
  type CopilotAccountMapping,
  type CopilotMapping,
  type CopilotRow,
} from "@/lib/copilot-import";
import {
  getDb,
  getSetting,
  nextAccountColor,
  nextCategoryColor,
  setSetting,
  withTransaction,
  type Account,
  type Category,
} from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

type MappingBody = Record<string, CopilotMapping>;
type AccountMappingBody = Record<string, CopilotAccountMapping>;

function parseMapping(raw: unknown): MappingBody {
  if (!raw || typeof raw !== "object") return {};
  const out: MappingBody = {};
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

function parseAccountMapping(raw: unknown): AccountMappingBody {
  if (!raw || typeof raw !== "object") return {};
  const out: AccountMappingBody = {};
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

function listCategories() {
  return getDb()
    .prepare("SELECT id, name, icon, kind, sort, excluded FROM categories ORDER BY sort, name")
    .all() as Category[];
}

/** Active first, then archived: used for preview matching and commit resolve. */
function listAccounts() {
  return getDb()
    .prepare(
      `SELECT id, name, bank_name, bank_domain, provider_name, external_id, balance, account_type, sort, archived
       FROM accounts
       ORDER BY archived ASC, sort, name`,
    )
    .all() as Account[];
}

function errorMessage(e: unknown) {
  if (e instanceof Error && e.message) return e.message;
  return String(e || "Import failed.");
}

type SkippedDuplicate = {
  index: number;
  date: string;
  name: string;
  amount: number;
  account: string;
  category: string;
  parentCategory: string;
  externalId: string;
  existingId: number;
};

function parseForceIndexes(raw: unknown): number[] | null {
  if (raw == null) return null;
  if (!Array.isArray(raw)) return null;
  const out: number[] = [];
  const seen = new Set<number>();
  for (const item of raw) {
    const n = Number(item);
    if (!Number.isInteger(n) || n < 0 || seen.has(n)) continue;
    seen.add(n);
    out.push(n);
  }
  return out;
}

function forcedExternalId(base: string, stamp: number) {
  return `${base}:force:${stamp}`.slice(0, 240);
}

export async function POST(req: NextRequest) {
  try {
    let body: {
      csv?: unknown;
      mapping?: unknown;
      accountMapping?: unknown;
      commit?: unknown;
      forceIndexes?: unknown;
    };
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
    }

    const csv = String(body.csv || "");
    if (!csv.trim()) {
      return NextResponse.json({ error: "Paste or upload a Copilot Money CSV." }, { status: 400 });
    }

    let rows: CopilotRow[];
    try {
      rows = parseCopilotCsv(csv);
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : "Could not parse CSV." },
        { status: 400 },
      );
    }

    const sources = summarizeCopilotCategories(rows);
    const accountSources = summarizeCopilotAccounts(rows);
    const categories = listCategories();
    const accounts = listAccounts();
    const commit = body.commit === true;

    if (!commit) {
      const accountRows = accounts.map((a) => ({
        id: a.id,
        name: a.name,
        provider_name: a.provider_name,
        bank_name: a.bank_name,
        archived: a.archived,
      }));
      const autoMapping = defaultMapping(
        sources,
        categories.map((c) => ({ id: c.id, name: c.name, kind: c.kind })),
      );
      const autoAccountMapping = defaultAccountMapping(accountSources, accountRows);
      const defaultCatMapping = applySavedCategoryMappings(
        sources,
        autoMapping,
        loadSavedCopilotCategoryMappings(getSetting(COPILOT_CATEGORY_MAPPING_SETTING, "{}")),
        categories.map((c) => ({ id: c.id, name: c.name })),
      );
      const defaultAcctMapping = applySavedAccountMappings(
        accountSources,
        autoAccountMapping,
        loadSavedCopilotAccountMappings(getSetting(COPILOT_ACCOUNT_MAPPING_SETTING, "{}")),
        accountRows,
      );

      return NextResponse.json({
        preview: true,
        rowCount: rows.length,
        categories: sources.map((s) => ({
          key: s.key,
          name: s.name,
          parent: s.parent,
          label: categoryLabel(s.key, s.name, s.parent),
          count: s.count,
          suggestedKind: s.suggestedKind,
          types: s.types,
        })),
        accounts: accountSources.map((s) => ({
          key: s.key,
          name: s.name,
          label: accountLabel(s.key, s.name),
          mask: s.mask,
          count: s.count,
          suggestedType: s.suggestedType,
        })),
        defaultMapping: defaultCatMapping,
        defaultAccountMapping: defaultAcctMapping,
        categoriesAvailable: categories.map((c) => ({
          id: c.id,
          name: c.name,
          icon: c.icon,
          kind: c.kind,
          excluded: !!c.excluded,
        })),
        accountsAvailable: accounts.map((a) => ({
          id: a.id,
          name: a.name,
          bank_name: a.bank_name,
          provider_name: a.provider_name,
          account_type: a.account_type,
          archived: !!a.archived,
        })),
        accountTypes: Object.entries(ACCOUNT_TYPE_LABELS).map(([value, label]) => ({
          value,
          label,
        })),
      });
    }

    const mapping = parseMapping(body.mapping);
    const accountMapping = parseAccountMapping(body.accountMapping);

    const missingCats = sources.filter((src) => !mapping[src.key]);
    if (missingCats.length) {
      const sample = missingCats
        .slice(0, 3)
        .map((src) => categoryLabel(src.key, src.name, src.parent))
        .join(", ");
      return NextResponse.json(
        {
          error: `Map every Copilot Money category before importing (${missingCats.length} missing${
            sample ? `: ${sample}` : ""
          }).`,
        },
        { status: 400 },
      );
    }

    const missingAccounts = accountSources.filter((src) => !accountMapping[src.key]);
    if (missingAccounts.length) {
      const sample = missingAccounts
        .slice(0, 3)
        .map((src) => accountLabel(src.key, src.name))
        .join(", ");
      return NextResponse.json(
        {
          error: `Map every Copilot Money account before importing (${missingAccounts.length} missing${
            sample ? `: ${sample}` : ""
          }).`,
        },
        { status: 400 },
      );
    }

    const db = getDb();
    const existingByName = new Map(
      categories.map((c) => [c.name.toLowerCase(), c] as const),
    );
    const resolved = new Map<string, number | null>();
    // Prefer active when duplicate names exist (archived + active).
    const accountsByName = new Map<string, Account>();
    for (const a of [...accounts].sort(
      (x, y) => Number(y.archived === 0) - Number(x.archived === 0),
    )) {
      const key = a.name.toLowerCase();
      if (!accountsByName.has(key)) accountsByName.set(key, a);
    }
    /** Copilot account key → Finn account display name (empty = no account). */
    const resolvedAccounts = new Map<string, string>();
    let accountsCreated = 0;

    try {
      withTransaction(() => {
        const maxSort = (
          db.prepare("SELECT COALESCE(MAX(sort), -1) AS n FROM categories").get() as { n: number }
        ).n;
        let nextSort = maxSort + 1;
        const insertCat = db.prepare(
          "INSERT INTO categories (name, icon, kind, sort, excluded, notes, color) VALUES (?, ?, ?, ?, 0, '', ?)",
        );

        for (const src of sources) {
          const m = mapping[src.key];
          if (m.action === "skip") {
            resolved.set(src.key, null);
            continue;
          }
          if (m.action === "existing") {
            const cat = categories.find((c) => c.id === m.categoryId);
            if (!cat) throw new Error(`Unknown category id ${m.categoryId}.`);
            resolved.set(src.key, cat.id);
            continue;
          }

          const name = m.name.trim();
          const kind = m.kind || src.suggestedKind;
          const icon =
            (m.icon || "").trim() ||
            (kind === "income" ? "💵" : kind === "transfer" ? "↔️" : "📦");
          const prior = existingByName.get(name.toLowerCase());
          if (prior) {
            resolved.set(src.key, prior.id);
            continue;
          }
          try {
            const color = nextCategoryColor(db);
            const r = insertCat.run(name, icon, kind, nextSort++, color);
            const id = Number(r.lastInsertRowid);
            existingByName.set(name.toLowerCase(), {
              id,
              name,
              icon,
              kind,
              sort: nextSort - 1,
              excluded: 0,
              notes: "",
              color,
            });
            resolved.set(src.key, id);
          } catch {
            const again = db
              .prepare("SELECT * FROM categories WHERE lower(name) = lower(?)")
              .get(name) as Category | undefined;
            if (!again) throw new Error(`Could not create category “${name}”.`);
            existingByName.set(name.toLowerCase(), again);
            resolved.set(src.key, again.id);
          }
        }

        const maxAcctSort = (
          db.prepare("SELECT COALESCE(MAX(sort), -1) AS n FROM accounts").get() as { n: number }
        ).n;
        let nextAcctSort = maxAcctSort + 1;
        const insertAcct = db.prepare(
          `INSERT INTO accounts (name, bank_name, bank_domain, provider_name, external_id, balance, account_type, sort, archived, color)
           VALUES (?, ?, '', ?, NULL, NULL, ?, ?, ?, ?)`,
        );

        for (const src of accountSources) {
          const m = accountMapping[src.key];
          if (m.action === "skip") {
            resolvedAccounts.set(src.key, "");
            continue;
          }
          if (m.action === "existing") {
            const acct = accounts.find((a) => a.id === m.accountId);
            if (!acct) throw new Error(`Unknown account id ${m.accountId}.`);
            resolvedAccounts.set(src.key, acct.name);
            continue;
          }

          const name = m.name.trim();
          const account_type = normalizeAccountType(
            m.account_type,
            src.suggestedType,
          ) as AccountType;
          const archivedFlag = m.archived ? 1 : 0;
          const prior = accountsByName.get(name.toLowerCase());
          if (prior) {
            resolvedAccounts.set(src.key, prior.name);
            continue;
          }
          try {
            const color = nextAccountColor(db);
            const r = insertAcct.run(
              name,
              name,
              name,
              account_type,
              nextAcctSort++,
              archivedFlag,
              color,
            );
            const id = Number(r.lastInsertRowid);
            const created: Account = {
              id,
              name,
              bank_name: name,
              bank_domain: "",
              provider_name: name,
              external_id: null,
              balance: null,
              account_type,
              sort: nextAcctSort - 1,
              archived: archivedFlag,
              sync_transactions: 1,
              color,
            };
            accountsByName.set(name.toLowerCase(), created);
            accounts.push(created);
            resolvedAccounts.set(src.key, name);
            accountsCreated += 1;
          } catch {
            const again = db
              .prepare(
                `SELECT * FROM accounts WHERE lower(name) = lower(?)
                 ORDER BY archived ASC LIMIT 1`,
              )
              .get(name) as Account | undefined;
            if (!again) throw new Error(`Could not create account “${name}”.`);
            accountsByName.set(name.toLowerCase(), again);
            resolvedAccounts.set(src.key, again.name);
          }
        }
      });
    } catch (e) {
      return NextResponse.json({ error: errorMessage(e) }, { status: 400 });
    }

    const tagCache = new Map<string, number>();
    const getTagId = (name: string) => {
      const key = name.trim().toLowerCase();
      if (!key) return null;
      const cached = tagCache.get(key);
      if (cached) return cached;
      const existing = db.prepare("SELECT id FROM tags WHERE lower(name) = ?").get(key) as
        | { id: number }
        | undefined;
      if (existing) {
        tagCache.set(key, existing.id);
        return existing.id;
      }
      const r = db.prepare("INSERT INTO tags (name, color) VALUES (?, ?)").run(name.trim(), "#e8f0fe");
      const id = Number(r.lastInsertRowid);
      tagCache.set(key, id);
      return id;
    };

    const insertTx = db.prepare(
      `INSERT INTO ledger.transactions (date, title, original_title, amount, category_id, account, notes, external_id, created_at, posted_at, pending)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const linkTag = db.prepare(
      `INSERT OR IGNORE INTO ledger.transaction_tags (transaction_id, tag_id) VALUES (?, ?)`,
    );
    const existsExt = db.prepare(
      "SELECT id FROM ledger.transactions WHERE external_id = ? AND deleted_at IS NULL",
    );

    const forceIndexes = parseForceIndexes(body.forceIndexes);
    const forceMode = !!(forceIndexes && forceIndexes.length);
    if (body.forceIndexes != null && !forceMode) {
      return NextResponse.json({ error: "forceIndexes must be a non-empty array of row indexes." }, { status: 400 });
    }
    const forceSet = forceMode ? new Set(forceIndexes) : null;
    const workRows = forceSet ? rows.filter((row) => forceSet.has(row.index)) : rows;
    if (forceMode && workRows.length === 0) {
      return NextResponse.json({ error: "No matching rows for forceIndexes." }, { status: 400 });
    }

    // Content dedupe (date + original_title + amount [+ account/notes]): preload
    // existing rows in the CSV date span, then also track inserts within this batch.
    const contentSeen = new Map<string, number>();
    if (!forceMode && workRows.length) {
      let minDate = workRows[0].date;
      let maxDate = workRows[0].date;
      for (const row of workRows) {
        if (row.date < minDate) minDate = row.date;
        if (row.date > maxDate) maxDate = row.date;
      }
      const existingContent = db
        .prepare(
          `SELECT id, date,
                  COALESCE(NULLIF(trim(original_title), ''), title) AS original_title,
                  amount, account, notes
           FROM ledger.transactions
           WHERE date >= ? AND date <= ?
             AND (parent_id IS NULL)
             AND deleted_at IS NULL`,
        )
        .all(minDate, maxDate) as {
          id: number;
          date: string;
          original_title: string;
          amount: number;
          account: string;
          notes: string;
        }[];
      for (const tx of existingContent) {
        const key = copilotContentDedupeKey({
          date: tx.date,
          originalTitle: tx.original_title,
          amount: tx.amount,
          account: tx.account,
          notes: tx.notes,
        });
        if (!contentSeen.has(key)) contentSeen.set(key, tx.id);
      }
    }

    let imported = 0;
    let skippedDuplicates = 0;
    let skippedZero = 0;
    let tagged = 0;
    const skippedDuplicateRows: SkippedDuplicate[] = [];
    const now = Date.now();

    try {
      withTransaction(() => {
        for (const row of workRows) {
          const key = categoryKey(row.category, row.parentCategory);
          const categoryId = resolved.has(key) ? resolved.get(key)! : null;
          const acctKey = accountKey(row.account);
          const accountName = resolvedAccounts.has(acctKey)
            ? resolvedAccounts.get(acctKey)!
            : row.account || "";
          const baseExternalId = copilotExternalId(row);
          const amount = toFinnAmount(row.amount);
          const notes = buildNotes(row);
          const contentKey = copilotContentDedupeKey({
            date: row.date,
            originalTitle: row.name,
            amount,
            account: accountName || row.account || "",
            notes,
          });

          if (amount === 0) {
            skippedZero += 1;
            continue;
          }

          let externalId = baseExternalId;
          if (forceMode) {
            // Stamp + imported keeps forced ids unique within a batch and across rapid retries.
            externalId = forcedExternalId(baseExternalId, now + imported);
          } else {
            const existingExt = existsExt.get(baseExternalId) as { id: number } | undefined;
            const existingContentId = contentSeen.get(contentKey);
            const existingId = existingExt?.id ?? existingContentId;
            if (existingId != null) {
              skippedDuplicates += 1;
              skippedDuplicateRows.push({
                index: row.index,
                date: row.date,
                name: row.name,
                amount,
                account: accountName || row.account || "",
                category: row.category,
                parentCategory: row.parentCategory,
                externalId: baseExternalId,
                existingId,
              });
              continue;
            }
          }

          const pending = row.status === "pending" ? 1 : 0;
          const postedAt = pending
            ? null
            : Math.floor(Date.parse(`${row.date}T12:00:00Z`) / 1000);
          const r = insertTx.run(
            row.date,
            row.name,
            row.name,
            amount,
            categoryId,
            accountName,
            notes,
            externalId,
            now,
            postedAt,
            pending,
          );
          const txId = Number(r.lastInsertRowid);
          imported += 1;
          if (!forceMode) contentSeen.set(contentKey, txId);

          if (row.tags) {
            for (const part of row.tags.split(/[,;]/)) {
              const tagId = getTagId(part);
              if (tagId == null) continue;
              linkTag.run(txId, tagId);
              tagged += 1;
            }
          }
        }
      });
    } catch (e) {
      return NextResponse.json({ error: errorMessage(e) }, { status: 500 });
    }

    const skipped = skippedDuplicates + skippedZero;

    // Remember mappings for later CSVs (even on force re-import).
    setSetting(
      COPILOT_CATEGORY_MAPPING_SETTING,
      rememberCopilotCategoryMappings(
        getSetting(COPILOT_CATEGORY_MAPPING_SETTING, "{}"),
        categoryMappingsToRemember(sources, mapping, resolved),
      ),
    );
    setSetting(
      COPILOT_ACCOUNT_MAPPING_SETTING,
      rememberCopilotAccountMappings(
        getSetting(COPILOT_ACCOUNT_MAPPING_SETTING, "{}"),
        accountMappingsToRemember(accountSources, accountMapping, resolvedAccounts, accounts),
      ),
    );

    return NextResponse.json({
      ok: true,
      imported,
      skipped,
      skippedDuplicates,
      skippedZero,
      skippedDuplicateRows: forceMode ? [] : skippedDuplicateRows,
      forced: forceMode,
      tagged,
      rowCount: forceMode ? workRows.length : rows.length,
      categoriesCreated: forceMode
        ? 0
        : [...resolved.entries()].filter(([k, id]) => {
            const m = mapping[k];
            return m?.action === "create" && id != null;
          }).length,
      accountsCreated: forceMode ? 0 : accountsCreated,
    });
  } catch (e) {
    return NextResponse.json({ error: errorMessage(e) }, { status: 500 });
  }
}

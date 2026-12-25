import { NextRequest, NextResponse } from "next/server";
import { isAccountType, isManualAccount } from "@/lib/account-types";
import { captureBalanceSnapshot } from "@/lib/balance-snapshots";
import { loadLogoDevToken } from "@/lib/bank-logo";
import {
  dedupeSimplefinAliases,
  ensureAccount,
  getDb,
  getSetting,
  isAccountArchived,
  isFeedLinkedAccount,
  listPlaidLinksForAccount,
  nextAccountColor,
  type Account,
} from "@/lib/db";
import { isValidTagColor, normalizeTagColor, DEFAULT_TAG_COLOR } from "@/lib/tag-colors";
import { LEAF_TX_SQL } from "@/lib/tx-splits";

export const runtime = "nodejs";

function listAccountsLight(includeArchived: boolean) {
  const db = getDb();
  return db
    .prepare(
      `SELECT a.*
       FROM accounts a
       WHERE (? = 1 OR a.archived = 0)
       ORDER BY a.archived ASC, a.sort, a.name`,
    )
    .all(includeArchived ? 1 : 0) as Account[];
}

function listAccounts(includeArchived: boolean) {
  const db = getDb();
  // Pick up any new transaction account strings that never hit ensureAccount.
  // Skip names already covered by an archived tombstone.
  const orphans = db
    .prepare(
      `SELECT DISTINCT trim(account) AS name FROM ledger.transactions
       WHERE trim(account) != ''
         AND trim(account) NOT IN (SELECT name FROM accounts)`,
    )
    .all() as { name: string }[];
  for (const o of orphans) ensureAccount({ name: o.name, bank_name: o.name });

  // Collapse rename/sync duplicates (idempotent).
  dedupeSimplefinAliases();

  // Single-pass GROUP BY over leaf transactions instead of 2N correlated subqueries.
  const statsRows = db
    .prepare(
      `SELECT t.account, COUNT(*) AS tx_count, COALESCE(SUM(t.amount), 0) AS tx_sum
       FROM ledger.transactions t
       WHERE ${LEAF_TX_SQL}
       GROUP BY t.account`,
    )
    .all() as { account: string; tx_count: number; tx_sum: number }[];
  const statsByName = new Map(statsRows.map((r) => [r.account, r]));

  const rows = listAccountsLight(includeArchived);
  return rows.map((a) => {
    const st = statsByName.get(a.name);
    const plaidLinked = listPlaidLinksForAccount(a.id).length > 0;
    const simplefin = String(a.external_id || "").startsWith("sf:");
    const plaidOnly = String(a.external_id || "").startsWith("plaid:");
    return {
      ...a,
      tx_count: Number(st?.tx_count || 0),
      tx_sum: Number(st?.tx_sum || 0),
      feed: simplefin && plaidLinked ? "both" : simplefin ? "simplefin" : plaidLinked || plaidOnly ? "plaid" : "manual",
    };
  });
}

export async function GET(req: NextRequest) {
  const includeArchived =
    req.nextUrl.searchParams.get("include_archived") === "1" ||
    req.nextUrl.searchParams.get("archived") === "1";
  const light = req.nextUrl.searchParams.get("light") === "1";

  if (light) {
    return NextResponse.json({
      accounts: listAccountsLight(includeArchived),
    });
  }

  return NextResponse.json({
    accounts: listAccounts(includeArchived),
    logoDevToken: loadLogoDevToken(getSetting("logo_dev_publishable_key", "")),
  });
}

/**
 * Create an account.
 * - Manual asset: `{ name, balance }` (account_type forced to manual).
 * - Ledger account (picker / import): `{ name, account_type, archived? }` with null balance.
 */
export async function POST(req: NextRequest) {
  const body = await req.json();
  const name = String(body.name || "").trim();
  if (!name) return NextResponse.json({ error: "Enter a name." }, { status: 400 });

  const db = getDb();
  const clash = db.prepare("SELECT id FROM accounts WHERE name = ?").get(name);
  if (clash) {
    return NextResponse.json({ error: "Another account already uses that name." }, { status: 400 });
  }

  const sortRow = db.prepare("SELECT COALESCE(MAX(sort), 0) + 1 AS n FROM accounts").get() as {
    n: number;
  };

  // Ledger / picker create: typed account, no balance required.
  if (body.account_type != null || body.ledger === true) {
    const account_type = isAccountType(body.account_type) ? body.account_type : "other";
    if (account_type === "manual") {
      return NextResponse.json(
        { error: "Use Add asset for manual accounts (requires a value)." },
        { status: 400 },
      );
    }
    const archived = body.archived === true || body.archived === 1 ? 1 : 0;
    const color =
      (body.color != null && isValidTagColor(body.color)
        ? normalizeTagColor(String(body.color))
        : null) || nextAccountColor(db);
    const r = db
      .prepare(
        `INSERT INTO accounts (name, bank_name, bank_domain, provider_name, external_id, balance, account_type, sort, archived, color)
         VALUES (?, ?, '', ?, NULL, NULL, ?, ?, ?, ?)`,
      )
      .run(name, name, name, account_type, sortRow.n, archived, color);
    return NextResponse.json({
      id: Number(r.lastInsertRowid),
      name,
      account_type,
      archived: !!archived,
      color,
    });
  }

  // Manual asset (existing behavior).
  const balance = Number(body.balance);
  if (!Number.isFinite(balance)) {
    return NextResponse.json({ error: "Enter a value." }, { status: 400 });
  }

  const color =
    (body.color != null && isValidTagColor(body.color)
      ? normalizeTagColor(String(body.color))
      : null) || nextAccountColor(db);
  const r = db
    .prepare(
      `INSERT INTO accounts (name, bank_name, bank_domain, provider_name, external_id, balance, account_type, sort, archived, color)
       VALUES (?, 'Manual', '', ?, NULL, ?, 'manual', ?, 0, ?)`,
    )
    .run(name, name, balance, sortRow.n, color);

  captureBalanceSnapshot();

  return NextResponse.json({
    id: Number(r.lastInsertRowid),
    name,
    account_type: "manual",
    archived: false,
    color,
  });
}

export async function PATCH(req: NextRequest) {
  const body = await req.json();
  const id = Number(body.id);
  if (!Number.isInteger(id)) return NextResponse.json({ error: "Missing id." }, { status: 400 });

  const db = getDb();
  const cur = db.prepare("SELECT * FROM accounts WHERE id = ?").get(id) as Account | undefined;
  if (!cur) return NextResponse.json({ error: "Not found." }, { status: 404 });

  // Restore archived account.
  if (body.archived === false || body.archived === 0) {
    db.prepare("UPDATE accounts SET archived = 0 WHERE id = ?").run(id);
    captureBalanceSnapshot();
    return NextResponse.json({
      ok: true,
      accounts: listAccounts(true),
    });
  }

  // Archive (also available via DELETE).
  if (body.archived === true || body.archived === 1) {
    db.prepare("UPDATE accounts SET archived = 1 WHERE id = ?").run(id);
    captureBalanceSnapshot();
    return NextResponse.json({
      ok: true,
      accounts: listAccounts(true),
    });
  }

  // Move all transactions (and recurrings) from this account to another.
  if (body.moveToId !== undefined) {
    const toId = Number(body.moveToId);
    if (!Number.isInteger(toId)) {
      return NextResponse.json({ error: "Choose a target account." }, { status: 400 });
    }
    if (toId === id) {
      return NextResponse.json({ error: "Pick a different account." }, { status: 400 });
    }
    const target = db.prepare("SELECT * FROM accounts WHERE id = ?").get(toId) as Account | undefined;
    if (!target) return NextResponse.json({ error: "Target account not found." }, { status: 404 });
    if (isAccountArchived(target)) {
      return NextResponse.json(
        { error: "Restore the target account before moving transactions into it." },
        { status: 400 },
      );
    }
    if (target.name === cur.name) {
      return NextResponse.json({ ok: true, moved: 0, accounts: listAccounts(true) });
    }
    const moved = db
      .prepare("UPDATE ledger.transactions SET account = ? WHERE account = ?")
      .run(target.name, cur.name).changes;
    db.prepare("UPDATE recurrings SET account = ? WHERE account = ?").run(target.name, cur.name);
    return NextResponse.json({
      ok: true,
      moved: Number(moved) || 0,
      accounts: listAccounts(true),
    });
  }

  // Color can be updated even while archived (visual only).
  if (body.color !== undefined && body.name === undefined && body.account_type === undefined && body.balance === undefined && body.sync_transactions === undefined && !body.resetName) {
    const color = normalizeTagColor(String(body.color));
    if (!color) {
      return NextResponse.json({ error: "Pick a valid color." }, { status: 400 });
    }
    db.prepare("UPDATE accounts SET color = ? WHERE id = ?").run(color, id);
    return NextResponse.json({ ok: true, color });
  }

  // SimpleFIN transaction sync opt-in (active linked accounts only).
  if (body.sync_transactions !== undefined) {
    if (!isFeedLinkedAccount(cur)) {
      return NextResponse.json(
        { error: "Only feed-linked accounts can toggle transaction sync." },
        { status: 400 },
      );
    }
    if (isAccountArchived(cur)) {
      return NextResponse.json(
        { error: "Restore this account before changing sync." },
        { status: 400 },
      );
    }
    const sync_transactions =
      body.sync_transactions === true || body.sync_transactions === 1 ? 1 : 0;
    db.prepare("UPDATE accounts SET sync_transactions = ? WHERE id = ?").run(
      sync_transactions,
      id,
    );
    return NextResponse.json({ ok: true, sync_transactions });
  }

  if (isAccountArchived(cur)) {
    return NextResponse.json(
      { error: "Restore this account before editing it." },
      { status: 400 },
    );
  }

  // Reset display name back to the SimpleFIN/original backup.
  if (body.resetName) {
    const original = (cur.provider_name || "").trim();
    if (!original) {
      return NextResponse.json({ error: "No original name saved for this account." }, { status: 400 });
    }
    if (original !== cur.name) {
      const clash = db.prepare("SELECT id FROM accounts WHERE name = ? AND id != ?").get(original, id);
      if (clash) {
        return NextResponse.json(
          { error: "Another account already uses the original name." },
          { status: 400 },
        );
      }
      db.prepare("UPDATE ledger.transactions SET account = ? WHERE account = ?").run(original, cur.name);
      db.prepare("UPDATE accounts SET name = ? WHERE id = ?").run(original, id);
    }
    return NextResponse.json({ ok: true, name: original });
  }

  const name = String(body.name ?? cur.name).trim();
  if (!name) return NextResponse.json({ error: "Enter a name." }, { status: 400 });

  if (name !== cur.name) {
    const clash = db.prepare("SELECT id FROM accounts WHERE name = ? AND id != ?").get(name, id);
    if (clash) {
      return NextResponse.json({ error: "Another account already uses that name." }, { status: 400 });
    }
    // Freeze the current name as the original backup the first time we rename.
    if (!(cur.provider_name || "").trim()) {
      db.prepare("UPDATE accounts SET provider_name = ? WHERE id = ?").run(cur.name, id);
    }
    db.prepare("UPDATE ledger.transactions SET account = ? WHERE account = ?").run(name, cur.name);
    db.prepare("UPDATE accounts SET name = ? WHERE id = ?").run(name, id);
  }

  if (body.account_type !== undefined) {
    if (!isAccountType(body.account_type)) {
      return NextResponse.json({ error: "Invalid account type." }, { status: 400 });
    }
    // Don't reclassify a connected SimpleFIN account as manual, or vice versa.
    if (body.account_type === "manual" && cur.external_id) {
      return NextResponse.json(
        { error: "Connected accounts can't be moved to Manual." },
        { status: 400 },
      );
    }
    if (isManualAccount(cur) && body.account_type !== "manual") {
      return NextResponse.json(
        { error: "Manual assets stay under Manual. Archive and recreate to change." },
        { status: 400 },
      );
    }
    db.prepare("UPDATE accounts SET account_type = ? WHERE id = ?").run(body.account_type, id);
  }

  if (body.balance !== undefined) {
    if (!isManualAccount(cur)) {
      return NextResponse.json(
        { error: "Only manual assets have an editable balance." },
        { status: 400 },
      );
    }
    const balance = Number(body.balance);
    if (!Number.isFinite(balance)) {
      return NextResponse.json({ error: "Enter a value." }, { status: 400 });
    }
    db.prepare("UPDATE accounts SET balance = ? WHERE id = ?").run(balance, id);
    captureBalanceSnapshot();
  }

  if (body.color !== undefined) {
    const color = normalizeTagColor(String(body.color));
    if (!color) {
      return NextResponse.json({ error: "Pick a valid color." }, { status: 400 });
    }
    db.prepare("UPDATE accounts SET color = ? WHERE id = ?").run(color, id);
  }

  return NextResponse.json({
    ok: true,
    color: (
      db.prepare("SELECT color FROM accounts WHERE id = ?").get(id) as { color: string } | undefined
    )?.color || cur.color || DEFAULT_TAG_COLOR,
  });
}

/**
 * Active → archive (soft-hide; SimpleFIN sync ignores it).
 * Already archived + 0 transactions → hard delete.
 */
export async function DELETE(req: NextRequest) {
  const id = Number(req.nextUrl.searchParams.get("id"));
  if (!Number.isInteger(id)) return NextResponse.json({ error: "Missing id." }, { status: 400 });
  const db = getDb();
  const cur = db.prepare("SELECT * FROM accounts WHERE id = ?").get(id) as Account | undefined;
  if (!cur) return NextResponse.json({ error: "Not found." }, { status: 404 });

  if (isAccountArchived(cur)) {
    const txCount = (
      db
        .prepare("SELECT COUNT(*) AS n FROM ledger.transactions WHERE account = ?")
        .get(cur.name) as { n: number }
    ).n;
    if (txCount > 0) {
      return NextResponse.json(
        { error: "Move or delete transactions before removing this account." },
        { status: 400 },
      );
    }
    db.prepare("DELETE FROM accounts WHERE id = ?").run(id);
    return NextResponse.json({ ok: true, accounts: listAccounts(true) });
  }

  db.prepare("UPDATE accounts SET archived = 1 WHERE id = ?").run(id);
  return NextResponse.json({ ok: true, accounts: listAccounts(true) });
}

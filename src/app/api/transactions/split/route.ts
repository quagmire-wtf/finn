import { NextRequest, NextResponse } from "next/server";
import { getDb, type Tx } from "@/lib/db";
import { annotateTransactionsWithRecurring } from "@/lib/recurrings";
import {
  applySplit,
  attachSplitChildren,
  listChildren,
  type SplitLegInput,
  unsplit,
} from "@/lib/tx-splits";
import { attachTags } from "@/lib/tx-query";

export const runtime = "nodejs";

function loadTagsForTxIds(ids: number[]) {
  if (!ids.length) return [] as { transaction_id: number; id: number; name: string; color: string }[];
  const placeholders = ids.map(() => "?").join(",");
  return getDb()
    .prepare(
      `SELECT tt.transaction_id, tg.id, tg.name, tg.color
       FROM ledger.transaction_tags tt
       JOIN tags tg ON tg.id = tt.tag_id
       WHERE tt.transaction_id IN (${placeholders})
       ORDER BY lower(tg.name)`,
    )
    .all(...ids) as { transaction_id: number; id: number; name: string; color: string }[];
}

function decorate(parent: Tx, children: Tx[]) {
  const all = [parent, ...children];
  const tagRows = loadTagsForTxIds(all.map((r) => r.id));
  const withTags = attachTags(all, tagRows);
  const withRecurring = annotateTransactionsWithRecurring(withTags);
  const p = withRecurring.find((r) => r.id === parent.id)!;
  const kids = withRecurring.filter((r) => r.id !== parent.id);
  return {
    ...p,
    split_count: kids.length,
    children: kids,
  };
}

function parseLegs(body: { legs?: unknown }): SplitLegInput[] {
  if (!Array.isArray(body.legs)) return [];
  return body.legs.map((raw) => {
    const leg = (raw || {}) as Record<string, unknown>;
    return {
      title: String(leg.title ?? ""),
      amount: Number(leg.amount),
      category_id:
        leg.category_id === "" || leg.category_id == null ? null : Number(leg.category_id),
      notes: String(leg.notes ?? ""),
      tag_ids: Array.isArray(leg.tag_ids)
        ? leg.tag_ids.map(Number).filter((n) => Number.isInteger(n))
        : [],
    };
  });
}

export async function GET(req: NextRequest) {
  const id = Number(req.nextUrl.searchParams.get("id"));
  if (!Number.isInteger(id)) {
    return NextResponse.json({ error: "Missing id." }, { status: 400 });
  }
  const parent = getDb().prepare("SELECT * FROM ledger.transactions WHERE id = ?").get(id) as
    | Tx
    | undefined;
  if (!parent) return NextResponse.json({ error: "Not found." }, { status: 404 });
  if (parent.parent_id != null) {
    return NextResponse.json(
      { error: "This is a split leg. Load the parent instead." },
      { status: 400 },
    );
  }
  const children = listChildren(id);
  return NextResponse.json({ transaction: decorate(parent, children) });
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const id = Number(body.id);
  if (!Number.isInteger(id)) {
    return NextResponse.json({ error: "Missing id." }, { status: 400 });
  }
  try {
    const { parent, children } = applySplit(id, parseLegs(body));
    return NextResponse.json({ transaction: decorate(parent, children) });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 400 },
    );
  }
}

export async function PUT(req: NextRequest) {
  const body = await req.json();
  const id = Number(body.id);
  if (!Number.isInteger(id)) {
    return NextResponse.json({ error: "Missing id." }, { status: 400 });
  }
  try {
    const { parent, children } = applySplit(id, parseLegs(body));
    return NextResponse.json({ transaction: decorate(parent, children) });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 400 },
    );
  }
}

export async function DELETE(req: NextRequest) {
  const id = Number(req.nextUrl.searchParams.get("id"));
  if (!Number.isInteger(id)) {
    return NextResponse.json({ error: "Missing id." }, { status: 400 });
  }
  try {
    const parent = unsplit(id);
    const decorated = decorate(parent, []);
    return NextResponse.json({ transaction: attachSplitChildren([decorated])[0] });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 400 },
    );
  }
}

import { NextRequest, NextResponse } from "next/server";
import { suggestCategories } from "@/lib/ai";
import { getDb, type Tx } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type DraftIn = {
  client_id?: unknown;
  date?: unknown;
  title?: unknown;
  amount?: unknown;
  account?: unknown;
  notes?: unknown;
};

export async function POST(req: NextRequest) {
  let body: {
    ids?: unknown;
    drafts?: unknown;
    includeCategorized?: unknown;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  const ids = Array.isArray(body.ids)
    ? [...new Set((body.ids as unknown[]).map(Number).filter((n) => Number.isInteger(n) && n > 0))]
    : [];
  const draftRows = Array.isArray(body.drafts) ? (body.drafts as DraftIn[]) : [];
  if (!ids.length && !draftRows.length) {
    return NextResponse.json({ error: "Pass transaction ids or drafts." }, { status: 400 });
  }
  if (ids.length + draftRows.length > 24) {
    return NextResponse.json({ error: "At most 24 transactions per request." }, { status: 400 });
  }
  const includeCategorized = Boolean(body.includeCategorized);

  const db = getDb();
  const getOne = db.prepare(
    `SELECT id, date, title, amount, account, notes, category_id
     FROM ledger.transactions WHERE id = ?`,
  );

  const inputs: {
    id: number;
    date: string;
    title: string;
    amount: number;
    account: string;
    notes: string;
  }[] = [];

  for (const id of ids) {
    const row = getOne.get(id) as
      | (Pick<Tx, "id" | "date" | "title" | "amount" | "account" | "notes" | "category_id">)
      | undefined;
    if (!row) continue;
    if (!includeCategorized && row.category_id != null) continue;
    inputs.push({
      id: row.id,
      date: row.date,
      title: row.title,
      amount: row.amount,
      account: row.account || "",
      notes: row.notes || "",
    });
  }

  let draftSeq = -1;
  for (const d of draftRows) {
    const title = String(d.title || "").trim();
    if (!title) continue;
    const amount = Number(d.amount);
    if (!Number.isFinite(amount)) continue;
    const clientId = Number(d.client_id);
    const id =
      Number.isInteger(clientId) && clientId < 0 ? clientId : draftSeq--;
    inputs.push({
      id,
      date: String(d.date || "").slice(0, 10) || new Date().toISOString().slice(0, 10),
      title,
      amount,
      account: String(d.account || "").trim(),
      notes: String(d.notes || ""),
    });
  }

  if (!inputs.length) {
    return NextResponse.json({ suggestions: [] });
  }

  try {
    const { suggestions, debug } = await suggestCategories(inputs);
    return NextResponse.json({
      suggestions: suggestions.map((s) => ({
        transaction_id: s.transaction_id,
        category_id: s.category_id,
        category_name: s.category_name,
        category_icon: s.category_icon,
        confidence: s.confidence,
        source: s.source, // cache | history | ai
      })),
      debug,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

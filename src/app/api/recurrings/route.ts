import { NextRequest, NextResponse } from "next/server";
import { getDb, type Recurring } from "@/lib/db";
import {
  deleteRecurrings,
  getRecurringDetail,
  inferExpectedAmount,
  inferNextDate,
  listRecurringCalendarMonth,
  listRecurrings,
  parseMatchDays,
} from "@/lib/recurrings";
import { coerceMatchField } from "@/lib/rule-match";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const calendar = String(req.nextUrl.searchParams.get("calendar") || "").trim();
  if (/^\d{4}-\d{2}$/.test(calendar)) {
    return NextResponse.json(listRecurringCalendarMonth(calendar));
  }
  const id = Number(req.nextUrl.searchParams.get("id"));
  if (Number.isInteger(id) && id > 0) {
    const detail = getRecurringDetail(id);
    if (!detail) return NextResponse.json({ error: "Not found." }, { status: 404 });
    return NextResponse.json({ recurring: detail });
  }
  return NextResponse.json(listRecurrings());
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const name = String(body.name || "").trim();
  if (!name) return NextResponse.json({ error: "Name required." }, { status: 400 });

  const frequency = (["weekly", "biweekly", "monthly", "annually"].includes(body.frequency)
    ? body.frequency
    : "monthly") as Recurring["frequency"];

  const match_min = Math.abs(Number(body.match_min));
  const match_max = Math.abs(Number(body.match_max));
  if (!Number.isFinite(match_min) || !Number.isFinite(match_max)) {
    return NextResponse.json({ error: "Match amount range required." }, { status: 400 });
  }
  if (match_min <= 0 || match_max <= 0) {
    return NextResponse.json({ error: "Match amounts must be greater than zero." }, { status: 400 });
  }
  if (match_min > match_max) {
    return NextResponse.json({ error: "Match min cannot exceed match max." }, { status: 400 });
  }

  const account = coerceMatchField(body.account);
  const amountRaw = Number(body.amount);
  const amount =
    Number.isFinite(amountRaw) && amountRaw !== 0
      ? Math.abs(amountRaw)
      : inferExpectedAmount({ name, match_min, match_max, account }) ??
        Math.round(((match_min + match_max) / 2) * 100) / 100;
  const icon = String(body.icon || "🔁").slice(0, 8);
  const category_id = body.category_id != null ? Number(body.category_id) : null;
  const match_days = parseMatchDays(body.match_days, 2);
  // Prefer inferred next date from last matching payment + frequency.
  const next_date =
    inferNextDate({ name, frequency, match_min, match_max, amount, account }) ??
    (body.next_date ? String(body.next_date).slice(0, 10) : null);

  const db = getDb();
  const r = db
    .prepare(
      `INSERT INTO recurrings
        (name, icon, amount, frequency, category_id, account, next_date, archived, match_min, match_max, match_days, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, '', ?)`,
    )
    .run(
      name,
      icon,
      amount,
      frequency,
      Number.isInteger(category_id) ? category_id : null,
      account,
      next_date,
      match_min,
      match_max,
      match_days,
      Date.now(),
    );

  return NextResponse.json({ id: Number(r.lastInsertRowid), ...listRecurrings() });
}

export async function PATCH(req: NextRequest) {
  const body = await req.json();
  const id = Number(body.id);
  if (!Number.isInteger(id)) return NextResponse.json({ error: "Missing id." }, { status: 400 });

  const db = getDb();
  const cur = db.prepare("SELECT * FROM recurrings WHERE id = ?").get(id) as Recurring | undefined;
  if (!cur) return NextResponse.json({ error: "Not found." }, { status: 404 });

  const name = body.name !== undefined ? String(body.name).trim() : cur.name;
  if (!name) return NextResponse.json({ error: "Name required." }, { status: 400 });

  const icon = body.icon !== undefined ? String(body.icon).slice(0, 8) : cur.icon;
  const frequency =
    body.frequency && ["weekly", "biweekly", "monthly", "annually"].includes(body.frequency)
      ? (body.frequency as Recurring["frequency"])
      : cur.frequency;
  const account =
    body.account !== undefined ? coerceMatchField(body.account) : cur.account;
  const category_id =
    body.category_id !== undefined
      ? body.category_id == null
        ? null
        : Number(body.category_id)
      : cur.category_id;
  const archived = body.archived !== undefined ? (body.archived ? 1 : 0) : cur.archived;
  const notes = body.notes !== undefined ? String(body.notes) : cur.notes;

  let match_min = cur.match_min;
  let match_max = cur.match_max;
  if (body.match_min !== undefined || body.match_max !== undefined) {
    const minRaw = body.match_min !== undefined ? Math.abs(Number(body.match_min)) : Number(cur.match_min);
    const maxRaw = body.match_max !== undefined ? Math.abs(Number(body.match_max)) : Number(cur.match_max);
    if (!Number.isFinite(minRaw) || !Number.isFinite(maxRaw)) {
      return NextResponse.json({ error: "Match amount range required." }, { status: 400 });
    }
    if (minRaw <= 0 || maxRaw <= 0) {
      return NextResponse.json({ error: "Match amounts must be greater than zero." }, { status: 400 });
    }
    if (minRaw > maxRaw) {
      return NextResponse.json({ error: "Match min cannot exceed match max." }, { status: 400 });
    }
    match_min = minRaw;
    match_max = maxRaw;
  }

  const amount =
    body.amount !== undefined
      ? Math.abs(Number(body.amount) || 0)
      : inferExpectedAmount({
          name,
          match_min,
          match_max,
          amount: cur.amount,
          account,
        }) ?? cur.amount;

  const match_days =
    body.match_days !== undefined
      ? parseMatchDays(body.match_days, parseMatchDays(cur.match_days))
      : parseMatchDays(cur.match_days);

  // Always recompute from history + frequency when possible (e.g. frequency change).
  const next_date =
    inferNextDate({
      name,
      frequency,
      match_min,
      match_max,
      amount,
      account,
    }) ??
    (body.next_date !== undefined
      ? body.next_date
        ? String(body.next_date).slice(0, 10)
        : null
      : cur.next_date);

  db.prepare(
    `UPDATE recurrings SET
      name = ?, icon = ?, amount = ?, frequency = ?, category_id = ?,
      account = ?, next_date = ?, archived = ?, notes = ?, match_min = ?, match_max = ?,
      match_days = ?
     WHERE id = ?`,
  ).run(
    name,
    icon,
    amount,
    frequency,
    category_id,
    account,
    next_date,
    archived,
    notes,
    match_min,
    match_max,
    match_days,
    id,
  );

  return NextResponse.json(listRecurrings());
}

export async function DELETE(req: NextRequest) {
  const multi = (req.nextUrl.searchParams.get("ids") || "")
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0);
  const single = Number(req.nextUrl.searchParams.get("id"));
  const ids = multi.length ? multi : Number.isInteger(single) && single > 0 ? [single] : [];
  if (!ids.length) return NextResponse.json({ error: "Missing id." }, { status: 400 });

  const deleted = deleteRecurrings(ids);
  if (!deleted) return NextResponse.json({ error: "Not found." }, { status: 404 });
  return NextResponse.json({ deleted, ...listRecurrings() });
}

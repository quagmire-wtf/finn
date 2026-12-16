import { NextRequest, NextResponse } from "next/server";
import {
  applyRulesToUncategorized,
  createRule,
  deleteRules,
  getRule,
  listRules,
  reorderRules,
  setRuleEnabled,
  updateRule,
} from "@/lib/rules";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const id = Number(req.nextUrl.searchParams.get("id"));
  if (Number.isInteger(id) && id > 0) {
    const rule = getRule(id);
    if (!rule) return NextResponse.json({ error: "Not found." }, { status: 404 });
    return NextResponse.json({ rule });
  }
  return NextResponse.json(listRules());
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  if (body.apply === "uncategorized") {
    const result = applyRulesToUncategorized();
    return NextResponse.json({ ...result, ...listRules() });
  }

  const created = createRule(body);
  if (!created.ok) return NextResponse.json({ error: created.error }, { status: 400 });
  return NextResponse.json(created);
}

export async function PATCH(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  if (Array.isArray(body.order)) {
    const order = body.order.map(Number);
    const reordered = reorderRules(order);
    if (!reordered.ok) return NextResponse.json({ error: reordered.error }, { status: 400 });
    return NextResponse.json(reordered);
  }

  const id = Number(body.id);
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ error: "Missing id." }, { status: 400 });
  }

  // Toggle-only patch (list switch) without revalidating match/action fields.
  if (
    body.enabled !== undefined &&
    body.name === undefined &&
    body.title_contains === undefined &&
    body.amount_min === undefined &&
    body.amount_max === undefined &&
    body.account === undefined &&
    body.category_id === undefined &&
    body.set_kind === undefined &&
    body.set_title === undefined &&
    body.tag_ids === undefined
  ) {
    const toggled = setRuleEnabled(id, Boolean(body.enabled));
    if (!toggled.ok) return NextResponse.json({ error: toggled.error }, { status: 404 });
    return NextResponse.json(toggled);
  }

  const updated = updateRule(id, body);
  if (!updated.ok) {
    const status = updated.error === "Not found." ? 404 : 400;
    return NextResponse.json({ error: updated.error }, { status });
  }
  return NextResponse.json(updated);
}

export async function DELETE(req: NextRequest) {
  const multi = (req.nextUrl.searchParams.get("ids") || "")
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0);
  const single = Number(req.nextUrl.searchParams.get("id"));
  const ids = multi.length ? multi : Number.isInteger(single) && single > 0 ? [single] : [];
  if (!ids.length) return NextResponse.json({ error: "Missing id." }, { status: 400 });

  const deleted = deleteRules(ids);
  if (!deleted) return NextResponse.json({ error: "Not found." }, { status: 404 });
  return NextResponse.json({ deleted, ...listRules() });
}

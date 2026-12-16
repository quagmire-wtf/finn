import { NextRequest, NextResponse } from "next/server";
import { getDb, type Tag } from "@/lib/db";
import { parsePeriodParams, periodSql } from "@/lib/period";
import { DEFAULT_TAG_COLOR, normalizeTagColor } from "@/lib/tag-colors";
import { LEAF_TX_SQL } from "@/lib/tx-splits";

export const runtime = "nodejs";

export type TagWithSpend = Tag & { spent: number };

async function listTags(req?: NextRequest): Promise<{ tags: TagWithSpend[] }> {
  const db = getDb();
  const period = parsePeriodParams(req?.nextUrl.searchParams ?? new URLSearchParams());
  const { sql: dateSql, args: dateArgs } = periodSql(period, "t.date");

  const tags = db
    .prepare(
      `SELECT tg.id, tg.name, tg.color,
              ROUND(COALESCE(SUM(ABS(t.amount)), 0) * 100) / 100 AS spent
       FROM tags tg
       LEFT JOIN ledger.transaction_tags tt ON tt.tag_id = tg.id
       LEFT JOIN ledger.transactions t
         ON t.id = tt.transaction_id
        AND ${LEAF_TX_SQL}
        AND ${dateSql}
       GROUP BY tg.id
       ORDER BY spent DESC, lower(tg.name) ASC`,
    )
    .all(...dateArgs) as TagWithSpend[];

  return {
    tags: tags.map((t) => ({
      id: t.id,
      name: t.name,
      color: t.color,
      spent: Math.round(Number(t.spent || 0) * 100) / 100,
    })),
  };
}

export async function GET(req: NextRequest) {
  return NextResponse.json(await listTags(req));
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const name = String(body.name || "").trim();
  if (!name) return NextResponse.json({ error: "Name required." }, { status: 400 });
  const color =
    body.color == null || body.color === ""
      ? DEFAULT_TAG_COLOR
      : normalizeTagColor(String(body.color));
  if (!color) {
    return NextResponse.json({ error: "Invalid color. Use #rgb or #rrggbb." }, { status: 400 });
  }
  try {
    const r = getDb().prepare("INSERT INTO tags (name, color) VALUES (?, ?)").run(name, color);
    return NextResponse.json({
      id: Number(r.lastInsertRowid),
      ...(await listTags(req)),
    });
  } catch {
    return NextResponse.json({ error: "Tag already exists." }, { status: 400 });
  }
}

export async function PATCH(req: NextRequest) {
  const body = await req.json();
  const id = Number(body.id);
  if (!Number.isInteger(id)) return NextResponse.json({ error: "Missing id." }, { status: 400 });

  const db = getDb();
  const cur = db.prepare("SELECT * FROM tags WHERE id = ?").get(id) as Tag | undefined;
  if (!cur) return NextResponse.json({ error: "Tag not found." }, { status: 404 });

  const name =
    body.name !== undefined ? String(body.name || "").trim() : String(cur.name || "").trim();
  if (!name) return NextResponse.json({ error: "Name required." }, { status: 400 });

  const color =
    body.color === undefined
      ? cur.color || DEFAULT_TAG_COLOR
      : body.color == null || body.color === ""
        ? DEFAULT_TAG_COLOR
        : normalizeTagColor(String(body.color));
  if (!color) {
    return NextResponse.json({ error: "Invalid color. Use #rgb or #rrggbb." }, { status: 400 });
  }

  try {
    // UPDATE in place: keep the same tag id so transaction_tags / rule_tags stay linked.
    db.prepare("UPDATE tags SET name = ?, color = ? WHERE id = ?").run(name, color, id);
    return NextResponse.json({ ok: true, id, ...(await listTags(req)) });
  } catch {
    return NextResponse.json({ error: "Tag already exists." }, { status: 400 });
  }
}

export async function DELETE(req: NextRequest) {
  const id = Number(req.nextUrl.searchParams.get("id"));
  if (!Number.isInteger(id)) return NextResponse.json({ error: "Missing id." }, { status: 400 });
  const db = getDb();
  db.prepare("DELETE FROM ledger.transaction_tags WHERE tag_id = ?").run(id);
  db.prepare("DELETE FROM tags WHERE id = ?").run(id);
  return NextResponse.json(await listTags(req));
}

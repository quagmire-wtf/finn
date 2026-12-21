import { NextRequest, NextResponse } from "next/server";
import { CATEGORY_NOTES_MAX } from "@/lib/category-notes";
import { getDb, nextCategoryColor, type Category } from "@/lib/db";
import { DEFAULT_TAG_COLOR, normalizeTagColor } from "@/lib/tag-colors";

export const runtime = "nodejs";

function parseExcluded(body: { excluded?: unknown }, fallback = 0) {
  if (body.excluded === undefined) return fallback ? 1 : 0;
  return body.excluded === true || body.excluded === 1 || body.excluded === "1" ? 1 : 0;
}

function parseNotes(raw: unknown, fallback = ""): string | { error: string } {
  if (raw === undefined || raw === null) return fallback;
  const notes = String(raw).trim();
  if (notes.length > CATEGORY_NOTES_MAX) {
    return { error: `Notes must be ${CATEGORY_NOTES_MAX} characters or fewer.` };
  }
  return notes;
}

function parseColor(raw: unknown, fallback = DEFAULT_TAG_COLOR): string | { error: string } {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const color = normalizeTagColor(String(raw));
  if (!color) return { error: "Pick a valid color." };
  return color;
}

export async function GET(req: NextRequest) {
  const includeBudgets = req.nextUrl.searchParams.get("include_budgets") === "1";
  const db = getDb();
  if (includeBudgets) {
    const rows = db
      .prepare(
        `SELECT c.*, COALESCE(b.amount, 0) AS monthly_budget
         FROM categories c
         LEFT JOIN budgets b ON b.category_id = c.id
         ORDER BY c.sort, c.name`,
      )
      .all() as (Category & { monthly_budget: number })[];
    return NextResponse.json({
      categories: rows.map((c) => {
        const excluded = !!c.excluded;
        return {
          ...c,
          excluded,
          notes: String(c.notes || ""),
          monthly_budget:
            c.kind === "expense" && !excluded
              ? Math.round(Number(c.monthly_budget || 0) * 100) / 100
              : 0,
        };
      }),
    });
  }

  const categories = db
    .prepare("SELECT * FROM categories ORDER BY sort, name")
    .all() as Category[];
  return NextResponse.json({
    categories: categories.map((c) => ({
      ...c,
      excluded: !!c.excluded,
    })),
  });
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const name = String(body.name || "").trim();
  const icon = String(body.icon || "📦").trim() || "📦";
  const kind = ["expense", "income", "transfer"].includes(body.kind) ? body.kind : "expense";
  const excluded = kind === "expense" ? parseExcluded(body, 0) : 0;
  const notesParsed = parseNotes(body.notes, "");
  if (typeof notesParsed === "object") {
    return NextResponse.json({ error: notesParsed.error }, { status: 400 });
  }
  const notes = notesParsed;
  if (!name) return NextResponse.json({ error: "Enter a name." }, { status: 400 });

  const db = getDb();
  const colorParsed = parseColor(body.color, nextCategoryColor(db));
  if (typeof colorParsed === "object") {
    return NextResponse.json({ error: colorParsed.error }, { status: 400 });
  }
  const color = colorParsed;
  const sort = (db.prepare("SELECT COALESCE(MAX(sort), -1) + 1 AS n FROM categories").get() as { n: number }).n;
  try {
    const r = db
      .prepare(
        "INSERT INTO categories (name, icon, kind, sort, excluded, notes, color) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(name, icon, kind, sort, excluded, notes, color);
    const id = Number(r.lastInsertRowid);
    return NextResponse.json({
      id,
      name,
      icon,
      kind,
      sort,
      excluded: !!excluded,
      notes,
      color,
    });
  } catch {
    return NextResponse.json({ error: "That category name already exists." }, { status: 400 });
  }
}

export async function PATCH(req: NextRequest) {
  const body = await req.json();
  const id = Number(body.id);
  if (!Number.isInteger(id)) return NextResponse.json({ error: "Missing id." }, { status: 400 });
  const db = getDb();
  const cur = db.prepare("SELECT * FROM categories WHERE id = ?").get(id) as Category | undefined;
  if (!cur) return NextResponse.json({ error: "Not found." }, { status: 404 });

  const name = body.name !== undefined ? String(body.name).trim() : cur.name;
  const icon = body.icon !== undefined ? String(body.icon).trim() || cur.icon : cur.icon;
  const kind =
    body.kind !== undefined && ["expense", "income", "transfer"].includes(body.kind)
      ? body.kind
      : cur.kind;
  const sort = body.sort !== undefined ? Number(body.sort) : cur.sort;
  const excluded =
    kind === "expense"
      ? body.excluded !== undefined
        ? parseExcluded(body, cur.excluded)
        : cur.excluded
          ? 1
          : 0
      : 0;
  const notesParsed = parseNotes(body.notes, cur.notes || "");
  if (typeof notesParsed === "object") {
    return NextResponse.json({ error: notesParsed.error }, { status: 400 });
  }
  const notes = body.notes !== undefined ? notesParsed : cur.notes || "";
  const colorParsed =
    body.color !== undefined
      ? parseColor(body.color, cur.color || DEFAULT_TAG_COLOR)
      : cur.color || DEFAULT_TAG_COLOR;
  if (typeof colorParsed === "object") {
    return NextResponse.json({ error: colorParsed.error }, { status: 400 });
  }
  const color = colorParsed;
  if (!name) return NextResponse.json({ error: "Enter a name." }, { status: 400 });

  try {
    db.prepare(
      "UPDATE categories SET name = ?, icon = ?, kind = ?, sort = ?, excluded = ?, notes = ?, color = ? WHERE id = ?",
    ).run(name, icon, kind, sort, excluded, notes, color, id);
  } catch {
    return NextResponse.json({ error: "That category name already exists." }, { status: 400 });
  }

  if (excluded) {
    db.prepare("DELETE FROM budgets WHERE category_id = ?").run(id);
  }

  return NextResponse.json({ ok: true, excluded: !!excluded, notes, color });
}

export async function DELETE(req: NextRequest) {
  const id = Number(req.nextUrl.searchParams.get("id"));
  if (!Number.isInteger(id)) return NextResponse.json({ error: "Missing id." }, { status: 400 });
  const db = getDb();
  const exists = db.prepare("SELECT id FROM categories WHERE id = ?").get(id);
  if (!exists) return NextResponse.json({ error: "Not found." }, { status: 404 });

  try {
    db.exec("BEGIN");
    db.prepare("UPDATE ledger.transactions SET category_id = NULL WHERE category_id = ?").run(id);
    db.prepare("UPDATE recurrings SET category_id = NULL WHERE category_id = ?").run(id);
    db.prepare("DELETE FROM budgets WHERE category_id = ?").run(id);
    db.prepare("DELETE FROM categories WHERE id = ?").run(id);
    db.exec("COMMIT");
  } catch (e) {
    try {
      db.exec("ROLLBACK");
    } catch {
      /* ignore */
    }
    return NextResponse.json(
      { error: String((e as Error).message || e) || "Could not delete category." },
      { status: 500 },
    );
  }
  return NextResponse.json({ ok: true });
}

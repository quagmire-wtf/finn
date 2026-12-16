import { NextRequest, NextResponse } from "next/server";
import { invalidatePossibleDuplicateCache } from "@/lib/tx-dedupe";
import {
  listTrash,
  maybePurgeExpiredTrash,
  permanentlyDeleteTransactions,
  restoreTransactions,
  TRASH_RETENTION_MS,
} from "@/lib/tx-trash";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function parseIds(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))];
}

/** List soft-deleted transactions still in the 30-day trash. */
export async function GET() {
  try {
    const result = listTrash(500);
    return NextResponse.json({
      ok: true,
      ...result,
      retentionDays: Math.round(TRASH_RETENTION_MS / 86_400_000),
      scannedAt: Date.now(),
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}

/** Restore trashed transactions. */
export async function POST(req: NextRequest) {
  let body: { ids?: unknown; action?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  const action = String(body.action || "restore").toLowerCase();
  const ids = parseIds(body.ids);
  if (!ids.length) {
    return NextResponse.json({ error: "Provide ids." }, { status: 400 });
  }
  if (ids.length > 5000) {
    return NextResponse.json({ error: "Too many ids (max 5000)." }, { status: 400 });
  }

  try {
    maybePurgeExpiredTrash();
    if (action === "restore") {
      const restored = restoreTransactions(ids);
      invalidatePossibleDuplicateCache();
      return NextResponse.json({ ok: true, restored });
    }
    if (action === "purge" || action === "delete") {
      const deleted = permanentlyDeleteTransactions(ids);
      invalidatePossibleDuplicateCache();
      return NextResponse.json({ ok: true, deleted });
    }
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}

/** Permanently delete selected trash rows. */
export async function DELETE(req: NextRequest) {
  let body: { ids?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  const ids = parseIds(body.ids);
  if (!ids.length) {
    return NextResponse.json({ error: "Provide ids to permanently delete." }, { status: 400 });
  }
  try {
    maybePurgeExpiredTrash();
    const deleted = permanentlyDeleteTransactions(ids);
    return NextResponse.json({ ok: true, deleted });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}

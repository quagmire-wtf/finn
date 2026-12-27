import { NextRequest, NextResponse } from "next/server";
import { getDb, type Tx } from "@/lib/db";
import {
  getDupScanProgress,
  startDupScanJob,
} from "@/lib/dup-scan-job";
import {
  invalidatePossibleDuplicateCache,
  isDupAiEnabled,
  listPersistedDuplicateGroups,
  persistedDuplicateSummary,
  setDupAiEnabled,
} from "@/lib/tx-dedupe";
import { isSplitChild } from "@/lib/tx-splits";
import { maybePurgeExpiredTrash, softDeleteTransactions } from "@/lib/tx-trash";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** List persisted findings and/or background job progress. */
export async function GET(req: NextRequest) {
  try {
    maybePurgeExpiredTrash();
    const wantJob =
      req.nextUrl.searchParams.get("job") === "1" ||
      req.nextUrl.searchParams.get("job") === "true";

    if (wantJob) {
      return NextResponse.json({
        ok: true,
        job: getDupScanProgress(),
        scannedAt: Date.now(),
      });
    }

    const wantSummary =
      req.nextUrl.searchParams.get("summary") === "1" ||
      req.nextUrl.searchParams.get("summary") === "true";
    if (wantSummary) {
      return NextResponse.json({
        ok: true,
        ...persistedDuplicateSummary(),
        scannedAt: Date.now(),
      });
    }

    const listed = listPersistedDuplicateGroups(500);
    return NextResponse.json({
      ok: true,
      ...listed,
      aiEnabled: isDupAiEnabled(),
      looseGroups: listed.groupCount,
      aiChecked: listed.groups.filter((g) => g.ai_status === "confirmed" || g.ai_status === "rejected" || g.ai_status === "error").length,
      aiConfirmed: listed.groups.filter((g) => g.ai_status === "confirmed").length,
      aiRejected: listed.groups.filter((g) => g.ai_status === "rejected").length,
      aiErrors: listed.groups.filter((g) => g.ai_status === "error").length,
      aiRemaining: listed.groups.filter(
        (g) => g.ai_status === "unreviewed" || g.ai_status === "error",
      ).length,
      aiCap: 100,
      job: getDupScanProgress(),
      scannedAt: Date.now(),
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}

/** Start background rescan, or update AI-match toggle. */
export async function POST(req: NextRequest) {
  let body: { action?: unknown; enabled?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const action = String(body.action || "start").toLowerCase();

  try {
    if (action === "config") {
      if (typeof body.enabled === "boolean") {
        setDupAiEnabled(body.enabled);
      }
      return NextResponse.json({
        ok: true,
        aiEnabled: isDupAiEnabled(),
      });
    }

    if (action === "status") {
      return NextResponse.json({
        ok: true,
        job: getDupScanProgress(),
      });
    }

    // Default: start background scan (loose + optional AI).
    maybePurgeExpiredTrash();
    const job = startDupScanJob();
    return NextResponse.json({
      ok: true,
      started: job.status === "running",
      job,
      scannedAt: Date.now(),
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}

/** Soft-delete selected duplicate transaction ids (30-day trash). */
export async function DELETE(req: NextRequest) {
  let body: { ids?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  const ids = Array.isArray(body.ids)
    ? [...new Set(body.ids.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))]
    : [];
  if (!ids.length) {
    return NextResponse.json({ error: "Provide ids to delete." }, { status: 400 });
  }
  if (ids.length > 5000) {
    return NextResponse.json({ error: "Too many ids (max 5000)." }, { status: 400 });
  }

  const db = getDb();
  const getOne = db.prepare("SELECT * FROM ledger.transactions WHERE id = ? AND deleted_at IS NULL");
  for (const id of ids) {
    const cur = getOne.get(id) as Tx | undefined;
    if (cur && isSplitChild(cur)) {
      return NextResponse.json(
        { error: `Cannot delete split leg #${id}. Edit or unsplit the parent first.` },
        { status: 400 },
      );
    }
  }

  try {
    maybePurgeExpiredTrash();
    const deleted = softDeleteTransactions(ids);
    invalidatePossibleDuplicateCache();
    return NextResponse.json({ ok: true, deleted, soft: true });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}

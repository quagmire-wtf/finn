import { NextRequest, NextResponse } from "next/server";
import { getRequestSession } from "@/lib/session";
import { setBackgroundDek, withRequestDekAsync } from "@/lib/session-sync";
import {
  bringBackArchive,
  previewSplitFilters,
  splitLedgerToArchive,
  storageStatus,
  switchLedger,
  switchToLiveLedger,
} from "@/lib/storage-ledger";
import type { TxListFilters } from "@/lib/tx-query";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function withUnlockedDek<T>(fn: () => Promise<T> | T): Promise<T> {
  const rec = await getRequestSession();
  if (rec?.dek) {
    setBackgroundDek(rec.dek);
    return withRequestDekAsync(rec.dek, async () => await fn());
  }
  return await fn();
}

function parseFilters(raw: unknown): TxListFilters {
  if (!raw || typeof raw !== "object") return {};
  return raw as TxListFilters;
}

export async function GET() {
  return withUnlockedDek(async () => {
    return NextResponse.json(storageStatus());
  });
}

export async function POST(req: NextRequest) {
  return withUnlockedDek(async () => {
    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
    }

    const action = String(body.action || "");
    try {
      if (action === "preview-split") {
        const filters = parseFilters(body.filters);
        const limitRaw = Number(body.limit);
        const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : undefined;
        return NextResponse.json(previewSplitFilters(filters, { limit }));
      }
      if (action === "split") {
        const fileName = String(body.fileName || body.name || "").trim();
        if (!fileName) {
          return NextResponse.json({ error: "Name the new database file." }, { status: 400 });
        }
        const ids = Array.isArray(body.ids)
          ? body.ids.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0)
          : undefined;
        if (ids && !ids.length) {
          return NextResponse.json({ error: "Select at least one transaction." }, { status: 400 });
        }
        const result = splitLedgerToArchive({
          fileName,
          filters: parseFilters(body.filters),
          ids,
        });
        return NextResponse.json(result);
      }
      if (action === "switch") {
        const target = String(body.path || body.transactionsPath || "").trim();
        if (!target) {
          return NextResponse.json({ error: "Ledger path required." }, { status: 400 });
        }
        return NextResponse.json({ ok: true, storage: switchLedger(target) });
      }
      if (action === "switch-live") {
        return NextResponse.json({ ok: true, storage: switchToLiveLedger() });
      }
      if (action === "bring-back") {
        const target = String(body.path || "").trim();
        if (!target) {
          return NextResponse.json({ error: "Archive path required." }, { status: 400 });
        }
        return NextResponse.json(bringBackArchive(target));
      }
      return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : String(e) },
        { status: 400 },
      );
    }
  });
}

import { NextRequest, NextResponse } from "next/server";
import {
  getBackgroundDek,
  getCronSecret,
  withRequestDekAsync,
} from "@/lib/session-sync";
import { loadSimplefinAccessUrl, syncSimplefin } from "@/lib/simplefin";

export const runtime = "nodejs";

/**
 * Process-local cron endpoint. Not for browsers; requires x-finn-cron secret
 * minted in this Node process by instrumentation.
 */
export async function POST(req: NextRequest) {
  const secret = req.headers.get("x-finn-cron") || "";
  if (!secret || secret !== getCronSecret()) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  try {
    const dek = getBackgroundDek();
    const run = async () => {
      if (!loadSimplefinAccessUrl()) {
        return { skipped: true, reason: "not_connected" as const };
      }
      return syncSimplefin({ source: "cron" });
    };
    const result = dek ? await withRequestDekAsync(dek, run) : await run();
    return NextResponse.json({ ok: true, sync: result });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 400 },
    );
  }
}

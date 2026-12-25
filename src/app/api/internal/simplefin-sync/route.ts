import { NextRequest, NextResponse } from "next/server";
import {
  getBackgroundDek,
  getCronSecret,
  withRequestDekAsync,
} from "@/lib/session-sync";
import { syncPlaidBestEffort } from "@/lib/plaid";
import { plaidEnabled } from "@/lib/plaid-flag";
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
      let simplefin: unknown = { skipped: true, reason: "not_connected" as const };
      if (loadSimplefinAccessUrl()) {
        simplefin = await syncSimplefin({ source: "cron" });
      }
      let plaid: unknown = { skipped: true, reason: "disabled" };
      if (plaidEnabled()) {
        try {
          plaid = await syncPlaidBestEffort();
        } catch (e) {
          plaid = {
            skipped: true,
            reason: "error",
            errors: [e instanceof Error ? e.message : String(e)],
          };
        }
      }
      const pl = plaid as { skipped?: boolean; imported?: number; errors?: string[] };
      if (!loadSimplefinAccessUrl()) {
        if (pl.skipped) {
          return { skipped: true, reason: "not_connected" as const, simplefin, plaid };
        }
        return {
          skipped: false,
          imported: Number(pl.imported) || 0,
          simplefin,
          plaid,
        };
      }
      return { ...(typeof simplefin === "object" && simplefin ? simplefin : {}), simplefin, plaid };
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

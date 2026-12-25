import { NextRequest, NextResponse } from "next/server";
import { mapPlaidAccounts, plaidStatusPayload, syncPlaidBestEffort } from "@/lib/plaid";
import { plaidDisabledResponse, withUnlockedDek } from "@/lib/plaid-route";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const disabled = plaidDisabledResponse();
  if (disabled) return disabled;
  return withUnlockedDek(async () => {
    try {
      const body = await req.json().catch(() => ({}));
      const maps = Array.isArray(body.maps) ? body.maps : [];
      mapPlaidAccounts(maps);
      const sync = body.sync === false ? null : await syncPlaidBestEffort();
      return NextResponse.json({ ok: true, plaid: plaidStatusPayload(), sync });
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : String(e) },
        { status: 400 },
      );
    }
  });
}

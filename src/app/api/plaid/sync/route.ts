import { NextResponse } from "next/server";
import { plaidStatusPayload, syncPlaidBestEffort } from "@/lib/plaid";
import { plaidDisabledResponse, withUnlockedDek } from "@/lib/plaid-route";

export const runtime = "nodejs";

export async function POST() {
  const disabled = plaidDisabledResponse();
  if (disabled) return disabled;
  return withUnlockedDek(async () => {
    try {
      const sync = await syncPlaidBestEffort();
      return NextResponse.json({ ok: true, sync, plaid: plaidStatusPayload() });
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : String(e) },
        { status: 400 },
      );
    }
  });
}

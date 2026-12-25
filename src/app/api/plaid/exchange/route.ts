import { NextRequest, NextResponse } from "next/server";
import { exchangePlaidPublicToken, plaidStatusPayload } from "@/lib/plaid";
import { plaidDisabledResponse, withUnlockedDek } from "@/lib/plaid-route";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const disabled = plaidDisabledResponse();
  if (disabled) return disabled;
  return withUnlockedDek(async () => {
    try {
      const body = await req.json().catch(() => ({}));
      const result = await exchangePlaidPublicToken(String(body.publicToken || body.public_token || ""));
      return NextResponse.json({ ok: true, ...result, plaid: plaidStatusPayload() });
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : String(e) },
        { status: 400 },
      );
    }
  });
}

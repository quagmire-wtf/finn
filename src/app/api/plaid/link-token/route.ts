import { NextRequest, NextResponse } from "next/server";
import { createPlaidLinkToken } from "@/lib/plaid";
import { plaidDisabledResponse, withUnlockedDek } from "@/lib/plaid-route";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const disabled = plaidDisabledResponse();
  if (disabled) return disabled;
  return withUnlockedDek(async () => {
    try {
      const body = await req.json().catch(() => ({}));
      const result = await createPlaidLinkToken({
        itemId: body.itemId !== undefined ? String(body.itemId || "") : undefined,
      });
      return NextResponse.json({ ok: true, ...result });
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : String(e) },
        { status: 400 },
      );
    }
  });
}

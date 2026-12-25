import { NextRequest, NextResponse } from "next/server";
import {
  plaidStatusPayload,
  savePlaidClientId,
  savePlaidEnv,
  savePlaidSecret,
} from "@/lib/plaid";
import { plaidDisabledResponse, withUnlockedDek } from "@/lib/plaid-route";

export const runtime = "nodejs";

export async function GET() {
  const disabled = plaidDisabledResponse();
  if (disabled) return disabled;
  return withUnlockedDek(() => NextResponse.json({ ok: true, plaid: plaidStatusPayload() }));
}

export async function POST(req: NextRequest) {
  const disabled = plaidDisabledResponse();
  if (disabled) return disabled;
  return withUnlockedDek(async () => {
    const body = await req.json().catch(() => ({}));
    if (body.clientId !== undefined) savePlaidClientId(String(body.clientId || ""));
    if (body.secret !== undefined) {
      const secret = String(body.secret || "").trim();
      if (secret && secret !== "••••••••") savePlaidSecret(secret);
    }
    if (body.env !== undefined) savePlaidEnv(String(body.env || ""));
    return NextResponse.json({ ok: true, plaid: plaidStatusPayload() });
  });
}

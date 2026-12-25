import { NextResponse } from "next/server";
import { plaidEnabled } from "@/lib/plaid-flag";
import { getRequestSession } from "@/lib/session";
import { setBackgroundDek, withRequestDekAsync } from "@/lib/session-sync";

export async function withUnlockedDek<T>(fn: () => Promise<T> | T): Promise<T> {
  const rec = await getRequestSession();
  if (rec?.dek) {
    setBackgroundDek(rec.dek);
    return withRequestDekAsync(rec.dek, async () => await fn());
  }
  return await fn();
}

export function plaidDisabledResponse() {
  if (plaidEnabled()) return null;
  return NextResponse.json({ error: "Plaid is disabled." }, { status: 404 });
}

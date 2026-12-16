import { NextRequest, NextResponse } from "next/server";
import { loadLogoDevToken } from "@/lib/bank-logo";
import { getSetting, listHoldings } from "@/lib/db";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get("account_id");
  const accountId = raw != null && raw !== "" ? Number(raw) : null;
  const holdings =
    accountId != null && Number.isFinite(accountId)
      ? listHoldings({ accountId })
      : listHoldings();

  return NextResponse.json({
    holdings,
    logoDevToken: loadLogoDevToken(getSetting("logo_dev_publishable_key", "")),
  });
}

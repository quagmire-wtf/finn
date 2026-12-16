import { NextRequest, NextResponse } from "next/server";
import { loadDashboardFlows } from "@/lib/dashboard-flows";
import { parsePeriodParams } from "@/lib/period";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const period = parsePeriodParams(req.nextUrl.searchParams);
  const includeExcluded =
    req.nextUrl.searchParams.get("includeExcluded") === "1" ||
    req.nextUrl.searchParams.get("includeExcluded") === "true";
  return NextResponse.json(
    loadDashboardFlows(period, { includeExcludedExpenses: includeExcluded }),
  );
}

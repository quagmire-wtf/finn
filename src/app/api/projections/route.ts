import { NextRequest, NextResponse } from "next/server";
import { captureBalanceSnapshot } from "@/lib/balance-snapshots";
import {
  loadProjectionPayload,
  saveProjectionState,
} from "@/lib/projections";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  try {
    captureBalanceSnapshot();
    const includeExcluded =
      req.nextUrl.searchParams.get("includeExcluded") === "1";
    const payload = loadProjectionPayload({ includeExcluded });
    return NextResponse.json(payload);
  } catch (e) {
    return NextResponse.json(
      { error: String((e as Error).message || e) || "Failed to load projections." },
      { status: 500 },
    );
  }
}

export async function PUT(req: NextRequest) {
  try {
    const body = await req.json();
    const saved = saveProjectionState(body);
    return NextResponse.json({
      ok: true,
      scenario: saved.scenario,
      prefs: saved.prefs,
    });
  } catch (e) {
    return NextResponse.json(
      { error: String((e as Error).message || e) || "Failed to save." },
      { status: 400 },
    );
  }
}

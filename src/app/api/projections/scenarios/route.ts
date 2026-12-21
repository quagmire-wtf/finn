import { NextRequest, NextResponse } from "next/server";
import {
  createNamedProjectionScenario,
  deleteNamedProjectionScenario,
  listNamedProjectionScenarios,
  updateNamedProjectionScenario,
} from "@/lib/projections";

export const runtime = "nodejs";

export async function GET() {
  try {
    return NextResponse.json({ scenarios: listNamedProjectionScenarios() });
  } catch (e) {
    return NextResponse.json(
      { error: String((e as Error).message || e) || "Failed to load what-ifs." },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const created = createNamedProjectionScenario(body?.name, body?.scenario);
    return NextResponse.json({ ok: true, scenario: created });
  } catch (e) {
    return NextResponse.json(
      { error: String((e as Error).message || e) || "Could not save." },
      { status: 400 },
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const id = Number(body?.id);
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: "Missing id." }, { status: 400 });
    }
    const updated = updateNamedProjectionScenario(id, {
      name: body?.name,
      scenario: body?.scenario,
    });
    return NextResponse.json({ ok: true, scenario: updated });
  } catch (e) {
    return NextResponse.json(
      { error: String((e as Error).message || e) || "Could not update." },
      { status: 400 },
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const id = Number(req.nextUrl.searchParams.get("id"));
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: "Missing id." }, { status: 400 });
    }
    deleteNamedProjectionScenario(id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json(
      { error: String((e as Error).message || e) || "Could not delete." },
      { status: 400 },
    );
  }
}

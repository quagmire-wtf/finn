import { NextRequest, NextResponse } from "next/server";
import { clearMcpLog, listMcpLog } from "@/lib/mcp-request-log";
import { getRequestSession } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function requireUnlocked() {
  const rec = await getRequestSession();
  if (!rec) {
    return NextResponse.json({ error: "Session locked." }, { status: 401 });
  }
  return null;
}

/** Searchable MCP request log for Settings (unlocked desk only). */
export async function GET(req: NextRequest) {
  const denied = await requireUnlocked();
  if (denied) return denied;

  const url = new URL(req.url);
  const payload = listMcpLog({
    q: url.searchParams.get("q") || "",
    method: url.searchParams.get("method") || "",
    tool: url.searchParams.get("tool") || "",
    limit: Number(url.searchParams.get("limit") || 80),
    offset: Number(url.searchParams.get("offset") || 0),
  });
  return NextResponse.json(payload);
}

export async function DELETE() {
  const denied = await requireUnlocked();
  if (denied) return denied;
  clearMcpLog();
  return NextResponse.json({ ok: true });
}

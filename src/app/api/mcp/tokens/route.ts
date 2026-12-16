import { NextRequest, NextResponse } from "next/server";
import {
  createMcpAccessToken,
  mcpAuthStatusPayload,
  revokeMcpAccessToken,
  setMcpEnabled,
} from "@/lib/mcp-tokens";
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

/** List MCP enable flag + access tokens (unlocked desk only). */
export async function GET() {
  const denied = await requireUnlocked();
  if (denied) return denied;
  return NextResponse.json(mcpAuthStatusPayload());
}

/** Toggle MCP on/off. Body: { enabled: boolean } */
export async function PUT(req: NextRequest) {
  const denied = await requireUnlocked();
  if (denied) return denied;

  let body: { enabled?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  if (typeof body.enabled !== "boolean") {
    return NextResponse.json({ error: "enabled must be a boolean." }, { status: 400 });
  }

  setMcpEnabled(body.enabled);
  return NextResponse.json(mcpAuthStatusPayload());
}

/** Create a named access token. Returns plaintext secret once. */
export async function POST(req: NextRequest) {
  const denied = await requireUnlocked();
  if (denied) return denied;

  let body: { name?: unknown; expiry?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  try {
    const created = createMcpAccessToken({
      name: String(body.name || ""),
      expiry: body.expiry,
    });
    return NextResponse.json({
      ...mcpAuthStatusPayload(),
      created: {
        token: created.token,
        secret: created.secret,
      },
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Could not create token." },
      { status: 400 },
    );
  }
}

/** Revoke a token. Body: { id: string } */
export async function DELETE(req: NextRequest) {
  const denied = await requireUnlocked();
  if (denied) return denied;

  let body: { id?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  const revoked = revokeMcpAccessToken(String(body.id || ""));
  if (!revoked) {
    return NextResponse.json({ error: "Token not found." }, { status: 404 });
  }
  return NextResponse.json(mcpAuthStatusPayload());
}

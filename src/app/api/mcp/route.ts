import { NextRequest, NextResponse } from "next/server";
import {
  authorizeMcpRequest,
  callFinnMcpTool,
  FINN_MCP_TOOLS,
  mcpTextResult,
} from "@/lib/finn-mcp";
import {
  appendMcpLog,
  clipMcpPreview,
  mcpClientHint,
  mcpResultPreview,
} from "@/lib/mcp-request-log";
import { PRODUCT_VERSION } from "@/lib/brand";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "content-type, accept, mcp-session-id, mcp-protocol-version, authorization",
  "Cache-Control": "no-store",
};

function json(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: { ...CORS, ...extra } });
}

function mcpError(id: unknown, message: string, code = -32000) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message: String(message || "error") } };
}

function mcpOk(id: unknown, result: unknown) {
  return { jsonrpc: "2.0", id, result };
}

type RpcMsg = {
  id?: unknown;
  method?: string;
  params?: { name?: string; arguments?: Record<string, unknown> };
};

async function dispatchOne(msg: RpcMsg) {
  const { id, method, params } = msg || {};
  if (!method) return mcpError(id, "missing method");

  if (method === "initialize") {
    return mcpOk(id, {
      protocolVersion: "2024-11-05",
      capabilities: { tools: {} },
      serverInfo: { name: "finn-ledger", version: PRODUCT_VERSION },
    });
  }
  if (
    method === "notifications/initialized" ||
    method === "initialized" ||
    method === "notifications/cancelled"
  ) {
    return null;
  }
  if (method === "ping") return mcpOk(id, {});

  if (method === "tools/list") {
    return mcpOk(id, {
      tools: FINN_MCP_TOOLS.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
      })),
    });
  }

  if (method === "tools/call") {
    const name = String(params?.name || "");
    const args =
      params?.arguments && typeof params.arguments === "object" ? params.arguments : {};
    try {
      // Vault lock is UI-only; MCP serves the on-disk ledger without a browser session.
      const result = callFinnMcpTool(name, args);
      return mcpOk(id, mcpTextResult(result));
    } catch (e) {
      return mcpOk(id, {
        content: [{ type: "text", text: `tool failed: ${e instanceof Error ? e.message : String(e)}` }],
        isError: true,
      });
    }
  }

  if (id != null) return mcpError(id, `Unknown method ${method}`);
  return null;
}

function logRpc(
  req: NextRequest,
  msg: RpcMsg,
  response: unknown,
  started: number,
  httpStatus: number,
  authOk: boolean,
) {
  const method = String(msg?.method || "unknown");
  const toolName =
    method === "tools/call" ? String(msg?.params?.name || "") || null : null;
  const args =
    method === "tools/call"
      ? msg?.params?.arguments && typeof msg.params.arguments === "object"
        ? msg.params.arguments
        : {}
      : msg?.params ?? null;
  const preview = mcpResultPreview(response);
  appendMcpLog({
    durationMs: Date.now() - started,
    httpStatus,
    method,
    toolName,
    requestId: msg?.id != null ? String(msg.id) : null,
    argsPreview: args != null ? clipMcpPreview(args) : null,
    resultPreview: preview.preview,
    ok: httpStatus < 400 && !preview.isError && !(response as { error?: unknown })?.error,
    isError: preview.isError || Boolean((response as { error?: unknown })?.error),
    error: preview.error || ((response as { error?: { message?: string } })?.error?.message ?? null),
    authOk,
    clientHint: mcpClientHint(req),
  });
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

/** Empty SSE keepalive for clients that probe GET. */
export async function GET(req: NextRequest) {
  const auth = authorizeMcpRequest(req);
  if (!auth.ok) {
    return json(mcpError(null, auth.error), auth.status);
  }
  return new NextResponse(": ok\n\n", {
    status: 200,
    headers: {
      ...CORS,
      "Content-Type": "text/event-stream",
      Connection: "keep-alive",
    },
  });
}

export async function DELETE(req: NextRequest) {
  const auth = authorizeMcpRequest(req);
  if (!auth.ok) {
    return json(mcpError(null, auth.error), auth.status);
  }
  return new NextResponse(null, { status: 200, headers: CORS });
}

export async function POST(req: NextRequest) {
  const started = Date.now();
  const auth = authorizeMcpRequest(req);
  if (!auth.ok) {
    appendMcpLog({
      durationMs: Date.now() - started,
      httpStatus: auth.status,
      method: "auth",
      toolName: null,
      requestId: null,
      argsPreview: null,
      resultPreview: clipMcpPreview({ error: auth.error }),
      ok: false,
      isError: true,
      error: auth.error,
      authOk: false,
      clientHint: mcpClientHint(req),
    });
    return json(mcpError(null, auth.error), auth.status);
  }

  let msg: unknown;
  try {
    msg = await req.json();
  } catch {
    appendMcpLog({
      durationMs: Date.now() - started,
      httpStatus: 400,
      method: "parse",
      toolName: null,
      requestId: null,
      argsPreview: null,
      resultPreview: null,
      ok: false,
      isError: true,
      error: "invalid json",
      authOk: true,
      clientHint: mcpClientHint(req),
    });
    return json(mcpError(null, "invalid json"), 400);
  }

  if (Array.isArray(msg)) {
    const out = [];
    for (const m of msg) {
      const oneStarted = Date.now();
      const rpc = m as RpcMsg;
      const response = await dispatchOne(rpc);
      out.push(response);
      logRpc(req, rpc, response, oneStarted, 200, true);
    }
    return json(out);
  }

  const row = msg as RpcMsg;
  const response = await dispatchOne(row);
  const isNotification =
    row?.id == null && String(row?.method || "").startsWith("notifications/");
  const httpStatus = response == null || isNotification ? 202 : 200;
  logRpc(req, row, response, started, httpStatus, true);

  if (isNotification) {
    return new NextResponse(null, { status: 202, headers: CORS });
  }
  if (response == null) {
    return new NextResponse(null, { status: 202, headers: CORS });
  }
  return json(response);
}

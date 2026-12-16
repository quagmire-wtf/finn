/** In-memory ring buffer of Finn MCP JSON-RPC traffic (desk Settings browser). */

export type McpLogEntry = {
  id: string;
  at: string;
  durationMs: number;
  httpStatus: number;
  method: string;
  toolName: string | null;
  requestId: string | null;
  argsPreview: string | null;
  resultPreview: string | null;
  ok: boolean;
  isError: boolean;
  error: string | null;
  authOk: boolean;
  clientHint: string | null;
};

export type McpLogQuery = {
  q?: string;
  method?: string;
  tool?: string;
  limit?: number;
  offset?: number;
};

const MAX_ENTRIES = 500;
const PREVIEW_CHARS = 8_000;

const globalForMcpLog = globalThis as unknown as {
  __finnMcpRequestLog?: McpLogEntry[];
};

function store(): McpLogEntry[] {
  if (!globalForMcpLog.__finnMcpRequestLog) {
    globalForMcpLog.__finnMcpRequestLog = [];
  }
  return globalForMcpLog.__finnMcpRequestLog;
}

function uid() {
  return `mcp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function clipMcpPreview(value: unknown, max = PREVIEW_CHARS): string {
  let text: string;
  try {
    text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  } catch {
    text = String(value);
  }
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n…(+${text.length - max} chars)`;
}

export function mcpResultPreview(rpc: unknown): { preview: string | null; isError: boolean; error: string | null } {
  if (rpc == null) return { preview: null, isError: false, error: null };
  if (typeof rpc !== "object") {
    return { preview: clipMcpPreview(rpc), isError: false, error: null };
  }
  const row = rpc as {
    error?: { message?: string; code?: number };
    result?: {
      isError?: boolean;
      content?: Array<{ type?: string; text?: string }>;
      tools?: unknown[];
    };
  };
  if (row.error) {
    const msg = String(row.error.message || JSON.stringify(row.error));
    return { preview: clipMcpPreview(row.error), isError: true, error: msg };
  }
  const result = row.result;
  if (result && Array.isArray(result.content)) {
    const text = result.content
      .map((c) => (typeof c?.text === "string" ? c.text : ""))
      .filter(Boolean)
      .join("\n");
    return {
      preview: clipMcpPreview(text || result),
      isError: Boolean(result.isError),
      error: result.isError ? text.slice(0, 400) || "tool error" : null,
    };
  }
  if (result && Array.isArray(result.tools)) {
    return {
      preview: clipMcpPreview({
        toolCount: result.tools.length,
        tools: result.tools.map((t) =>
          t && typeof t === "object" && "name" in t ? (t as { name: string }).name : t,
        ),
      }),
      isError: false,
      error: null,
    };
  }
  return { preview: clipMcpPreview(rpc), isError: false, error: null };
}

export function appendMcpLog(
  partial: Omit<McpLogEntry, "id" | "at"> & { at?: string; id?: string },
): McpLogEntry {
  const entry: McpLogEntry = {
    id: partial.id || uid(),
    at: partial.at || new Date().toISOString(),
    durationMs: Math.max(0, Math.round(partial.durationMs || 0)),
    httpStatus: partial.httpStatus || 200,
    method: String(partial.method || "unknown"),
    toolName: partial.toolName ? String(partial.toolName) : null,
    requestId:
      partial.requestId === undefined || partial.requestId === null
        ? null
        : String(partial.requestId),
    argsPreview: partial.argsPreview ?? null,
    resultPreview: partial.resultPreview ?? null,
    ok: Boolean(partial.ok),
    isError: Boolean(partial.isError),
    error: partial.error ? String(partial.error) : null,
    authOk: Boolean(partial.authOk),
    clientHint: partial.clientHint ? String(partial.clientHint).slice(0, 160) : null,
  };
  const list = store();
  list.unshift(entry);
  if (list.length > MAX_ENTRIES) list.length = MAX_ENTRIES;
  return entry;
}

export function clearMcpLog() {
  const list = store();
  list.length = 0;
}

export function listMcpLog(query: McpLogQuery = {}) {
  const q = String(query.q || "")
    .trim()
    .toLowerCase();
  const method = String(query.method || "")
    .trim()
    .toLowerCase();
  const tool = String(query.tool || "")
    .trim()
    .toLowerCase();
  const limitRaw = Number(query.limit);
  const offsetRaw = Number(query.offset);
  const limit =
    Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(200, Math.floor(limitRaw)) : 80;
  const offset =
    Number.isFinite(offsetRaw) && offsetRaw > 0 ? Math.floor(offsetRaw) : 0;

  const all = store();
  const filtered = all.filter((e) => {
    if (method && e.method.toLowerCase() !== method) return false;
    if (tool) {
      const name = (e.toolName || "").toLowerCase();
      if (!name.includes(tool)) return false;
    }
    if (!q) return true;
    const hay = [
      e.method,
      e.toolName || "",
      e.error || "",
      e.argsPreview || "",
      e.resultPreview || "",
      e.clientHint || "",
      e.requestId || "",
      String(e.httpStatus),
    ]
      .join("\n")
      .toLowerCase();
    return q.split(/\s+/).every((part) => hay.includes(part));
  });

  return {
    total: filtered.length,
    capped: all.length,
    max: MAX_ENTRIES,
    offset,
    limit,
    entries: filtered.slice(offset, offset + limit),
  };
}

export function mcpClientHint(req: Request): string | null {
  const ua = String(req.headers.get("user-agent") || "").trim();
  const origin = String(req.headers.get("origin") || "").trim();
  const forwarded = String(req.headers.get("x-forwarded-for") || "")
    .split(",")[0]
    ?.trim();
  const bits = [origin || null, ua ? ua.slice(0, 80) : null, forwarded || null].filter(Boolean);
  return bits.length ? bits.join(" · ") : null;
}

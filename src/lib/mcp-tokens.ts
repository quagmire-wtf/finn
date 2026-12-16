import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { getSetting, setSetting } from "@/lib/db";

const ENABLED_KEY = "mcp_enabled";
const TOKENS_KEY = "mcp_access_tokens";

export type McpTokenExpiryUnit = "days" | "months" | "years";

export type McpTokenExpiryInput =
  | { kind: "never" }
  | { kind: "duration"; amount: number; unit: McpTokenExpiryUnit };

export type McpAccessTokenRecord = {
  id: string;
  name: string;
  /** SHA-256 hex of the full bearer secret. */
  tokenHash: string;
  /** First 12 chars of the secret for UI matching (e.g. finn_mcp_a1b2). */
  prefix: string;
  createdAt: string;
  /** ISO expiry, or null for never. */
  expiresAt: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
};

/** Public view: never includes the hash or plaintext. */
export type McpAccessTokenPublic = {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
  status: "active" | "expired" | "revoked";
};

function hashToken(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}

function hashesEqual(a: string, b: string): boolean {
  try {
    const ba = Buffer.from(a, "hex");
    const bb = Buffer.from(b, "hex");
    if (ba.length !== bb.length || ba.length === 0) return false;
    return timingSafeEqual(ba, bb);
  } catch {
    return false;
  }
}

function tokenStatus(row: McpAccessTokenRecord, now = Date.now()): McpAccessTokenPublic["status"] {
  if (row.revokedAt) return "revoked";
  if (row.expiresAt) {
    const exp = Date.parse(row.expiresAt);
    if (Number.isFinite(exp) && exp <= now) return "expired";
  }
  return "active";
}

function toPublic(row: McpAccessTokenRecord, now = Date.now()): McpAccessTokenPublic {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
    lastUsedAt: row.lastUsedAt,
    status: tokenStatus(row, now),
  };
}

function parseStore(raw: string): McpAccessTokenRecord[] {
  if (!raw?.trim()) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: McpAccessTokenRecord[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      const id = String(row.id || "").trim();
      const name = String(row.name || "").trim();
      const tokenHash = String(row.tokenHash || "").trim();
      const prefix = String(row.prefix || "").trim();
      const createdAt = String(row.createdAt || "").trim();
      if (!id || !name || !tokenHash || !prefix || !createdAt) continue;
      out.push({
        id,
        name,
        tokenHash,
        prefix,
        createdAt,
        expiresAt: row.expiresAt == null || row.expiresAt === "" ? null : String(row.expiresAt),
        revokedAt: row.revokedAt == null || row.revokedAt === "" ? null : String(row.revokedAt),
        lastUsedAt: row.lastUsedAt == null || row.lastUsedAt === "" ? null : String(row.lastUsedAt),
      });
    }
    return out;
  } catch {
    return [];
  }
}

function saveStore(rows: McpAccessTokenRecord[]) {
  setSetting(TOKENS_KEY, JSON.stringify(rows));
}

export function isMcpEnabled(): boolean {
  return getSetting(ENABLED_KEY, "1") !== "0";
}

export function setMcpEnabled(enabled: boolean) {
  setSetting(ENABLED_KEY, enabled ? "1" : "0");
}

export function listMcpAccessTokens(): McpAccessTokenPublic[] {
  const now = Date.now();
  return parseStore(getSetting(TOKENS_KEY, "[]"))
    .map((row) => toPublic(row, now))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function envMcpTokenConfigured(): boolean {
  return Boolean(String(process.env.FINN_MCP_TOKEN || "").trim());
}

/** True when callers must present a bearer (active app token and/or env token). */
export function mcpRequiresBearer(): boolean {
  if (envMcpTokenConfigured()) return true;
  const now = Date.now();
  return parseStore(getSetting(TOKENS_KEY, "[]")).some((row) => tokenStatus(row, now) === "active");
}

function addExpiry(from: Date, amount: number, unit: McpTokenExpiryUnit): Date {
  const d = new Date(from.getTime());
  const n = Math.max(1, Math.min(3650, Math.floor(amount)));
  if (unit === "days") d.setUTCDate(d.getUTCDate() + n);
  else if (unit === "months") d.setUTCMonth(d.getUTCMonth() + n);
  else d.setUTCFullYear(d.getUTCFullYear() + n);
  return d;
}

export function parseMcpTokenExpiry(raw: unknown): McpTokenExpiryInput {
  if (!raw || typeof raw !== "object") return { kind: "never" };
  const o = raw as Record<string, unknown>;
  if (o.kind === "never" || o.unit === "never" || o.never === true) return { kind: "never" };
  const unitRaw = String(o.unit || "").toLowerCase();
  const unit: McpTokenExpiryUnit | null =
    unitRaw === "days" || unitRaw === "day"
      ? "days"
      : unitRaw === "months" || unitRaw === "month"
        ? "months"
        : unitRaw === "years" || unitRaw === "year"
          ? "years"
          : null;
  const amount = Number(o.amount ?? o.value ?? o.count);
  if (!unit || !Number.isFinite(amount) || amount < 1) return { kind: "never" };
  return { kind: "duration", amount: Math.floor(amount), unit };
}

export function createMcpAccessToken(opts: {
  name: string;
  expiry?: unknown;
}): { token: McpAccessTokenPublic; secret: string } {
  const name = String(opts.name || "").trim().slice(0, 80);
  if (!name) throw new Error("Token name is required.");

  const expiry = parseMcpTokenExpiry(opts.expiry);
  const now = new Date();
  const secret = `finn_mcp_${randomBytes(24).toString("hex")}`;
  const id = randomBytes(12).toString("hex");
  const expiresAt =
    expiry.kind === "never"
      ? null
      : addExpiry(now, expiry.amount, expiry.unit).toISOString();

  const row: McpAccessTokenRecord = {
    id,
    name,
    tokenHash: hashToken(secret),
    prefix: secret.slice(0, 16),
    createdAt: now.toISOString(),
    expiresAt,
    revokedAt: null,
    lastUsedAt: null,
  };

  const rows = parseStore(getSetting(TOKENS_KEY, "[]"));
  rows.push(row);
  saveStore(rows);

  return { token: toPublic(row), secret };
}

export function revokeMcpAccessToken(id: string): McpAccessTokenPublic | null {
  const tokenId = String(id || "").trim();
  if (!tokenId) return null;
  const rows = parseStore(getSetting(TOKENS_KEY, "[]"));
  const idx = rows.findIndex((r) => r.id === tokenId);
  if (idx < 0) return null;
  if (!rows[idx].revokedAt) {
    rows[idx] = { ...rows[idx], revokedAt: new Date().toISOString() };
    saveStore(rows);
  }
  return toPublic(rows[idx]);
}

/**
 * Validate a bearer secret against env FINN_MCP_TOKEN and stored app tokens.
 * Updates lastUsedAt for matching app tokens.
 */
export function validateMcpBearer(bearer: string): boolean {
  const secret = String(bearer || "").trim();
  if (!secret) return false;

  const envTok = String(process.env.FINN_MCP_TOKEN || "").trim();
  if (envTok && secret === envTok) return true;

  const digest = hashToken(secret);
  const rows = parseStore(getSetting(TOKENS_KEY, "[]"));
  const now = Date.now();
  let matched = false;
  let dirty = false;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!hashesEqual(row.tokenHash, digest)) continue;
    if (tokenStatus(row, now) !== "active") return false;
    rows[i] = { ...row, lastUsedAt: new Date().toISOString() };
    dirty = true;
    matched = true;
    break;
  }

  if (dirty) saveStore(rows);
  return matched;
}

export function mcpAuthStatusPayload() {
  return {
    enabled: isMcpEnabled(),
    requiresBearer: mcpRequiresBearer(),
    envTokenConfigured: envMcpTokenConfigured(),
    tokens: listMcpAccessTokens(),
  };
}

import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { getAutoLockMinutes } from "./vault";

export const SESSION_COOKIE = "finn_session";

type SessionRecord = {
  id: string;
  dek: Buffer;
  createdAt: number;
  lastActivity: number;
};

const globalForSession = globalThis as unknown as {
  __finnSessions?: Map<string, SessionRecord>;
};

function store() {
  if (!globalForSession.__finnSessions) {
    globalForSession.__finnSessions = new Map();
  }
  return globalForSession.__finnSessions;
}

function expired(rec: SessionRecord) {
  const mins = getAutoLockMinutes();
  if (mins <= 0) return false; // 0 = never auto-lock from idle
  return Date.now() - rec.lastActivity > mins * 60_000;
}

export function createSession(dek: Buffer) {
  const id = randomBytes(24).toString("hex");
  const now = Date.now();
  store().set(id, { id, dek: Buffer.from(dek), createdAt: now, lastActivity: now });
  return id;
}

export function destroySession(id: string | null | undefined) {
  if (!id) return;
  store().delete(id);
}

export function destroyAllSessions() {
  store().clear();
}

export function touchSession(id: string) {
  const rec = store().get(id);
  if (!rec) return null;
  if (expired(rec)) {
    store().delete(id);
    return null;
  }
  rec.lastActivity = Date.now();
  return rec;
}

export function getSession(id: string | null | undefined) {
  if (!id) return null;
  const rec = store().get(id);
  if (!rec) return null;
  if (expired(rec)) {
    store().delete(id);
    return null;
  }
  return rec;
}

export function requestIsHttps(req: Request) {
  const forwarded = String(req.headers.get("x-forwarded-proto") || "")
    .split(",")[0]
    ?.trim()
    .toLowerCase();
  if (forwarded) return forwarded === "https";
  try {
    return new URL(req.url).protocol === "https:";
  } catch {
    return false;
  }
}

/** Session cookies stay usable on HTTP LAN / .local hosts. Secure only on HTTPS. */
export function sessionCookieOptions(req: Request, extra?: { maxAge?: number }) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: requestIsHttps(req),
    ...extra,
  };
}

export async function readSessionIdFromCookies() {
  const jar = await cookies();
  return jar.get(SESSION_COOKIE)?.value || null;
}

export async function getRequestSession() {
  const id = await readSessionIdFromCookies();
  return getSession(id);
}

export async function requireUnlockedSession() {
  const rec = await getRequestSession();
  if (!rec) {
    const err = new Error("Finn is locked.");
    (err as Error & { status: number }).status = 401;
    throw err;
  }
  touchSession(rec.id);
  return rec;
}

export function sessionStatusPayload(rec: SessionRecord | null) {
  const mins = getAutoLockMinutes();
  return {
    unlocked: Boolean(rec),
    autoLockMinutes: mins,
    lastActivity: rec?.lastActivity ?? null,
  };
}

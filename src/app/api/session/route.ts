import { NextRequest, NextResponse } from "next/server";
import { readBootstrap } from "@/lib/bootstrap";
import { dbFileExists } from "@/lib/db";
import {
  SESSION_COOKIE,
  createSession,
  destroySession,
  getRequestSession,
  readSessionIdFromCookies,
  sessionStatusPayload,
  touchSession,
} from "@/lib/session";
import { setBackgroundDek, setRequestDek } from "@/lib/session-sync";
import {
  decodeClientPrfFirst,
  beginAuthentication,
  finishAuthentication,
} from "@/lib/webauthn";
import {
  getAutoLockMinutes,
  loadVaultMeta,
  setAutoLockMinutes,
  unlockDekWithPassphrase,
  unlockDekWithPin,
  unlockDekWithPrf,
  vaultStatusPayload,
} from "@/lib/vault";

export const runtime = "nodejs";

function setSessionCookie(res: NextResponse, id: string) {
  res.cookies.set(SESSION_COOKIE, id, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
  });
}

function clearSessionCookie(res: NextResponse) {
  res.cookies.set(SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export async function GET() {
  const boot = readBootstrap();
  const rec = await getRequestSession();
  if (rec?.dek) setBackgroundDek(rec.dek);

  // Do not open/create SQLite when the configured path is gone; that used to
  // leave setupComplete=true with an empty DB and a dead-end Lock screen.
  const dbExists = dbFileExists(boot.settingsPath);
  const meta = boot.setupComplete && dbExists ? loadVaultMeta() : null;
  const needsDbRecovery = Boolean(boot.setupComplete && meta == null);

  return NextResponse.json({
    setupComplete: boot.setupComplete,
    dbPath: boot.settingsPath,
    settingsPath: boot.settingsPath,
    transactionsPath: boot.transactionsPath,
    liveTransactionsPath: boot.liveTransactionsPath,
    ledgerReadOnly:
      boot.transactionsPath !== boot.liveTransactionsPath,
    dbExists,
    needsDbRecovery,
    ...vaultStatusPayload(meta),
    ...sessionStatusPayload(rec),
  });
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  const action = String(body.action || "");

  if (action === "lock") {
    const id = await readSessionIdFromCookies();
    destroySession(id);
    setRequestDek(null);
    const res = NextResponse.json({ ok: true, unlocked: false });
    clearSessionCookie(res);
    return res;
  }

  if (action === "activity") {
    const id = await readSessionIdFromCookies();
    const rec = id ? touchSession(id) : null;
    if (!rec) {
      const res = NextResponse.json({ unlocked: false }, { status: 401 });
      clearSessionCookie(res);
      return res;
    }
    return NextResponse.json(sessionStatusPayload(rec));
  }

  if (action === "set-auto-lock") {
    const mins = setAutoLockMinutes(Number(body.minutes));
    return NextResponse.json({ ok: true, autoLockMinutes: mins });
  }

  if (action === "begin-passkey") {
    try {
      const began = await beginAuthentication();
      return NextResponse.json(began);
    } catch (e) {
      return NextResponse.json({ error: String((e as Error).message || e) }, { status: 400 });
    }
  }

  if (action === "unlock-passkey") {
    try {
      const auth = await finishAuthentication(body.response as never);
      const prf = decodeClientPrfFirst(body.prfFirst);
      if (!prf) {
        return NextResponse.json(
          {
            error:
              "This passkey did not return a PRF key. Unlock with your recovery passphrase instead.",
            needPassphrase: true,
          },
          { status: 400 },
        );
      }
      const dek = unlockDekWithPrf(prf, auth.credentialId);
      const id = createSession(dek);
      setRequestDek(dek);
      setBackgroundDek(dek);
      const res = NextResponse.json({ ok: true, unlocked: true, autoLockMinutes: getAutoLockMinutes() });
      setSessionCookie(res, id);
      return res;
    } catch (e) {
      return NextResponse.json({ error: String((e as Error).message || e) }, { status: 401 });
    }
  }

  if (action === "unlock-passphrase") {
    try {
      const dek = unlockDekWithPassphrase(String(body.passphrase || ""));
      const id = createSession(dek);
      setRequestDek(dek);
      setBackgroundDek(dek);
      const res = NextResponse.json({ ok: true, unlocked: true, autoLockMinutes: getAutoLockMinutes() });
      setSessionCookie(res, id);
      return res;
    } catch (e) {
      return NextResponse.json({ error: String((e as Error).message || e) }, { status: 401 });
    }
  }

  if (action === "unlock-pin") {
    try {
      const dek = unlockDekWithPin(String(body.pin || ""));
      const id = createSession(dek);
      setRequestDek(dek);
      setBackgroundDek(dek);
      const res = NextResponse.json({ ok: true, unlocked: true, autoLockMinutes: getAutoLockMinutes() });
      setSessionCookie(res, id);
      return res;
    } catch (e) {
      return NextResponse.json({ error: String((e as Error).message || e) }, { status: 401 });
    }
  }

  return NextResponse.json({ error: "Unknown action." }, { status: 400 });
}

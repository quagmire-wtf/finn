import { NextRequest, NextResponse } from "next/server";
import {
  assertSafeDbPath,
  companionTransactionsPath,
  readBootstrap,
  writeBootstrap,
} from "@/lib/bootstrap";
import { reopenDb, wipeDbBundle } from "@/lib/db";
import { claimSetupToken, saveSimplefinAccessUrl } from "@/lib/simplefin";
import {
  SESSION_COOKIE,
  createSession,
  destroyAllSessions,
  getRequestSession,
} from "@/lib/session";
import { setBackgroundDek, setRequestDek } from "@/lib/session-sync";
import {
  beginRegistration,
  decodeClientPrfFirst,
  finishRegistration,
  registrationPrfEvalFirst,
} from "@/lib/webauthn";
import {
  createVaultWithPassphrase,
  vaultConfigured,
} from "@/lib/vault";

export const runtime = "nodejs";

function bootPayload() {
  const boot = readBootstrap();
  return {
    setupComplete: boot.setupComplete,
    settingsPath: boot.settingsPath,
    transactionsPath: boot.transactionsPath,
    liveTransactionsPath: boot.liveTransactionsPath,
    dbPath: boot.settingsPath,
    vaultConfigured: vaultConfigured(),
  };
}

export async function GET() {
  return NextResponse.json(bootPayload());
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  const step = String(body.step || "");

  if (step === "set-db") {
    try {
      const settingsPath = assertSafeDbPath(String(body.dbPath || body.settingsPath || ""));
      const transactionsPath = companionTransactionsPath(settingsPath);
      writeBootstrap({
        settingsPath,
        transactionsPath,
        liveTransactionsPath: transactionsPath,
        setupComplete: false,
      });
      destroyAllSessions();
      reopenDb();
      return NextResponse.json({
        ok: true,
        dbPath: settingsPath,
        settingsPath,
        transactionsPath,
      });
    } catch (e) {
      return NextResponse.json({ error: String((e as Error).message || e) }, { status: 400 });
    }
  }

  /** Point bootstrap at another settings DB while locked (missing/moved file recovery). */
  if (step === "adopt-db") {
    try {
      const settingsPath = assertSafeDbPath(String(body.dbPath || body.settingsPath || ""));
      const transactionsPath = companionTransactionsPath(settingsPath);
      writeBootstrap({
        settingsPath,
        transactionsPath,
        liveTransactionsPath: transactionsPath,
        setupComplete: false,
      });
      destroyAllSessions();
      setRequestDek(null);
      reopenDb();
      const hasVault = vaultConfigured();
      writeBootstrap({
        settingsPath,
        transactionsPath,
        liveTransactionsPath: transactionsPath,
        setupComplete: hasVault,
      });
      const res = NextResponse.json({
        ok: true,
        dbPath: settingsPath,
        settingsPath,
        transactionsPath,
        setupComplete: hasVault,
        vaultConfigured: hasVault,
      });
      res.cookies.set(SESSION_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
      return res;
    } catch (e) {
      return NextResponse.json({ error: String((e as Error).message || e) }, { status: 400 });
    }
  }

  if (step === "create-vault") {
    const passphrase = String(body.passphrase || "");
    const confirm = String(body.confirm || "");
    if (passphrase !== confirm) {
      return NextResponse.json({ error: "Passphrases do not match." }, { status: 400 });
    }
    try {
      reopenDb();
      const { dek } = createVaultWithPassphrase(passphrase);
      const id = createSession(dek);
      setRequestDek(dek);
      setBackgroundDek(dek);
      const res = NextResponse.json({ ok: true });
      res.cookies.set(SESSION_COOKIE, id, {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: process.env.NODE_ENV === "production",
      });
      return res;
    } catch (e) {
      return NextResponse.json({ error: String((e as Error).message || e) }, { status: 400 });
    }
  }

  if (step === "begin-passkey") {
    try {
      const options = await beginRegistration();
      const prfEvalFirst = registrationPrfEvalFirst();
      return NextResponse.json({
        options,
        prfEvalFirst: prfEvalFirst.toString("base64"),
      });
    } catch (e) {
      return NextResponse.json({ error: String((e as Error).message || e) }, { status: 400 });
    }
  }

  if (step === "finish-passkey") {
    try {
      const rec = await getRequestSession();
      if (!rec) return NextResponse.json({ error: "Session locked." }, { status: 401 });
      const prfFirst = decodeClientPrfFirst(body.prfFirst);
      const evalRaw = String(body.prfEvalFirst || "");
      const prfEvalFirst = evalRaw ? Buffer.from(evalRaw, "base64") : null;
      const result = await finishRegistration(
        body.response as never,
        rec.dek,
        prfFirst,
        prfEvalFirst,
      );
      return NextResponse.json({ ok: true, ...result });
    } catch (e) {
      return NextResponse.json({ error: String((e as Error).message || e) }, { status: 400 });
    }
  }

  if (step === "simplefin") {
    try {
      const rec = await getRequestSession();
      if (!rec) return NextResponse.json({ error: "Session locked." }, { status: 401 });
      setRequestDek(rec.dek);
      const setupToken = String(body.setupToken || "").trim();
      const accessUrl = String(body.accessUrl || "").trim();
      if (setupToken) {
        await claimSetupToken(setupToken);
      } else if (accessUrl) {
        saveSimplefinAccessUrl(accessUrl);
      }
      return NextResponse.json({ ok: true });
    } catch (e) {
      return NextResponse.json({ error: String((e as Error).message || e) }, { status: 400 });
    } finally {
      setRequestDek(null);
    }
  }

  if (step === "complete") {
    const boot = readBootstrap();
    if (!vaultConfigured()) {
      return NextResponse.json({ error: "Create a recovery passphrase first." }, { status: 400 });
    }
    writeBootstrap({ ...boot, setupComplete: true });
    return NextResponse.json({ ok: true, setupComplete: true });
  }

  if (step === "factory-reset") {
    if (String(body.confirm || "") !== "RESET") {
      return NextResponse.json({ error: "Type RESET to confirm." }, { status: 400 });
    }
    const boot = readBootstrap();
    destroyAllSessions();
    setRequestDek(null);
    wipeDbBundle();
    writeBootstrap({
      settingsPath: boot.settingsPath,
      transactionsPath: boot.liveTransactionsPath,
      liveTransactionsPath: boot.liveTransactionsPath,
      setupComplete: false,
    });
    const res = NextResponse.json({
      ok: true,
      setupComplete: false,
      dbPath: boot.settingsPath,
      settingsPath: boot.settingsPath,
    });
    res.cookies.set(SESSION_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
    return res;
  }

  return NextResponse.json({ error: "Unknown step." }, { status: 400 });
}

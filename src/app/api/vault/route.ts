import { NextRequest, NextResponse } from "next/server";
import { getRequestSession } from "@/lib/session";
import { setRequestDek } from "@/lib/session-sync";
import {
  beginRegistration,
  decodeClientPrfFirst,
  finishRegistration,
  registrationPrfEvalFirst,
} from "@/lib/webauthn";
import {
  loadVaultMeta,
  removePasskey,
  removePassphrase,
  assertCurrentPin,
  removePin,
  renamePasskey,
  setPassphraseFromDek,
  setPinFromDek,
  unlockDekWithPassphrase,
  vaultHasPin,
  vaultStatusPayload,
} from "@/lib/vault";

export const runtime = "nodejs";

async function requireUnlocked() {
  const rec = await getRequestSession();
  if (!rec) {
    return { error: NextResponse.json({ error: "Session locked." }, { status: 401 }) };
  }
  setRequestDek(rec.dek);
  return { rec };
}

export async function GET() {
  const unlocked = await getRequestSession();
  if (!unlocked) {
    return NextResponse.json({ error: "Session locked." }, { status: 401 });
  }
  return NextResponse.json(vaultStatusPayload());
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  const action = String(body.action || "");
  const gate = await requireUnlocked();
  if ("error" in gate) return gate.error;
  const { rec } = gate;

  try {
    if (action === "status") {
      return NextResponse.json(vaultStatusPayload());
    }

    if (action === "change-passphrase") {
      const next = String(body.passphrase || "");
      const confirm = String(body.confirm || "");
      if (next !== confirm) {
        return NextResponse.json({ error: "Passphrases do not match." }, { status: 400 });
      }
      const meta = loadVaultMeta();
      const current = String(body.current || "");
      if (meta?.passSalt && meta?.passWrap) {
        if (!current.trim()) {
          return NextResponse.json(
            { error: "Enter your current recovery passphrase." },
            { status: 400 },
          );
        }
        unlockDekWithPassphrase(current);
      }
      setPassphraseFromDek(rec.dek, next);
      return NextResponse.json({ ok: true, ...vaultStatusPayload() });
    }

    if (action === "remove-passphrase") {
      removePassphrase();
      return NextResponse.json({ ok: true, ...vaultStatusPayload() });
    }

    if (action === "change-pin") {
      const next = String(body.pin || "");
      const confirm = String(body.confirm || "");
      if (next !== confirm) {
        return NextResponse.json({ error: "PINs do not match." }, { status: 400 });
      }
      const meta = loadVaultMeta();
      const current = String(body.current || "");
      if (vaultHasPin(meta)) {
        if (!current.trim()) {
          return NextResponse.json({ error: "Enter your current PIN." }, { status: 400 });
        }
        assertCurrentPin(current);
      }
      setPinFromDek(rec.dek, next);
      return NextResponse.json({ ok: true, ...vaultStatusPayload() });
    }

    if (action === "remove-pin") {
      removePin();
      return NextResponse.json({ ok: true, ...vaultStatusPayload() });
    }

    if (action === "begin-passkey") {
      const options = await beginRegistration(req);
      const prfEvalFirst = registrationPrfEvalFirst();
      return NextResponse.json({
        options,
        prfEvalFirst: prfEvalFirst.toString("base64"),
      });
    }

    if (action === "finish-passkey") {
      const prfFirst = decodeClientPrfFirst(body.prfFirst);
      const evalRaw = String(body.prfEvalFirst || "");
      const prfEvalFirst = evalRaw ? Buffer.from(evalRaw, "base64") : null;
      const name = body.name != null ? String(body.name) : null;
      const result = await finishRegistration(
        body.response as never,
        rec.dek,
        prfFirst,
        prfEvalFirst,
        name,
        req,
      );
      return NextResponse.json({ ok: true, ...result, ...vaultStatusPayload() });
    }

    if (action === "remove-passkey") {
      removePasskey(String(body.credentialId || body.id || ""));
      return NextResponse.json({ ok: true, ...vaultStatusPayload() });
    }

    if (action === "rename-passkey") {
      renamePasskey(String(body.credentialId || body.id || ""), String(body.name || ""));
      return NextResponse.json({ ok: true, ...vaultStatusPayload() });
    }

    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: String((e as Error).message || e) }, { status: 400 });
  } finally {
    setRequestDek(null);
  }
}

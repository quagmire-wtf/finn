"use client";

import { useCallback, useRef, useState } from "react";
import { startAuthentication } from "@simplewebauthn/browser";
import { Button } from "@/components/ui/button";
import { PasswordInput } from "@/components/ui/password-input";
import { Field } from "@/components/desk";
import { FinnLogo } from "@/components/FinnLogo";
import { PinBoxes } from "@/components/PinBoxes";
import { PRODUCT_NAME } from "@/lib/brand";
import { cn } from "@/lib/utils";
import { extractPrfFirst, withPrfEval } from "@/lib/webauthn-client";

type UnlockMode = "pin" | "passphrase" | "passkey";

export function LockScreen({
  hasPasskey,
  hasPassphrase = true,
  hasPin = false,
  prfEnabled,
  onUnlocked,
}: {
  hasPasskey: boolean;
  hasPassphrase?: boolean;
  hasPin?: boolean;
  prfEnabled: boolean;
  onUnlocked: () => void;
}) {
  const canPasskey = hasPasskey && prfEnabled;
  const defaultMode: UnlockMode = hasPin
    ? "pin"
    : canPasskey
      ? "passkey"
      : "passphrase";

  const [mode, setMode] = useState<UnlockMode>(defaultMode);
  const [passphrase, setPassphrase] = useState("");
  const [pin, setPin] = useState("");
  const [pinError, setPinError] = useState(false);
  const [shake, setShake] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [pinKey, setPinKey] = useState(0);
  const submittingPin = useRef(false);

  const resetPinBoxes = () => {
    setPin("");
    setPinKey((k) => k + 1);
  };

  const failPin = useCallback((message?: string) => {
    setPinError(true);
    setShake(true);
    setErr(message || "Incorrect PIN.");
    resetPinBoxes();
    window.setTimeout(() => setShake(false), 450);
  }, []);

  const unlockPin = useCallback(
    async (nextPin: string) => {
      if (submittingPin.current) return;
      submittingPin.current = true;
      setBusy(true);
      setErr("");
      setPinError(false);
      try {
        const res = await fetch("/api/session", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "unlock-pin", pin: nextPin }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Unlock failed.");
        onUnlocked();
      } catch (e) {
        failPin(String((e as Error).message || e));
      } finally {
        submittingPin.current = false;
        setBusy(false);
      }
    },
    [onUnlocked, failPin],
  );

  const onPinComplete = useCallback(
    (nextPin: string) => {
      void unlockPin(nextPin);
    },
    [unlockPin],
  );

  const unlockPassphrase = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      const res = await fetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "unlock-passphrase", passphrase }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Unlock failed.");
      onUnlocked();
    } catch (e) {
      setErr(String((e as Error).message || e));
    } finally {
      setBusy(false);
    }
  };

  const unlockPasskey = async () => {
    setBusy(true);
    setErr("");
    try {
      const begin = await fetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "begin-passkey" }),
      });
      const beginData = await begin.json();
      if (!begin.ok) throw new Error(beginData.error || "Could not start passkey.");
      const assertion = await startAuthentication({
        optionsJSON: withPrfEval(beginData.options, beginData.prfEvalFirst),
      });
      const prfFirst = extractPrfFirst(assertion);
      const res = await fetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "unlock-passkey",
          response: assertion,
          prfFirst,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.needPassphrase && hasPassphrase) setMode("passphrase");
        throw new Error(data.error || "Passkey unlock failed.");
      }
      onUnlocked();
    } catch (e) {
      setErr(String((e as Error).message || e));
    } finally {
      setBusy(false);
    }
  };

  const showAltButtons = hasPin && mode === "pin" && (hasPassphrase || canPasskey);

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-background/95 px-5 backdrop-blur-sm">
      <div className="w-full max-w-sm space-y-4 rounded-2xl border border-border bg-card p-6 shadow-lg">
        <div>
          <div className="mb-3 flex items-center gap-2.5">
            <FinnLogo variant="icon" className="size-9 rounded-xl" />
            <p className="text-xs font-semibold tracking-[0.14em] text-muted-foreground uppercase">
              {PRODUCT_NAME}
            </p>
          </div>
          <h1 className="text-xl font-semibold tracking-tight">Locked</h1>
        </div>

        {mode === "pin" && hasPin ? (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">Enter your 4-digit PIN</p>
            <div className="flex justify-center">
              <PinBoxes
                key={pinKey}
                value={pin}
                autoFocus
                disabled={busy}
                invalid={pinError}
                shake={shake}
                aria-label="PIN"
                onChange={(next) => {
                  setPin(next);
                  setPinError(false);
                  setErr("");
                }}
                onComplete={onPinComplete}
              />
            </div>

            {showAltButtons ? (
              <div className="flex flex-col gap-2 sm:flex-row">
                {hasPassphrase ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="flex-1"
                    disabled={busy}
                    onClick={() => {
                      setErr("");
                      setMode("passphrase");
                    }}
                  >
                    Use Passphrase
                  </Button>
                ) : null}
                {canPasskey ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="flex-1"
                    disabled={busy}
                    onClick={() => {
                      setErr("");
                      setMode("passkey");
                      void unlockPasskey();
                    }}
                  >
                    Use Passkey
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {mode === "passkey" && canPasskey ? (
          <div className="space-y-3">
            <Button
              type="button"
              className="w-full"
              disabled={busy}
              onClick={() => void unlockPasskey()}
            >
              {busy ? "Waiting…" : "Unlock with passkey"}
            </Button>
            {hasPin || hasPassphrase ? (
              <div className="flex flex-wrap gap-x-3 gap-y-1">
                {hasPin ? (
                  <button
                    type="button"
                    className="text-xs text-muted-foreground underline-offset-2 hover:underline"
                    onClick={() => {
                      setErr("");
                      setPinError(false);
                      resetPinBoxes();
                      setMode("pin");
                    }}
                  >
                    Use PIN
                  </button>
                ) : null}
                {hasPassphrase ? (
                  <button
                    type="button"
                    className="text-xs text-muted-foreground underline-offset-2 hover:underline"
                    onClick={() => {
                      setErr("");
                      setMode("passphrase");
                    }}
                  >
                    Use recovery passphrase
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {mode === "passphrase" && hasPassphrase ? (
          <form onSubmit={unlockPassphrase} className="space-y-3">
            <Field label="Recovery passphrase">
              <PasswordInput
                className="h-9"
                autoComplete="current-password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                required
              />
            </Field>
            <Button type="submit" className="w-full" disabled={busy}>
              Unlock
            </Button>
            {hasPin || canPasskey ? (
              <div className="flex flex-wrap gap-x-3 gap-y-1">
                {hasPin ? (
                  <button
                    type="button"
                    className="text-xs text-muted-foreground underline-offset-2 hover:underline"
                    onClick={() => {
                      setErr("");
                      setPinError(false);
                      resetPinBoxes();
                      setMode("pin");
                    }}
                  >
                    Use PIN
                  </button>
                ) : null}
                {canPasskey ? (
                  <button
                    type="button"
                    className="text-xs text-muted-foreground underline-offset-2 hover:underline"
                    onClick={() => {
                      setErr("");
                      setMode("passkey");
                    }}
                  >
                    Use passkey
                  </button>
                ) : null}
              </div>
            ) : null}
          </form>
        ) : null}

        {err ? (
          <p className={cn("text-sm text-bad", mode === "pin" && "text-center")}>{err}</p>
        ) : null}
      </div>
    </div>
  );
}

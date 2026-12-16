"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { FinnLogo } from "@/components/FinnLogo";
import { PathPicker } from "@/components/PathPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PRODUCT_NAME } from "@/lib/brand";
import { cn } from "@/lib/utils";

type Mode = "menu" | "open" | "create" | "reset";

export function DbRecoveryScreen({
  dbPath,
  dbExists,
  onRecovered,
}: {
  dbPath?: string;
  dbExists?: boolean;
  onRecovered: () => void;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("menu");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [resetConfirm, setResetConfirm] = useState("");

  const postSetup = async (body: Record<string, unknown>) => {
    const res = await fetch("/api/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Request failed.");
    return data as {
      ok?: boolean;
      dbPath?: string;
      setupComplete?: boolean;
      vaultConfigured?: boolean;
    };
  };

  const adoptPath = async (nextPath: string) => {
    setBusy(true);
    setErr("");
    try {
      const data = await postSetup({ step: "adopt-db", dbPath: nextPath });
      if (data.setupComplete && data.vaultConfigured) {
        onRecovered();
        return;
      }
      router.replace("/setup");
    } catch (e) {
      setErr(String((e as Error).message || e));
    } finally {
      setBusy(false);
    }
  };

  const factoryReset = async () => {
    setBusy(true);
    setErr("");
    try {
      await postSetup({ step: "factory-reset", confirm: resetConfirm });
      router.replace("/setup");
    } catch (e) {
      setErr(String((e as Error).message || e));
    } finally {
      setBusy(false);
    }
  };

  const missing = dbExists === false;

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-background/95 px-5 backdrop-blur-sm">
      <div
        className={cn(
          "w-full space-y-4 rounded-2xl border border-border bg-card p-6 shadow-lg",
          mode === "open" || mode === "create" ? "max-w-xl" : "max-w-sm",
        )}
      >
        <div>
          <div className="mb-3 flex items-center gap-2.5">
            <FinnLogo variant="icon" className="size-9 rounded-xl" />
            <p className="text-xs font-semibold tracking-[0.14em] text-muted-foreground uppercase">
              {PRODUCT_NAME}
            </p>
          </div>
          <h1 className="text-xl font-semibold tracking-tight">Database missing</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {missing
              ? "The database file Finn was using is no longer at the saved path."
              : "The saved database has no unlock vault; it may have been replaced or emptied."}
          </p>
          {dbPath ? (
            <p className="mt-2 break-all font-mono text-xs text-muted-foreground">{dbPath}</p>
          ) : null}
        </div>

        {mode === "menu" ? (
          <div className="space-y-2">
            <Button
              type="button"
              className="w-full"
              disabled={busy}
              onClick={() => {
                setErr("");
                setMode("open");
              }}
            >
              Open existing database
            </Button>
            <Button
              type="button"
              variant="outline"
              className="w-full"
              disabled={busy}
              onClick={() => {
                setErr("");
                setMode("create");
              }}
            >
              Create new database
            </Button>
            <Button
              type="button"
              variant="outline"
              className="w-full border-bad/40 text-bad hover:bg-bad/10"
              disabled={busy}
              onClick={() => {
                setErr("");
                setResetConfirm("");
                setMode("reset");
              }}
            >
              Reset to factory settings
            </Button>
          </div>
        ) : null}

        {mode === "open" || mode === "create" ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              {mode === "open"
                ? "Choose the .db file you moved, then unlock with your usual PIN, passphrase, or passkey."
                : "Pick a folder and create a new .db file. Finn will walk you through onboarding."}
            </p>
            <PathPicker
              onSelect={(p) => void adoptPath(p)}
              onCancel={() => {
                setErr("");
                setMode("menu");
              }}
            />
          </div>
        ) : null}

        {mode === "reset" ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Wipes the database at the saved path (if present) and restarts onboarding. Type{" "}
              <span className="font-mono">RESET</span> to confirm.
            </p>
            <Input
              className="h-9 font-mono"
              value={resetConfirm}
              onChange={(e) => setResetConfirm(e.target.value)}
              placeholder="RESET"
              disabled={busy}
            />
            <div className="flex gap-2">
              <Button
                type="button"
                variant="ghost"
                className="flex-1"
                disabled={busy}
                onClick={() => {
                  setErr("");
                  setMode("menu");
                }}
              >
                Back
              </Button>
              <Button
                type="button"
                variant="outline"
                className="flex-1 border-bad text-bad hover:bg-bad/10"
                disabled={busy || resetConfirm !== "RESET"}
                onClick={() => void factoryReset()}
              >
                Factory reset
              </Button>
            </div>
          </div>
        ) : null}

        {err ? <p className="text-sm text-bad">{err}</p> : null}
      </div>
    </div>
  );
}

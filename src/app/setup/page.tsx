"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { startRegistration } from "@simplewebauthn/browser";
import { Database, FileUp, Fingerprint, KeyRound, Landmark } from "lucide-react";
import { FinnLogo } from "@/components/FinnLogo";
import { PathPicker } from "@/components/PathPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "@/components/desk";
import { PRODUCT_NAME } from "@/lib/brand";
import { stashPendingCopilotImport } from "@/lib/copilot-import";
import { extractPrfFirst, withPrfEval } from "@/lib/webauthn-client";
import { cn } from "@/lib/utils";

type Step = "db" | "security" | "passkey" | "simplefin" | "copilot" | "done";

const STEPS: { id: Step; label: string; icon: typeof Database }[] = [
  { id: "db", label: "Database", icon: Database },
  { id: "security", label: "Passphrase", icon: KeyRound },
  { id: "passkey", label: "Passkey", icon: Fingerprint },
  { id: "simplefin", label: "Banks", icon: Landmark },
  { id: "copilot", label: "Import", icon: FileUp },
];

export default function SetupPage() {
  const router = useRouter();
  const csvInputRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<Step>("db");
  const [dbPath, setDbPath] = useState("");
  const [browse, setBrowse] = useState(true);
  const [passphrase, setPassphrase] = useState("");
  const [confirm, setConfirm] = useState("");
  const [setupToken, setSetupToken] = useState("");
  const [accessUrl, setAccessUrl] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [passkeyNote, setPasskeyNote] = useState("");
  const [furthestIndex, setFurthestIndex] = useState(0);
  const [hoveredStep, setHoveredStep] = useState<Step | null>(null);
  const [pendingCsv, setPendingCsv] = useState<{ name: string; text: string } | null>(null);

  const stepIndex = useMemo(() => STEPS.findIndex((s) => s.id === step), [step]);

  useEffect(() => {
    if (stepIndex < 0) return;
    setFurthestIndex((f) => Math.max(f, stepIndex));
  }, [stepIndex]);

  useEffect(() => {
    fetch("/api/setup")
      .then((r) => r.json())
      .then((d) => {
        if (d.setupComplete) router.replace("/dashboard");
        if (d.dbPath) setDbPath(d.dbPath);
      })
      .catch(() => {});
  }, [router]);

  const post = async (body: Record<string, unknown>) => {
    const res = await fetch("/api/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Request failed.");
    return data;
  };

  const saveDb = async (path: string) => {
    setBusy(true);
    setErr("");
    try {
      const data = await post({ step: "set-db", dbPath: path });
      setDbPath(data.dbPath);
      setBrowse(false);
      setStep("security");
    } catch (e) {
      setErr(String((e as Error).message || e));
    } finally {
      setBusy(false);
    }
  };

  const createVault = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      await post({ step: "create-vault", passphrase, confirm });
      setStep("passkey");
    } catch (err) {
      setErr(String((err as Error).message || err));
    } finally {
      setBusy(false);
    }
  };

  const registerPasskey = async () => {
    setBusy(true);
    setErr("");
    setPasskeyNote("");
    try {
      const begin = await post({ step: "begin-passkey" });
      const attResp = await startRegistration({
        optionsJSON: withPrfEval(begin.options, begin.prfEvalFirst),
      });
      const prfFirst = extractPrfFirst(attResp);
      const result = await post({
        step: "finish-passkey",
        response: attResp,
        prfFirst,
        prfEvalFirst: begin.prfEvalFirst,
      });
      if (result.prfEnabled) {
        setPasskeyNote("Passkey locked in with secure unlock.");
      } else {
        setPasskeyNote(
          "Passkey saved. This device has no PRF; unlock with your recovery passphrase.",
        );
      }
      setStep("simplefin");
    } catch (e) {
      setErr(String((e as Error).message || e));
    } finally {
      setBusy(false);
    }
  };

  const saveSimplefin = async (skip: boolean) => {
    setBusy(true);
    setErr("");
    try {
      if (!skip) {
        await post({
          step: "simplefin",
          setupToken: setupToken.trim() || undefined,
          accessUrl: accessUrl.trim() || undefined,
        });
      }
      setStep("copilot");
    } catch (e) {
      setErr(String((e as Error).message || e));
    } finally {
      setBusy(false);
    }
  };

  const pickCsv = async (file: File | null) => {
    setErr("");
    if (!file) {
      setPendingCsv(null);
      return;
    }
    try {
      const text = await file.text();
      if (!text.trim()) {
        setPendingCsv(null);
        setErr("That CSV looks empty.");
        return;
      }
      setPendingCsv({ name: file.name || "copilot-export.csv", text });
    } catch (e) {
      setPendingCsv(null);
      setErr(String((e as Error).message || e));
    }
  };

  const finishSetup = async (withImport: boolean) => {
    setBusy(true);
    setErr("");
    try {
      await post({ step: "complete" });
      if (withImport && pendingCsv?.text) {
        stashPendingCopilotImport(pendingCsv.name, pendingCsv.text);
      }
      setStep("done");
      router.replace("/dashboard");
    } catch (e) {
      setErr(String((e as Error).message || e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="finn-setup-shell min-h-svh text-foreground">
      <div className="finn-setup-panel mx-auto flex min-h-svh w-full max-w-3xl flex-col justify-center px-6 py-12 sm:px-10">
        <div className="mb-8 flex items-center gap-3">
          <FinnLogo
            variant="icon"
            className="size-11 rounded-2xl shadow-[0_10px_30px_color-mix(in_srgb,var(--primary)_35%,transparent)]"
          />
          <div>
            <p className="finn-setup-brand text-5xl font-black tracking-[-0.04em] sm:text-6xl">
              {PRODUCT_NAME}
            </p>
          </div>
        </div>

        <div className="mb-8 flex w-full gap-2">
          {STEPS.map((s, i) => {
            const Icon = s.icon;
            const active = s.id === step;
            const visited = i <= furthestIndex;
            const done = visited && !active;
            const expanded = active || hoveredStep === s.id;
            const canSelect = visited && !busy && s.id !== step;
            return (
              <button
                key={s.id}
                type="button"
                disabled={!visited || busy}
                aria-current={active ? "step" : undefined}
                aria-label={`Step ${i + 1}: ${s.label}`}
                title={s.label}
                onClick={() => {
                  if (!canSelect) return;
                  setStep(s.id);
                }}
                onMouseEnter={() => setHoveredStep(s.id)}
                onMouseLeave={() => setHoveredStep((h) => (h === s.id ? null : h))}
                onFocus={() => setHoveredStep(s.id)}
                onBlur={() => setHoveredStep((h) => (h === s.id ? null : h))}
                className={cn(
                  "flex min-w-0 items-center gap-2 overflow-hidden rounded-2xl border px-3 py-3 text-left transition-[flex-grow,flex-basis,background-color,border-color,box-shadow,opacity] duration-300 ease-out",
                  expanded ? "flex-[1.75]" : "flex-[0.72]",
                  active &&
                    "border-primary/40 bg-card shadow-[0_12px_40px_color-mix(in_srgb,var(--primary)_18%,transparent)]",
                  done && "border-good/30 bg-card/70",
                  !active && !done && "border-border/70 bg-card/40",
                  canSelect && "cursor-pointer hover:border-primary/25",
                  visited && !canSelect && !active && "cursor-default",
                  !visited && "cursor-not-allowed opacity-70",
                )}
              >
                <span
                  className={cn(
                    "inline-flex size-9 shrink-0 items-center justify-center rounded-xl text-sm",
                    active && "bg-primary text-primary-foreground",
                    done && "bg-good/15 text-good",
                    !active && !done && "bg-muted text-muted-foreground",
                  )}
                >
                  <Icon className="size-4" />
                </span>
                <div className="min-w-0 flex-1 overflow-hidden">
                  <p className="whitespace-nowrap text-[0.7rem] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
                    Step {i + 1}
                  </p>
                  <p className="whitespace-nowrap text-base font-semibold tracking-tight">
                    {s.label}
                  </p>
                </div>
              </button>
            );
          })}
        </div>

        <div className="rounded-[1.75rem] border border-border/80 bg-card/85 p-6 shadow-[0_24px_80px_rgba(15,23,42,0.08)] backdrop-blur-md sm:p-8">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Fresh start</h1>

          <div key={step} className="finn-setup-step-enter mt-8 space-y-6">
            {step === "db" ? (
              <div className="space-y-4">
                <div>
                  <h2 className="text-2xl font-semibold tracking-tight">Where should settings live?</h2>
                  <p className="mt-2 text-sm text-muted-foreground">
                    Choose a path for <span className="font-mono">settings.db</span>. Finn will
                    create <span className="font-mono">transactions.db</span> beside it for your
                    ledger.
                  </p>
                </div>
                {browse ? (
                  <PathPicker
                    className="text-base"
                    onSelect={(p) => void saveDb(p)}
                    onCancel={dbPath ? () => setBrowse(false) : undefined}
                  />
                ) : (
                  <div className="space-y-4">
                    <Field label="Selected path">
                      <Input className="h-12 font-mono text-base" value={dbPath} readOnly />
                    </Field>
                    <div className="flex flex-wrap gap-3">
                      <Button
                        type="button"
                        variant="outline"
                        className="h-12 px-5 text-base"
                        onClick={() => setBrowse(true)}
                      >
                        Browse again
                      </Button>
                      <Button
                        type="button"
                        className="h-12 px-6 text-base"
                        disabled={busy || !dbPath}
                        onClick={() => void saveDb(dbPath)}
                      >
                        Continue
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            ) : null}

            {step === "security" ? (
              <form onSubmit={createVault} className="space-y-5">
                <div>
                  <h2 className="text-2xl font-semibold tracking-tight">Your recovery key</h2>
                </div>
                <Field label="Passphrase">
                  <PasswordInput
                    className="h-12 text-base"
                    autoComplete="new-password"
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    required
                  />
                </Field>
                <Field label="Confirm passphrase">
                  <PasswordInput
                    className="h-12 text-base"
                    autoComplete="new-password"
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    required
                  />
                </Field>
                <Button type="submit" className="h-12 px-6 text-base" disabled={busy}>
                  {busy ? "Securing…" : "Lock it in"}
                </Button>
              </form>
            ) : null}

            {step === "passkey" ? (
              <div className="space-y-5">
                <div>
                  <h2 className="text-2xl font-semibold tracking-tight">Add a passkey</h2>
                </div>
                <div className="flex flex-wrap gap-3">
                  <Button
                    type="button"
                    className="h-12 px-6 text-base"
                    disabled={busy}
                    onClick={() => void registerPasskey()}
                  >
                    {busy ? "Waiting for device…" : "Register passkey"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-12 px-5 text-base"
                    disabled={busy}
                    onClick={() => setStep("simplefin")}
                  >
                    Skip for now
                  </Button>
                </div>
                {passkeyNote ? (
                  <p className="rounded-xl border border-good/25 bg-good/10 px-4 py-3 text-base text-foreground">
                    {passkeyNote}
                  </p>
                ) : null}
              </div>
            ) : null}

            {step === "simplefin" ? (
              <div className="space-y-5">
                <div>
                  <h2 className="text-2xl font-semibold tracking-tight">Connect your banks</h2>
                  <p className="mt-2 text-sm text-muted-foreground">
                    Finn syncs balances and transactions through{" "}
                    <a
                      href="https://beta-bridge.simplefin.org/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium text-foreground underline-offset-2 hover:underline"
                    >
                      SimpleFIN Bridge
                    </a>
                    . Create an account there, connect your institutions, then paste a setup token below (or skip and
                    add banks later from Settings).
                  </p>
                </div>
                <Field label="Setup token">
                  <Textarea
                    className="min-h-[7rem] text-base"
                    value={setupToken}
                    onChange={(e) => setSetupToken(e.target.value)}
                    placeholder="Base64 setup token or claim URL"
                    rows={4}
                  />
                </Field>
                <Field label="Or access URL">
                  <PasswordInput
                    className="h-12 text-base"
                    value={accessUrl}
                    onChange={(e) => setAccessUrl(e.target.value)}
                    placeholder="https://user:pass@…"
                    autoComplete="off"
                  />
                </Field>
                <div className="flex flex-wrap gap-3">
                  <Button
                    type="button"
                    className="h-12 px-6 text-base"
                    disabled={busy || (!setupToken.trim() && !accessUrl.trim())}
                    onClick={() => void saveSimplefin(false)}
                  >
                    Save & continue
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-12 px-5 text-base"
                    disabled={busy}
                    onClick={() => void saveSimplefin(true)}
                  >
                    Skip for now
                  </Button>
                </div>
              </div>
            ) : null}

            {step === "copilot" ? (
              <div className="space-y-5">
                <div>
                  <h2 className="text-2xl font-semibold tracking-tight">
                    Import from Copilot Money?
                  </h2>
                  <p className="mt-2 text-sm text-muted-foreground">
                    Optional. Choose a Copilot Money CSV now; after Finn opens you will land in
                    Settings → Import to map accounts and categories. Or skip and import later.
                  </p>
                </div>
                <input
                  ref={csvInputRef}
                  type="file"
                  accept=".csv,text/csv"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0] || null;
                    void pickCsv(file);
                    e.target.value = "";
                  }}
                />
                <div className="rounded-xl border border-dashed border-border/80 bg-background/60 px-4 py-5">
                  <div className="flex flex-wrap items-center gap-3">
                    <Button
                      type="button"
                      variant="outline"
                      className="h-11 gap-2 px-4 text-base"
                      disabled={busy}
                      onClick={() => csvInputRef.current?.click()}
                    >
                      <FileUp className="size-4" />
                      {pendingCsv ? "Choose a different CSV" : "Choose CSV"}
                    </Button>
                    {pendingCsv ? (
                      <p className="min-w-0 flex-1 truncate text-sm font-medium">
                        {pendingCsv.name}
                      </p>
                    ) : (
                      <p className="text-sm text-muted-foreground">No file selected yet.</p>
                    )}
                  </div>
                  {pendingCsv ? (
                    <Button
                      type="button"
                      variant="ghost"
                      className="mt-2 h-8 px-2 text-xs text-muted-foreground"
                      disabled={busy}
                      onClick={() => setPendingCsv(null)}
                    >
                      Clear selection
                    </Button>
                  ) : null}
                </div>
                <div className="flex flex-wrap gap-3">
                  <Button
                    type="button"
                    className="h-12 px-6 text-base"
                    disabled={busy}
                    onClick={() => void finishSetup(!!pendingCsv)}
                  >
                    {busy
                      ? "Opening Finn…"
                      : pendingCsv
                        ? "Finish & import"
                        : "Finish & open Finn"}
                  </Button>
                  {pendingCsv ? (
                    <Button
                      type="button"
                      variant="outline"
                      className="h-12 px-5 text-base"
                      disabled={busy}
                      onClick={() => void finishSetup(false)}
                    >
                      Skip import
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      className="h-12 px-5 text-base"
                      disabled={busy}
                      onClick={() => void finishSetup(false)}
                    >
                      Skip for now
                    </Button>
                  )}
                </div>
              </div>
            ) : null}
          </div>

          {err ? (
            <p className="mt-6 rounded-xl border border-bad/30 bg-bad/10 px-4 py-3 text-base text-bad">
              {err}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

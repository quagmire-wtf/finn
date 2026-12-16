"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { DbRecoveryScreen } from "@/components/DbRecoveryScreen";
import { LockScreen } from "@/components/LockScreen";

type Status = {
  setupComplete: boolean;
  unlocked: boolean;
  hasPasskey: boolean;
  hasPassphrase: boolean;
  hasPin: boolean;
  prfEnabled: boolean;
  autoLockMinutes: number;
  needsDbRecovery?: boolean;
  dbExists?: boolean;
  dbPath?: string;
  vaultConfigured?: boolean;
};

const OPEN_PATHS = new Set(["/setup"]);

export function SessionGuard({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [status, setStatus] = useState<Status | null>(null);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const lastPing = useRef(0);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/session", { cache: "no-store" });
      if (!res.ok) {
        setLoadError(`Session check failed (${res.status}). Is Finn running?`);
        setStatus(null);
        setReady(true);
        return null;
      }
      const data = (await res.json()) as Status;
      setLoadError(null);
      setStatus(data);
      setReady(true);
      return data;
    } catch {
      setLoadError("Could not reach Finn. Make sure the desk is running.");
      setStatus(null);
      setReady(true);
      return null;
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh, pathname]);

  useEffect(() => {
    if (!ready || !status) return;
    if (!status.setupComplete && pathname !== "/setup") {
      router.replace("/setup");
    }
  }, [ready, status, pathname, router]);

  useEffect(() => {
    if (!status?.unlocked || !status.setupComplete) return;
    if (status.autoLockMinutes <= 0) return;

    const ping = () => {
      const now = Date.now();
      if (now - lastPing.current < 15_000) return;
      lastPing.current = now;
      void fetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "activity" }),
      }).then(async (res) => {
        if (res.status === 401) {
          await refresh();
        }
      });
    };

    const onAct = () => ping();
    window.addEventListener("pointerdown", onAct);
    window.addEventListener("keydown", onAct);
    window.addEventListener("visibilitychange", onAct);

    const iv = window.setInterval(() => {
      void refresh();
    }, 30_000);

    return () => {
      window.removeEventListener("pointerdown", onAct);
      window.removeEventListener("keydown", onAct);
      window.removeEventListener("visibilitychange", onAct);
      window.clearInterval(iv);
    };
  }, [
    status?.unlocked,
    status?.setupComplete,
    status?.autoLockMinutes,
    refresh,
  ]);

  if (!ready) {
    return (
      <div className="flex h-full min-h-0 flex-1 items-center justify-center bg-background text-sm text-muted-foreground">
        Loading Finn…
      </div>
    );
  }

  if (loadError && !status) {
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col items-center justify-center gap-3 bg-background px-6 text-center">
        <p className="text-sm text-muted-foreground">{loadError}</p>
        <button
          type="button"
          className="text-sm text-foreground underline underline-offset-4"
          onClick={() => {
            setReady(false);
            setLoadError(null);
            void refresh();
          }}
        >
          Try again
        </button>
      </div>
    );
  }

  if (OPEN_PATHS.has(pathname)) {
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">{children}</div>
    );
  }

  if (status && !status.setupComplete) {
    return (
      <div className="flex h-full min-h-0 flex-1 items-center justify-center bg-background text-sm text-muted-foreground">
        Redirecting to setup…
      </div>
    );
  }

  if (status && status.setupComplete && status.needsDbRecovery) {
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
        <DbRecoveryScreen
          dbPath={status.dbPath}
          dbExists={status.dbExists}
          onRecovered={() => void refresh()}
        />
      </div>
    );
  }

  if (status && status.setupComplete && !status.unlocked) {
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
        <LockScreen
          hasPasskey={status.hasPasskey}
          hasPassphrase={status.hasPassphrase !== false}
          hasPin={Boolean(status.hasPin)}
          prfEnabled={status.prfEnabled}
          onUnlocked={() => void refresh()}
        />
      </div>
    );
  }

  if (!status) {
    return (
      <div className="flex h-full min-h-0 flex-1 items-center justify-center bg-background text-sm text-muted-foreground">
        Loading Finn…
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">{children}</div>
  );
}

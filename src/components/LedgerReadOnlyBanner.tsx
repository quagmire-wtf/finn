"use client";

import { useCallback, useEffect, useState } from "react";
import { Archive } from "lucide-react";
import { Button } from "@/components/ui/button";

type StorageSnap = {
  readOnly?: boolean;
  transactionsPath?: string;
  liveTransactionsPath?: string;
};

export function LedgerReadOnlyBanner() {
  const [readOnly, setReadOnly] = useState(false);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/storage", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as StorageSnap;
      setReadOnly(Boolean(data.readOnly));
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    void refresh();
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh]);

  if (!readOnly) return null;

  return (
    <div className="flex items-center justify-between gap-3 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-sm text-amber-950 dark:text-amber-100">
      <div className="flex min-w-0 items-center gap-2">
        <Archive className="size-4 shrink-0" />
        <p className="truncate">
          Viewing a read-only archive ledger. Switch back to live to sync or edit.
        </p>
      </div>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="shrink-0 border-amber-600/40"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await fetch("/api/storage", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: "switch-live" }),
            });
            window.location.reload();
          } finally {
            setBusy(false);
          }
        }}
      >
        Back to live
      </Button>
    </div>
  );
}

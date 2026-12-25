import { dispatchAccountsChanged } from "@/lib/brand";
import {
  isSimplefinSyncing,
  runSimplefinSync,
  subscribeSimplefinSync,
  type RunSimplefinSyncOpts,
} from "@/lib/simplefin-sync";
import { toast } from "@/lib/toast";

type SyncListener = (syncing: boolean) => void;

const listeners = new Set<SyncListener>();
let bankSyncing = false;
let inflight: Promise<void> | null = null;

function emit(next: boolean) {
  bankSyncing = next;
  for (const listener of listeners) listener(next);
}

export function isBankSyncing() {
  return bankSyncing || isSimplefinSyncing();
}

export function subscribeBankSync(listener: SyncListener) {
  listeners.add(listener);
  listener(isBankSyncing());
  const unsubSf = subscribeSimplefinSync(() => listener(isBankSyncing()));
  return () => {
    listeners.delete(listener);
    unsubSf();
  };
}

async function runPlaidSyncBestEffort() {
  try {
    const res = await fetch("/api/plaid/sync", { method: "POST" });
    if (res.status === 404) return;
    const data = (await res.json().catch(() => ({}))) as {
      error?: string;
      sync?: {
        skipped?: boolean;
        imported?: number;
        errors?: string[];
      };
    };
    if (!res.ok) {
      toast(data.error || "Plaid backup sync failed.", { tone: "info", duration: 5600 });
      return;
    }
    const imported = Number(data.sync?.imported) || 0;
    if (imported > 0) {
      toast(
        imported === 1
          ? "Plaid backup imported 1 new transaction"
          : `Plaid backup imported ${imported} new transactions`,
        { tone: "good" },
      );
    }
    for (const err of (data.sync?.errors || []).slice(0, 2)) {
      const msg = String(err || "").trim();
      if (msg) toast(msg, { tone: "info", duration: 5600 });
    }
  } catch (e) {
    toast(`Plaid backup sync skipped: ${e instanceof Error ? e.message : String(e)}`, {
      tone: "info",
      duration: 5600,
    });
  }
}

/**
 * Toolbar / combined refresh: SimpleFIN first, then Plaid as best-effort.
 * Plaid failures never fail the SimpleFIN result or leave the spinner stuck.
 */
export function runBankSync(opts: RunSimplefinSyncOpts = {}): Promise<void> {
  if (inflight) return inflight;
  emit(true);
  inflight = (async () => {
    try {
      const settingsRes = await fetch("/api/settings", { cache: "no-store" });
      const settings = (await settingsRes.json().catch(() => ({}))) as {
        simplefin?: { connected?: boolean };
        plaid?: { enabled?: boolean; items?: unknown[] };
      };
      const simplefinOn = Boolean(settings.simplefin?.connected);
      const plaidOn =
        Boolean(settings.plaid?.enabled) &&
        Array.isArray(settings.plaid?.items) &&
        settings.plaid.items.length > 0;

      if (simplefinOn) {
        await runSimplefinSync(opts);
      } else if (!plaidOn) {
        await runSimplefinSync(opts);
        return;
      }

      if (plaidOn) await runPlaidSyncBestEffort();
      dispatchAccountsChanged();
    } finally {
      inflight = null;
      emit(false);
    }
  })();
  return inflight;
}

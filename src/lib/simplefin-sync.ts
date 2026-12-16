import { dispatchAccountsChanged } from "@/lib/brand";
import { toastSyncFailed, toastSyncResult } from "@/lib/toast";

export const SIMPLEFIN_SYNC_EVENT = "finn-simplefin-sync";

type SyncListener = (syncing: boolean) => void;

const listeners = new Set<SyncListener>();
let syncing = false;
let inflight: Promise<Record<string, unknown> | null> | null = null;

function emit(next: boolean) {
  syncing = next;
  for (const listener of listeners) listener(next);
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(SIMPLEFIN_SYNC_EVENT, { detail: { syncing: next } }),
  );
}

/** Whether a SimpleFIN sync is currently running (survives Shell remounts). */
export function isSimplefinSyncing() {
  return syncing;
}

/** Subscribe to sync busy state. Calls listener immediately with the current value. */
export function subscribeSimplefinSync(listener: SyncListener) {
  listeners.add(listener);
  listener(syncing);
  return () => {
    listeners.delete(listener);
  };
}

export type RunSimplefinSyncOpts = {
  /** Inclusive YYYY-MM-DD (local). Both required for a custom range. */
  startDate?: string;
  endDate?: string;
};

/**
 * Run a SimpleFIN sync once. Concurrent callers share the same in-flight request
 * so page navigations (which remount Shell) cannot cancel or restart it.
 */
export function runSimplefinSync(
  opts: RunSimplefinSyncOpts = {},
): Promise<Record<string, unknown> | null> {
  if (inflight) return inflight;

  const startDate = String(opts.startDate || "").trim();
  const endDate = String(opts.endDate || "").trim();

  emit(true);
  inflight = (async () => {
    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          simplefin: {
            sync: true,
            ...(startDate ? { startDate } : {}),
            ...(endDate ? { endDate } : {}),
          },
        }),
      });
      const data = (await res.json()) as Record<string, unknown> & {
        error?: string;
        sync?: {
          imported?: number;
          pending_matched?: number;
          pending_dropped?: number;
          skipped?: boolean;
          errors?: { code?: string; msg?: string }[];
          warnings?: string[];
        };
      };
      if (!res.ok) throw new Error(data.error || "Sync failed");
      toastSyncResult({
        imported: data.sync ? Number(data.sync.imported) || 0 : 0,
        pending_matched: data.sync ? Number(data.sync.pending_matched) || 0 : 0,
        pending_dropped: data.sync ? Number(data.sync.pending_dropped) || 0 : 0,
        skipped: Boolean(data.sync?.skipped),
        errors: Array.isArray(data.sync?.errors) ? data.sync.errors : [],
        warnings: Array.isArray(data.sync?.warnings) ? data.sync.warnings : [],
      });
      dispatchAccountsChanged();
      return data;
    } catch (e) {
      toastSyncFailed(String((e as Error).message || e));
      return null;
    } finally {
      inflight = null;
      emit(false);
    }
  })();

  return inflight;
}

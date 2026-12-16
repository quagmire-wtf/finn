export type ToastTone = "default" | "good" | "bad" | "info";

/** Where the toast stack sits. Default `top`. Prefer `bottom` only for long-running job status. */
export type ToastPlacement = "top" | "bottom";

export type ToastInput = {
  message: string;
  tone?: ToastTone;
  /**
   * Auto-dismiss ms. Default 4000.
   * Pass `0` to keep the toast until dismissed or replaced (persistent).
   */
  duration?: number;
  /** Stable id: re-calling toast with the same id upserts in place. */
  id?: string;
  /** Optional navigation target when the toast body is clicked. */
  href?: string;
  /** Show a spinner instead of the tone icon (e.g. long-running jobs). */
  busy?: boolean;
  /**
   * Stack placement. Default `top` (keeps headers clear).
   * Use `bottom` only for persistent job progress (e.g. duplicate scan).
   */
  placement?: ToastPlacement;
};

export type ToastItem = ToastInput & {
  id: string;
};

export const TOAST_EVENT = "finn-toast";
export const TOAST_DISMISS_EVENT = "finn-toast-dismiss";

function newToastId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Show a top-center toast from anywhere in the client UI. */
export function toast(message: string, opts?: Omit<ToastInput, "message">): void;
export function toast(input: ToastInput): void;
export function toast(messageOrInput: string | ToastInput, opts?: Omit<ToastInput, "message">) {
  if (typeof window === "undefined") return;
  const input: ToastInput =
    typeof messageOrInput === "string"
      ? { message: messageOrInput, ...opts }
      : messageOrInput;
  const message = String(input.message || "").trim();
  if (!message) return;
  const detail: ToastItem = {
    id: String(input.id || "").trim() || newToastId(),
    message,
    tone: input.tone || "default",
    duration: input.duration ?? 4000,
    href: input.href,
    busy: input.busy,
    placement: input.placement === "bottom" ? "bottom" : "top",
  };
  window.dispatchEvent(new CustomEvent(TOAST_EVENT, { detail }));
}

/** Remove a toast by id (no-op if already gone). */
export function dismissToast(id: string) {
  if (typeof window === "undefined") return;
  const key = String(id || "").trim();
  if (!key) return;
  window.dispatchEvent(new CustomEvent(TOAST_DISMISS_EVENT, { detail: { id: key } }));
}

export type SyncToastStats = {
  imported?: number;
  pending_matched?: number;
  pending_dropped?: number;
  skipped?: boolean;
  errors?: { code?: string; msg?: string }[];
  warnings?: string[];
};

/** Friendly copy for SimpleFIN sync results. */
export function toastSyncResult(importedOrStats: number | SyncToastStats) {
  const stats: SyncToastStats =
    typeof importedOrStats === "number"
      ? { imported: importedOrStats }
      : importedOrStats || {};

  const bridgeMsgs = (stats.errors || [])
    .map((e) => String(e?.msg || "").trim())
    .filter(Boolean);
  for (const msg of bridgeMsgs.slice(0, 3)) {
    toast(msg, { tone: "bad", duration: 7200 });
  }
  for (const w of (stats.warnings || []).map((x) => String(x || "").trim()).filter(Boolean).slice(0, 2)) {
    toast(w, { tone: "info", duration: 5600 });
  }

  if (stats.skipped) {
    if (!bridgeMsgs.length) {
      toast("Scheduled SimpleFIN sync was skipped", { tone: "info" });
    }
    return;
  }

  const n = Math.max(0, Math.floor(Number(stats.imported) || 0));
  const matched = Math.max(0, Math.floor(Number(stats.pending_matched) || 0));
  const dropped = Math.max(0, Math.floor(Number(stats.pending_dropped) || 0));

  const parts: string[] = [];
  if (n > 0) {
    parts.push(n === 1 ? "1 new transaction imported" : `${n} new transactions imported`);
  }
  if (matched > 0) {
    parts.push(matched === 1 ? "1 pending posted" : `${matched} pending posted`);
  }
  if (dropped > 0) {
    parts.push(dropped === 1 ? "1 pending cleared" : `${dropped} pending cleared`);
  }

  if (!parts.length) {
    if (!bridgeMsgs.length) toast("No new transactions were found", { tone: "info" });
    return;
  }
  toast(parts.join(" · "), { tone: "good" });
}

export function toastSyncFailed(error?: string) {
  const detail = String(error || "").trim();
  toast(detail && detail !== "Sync failed" ? `Sync failed: ${detail}` : "Sync failed", {
    tone: "bad",
    duration: 5600,
  });
}

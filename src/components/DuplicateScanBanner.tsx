"use client";

import { useEffect, useRef } from "react";
import type { DupScanProgress } from "@/lib/dup-scan-job";
import { publishDuplicatesChanged } from "@/lib/duplicate-attention";
import { dismissToast, toast } from "@/lib/toast";

const POLL_MS = 1200;
const DONE_HIDE_MS = 8000;
const TOAST_ID = "finn-dup-scan";
const SETTINGS_HREF = "/settings?section=data&quality=1";

function summaryFor(job: DupScanProgress): string {
  if (job.status === "error") {
    return job.error ? `Duplicate scan failed: ${job.error}` : "Duplicate scan failed";
  }
  if (job.status === "done") {
    return job.message || "Duplicate scan done";
  }
  if (job.phase === "ai" || (job.aiTotal > 0 && job.status === "running")) {
    return `Duplicate scan: AI ${job.aiCompleted}/${job.aiTotal} · ${job.aiPending} pending · ${job.aiConfirmed} confirmed`;
  }
  return `Duplicate scan: ${job.message || "Finding loose matches…"}`;
}

/**
 * Publishes duplicate-rescan progress as a persistent toast (survives navigation).
 * Click opens Settings → Data quality → Duplicates.
 */
export function DuplicateScanBanner() {
  const lastKey = useRef<string>("");

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;

    const publish = (job: DupScanProgress) => {
      if (job.status === "idle") {
        if (lastKey.current) {
          dismissToast(TOAST_ID);
          lastKey.current = "";
        }
        return;
      }

      if (
        (job.status === "done" || job.status === "error") &&
        job.finishedAt &&
        Date.now() - job.finishedAt > DONE_HIDE_MS
      ) {
        if (lastKey.current) {
          dismissToast(TOAST_ID);
          lastKey.current = "";
        }
        return;
      }

      const running = job.status === "running";
      const key = [
        job.status,
        job.phase,
        job.aiCompleted,
        job.aiTotal,
        job.message,
        job.error,
        job.finishedAt,
      ].join("|");
      if (key === lastKey.current) return;
      lastKey.current = key;
      if (job.status === "done" || job.status === "error") {
        publishDuplicatesChanged();
      }

      toast({
        id: TOAST_ID,
        message: summaryFor(job),
        tone: job.status === "error" ? "bad" : job.status === "done" ? "good" : "info",
        duration: running ? 0 : DONE_HIDE_MS,
        busy: running,
        href: SETTINGS_HREF,
        placement: "bottom",
      });
    };

    const tick = async () => {
      try {
        const res = await fetch("/api/data-quality/duplicates?job=1", { cache: "no-store" });
        const data = await res.json();
        if (cancelled || !res.ok) return;
        const next = data.job as DupScanProgress | undefined;
        if (next) publish(next);
      } catch {
        /* ignore poll errors */
      } finally {
        if (!cancelled) {
          timer = window.setTimeout(tick, POLL_MS);
        }
      }
    };

    void tick();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, []);

  return null;
}

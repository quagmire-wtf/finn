import { getCronSecret } from "./session-sync";
import {
  clampCronMinute,
  cronIntervalMeta,
  DEFAULT_CRON_INTERVAL,
  DEFAULT_CRON_MINUTE,
  msUntilNextCron as msUntilNextCronPrefs,
  parseCronInterval,
  type CronInterval,
} from "./simplefin-cron-prefs";

export {
  clampCronMinute,
  cronIntervalMeta,
  cronUsesMinuteOfHour,
  CRON_INTERVAL_OPTIONS,
  DEFAULT_CRON_INTERVAL,
  DEFAULT_CRON_MINUTE,
  parseCronInterval,
  type CronInterval,
} from "./simplefin-cron-prefs";

export type SimplefinCronStatus = {
  armed: boolean;
  minute: number;
  interval: CronInterval;
  nextRunAt: number | null;
  msUntilNext: number | null;
  lastRunAt: number | null;
  lastOk: boolean | null;
  lastDetail: string | null;
};

const globalCron = globalThis as unknown as {
  __finnSimplefinCronStarted?: boolean;
  __finnSimplefinCronTimer?: ReturnType<typeof setTimeout> | null;
  __finnSimplefinCronMinute?: number;
  __finnSimplefinCronInterval?: CronInterval;
  __finnSimplefinCronNextRunAt?: number | null;
  __finnSimplefinCronLastRunAt?: number | null;
  __finnSimplefinCronLastOk?: boolean | null;
  __finnSimplefinCronLastDetail?: string | null;
};

export function getSimplefinCronMinute() {
  return clampCronMinute(globalCron.__finnSimplefinCronMinute ?? DEFAULT_CRON_MINUTE);
}

export function getSimplefinCronInterval() {
  return parseCronInterval(globalCron.__finnSimplefinCronInterval ?? DEFAULT_CRON_INTERVAL);
}

function msUntilNextCron(
  interval: CronInterval = getSimplefinCronInterval(),
  minute: number = getSimplefinCronMinute(),
) {
  return msUntilNextCronPrefs(interval, minute);
}

function localBaseUrl() {
  const port = String(process.env.PORT || process.env.FINN_PORT || "1688").trim() || "1688";
  return `http://127.0.0.1:${port}`;
}

/**
 * Hit an internal API so instrumentation never imports vault/simplefin
 * (those pull node:crypto and break Next's webpack graph).
 */
async function runScheduledSync() {
  globalCron.__finnSimplefinCronLastRunAt = Date.now();
  try {
    const res = await fetch(`${localBaseUrl()}/api/internal/simplefin-sync`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-finn-cron": getCronSecret(),
      },
      body: "{}",
    });
    const text = await res.text().catch(() => "");
    let detail = "";
    try {
      const json = JSON.parse(text) as {
        error?: string;
        sync?: { skipped?: boolean; reason?: string; imported?: number };
      };
      if (!res.ok) {
        detail = String(json.error || text || `HTTP ${res.status}`).slice(0, 200);
        globalCron.__finnSimplefinCronLastOk = false;
        globalCron.__finnSimplefinCronLastDetail = detail;
        console.warn(`[finn] scheduled SimpleFIN sync HTTP ${res.status}: ${detail}`);
        return;
      }
      if (json.sync?.skipped) {
        detail = json.sync.reason === "rate_limit" ? "Skipped (rate limit)" : "Skipped";
      } else {
        const n = Number(json.sync?.imported) || 0;
        detail = n > 0 ? `Imported ${n}` : "No new transactions";
      }
      globalCron.__finnSimplefinCronLastOk = true;
      globalCron.__finnSimplefinCronLastDetail = detail;
    } catch {
      if (!res.ok) {
        globalCron.__finnSimplefinCronLastOk = false;
        globalCron.__finnSimplefinCronLastDetail = text.slice(0, 200) || `HTTP ${res.status}`;
        console.warn(
          `[finn] scheduled SimpleFIN sync HTTP ${res.status}: ${text.slice(0, 200)}`,
        );
        return;
      }
      globalCron.__finnSimplefinCronLastOk = true;
      globalCron.__finnSimplefinCronLastDetail = "Completed";
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    globalCron.__finnSimplefinCronLastOk = false;
    globalCron.__finnSimplefinCronLastDetail = msg;
    console.warn("[finn] scheduled SimpleFIN sync failed:", msg);
  }
}

function arm(delayMs: number) {
  if (globalCron.__finnSimplefinCronTimer) {
    clearTimeout(globalCron.__finnSimplefinCronTimer);
  }
  const nextAt = Date.now() + Math.max(0, delayMs);
  globalCron.__finnSimplefinCronNextRunAt = nextAt;
  globalCron.__finnSimplefinCronTimer = setTimeout(() => {
    void runScheduledSync().finally(() => {
      arm(msUntilNextCron());
    });
  }, delayMs);
}

function scheduleLabel(interval: CronInterval, minute: number) {
  const meta = cronIntervalMeta(interval);
  if (meta.hours <= 0) return "every minute";
  const mm = String(clampCronMinute(minute)).padStart(2, "0");
  if (meta.hours === 1) return `hourly at :${mm}`;
  if (meta.hours >= 24) return `daily at 00:${mm}`;
  return `every ${meta.hours}h at :${mm}`;
}

function rearmIfStarted(reason: string) {
  if (!globalCron.__finnSimplefinCronStarted) return;
  const delay = msUntilNextCron();
  console.info(
    `[finn] SimpleFIN cron ${reason}: next run in ${Math.round(delay / 1000)}s (${scheduleLabel(
      getSimplefinCronInterval(),
      getSimplefinCronMinute(),
    )})`,
  );
  arm(delay);
}

/** Apply a new minute-of-hour and re-arm if the cron is already running. */
export function setSimplefinCronMinute(minute: unknown) {
  const next = clampCronMinute(minute);
  const prev = getSimplefinCronMinute();
  globalCron.__finnSimplefinCronMinute = next;
  if (next !== prev) rearmIfStarted(`minute set to :${String(next).padStart(2, "0")}`);
  return next;
}

/** Apply interval (1m / Nh) and re-arm if running. */
export function setSimplefinCronInterval(interval: unknown) {
  const next = parseCronInterval(interval);
  const prev = getSimplefinCronInterval();
  globalCron.__finnSimplefinCronInterval = next;
  if (next !== prev) rearmIfStarted(`interval set to ${next}`);
  return next;
}

/** Set minute and/or interval together (one re-arm). */
export function setSimplefinCronSchedule(opts: {
  minute?: unknown;
  interval?: unknown;
}) {
  let changed = false;
  if (opts.minute !== undefined) {
    const next = clampCronMinute(opts.minute);
    if (next !== getSimplefinCronMinute()) changed = true;
    globalCron.__finnSimplefinCronMinute = next;
  }
  if (opts.interval !== undefined) {
    const next = parseCronInterval(opts.interval);
    if (next !== getSimplefinCronInterval()) changed = true;
    globalCron.__finnSimplefinCronInterval = next;
  }
  if (changed) rearmIfStarted("schedule updated");
  return {
    minute: getSimplefinCronMinute(),
    interval: getSimplefinCronInterval(),
  };
}

export function getSimplefinCronStatus(): SimplefinCronStatus {
  const minute = getSimplefinCronMinute();
  const interval = getSimplefinCronInterval();
  const nextRunAt = globalCron.__finnSimplefinCronNextRunAt ?? null;
  const now = Date.now();
  return {
    armed: Boolean(globalCron.__finnSimplefinCronStarted),
    minute,
    interval,
    nextRunAt,
    msUntilNext: nextRunAt != null ? Math.max(0, nextRunAt - now) : null,
    lastRunAt: globalCron.__finnSimplefinCronLastRunAt ?? null,
    lastOk: globalCron.__finnSimplefinCronLastOk ?? null,
    lastDetail: globalCron.__finnSimplefinCronLastDetail ?? null,
  };
}

/**
 * Scheduled SimpleFIN sync while the Node process is up.
 * Survives UI lock when a background DEK was set by an unlock this process lifetime.
 */
export function startSimplefinCron(opts?: {
  minute?: unknown;
  interval?: unknown;
}) {
  if (opts?.minute !== undefined) {
    globalCron.__finnSimplefinCronMinute = clampCronMinute(opts.minute);
  } else if (globalCron.__finnSimplefinCronMinute == null) {
    globalCron.__finnSimplefinCronMinute = DEFAULT_CRON_MINUTE;
  }
  if (opts?.interval !== undefined) {
    globalCron.__finnSimplefinCronInterval = parseCronInterval(opts.interval);
  } else if (globalCron.__finnSimplefinCronInterval == null) {
    globalCron.__finnSimplefinCronInterval = DEFAULT_CRON_INTERVAL;
  }

  if (globalCron.__finnSimplefinCronStarted) {
    arm(msUntilNextCron());
    return;
  }
  globalCron.__finnSimplefinCronStarted = true;
  getCronSecret();
  const delay = msUntilNextCron();
  console.info(
    `[finn] SimpleFIN cron armed: next run in ${Math.round(delay / 1000)}s (${scheduleLabel(
      getSimplefinCronInterval(),
      getSimplefinCronMinute(),
    )})`,
  );
  arm(delay);
}

/** SimpleFIN auto-sync schedule prefs: safe for client + server imports. */

export const DEFAULT_CRON_MINUTE = 37;
export const DEFAULT_CRON_INTERVAL = "1h" as const;

/** How often scheduled SimpleFIN sync runs. */
export const CRON_INTERVAL_OPTIONS = [
  { value: "1m", label: "Every minute", hours: 0 },
  { value: "1h", label: "Every hour", hours: 1 },
  { value: "2h", label: "Every 2 hours", hours: 2 },
  { value: "3h", label: "Every 3 hours", hours: 3 },
  { value: "4h", label: "Every 4 hours", hours: 4 },
  { value: "6h", label: "Every 6 hours", hours: 6 },
  { value: "8h", label: "Every 8 hours", hours: 8 },
  { value: "12h", label: "Every 12 hours", hours: 12 },
  { value: "24h", label: "Every 24 hours", hours: 24 },
] as const;

export type CronInterval = (typeof CRON_INTERVAL_OPTIONS)[number]["value"];

export function clampCronMinute(raw: unknown) {
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n)) return DEFAULT_CRON_MINUTE;
  return Math.min(59, Math.max(0, n));
}

export function parseCronInterval(raw: unknown): CronInterval {
  const v = String(raw || "").trim();
  return CRON_INTERVAL_OPTIONS.some((o) => o.value === v)
    ? (v as CronInterval)
    : DEFAULT_CRON_INTERVAL;
}

export function cronIntervalMeta(interval: CronInterval) {
  return (
    CRON_INTERVAL_OPTIONS.find((o) => o.value === interval) ??
    CRON_INTERVAL_OPTIONS.find((o) => o.value === DEFAULT_CRON_INTERVAL)!
  );
}

/** True when the schedule uses a minute-of-hour (hourly / multi-hour). */
export function cronUsesMinuteOfHour(interval: CronInterval) {
  return cronIntervalMeta(interval).hours > 0;
}

/**
 * Delay until the next scheduled run.
 * - Every minute: next wall-clock minute.
 * - Every N hours: next local time at `:minute` whose hour % N === 0
 *   (N=24 → once daily at 00:minute).
 */
export function msUntilNextCron(interval: CronInterval, minute: number) {
  const now = new Date();
  const meta = cronIntervalMeta(interval);

  if (meta.hours <= 0) {
    const next = new Date(now);
    next.setSeconds(0, 0);
    next.setMilliseconds(0);
    next.setMinutes(next.getMinutes() + 1);
    return Math.max(0, next.getTime() - now.getTime());
  }

  const next = new Date(now);
  next.setSeconds(0, 0);
  next.setMilliseconds(0);
  next.setMinutes(clampCronMinute(minute));
  if (next.getTime() <= now.getTime()) {
    next.setHours(next.getHours() + 1);
  }

  const every = meta.hours;
  while (every > 1) {
    const hour = next.getHours();
    const aligned = every >= 24 ? hour === 0 : hour % every === 0;
    if (aligned) break;
    next.setHours(hour + 1);
  }

  return Math.max(0, next.getTime() - now.getTime());
}

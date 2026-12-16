import {
  dateSectionLabel as dateSectionLabelWithFmt,
  DEFAULT_DATE_FORMAT,
  formatDateTime,
  formatShortDateTime,
  formatTime,
  type DateFormat,
} from "./date-format";

export function money(n: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(n);
}

export function monthKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** Local calendar day as YYYY-MM-DD (not UTC; evenings must not roll forward). */
export function todayIso(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Format unix seconds (or ms) for the detail panel. */
export function formatTimestamp(
  raw: number | null | undefined,
  fmt: DateFormat = DEFAULT_DATE_FORMAT,
) {
  return formatDateTime(raw, fmt);
}

/** Compact date + time for list rows (pending). */
export function formatShortTimestamp(
  raw: number | null | undefined,
  fmt: DateFormat = DEFAULT_DATE_FORMAT,
) {
  return formatShortDateTime(raw, fmt);
}

/** Time of day for list rows already grouped by date (posted). */
export function formatTimeOnly(
  raw: number | null | undefined,
  fmt: DateFormat = DEFAULT_DATE_FORMAT,
) {
  return formatTime(raw, fmt);
}

/** Copilot-style date section labels. */
export function dateSectionLabel(iso: string, fmt: DateFormat = DEFAULT_DATE_FORMAT) {
  return dateSectionLabelWithFmt(iso, fmt);
}

export type { DateFormat };
export {
  DEFAULT_DATE_FORMAT,
  formatDate,
  formatDateTime,
  formatShortDateTime,
  formatTime,
  formatTxWhen,
  parseDateFormat,
} from "./date-format";

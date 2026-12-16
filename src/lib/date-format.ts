/** Structured date/time display preference used across Finn. */

export type DateOrder = "mdy" | "dmy" | "ymd";
export type MonthStyle = "short" | "long" | "numeric";
export type YearStyle = "numeric" | "2-digit";
export type HourCycle = "12" | "24";
export type WeekdayStyle = "none" | "short";

export type DateFormat = {
  order: DateOrder;
  month: MonthStyle;
  year: YearStyle;
  hourCycle: HourCycle;
  weekday: WeekdayStyle;
};

export const DEFAULT_DATE_FORMAT: DateFormat = {
  order: "mdy",
  month: "short",
  year: "numeric",
  hourCycle: "12",
  weekday: "none",
};

const ORDERS: DateOrder[] = ["mdy", "dmy", "ymd"];
const MONTHS: MonthStyle[] = ["short", "long", "numeric"];
const YEARS: YearStyle[] = ["numeric", "2-digit"];
const HOURS: HourCycle[] = ["12", "24"];
const WEEKDAYS: WeekdayStyle[] = ["none", "short"];

export function parseDateFormat(raw: unknown): DateFormat {
  let obj: Record<string, unknown> | null = null;
  if (typeof raw === "string") {
    const s = raw.trim();
    if (!s) return { ...DEFAULT_DATE_FORMAT };
    try {
      obj = JSON.parse(s) as Record<string, unknown>;
    } catch {
      return { ...DEFAULT_DATE_FORMAT };
    }
  } else if (raw && typeof raw === "object") {
    obj = raw as Record<string, unknown>;
  }
  if (!obj) return { ...DEFAULT_DATE_FORMAT };

  const order = ORDERS.includes(obj.order as DateOrder)
    ? (obj.order as DateOrder)
    : DEFAULT_DATE_FORMAT.order;
  const month = MONTHS.includes(obj.month as MonthStyle)
    ? (obj.month as MonthStyle)
    : DEFAULT_DATE_FORMAT.month;
  const year = YEARS.includes(obj.year as YearStyle)
    ? (obj.year as YearStyle)
    : DEFAULT_DATE_FORMAT.year;
  const hourCycle = HOURS.includes(obj.hourCycle as HourCycle)
    ? (obj.hourCycle as HourCycle)
    : DEFAULT_DATE_FORMAT.hourCycle;
  const weekday = WEEKDAYS.includes(obj.weekday as WeekdayStyle)
    ? (obj.weekday as WeekdayStyle)
    : DEFAULT_DATE_FORMAT.weekday;

  return { order, month, year, hourCycle, weekday };
}

export function serializeDateFormat(fmt: DateFormat): string {
  return JSON.stringify(parseDateFormat(fmt));
}

function timestampMs(raw: number | null | undefined) {
  if (raw == null || !Number.isFinite(raw) || raw <= 0) return null;
  return raw > 1e12 ? raw : raw * 1000;
}

function parseIsoDay(iso: string): Date | null {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d);
}

function parseIsoMonth(key: string): Date | null {
  const [y, m] = key.split("-").map(Number);
  if (!y || !m) return null;
  return new Date(y, m - 1, 1);
}

type PartMap = Partial<Record<Intl.DateTimeFormatPartTypes, string>>;

function partsOf(
  date: Date,
  options: Intl.DateTimeFormatOptions,
): PartMap {
  const out: PartMap = {};
  for (const p of new Intl.DateTimeFormat("en-US", options).formatToParts(date)) {
    if (p.type !== "literal") out[p.type] = p.value;
  }
  return out;
}

function joinDateParts(
  parts: PartMap,
  order: DateOrder,
  opts: { includeYear: boolean; monthStyle: MonthStyle },
): string {
  const day = parts.day || "";
  const month = parts.month || "";
  const year = parts.year || "";
  const numericMonth = opts.monthStyle === "numeric";

  const slots: string[] = [];
  const push = (kind: "y" | "m" | "d") => {
    if (kind === "y") {
      if (opts.includeYear && year) slots.push(year);
      return;
    }
    if (kind === "m" && month) slots.push(month);
    if (kind === "d" && day) slots.push(day);
  };

  if (order === "dmy") {
    push("d");
    push("m");
    push("y");
  } else if (order === "ymd") {
    push("y");
    push("m");
    push("d");
  } else {
    push("m");
    push("d");
    push("y");
  }

  if (slots.length === 0) return "";

  // Numeric months use slash separators (7/12/2026, 2026/12/7).
  if (numericMonth) return slots.join("/");

  // Named months: "Dec 7, 2026" / "7 Dec 2026" / "2026 Dec 7"
  if (order === "mdy" && opts.includeYear && slots.length === 3) {
    return `${slots[0]} ${slots[1]}, ${slots[2]}`;
  }
  return slots.join(" ");
}

function formatDateFromDate(
  date: Date,
  fmt: DateFormat,
  opts?: { includeYear?: boolean; includeWeekday?: boolean; monthOverride?: MonthStyle },
): string {
  const includeYear = opts?.includeYear !== false;
  const includeWeekday =
    opts?.includeWeekday === true || (opts?.includeWeekday !== false && fmt.weekday === "short");
  const monthStyle = opts?.monthOverride || fmt.month;

  const parts = partsOf(date, {
    month: monthStyle,
    day: "numeric",
    ...(includeYear ? { year: fmt.year } : {}),
    ...(includeWeekday ? { weekday: "short" as const } : {}),
  });

  const body = joinDateParts(parts, fmt.order, {
    includeYear,
    monthStyle,
  });
  if (includeWeekday && parts.weekday) return `${parts.weekday}, ${body}`;
  return body;
}

function formatTimeFromDate(date: Date, fmt: DateFormat): string {
  const parts = partsOf(date, {
    hour: "numeric",
    minute: "2-digit",
    hourCycle: fmt.hourCycle === "24" ? "h23" : "h12",
  });
  const clock = `${parts.hour || ""}:${parts.minute || ""}`;
  if (fmt.hourCycle === "12" && parts.dayPeriod) {
    return `${clock} ${parts.dayPeriod}`;
  }
  return clock;
}

/** Format a calendar day (`YYYY-MM-DD`). */
export function formatDate(iso: string, fmt: DateFormat = DEFAULT_DATE_FORMAT): string {
  const date = parseIsoDay(iso);
  if (!date) return iso;
  return formatDateFromDate(date, fmt);
}

/** Format a month key (`YYYY-MM`) for period headers / charts. */
export function formatPeriodMonth(
  key: string,
  fmt: DateFormat = DEFAULT_DATE_FORMAT,
  opts?: { includeYear?: boolean },
): string {
  const date = parseIsoMonth(key);
  if (!date) return key;
  const includeYear = opts?.includeYear !== false;
  const monthStyle: MonthStyle = fmt.month === "numeric" ? "short" : fmt.month;
  const parts = partsOf(date, {
    month: monthStyle,
    ...(includeYear ? { year: fmt.year } : {}),
  });
  if (!includeYear) return parts.month || key;
  // Month+year only: order year relative to month per preference.
  if (fmt.order === "ymd") return `${parts.year} ${parts.month}`;
  return `${parts.month} ${parts.year}`;
}

/** Compact day label for chart axes (`YYYY-MM-DD`). */
export function formatPeriodDay(
  iso: string,
  fmt: DateFormat = DEFAULT_DATE_FORMAT,
): string {
  const date = parseIsoDay(iso);
  if (!date) return iso;
  return formatDateFromDate(date, fmt, {
    includeYear: false,
    includeWeekday: false,
    monthOverride: fmt.month === "long" ? "short" : fmt.month,
  });
}

/** Full date + time from unix seconds or ms. */
export function formatDateTime(
  raw: number | null | undefined,
  fmt: DateFormat = DEFAULT_DATE_FORMAT,
): string | null {
  const ms = timestampMs(raw);
  if (ms == null) return null;
  const d = new Date(ms);
  return `${formatDateFromDate(d, fmt)}, ${formatTimeFromDate(d, fmt)}`;
}

/**
 * Compact date + time (pending rows / short labels).
 * Omits year when it matches the current year.
 */
export function formatShortDateTime(
  raw: number | null | undefined,
  fmt: DateFormat = DEFAULT_DATE_FORMAT,
): string | null {
  const ms = timestampMs(raw);
  if (ms == null) return null;
  const d = new Date(ms);
  const includeYear = d.getFullYear() !== new Date().getFullYear();
  return `${formatDateFromDate(d, fmt, { includeYear, includeWeekday: false })}, ${formatTimeFromDate(d, fmt)}`;
}

/** Time of day only (list rows already grouped by date). */
export function formatTime(
  raw: number | null | undefined,
  fmt: DateFormat = DEFAULT_DATE_FORMAT,
): string | null {
  const ms = timestampMs(raw);
  if (ms == null) return null;
  return formatTimeFromDate(new Date(ms), fmt);
}

/**
 * Prefer a timestamp when present; otherwise format the ISO date.
 * Used where UI previously showed date-only despite backend times.
 */
export function formatTxWhen(
  opts: {
    date?: string | null;
    posted_at?: number | null;
    transacted_at?: number | null;
    created_at?: number | null;
  },
  fmt: DateFormat = DEFAULT_DATE_FORMAT,
): string {
  const ts =
    formatDateTime(opts.transacted_at, fmt) ||
    formatDateTime(opts.posted_at, fmt) ||
    formatDateTime(opts.created_at, fmt);
  if (ts) return ts;
  if (opts.date) return formatDate(opts.date, fmt);
  return "-";
}

/** Copilot-style section labels; keeps Today/Yesterday; otherwise uses fmt. */
export function dateSectionLabel(
  iso: string,
  fmt: DateFormat = DEFAULT_DATE_FORMAT,
): string {
  const date = parseIsoDay(iso);
  if (!date) return iso;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(date);
  target.setHours(0, 0, 0, 0);
  const diff = Math.round((today.getTime() - target.getTime()) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  if (diff > 1 && diff < 7) {
    const parts = partsOf(date, {
      weekday: "long",
      month: fmt.month === "numeric" ? "long" : fmt.month,
      day: "numeric",
    });
    const body = joinDateParts(parts, fmt.order, {
      includeYear: false,
      monthStyle: fmt.month === "numeric" ? "long" : fmt.month,
    });
    return parts.weekday ? `${parts.weekday}, ${body}` : body;
  }
  return formatDate(iso, fmt);
}

/** Preview strings for the settings builder. */
export function dateFormatPreview(
  fmt: DateFormat,
  now = new Date(),
): { date: string; dateTime: string; time: string } {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const iso = `${y}-${m}-${d}`;
  return {
    date: formatDate(iso, fmt),
    dateTime: formatDateTime(now.getTime(), fmt) || formatDate(iso, fmt),
    time: formatTime(now.getTime(), fmt) || "",
  };
}

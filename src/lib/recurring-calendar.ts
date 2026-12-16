/** Client-safe helpers to place recurrings on a month calendar. */

export type CalendarFrequency = "weekly" | "biweekly" | "monthly" | "annually" | string;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;

function parseIsoDay(iso: string): Date | null {
  if (!DAY_RE.test(iso)) return null;
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function toIsoDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function addFrequency(iso: string, frequency: CalendarFrequency): string {
  const dt = parseIsoDay(iso);
  if (!dt) return iso;
  if (frequency === "weekly") dt.setDate(dt.getDate() + 7);
  else if (frequency === "biweekly") dt.setDate(dt.getDate() + 14);
  else if (frequency === "monthly") dt.setMonth(dt.getMonth() + 1);
  else dt.setFullYear(dt.getFullYear() + 1);
  return toIsoDay(dt);
}

export function subtractFrequency(iso: string, frequency: CalendarFrequency): string {
  const dt = parseIsoDay(iso);
  if (!dt) return iso;
  if (frequency === "weekly") dt.setDate(dt.getDate() - 7);
  else if (frequency === "biweekly") dt.setDate(dt.getDate() - 14);
  else if (frequency === "monthly") dt.setMonth(dt.getMonth() - 1);
  else dt.setFullYear(dt.getFullYear() - 1);
  return toIsoDay(dt);
}

export function monthBounds(month: string): { start: string; end: string } | null {
  if (!MONTH_RE.test(month)) return null;
  const [y, m] = month.split("-").map(Number);
  const last = new Date(y, m, 0).getDate();
  return {
    start: `${month}-01`,
    end: `${month}-${String(last).padStart(2, "0")}`,
  };
}

/**
 * All due dates for a recurring inside `month` (YYYY-MM), walking from `nextDate`
 * by frequency. Returns [] when there is no anchor date.
 */
export function occurrencesInMonth(
  nextDate: string | null | undefined,
  frequency: CalendarFrequency,
  month: string,
): string[] {
  if (!nextDate || !DAY_RE.test(nextDate)) return [];
  const bounds = monthBounds(month);
  if (!bounds) return [];

  let cursor = nextDate;
  // Walk back until we are at or before the month start.
  for (let i = 0; i < 520; i++) {
    const prev = subtractFrequency(cursor, frequency);
    if (prev >= cursor) break;
    if (prev < bounds.start) break;
    cursor = prev;
  }
  // If still after month start, one more step may land before it.
  if (cursor > bounds.start) {
    const prev = subtractFrequency(cursor, frequency);
    if (prev < cursor) cursor = prev;
  }

  // Advance to the first occurrence on/after month start.
  for (let i = 0; i < 520 && cursor < bounds.start; i++) {
    const next = addFrequency(cursor, frequency);
    if (next <= cursor) break;
    cursor = next;
  }

  const out: string[] = [];
  for (let i = 0; i < 64 && cursor <= bounds.end; i++) {
    if (cursor >= bounds.start) out.push(cursor);
    const next = addFrequency(cursor, frequency);
    if (next <= cursor) break;
    cursor = next;
  }
  return out;
}

export type MonthCell = {
  iso: string | null;
  inMonth: boolean;
  day: number | null;
};

/** Sunday-start grid of days for a month, including leading/trailing blanks. */
export function buildMonthCells(month: string): MonthCell[] {
  if (!MONTH_RE.test(month)) return [];
  const [y, m] = month.split("-").map(Number);
  const first = new Date(y, m - 1, 1);
  const daysInMonth = new Date(y, m, 0).getDate();
  const lead = first.getDay();
  const cells: MonthCell[] = [];

  for (let i = 0; i < lead; i++) {
    cells.push({ iso: null, inMonth: false, day: null });
  }
  for (let d = 1; d <= daysInMonth; d++) {
    const iso = `${month}-${String(d).padStart(2, "0")}`;
    cells.push({ iso, inMonth: true, day: d });
  }
  while (cells.length % 7 !== 0) {
    cells.push({ iso: null, inMonth: false, day: null });
  }
  return cells;
}

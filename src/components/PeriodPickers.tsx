"use client";

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { useTheme } from "@/components/ThemeProvider";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { formatPeriodMonth } from "@/lib/date-format";
import { monthKey, todayIso } from "@/lib/format";
import {
  PERIOD_SHORTCUTS,
  resolvePeriodShortcutAsync,
  setCachedAllPeriod,
  daysInclusive,
  shiftMonth,
  shiftRange,
  shiftYear,
  type Period,
  type PeriodMode,
  type PeriodShortcutId,
  periodLabel,
} from "@/lib/period";
import { cn } from "@/lib/utils";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const MONTH_LABELS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

const PERIOD_MODES: { value: PeriodMode; label: string }[] = [
  { value: "month", label: "Month" },
  { value: "year", label: "Year" },
  { value: "range", label: "Range" },
];

function parseIsoDay(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function toIsoDay(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function startOfMonth(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

function addMonths(d: Date, n: number) {
  return new Date(d.getFullYear(), d.getMonth() + n, 1);
}

function sameDay(a: Date, b: Date) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/** Shared h-8 so mode track, shortcut pills, and value pickers align in one row. */
export const PERIOD_CONTROL_H = "h-8";

/** Shared outer chrome for period toolbar controls (mode / shortcut / value). */
const PERIOD_TOOLBAR_SHELL =
  "box-border inline-flex h-8 shrink-0 items-center rounded-lg border border-border text-xs font-medium";

export function periodModeTrackClass(extra?: string) {
  return cn(PERIOD_TOOLBAR_SHELL, "bg-muted/40 p-0.5", extra);
}

export function periodModeBtnClass(active: boolean, _tone?: "onMuted" | "onCard") {
  void _tone;
  return cn(
    "inline-flex h-full items-center rounded-md px-3 text-xs font-medium transition-colors",
    active
      ? "bg-primary text-primary-foreground shadow-sm"
      : "text-muted-foreground hover:text-foreground",
  );
}

/** Toolbar trigger for the shortcuts menu: matches mode track + value picker height. */
export function periodShortcutTriggerClass(
  active: boolean,
  variant: "plain" | "card" = "plain",
) {
  return cn(
    PERIOD_TOOLBAR_SHELL,
    "gap-1.5 whitespace-nowrap px-2.5 transition-colors",
    active
      ? "border-primary bg-primary text-primary-foreground"
      : variant === "card"
        ? "bg-card text-muted-foreground hover:bg-muted hover:text-foreground"
        : "bg-background text-muted-foreground hover:bg-muted hover:text-foreground",
  );
}

/** Menu row inside the shortcuts popover. */
export function periodShortcutClass(active: boolean, variant: "plain" | "card" = "plain") {
  return cn(
    "inline-flex h-8 items-center whitespace-nowrap rounded-lg px-3 text-xs font-medium transition-colors",
    active
      ? "bg-primary text-primary-foreground"
      : variant === "card"
        ? "text-muted-foreground hover:bg-muted hover:text-foreground"
        : "text-muted-foreground hover:bg-muted hover:text-foreground",
  );
}

export function PeriodShortcutsMenu({
  activeId,
  onSelect,
  variant = "plain",
}: {
  activeId: PeriodShortcutId | null;
  /** Called with the shortcut id after “All” bounds are resolved when needed. */
  onSelect: (id: PeriodShortcutId) => void | Promise<void>;
  variant?: "plain" | "card";
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const activeLabel = PERIOD_SHORTCUTS.find((s) => s.id === activeId)?.label || "Quick pick";

  // Prefetch earliest→latest so “All” can match the active chip after reload.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const period = await resolvePeriodShortcutAsync("all");
        if (!cancelled) setCachedAllPeriod(period);
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={periodShortcutTriggerClass(Boolean(activeId), variant)}
          aria-label="Choose quick period pick"
          disabled={busy}
        >
          <span className="max-w-[7.5rem] truncate text-left">{activeLabel}</span>
          <ChevronDown
            className={cn(
              "size-3.5",
              activeId ? "text-primary-foreground/80" : "text-muted-foreground",
            )}
          />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-44 p-1.5">
        <div className="flex flex-col gap-1">
          {PERIOD_SHORTCUTS.map((s) => {
            const active = activeId === s.id;
            return (
              <button
                key={s.id}
                type="button"
                disabled={busy}
                onClick={() => {
                  void (async () => {
                    setBusy(true);
                    try {
                      if (s.id === "all") {
                        await resolvePeriodShortcutAsync("all");
                      }
                      await onSelect(s.id);
                      setOpen(false);
                    } finally {
                      setBusy(false);
                    }
                  })();
                }}
                className={cn(periodShortcutClass(active, variant), "w-full justify-start rounded-lg")}
              >
                {s.label}
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function triggerClass(open: boolean) {
  return cn(
    PERIOD_TOOLBAR_SHELL,
    "gap-1.5 bg-background px-2.5 outline-none transition-colors hover:bg-muted focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
    open && "bg-muted",
  );
}

function periodStepBtnClass() {
  return cn(
    "inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground outline-none transition-colors",
    "hover:bg-muted hover:text-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
    "disabled:pointer-events-none disabled:opacity-40",
  );
}

export function MonthPeriodPicker({
  value,
  onChange,
  maxMonth = monthKey(),
}: {
  value: string; // YYYY-MM
  onChange: (month: string) => void;
  maxMonth?: string;
}) {
  const { dateFormat } = useTheme();
  const [open, setOpen] = useState(false);
  const selected = parseIsoDay(`${value}-01`);
  const [viewYear, setViewYear] = useState(selected.getFullYear());
  const max = parseIsoDay(`${maxMonth}-01`);
  const label = periodLabel({ mode: "month", month: value }, dateFormat);
  const prevMonth = shiftMonth(value, -1);
  const nextMonth = shiftMonth(value, 1);
  const canGoNext = nextMonth <= maxMonth;

  return (
    <div className="inline-flex items-center gap-0.5">
      <button
        type="button"
        className={periodStepBtnClass()}
        aria-label="Previous month"
        onClick={() => onChange(prevMonth)}
      >
        <ChevronLeft className="size-3.5" />
      </button>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) setViewYear(selected.getFullYear());
        }}
      >
        <PopoverTrigger asChild>
          <button type="button" className={triggerClass(open)} aria-label="Choose month">
            <span className="min-w-[8.5rem] text-left tabular-nums">{label}</span>
            <ChevronDown className="size-3.5 text-muted-foreground" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-[17.5rem] p-3">
          <div className="mb-3 flex items-center justify-between gap-2">
            <button
              type="button"
              className="inline-flex size-7 items-center justify-center rounded-md hover:bg-muted"
              aria-label="Previous year"
              onClick={() => setViewYear((y) => y - 1)}
            >
              <ChevronLeft className="size-4" />
            </button>
            <p className="text-sm font-semibold tabular-nums">{viewYear}</p>
            <button
              type="button"
              className="inline-flex size-7 items-center justify-center rounded-md hover:bg-muted disabled:opacity-40"
              aria-label="Next year"
              disabled={viewYear >= max.getFullYear()}
              onClick={() => setViewYear((y) => y + 1)}
            >
              <ChevronRight className="size-4" />
            </button>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {MONTH_LABELS.map((name, idx) => {
              const key = `${viewYear}-${String(idx + 1).padStart(2, "0")}`;
              const disabled = key > maxMonth;
              const active = key === value;
              const isCurrent = key === monthKey();
              return (
                <button
                  key={key}
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    onChange(key);
                    setOpen(false);
                  }}
                  className={cn(
                    "h-9 rounded-lg text-xs font-medium transition-colors disabled:opacity-35",
                    active
                      ? "bg-primary text-primary-foreground"
                      : isCurrent
                        ? "bg-accent text-accent-foreground hover:bg-accent/80"
                        : "hover:bg-muted",
                  )}
                >
                  {name}
                </button>
              );
            })}
          </div>
        </PopoverContent>
      </Popover>
      <button
        type="button"
        className={periodStepBtnClass()}
        aria-label="Next month"
        disabled={!canGoNext}
        onClick={() => onChange(nextMonth)}
      >
        <ChevronRight className="size-3.5" />
      </button>
    </div>
  );
}

export function YearPeriodPicker({
  value,
  onChange,
  maxYear = String(new Date().getFullYear()),
}: {
  value: string; // YYYY
  onChange: (year: string) => void;
  maxYear?: string;
}) {
  const [open, setOpen] = useState(false);
  const selectedYear = Number(value);
  const maxY = Number(maxYear);
  const [decadeStart, setDecadeStart] = useState(() => Math.floor(selectedYear / 12) * 12);
  const prevYear = shiftYear(value, -1);
  const nextYear = shiftYear(value, 1);
  const canGoNext = Number(nextYear) <= maxY;

  const years = useMemo(
    () => Array.from({ length: 12 }, (_, i) => decadeStart + i),
    [decadeStart],
  );

  return (
    <div className="inline-flex items-center gap-0.5">
      <button
        type="button"
        className={periodStepBtnClass()}
        aria-label="Previous year"
        onClick={() => onChange(prevYear)}
      >
        <ChevronLeft className="size-3.5" />
      </button>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) setDecadeStart(Math.floor(selectedYear / 12) * 12);
        }}
      >
        <PopoverTrigger asChild>
          <button type="button" className={triggerClass(open)} aria-label="Choose year">
            <span className="min-w-[4.5rem] text-left tabular-nums">{value}</span>
            <ChevronDown className="size-3.5 text-muted-foreground" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-[17.5rem] p-3">
          <div className="mb-3 flex items-center justify-between gap-2">
            <button
              type="button"
              className="inline-flex size-7 items-center justify-center rounded-md hover:bg-muted"
              aria-label="Previous years"
              onClick={() => setDecadeStart((y) => y - 12)}
            >
              <ChevronLeft className="size-4" />
            </button>
            <p className="text-sm font-semibold tabular-nums">
              {years[0]} – {years[years.length - 1]}
            </p>
            <button
              type="button"
              className="inline-flex size-7 items-center justify-center rounded-md hover:bg-muted disabled:opacity-40"
              aria-label="Next years"
              disabled={years[0] >= maxY}
              onClick={() => setDecadeStart((y) => y + 12)}
            >
              <ChevronRight className="size-4" />
            </button>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {years.map((y) => {
              const disabled = y > maxY;
              const active = String(y) === value;
              const isCurrent = y === new Date().getFullYear();
              return (
                <button
                  key={y}
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    onChange(String(y));
                    setOpen(false);
                  }}
                  className={cn(
                    "h-9 rounded-lg text-xs font-medium tabular-nums transition-colors disabled:opacity-35",
                    active
                      ? "bg-primary text-primary-foreground"
                      : isCurrent
                        ? "bg-accent text-accent-foreground hover:bg-accent/80"
                        : "hover:bg-muted",
                  )}
                >
                  {y}
                </button>
              );
            })}
          </div>
        </PopoverContent>
      </Popover>
      <button
        type="button"
        className={periodStepBtnClass()}
        aria-label="Next year"
        disabled={!canGoNext}
        onClick={() => onChange(nextYear)}
      >
        <ChevronRight className="size-3.5" />
      </button>
    </div>
  );
}

function MonthGrid({
  month,
  from,
  to,
  hover,
  maxDay,
  onPick,
  onHover,
}: {
  month: Date;
  from: string | null;
  to: string | null;
  hover: string | null;
  maxDay: string;
  onPick: (iso: string) => void;
  onHover: (iso: string | null) => void;
}) {
  const year = month.getFullYear();
  const mon = month.getMonth();
  const firstDow = new Date(year, mon, 1).getDay();
  const days = new Date(year, mon + 1, 0).getDate();
  const cells: (Date | null)[] = [
    ...Array.from({ length: firstDow }, () => null),
    ...Array.from({ length: days }, (_, i) => new Date(year, mon, i + 1)),
  ];
  while (cells.length % 7 !== 0) cells.push(null);

  const fromD = from ? parseIsoDay(from) : null;
  const toD = to ? parseIsoDay(to) : null;
  const hoverD = hover ? parseIsoDay(hover) : null;
  const previewTo =
    fromD && !toD && hoverD
      ? hoverD < fromD
        ? fromD
        : hoverD
      : toD;
  const previewFrom =
    fromD && !toD && hoverD && hoverD < fromD ? hoverD : fromD;

  const { dateFormat } = useTheme();
  const monthKeyLabel = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}`;

  return (
    <div className="w-[16.5rem]">
      <p className="mb-2 px-1 text-center text-sm font-semibold">
        {formatPeriodMonth(monthKeyLabel, {
          ...dateFormat,
          month: dateFormat.month === "numeric" ? "long" : dateFormat.month,
        })}
      </p>
      <div className="mb-1 grid grid-cols-7 gap-0">
        {WEEKDAYS.map((d) => (
          <div
            key={d}
            className="flex h-7 items-center justify-center text-[0.65rem] font-medium text-muted-foreground"
          >
            {d}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-0">
        {cells.map((day, i) => {
          if (!day) return <div key={`e-${i}`} className="h-8" />;
          const iso = toIsoDay(day);
          const disabled = iso > maxDay;
          const isFrom = fromD ? sameDay(day, fromD) : false;
          const isTo = toD ? sameDay(day, toD) : false;
          const inPreview =
            previewFrom &&
            previewTo &&
            day >= previewFrom &&
            day <= previewTo &&
            !isFrom &&
            !isTo;
          const isEdge = isFrom || isTo;
          const isToday = sameDay(day, new Date());
          return (
            <button
              key={iso}
              type="button"
              disabled={disabled}
              onMouseEnter={() => onHover(iso)}
              onMouseLeave={() => onHover(null)}
              onClick={() => onPick(iso)}
              className={cn(
                "relative flex h-8 items-center justify-center text-xs tabular-nums transition-colors disabled:opacity-30",
                inPreview && "bg-primary/15 text-foreground",
                isFrom && previewTo && !sameDay(previewFrom!, previewTo) && "rounded-l-full bg-primary/15",
                isTo && previewFrom && !sameDay(previewFrom, previewTo!) && "rounded-r-full bg-primary/15",
              )}
            >
              <span
                className={cn(
                  "flex size-7 items-center justify-center rounded-full",
                  isEdge && "bg-primary font-semibold text-primary-foreground",
                  !isEdge && isToday && "ring-1 ring-primary/50",
                  !isEdge && !disabled && "hover:bg-muted",
                )}
              >
                {day.getDate()}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function clampDay(iso: string, maxDay: string) {
  if (!DAY_RE.test(iso)) return null;
  return iso > maxDay ? maxDay : iso;
}

export function DateRangeCalendarPanel({
  from,
  to,
  onChange,
  maxDay,
  months = 2,
  onComplete,
}: {
  from: string;
  to: string;
  onChange: (next: { from: string; to: string }) => void;
  maxDay: string;
  months?: 1 | 2;
  onComplete?: () => void;
}) {
  const [draftFrom, setDraftFrom] = useState<string | null>(from);
  const [draftTo, setDraftTo] = useState<string | null>(to);
  const [hover, setHover] = useState<string | null>(null);
  const [leftMonth, setLeftMonth] = useState(() => startOfMonth(parseIsoDay(from)));
  const rightMonth = addMonths(leftMonth, 1);
  const draftFromRef = useRef(draftFrom);
  const draftToRef = useRef(draftTo);
  draftFromRef.current = draftFrom;
  draftToRef.current = draftTo;

  const commitRange = (a: string, b: string, close = false) => {
    const lo = a <= b ? a : b;
    const hi = a <= b ? b : a;
    setDraftFrom(lo);
    setDraftTo(hi);
    draftFromRef.current = lo;
    draftToRef.current = hi;
    setLeftMonth(startOfMonth(parseIsoDay(lo)));
    onChange({ from: lo, to: hi });
    if (close) onComplete?.();
  };

  const commitOrPick = (iso: string) => {
    if (!draftFrom || (draftFrom && draftTo)) {
      setDraftFrom(iso);
      setDraftTo(null);
      draftFromRef.current = iso;
      draftToRef.current = null;
      setLeftMonth(startOfMonth(parseIsoDay(iso)));
      return;
    }
    commitRange(draftFrom, iso, true);
  };

  const onManualFrom = (raw: string) => {
    const next = clampDay(raw, maxDay);
    setHover(null);
    setDraftFrom(next);
    draftFromRef.current = next;
    // Highlight locally; flush to parent on blur/Tab so year digits can be typed.
  };

  const onManualTo = (raw: string) => {
    const next = clampDay(raw, maxDay);
    setHover(null);
    setDraftTo(next);
    draftToRef.current = next;
  };

  const flushManual = () => {
    const a = draftFromRef.current;
    const b = draftToRef.current;
    if (!a && !b) return;
    if (a && b) {
      commitRange(a, b);
      return;
    }
    if (a) {
      setLeftMonth(startOfMonth(parseIsoDay(a)));
      return;
    }
    if (b) {
      setDraftFrom(b);
      draftFromRef.current = b;
      commitRange(b, b);
    }
  };

  /** Tab/Enter: sync the focused field then apply the draft range (blur alone can miss date-input commits). */
  const onManualKeyDown = (
    field: "from" | "to",
    e: KeyboardEvent<HTMLInputElement>,
  ) => {
    if (e.key !== "Tab" && e.key !== "Enter") return;
    const next = clampDay(e.currentTarget.value, maxDay);
    setHover(null);
    if (field === "from") {
      setDraftFrom(next);
      draftFromRef.current = next;
    } else {
      setDraftTo(next);
      draftToRef.current = next;
    }
    flushManual();
    if (e.key === "Enter") {
      e.preventDefault();
      if (draftFromRef.current && draftToRef.current) onComplete?.();
    }
  };

  return (
    <div>
      <div className="mb-3 grid grid-cols-2 gap-2 px-1">
        <label className="block">
          <span className="mb-1 block text-[0.625rem] font-medium text-muted-foreground">
            From
          </span>
          <Input
            type="date"
            className="h-8 text-xs tabular-nums"
            value={draftFrom || ""}
            max={maxDay}
            onChange={(e) => onManualFrom(e.target.value)}
            onBlur={flushManual}
            onKeyDown={(e) => onManualKeyDown("from", e)}
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-[0.625rem] font-medium text-muted-foreground">
            To
          </span>
          <Input
            type="date"
            className="h-8 text-xs tabular-nums"
            value={draftTo || ""}
            max={maxDay}
            onChange={(e) => onManualTo(e.target.value)}
            onBlur={flushManual}
            onKeyDown={(e) => onManualKeyDown("to", e)}
          />
        </label>
      </div>

      <div className="mb-3 flex items-center justify-between gap-2 px-1">
        <button
          type="button"
          className="inline-flex size-7 items-center justify-center rounded-md hover:bg-muted"
          aria-label="Previous months"
          onClick={() => setLeftMonth((m) => addMonths(m, -1))}
        >
          <ChevronLeft className="size-4" />
        </button>
        <p className="text-[0.6875rem] font-medium text-muted-foreground">
          {draftFrom && !draftTo ? "Select end date" : "Select a start and end date"}
        </p>
        <button
          type="button"
          className="inline-flex size-7 items-center justify-center rounded-md hover:bg-muted"
          aria-label="Next months"
          onClick={() => setLeftMonth((m) => addMonths(m, 1))}
        >
          <ChevronRight className="size-4" />
        </button>
      </div>
      <div
        className={cn(
          "flex gap-4",
          months === 2 ? "flex-col md:flex-row md:gap-5" : "flex-col",
        )}
      >
        <MonthGrid
          month={leftMonth}
          from={draftFrom}
          to={draftTo}
          hover={hover}
          maxDay={maxDay}
          onPick={commitOrPick}
          onHover={setHover}
        />
        {months === 2 ? (
          <MonthGrid
            month={rightMonth}
            from={draftFrom}
            to={draftTo}
            hover={hover}
            maxDay={maxDay}
            onPick={commitOrPick}
            onHover={setHover}
          />
        ) : null}
      </div>
    </div>
  );
}

export function DateRangePeriodPicker({
  from,
  to,
  onChange,
  maxDay = todayIso(),
  inline = false,
  months,
  placeholder = "Choose date range",
  align = "end",
  disabled = false,
}: {
  from: string;
  to: string;
  onChange: (next: { from: string; to: string }) => void;
  maxDay?: string;
  /** Render the calendar panel in place (for nested menus). */
  inline?: boolean;
  months?: 1 | 2;
  /** Shown when from/to are not valid YYYY-MM-DD values. */
  placeholder?: string;
  align?: "start" | "center" | "end";
  disabled?: boolean;
}) {
  const { dateFormat } = useTheme();
  const [open, setOpen] = useState(false);
  const hasRange = DAY_RE.test(from) && DAY_RE.test(to);
  const label = hasRange ? periodLabel({ mode: "range", from, to }, dateFormat) : placeholder;
  const panelMonths = months ?? (inline ? 1 : 2);
  const panelFrom = hasRange ? from : maxDay;
  const panelTo = hasRange ? to : maxDay;
  const rangeDays = hasRange ? Math.max(1, daysInclusive(from, to)) : 0;
  const prevRange = hasRange ? shiftRange(from, to, -1) : null;
  const nextRange = hasRange ? shiftRange(from, to, 1) : null;
  const canGoNext = !!nextRange && nextRange.to <= maxDay;
  const canStep = hasRange && !disabled && rangeDays > 0;

  if (inline) {
    return (
      <DateRangeCalendarPanel
        from={panelFrom}
        to={panelTo}
        onChange={onChange}
        maxDay={maxDay}
        months={panelMonths}
      />
    );
  }

  return (
    <div className="inline-flex items-center gap-0.5">
      <button
        type="button"
        className={periodStepBtnClass()}
        aria-label="Previous range"
        disabled={!canStep}
        onClick={() => {
          if (prevRange) onChange(prevRange);
        }}
      >
        <ChevronLeft className="size-3.5" />
      </button>
      <Popover
        open={disabled ? false : open}
        onOpenChange={(next) => {
          if (!disabled) setOpen(next);
        }}
      >
        <PopoverTrigger asChild>
          <button
            type="button"
            className={cn(triggerClass(open), disabled && "pointer-events-none opacity-50")}
            aria-label="Choose date range"
            disabled={disabled}
          >
            <CalendarDays className="size-3.5 text-muted-foreground" />
            <span
              className={cn(
                "max-w-[14rem] truncate text-left",
                !hasRange && "text-muted-foreground",
              )}
            >
              {label}
            </span>
            <ChevronDown className="size-3.5 text-muted-foreground" />
          </button>
        </PopoverTrigger>
        <PopoverContent align={align} className="z-[120] w-auto p-3">
          {/* Remount only when opening; never on from/to edits (that steals input focus). */}
          {open ? (
            <DateRangeCalendarPanel
              key="open"
              from={panelFrom}
              to={panelTo}
              onChange={onChange}
              maxDay={maxDay}
              months={panelMonths}
              onComplete={() => setOpen(false)}
            />
          ) : null}
        </PopoverContent>
      </Popover>
      <button
        type="button"
        className={periodStepBtnClass()}
        aria-label="Next range"
        disabled={!canStep || !canGoNext}
        onClick={() => {
          if (nextRange && canGoNext) onChange(nextRange);
        }}
      >
        <ChevronRight className="size-3.5" />
      </button>
    </div>
  );
}

function PeriodModeTrack({
  mode,
  onMode,
}: {
  mode: PeriodMode;
  onMode: (mode: PeriodMode) => void;
}) {
  return (
    <div className={periodModeTrackClass()}>
      {PERIOD_MODES.map((m) => (
        <button
          key={m.value}
          type="button"
          onClick={() => onMode(m.value)}
          className={periodModeBtnClass(mode === m.value)}
        >
          {m.label}
        </button>
      ))}
    </div>
  );
}

function PeriodToolbarControls({
  period,
  activeShortcut,
  onMode,
  onShortcut,
  onChange,
}: {
  period: Period;
  activeShortcut: PeriodShortcutId | null;
  onMode: (mode: PeriodMode) => void;
  onShortcut: (id: PeriodShortcutId) => void | Promise<void>;
  onChange: (next: Period) => void;
}) {
  return (
    <div className="flex items-center gap-1.5">
      <PeriodModeTrack mode={period.mode} onMode={onMode} />
      <PeriodShortcutsMenu activeId={activeShortcut} onSelect={onShortcut} />
      <PeriodValuePicker period={period} onChange={onChange} />
    </div>
  );
}

function siblingWidth(parent: HTMLElement, host: HTMLElement) {
  const styles = getComputedStyle(parent);
  const gap = Number.parseFloat(styles.columnGap || styles.gap || "0") || 0;
  let width = 0;
  let count = 0;
  for (const child of Array.from(parent.children)) {
    if (child === host) continue;
    width += (child as HTMLElement).offsetWidth;
    count += 1;
  }
  return { width, gap, count };
}

/**
 * Period mode, quick pick, and value picker.
 * When the expanded controls would wrap onto a second toolbar row, they collapse into a menu.
 */
export function PeriodToolbar({
  period,
  activeShortcut,
  onMode,
  onShortcut,
  onChange,
  className,
}: {
  period: Period;
  activeShortcut: PeriodShortcutId | null;
  onMode: (mode: PeriodMode) => void;
  onShortcut: (id: PeriodShortcutId) => void | Promise<void>;
  onChange: (next: Period) => void;
  className?: string;
}) {
  const { dateFormat } = useTheme();
  const hostRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const label = periodLabel(period, dateFormat);

  const controls = (
    <PeriodToolbarControls
      period={period}
      activeShortcut={activeShortcut}
      onMode={onMode}
      onShortcut={onShortcut}
      onChange={onChange}
    />
  );

  useLayoutEffect(() => {
    const host = hostRef.current;
    const measure = measureRef.current;
    const parent = host?.parentElement;
    if (!host || !measure || !parent) return;

    const update = () => {
      const expandedWidth = measure.scrollWidth;
      if (expandedWidth <= 0) return;
      const parentWidth = parent.clientWidth;
      const siblings = siblingWidth(parent, host);
      const needed = expandedWidth + siblings.width + siblings.gap * siblings.count;
      setCompact(needed > parentWidth + 1);
    };

    const ro = new ResizeObserver(update);
    ro.observe(parent);
    ro.observe(measure);
    for (const child of Array.from(parent.children)) {
      if (child !== host) ro.observe(child);
    }
    update();
    return () => ro.disconnect();
  }, [period, activeShortcut, label]);

  useEffect(() => {
    if (!compact) setMenuOpen(false);
  }, [compact]);

  let body: ReactNode;
  if (compact) {
    body = (
      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className={periodShortcutTriggerClass(false)}
            aria-label="Choose period"
          >
            <CalendarDays className="size-3.5 text-muted-foreground" />
            <span className="max-w-[12rem] truncate text-left tabular-nums text-foreground">
              {label}
            </span>
            <ChevronDown className="size-3.5 text-muted-foreground" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-auto min-w-[16rem] p-2">
          <div className="flex flex-col items-stretch gap-2">
            <PeriodModeTrack mode={period.mode} onMode={onMode} />
            <div className="flex flex-col gap-0.5">
              {PERIOD_SHORTCUTS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    void onShortcut(s.id);
                  }}
                  className={cn(periodShortcutClass(activeShortcut === s.id), "w-full justify-start")}
                >
                  {s.label}
                </button>
              ))}
            </div>
            <PeriodValuePicker period={period} onChange={onChange} />
          </div>
        </PopoverContent>
      </Popover>
    );
  } else {
    body = controls;
  }

  return (
    <div ref={hostRef} className={cn("relative flex min-w-0 items-center", className)}>
      <div
        ref={measureRef}
        className="pointer-events-none invisible fixed top-0 left-[-10000px] w-max"
        aria-hidden
        inert
      >
        {controls}
      </div>
      {body}
    </div>
  );
}

/** Convenience wrapper for Finn Period state. */
export function PeriodValuePicker({
  period,
  onChange,
}: {
  period: Period;
  onChange: (next: Period) => void;
}) {
  if (period.mode === "month") {
    return (
      <MonthPeriodPicker
        value={period.month}
        onChange={(month) => onChange({ mode: "month", month })}
      />
    );
  }
  if (period.mode === "year") {
    return (
      <YearPeriodPicker
        value={period.year}
        onChange={(year) => onChange({ mode: "year", year })}
      />
    );
  }
  return (
    <DateRangePeriodPicker
      from={period.from}
      to={period.to}
      onChange={({ from, to }) => onChange({ mode: "range", from, to })}
    />
  );
}

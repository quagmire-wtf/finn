"use client";

import { useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";

const GOOD = "var(--good)";
const BAD = "var(--bad)";
const AMBER = "var(--neon-amber, #f59e0b)";
const GOOD_FILL = "color-mix(in srgb, var(--good) 22%, transparent)";
const AMBER_FILL = "color-mix(in srgb, var(--neon-amber, #f59e0b) 18%, transparent)";

function neonClassForStroke(stroke: string) {
  const s = stroke.toLowerCase();
  if (s.includes("bad") || s.includes("f43f") || s.includes("ef4444") || s.includes("ff4d")) {
    return "finn-neon-bad";
  }
  if (s.includes("amber") || s.includes("f59e") || s.includes("eab308") || s.includes("ffbf")) {
    return "finn-neon-amber";
  }
  return "finn-neon-good";
}

export function SparkArea({
  values,
  className,
  stroke = GOOD,
  fill = GOOD_FILL,
}: {
  values: number[];
  className?: string;
  stroke?: string;
  fill?: string;
}) {
  if (!values.length) {
    return <div className={cn("h-24 w-full rounded-lg bg-muted/60", className)} />;
  }
  const min = Math.min(...values, 0);
  const max = Math.max(...values, 1);
  const span = max - min || 1;
  const w = 320;
  const h = 96;
  const pts = values.map((v, i) => {
    const x = values.length === 1 ? w / 2 : (i / (values.length - 1)) * w;
    const y = h - ((v - min) / span) * (h - 8) - 4;
    return [x, y] as const;
  });
  const line = pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const area = `${line} L${w},${h} L0,${h} Z`;

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className={cn("h-24 w-full", className)} preserveAspectRatio="none">
      <path d={area} fill={fill} />
      <path
        d={line}
        fill="none"
        stroke={stroke}
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={neonClassForStroke(stroke)}
      />
    </svg>
  );
}

/** Spend as a % of budget (100 when no budget). */
export function spendPercent(spent: number, budgeted: number) {
  if (!(budgeted > 0)) return spent > 0 ? 100 : 0;
  return (spent / budgeted) * 100;
}

export function SpendTrack({
  spent,
  budgeted,
  className,
  size = "md",
  /** When set, solid fill in this color (budget tick still marks the limit). */
  color,
  /**
   * Shared percentage axis max (e.g. pin all 100% ticks). When omitted, each
   * bar scales to max(100%, its own spend%).
   */
  axisMaxPct: axisMaxPctProp,
}: {
  spent: number;
  budgeted: number;
  className?: string;
  /** sm = category list bars; md = dashboard. */
  size?: "sm" | "md";
  color?: string | null;
  axisMaxPct?: number | null;
}) {
  const over = budgeted > 0 && spent > budgeted;
  // Percentage axis: 100% = budget. Overshot bars extend past the tick to the right.
  const ownMax = Math.max(100, spendPercent(spent, budgeted), 1);
  const axisMaxPct =
    axisMaxPctProp != null && axisMaxPctProp > 0
      ? Math.max(100, axisMaxPctProp, 1)
      : ownMax;
  const fillPct = Math.min(100, (spendPercent(spent, budgeted) / axisMaxPct) * 100);
  const budgetPct = budgeted > 0 ? Math.min(100, (100 / axisMaxPct) * 100) : null;
  const accent = String(color || "").trim();
  const trackColor = accent || (over ? BAD : GOOD);
  const tickH = size === "sm" ? 10 : 14;

  const fillBackground = accent
    ? accent
    : over
      ? budgetPct != null && budgetPct > 0 && budgetPct < 100
        ? `linear-gradient(90deg, ${GOOD} 0%, ${AMBER} ${Math.max(8, budgetPct * 0.85)}%, ${BAD} ${budgetPct}%, ${BAD} 100%)`
        : `linear-gradient(90deg, ${GOOD} 0%, ${AMBER} 55%, ${BAD} 100%)`
      : `linear-gradient(90deg, ${GOOD} 0%, color-mix(in srgb, ${GOOD} 70%, ${AMBER}) 70%, ${AMBER} 100%)`;

  return (
    <div className={cn("relative w-full", size === "sm" ? "h-2" : "h-3", className)}>
      {/* Unfilled track: same-color outline, empty interior */}
      <div
        className="absolute inset-0 rounded-full bg-transparent"
        style={{
          boxShadow: `inset 0 0 0 1.5px color-mix(in srgb, ${trackColor} 55%, transparent)`,
        }}
      />
      <div
        className={cn(
          "absolute inset-y-0 left-0 rounded-full transition-all",
          !accent && (over ? "finn-neon-track-over" : "finn-neon-track"),
        )}
        style={{
          width: `${fillPct}%`,
          background: fillBackground,
        }}
      />
      {budgetPct != null ? (
        <div
          aria-hidden
          className="pointer-events-none absolute top-1/2 z-[1] w-[2px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground/75"
          style={{ left: `${budgetPct}%`, height: tickH }}
          title="Budget"
        />
      ) : null}
    </div>
  );
}

/** Empty budget track with a soft outline (no spend fill). */
export function EmptySpendTrack({
  className,
  size = "sm",
  color,
}: {
  className?: string;
  size?: "sm" | "md";
  color?: string | null;
}) {
  const accent = String(color || "").trim() || GOOD;
  return (
    <div className={cn("relative w-full", size === "sm" ? "h-2" : "h-3", className)}>
      <div
        className="absolute inset-0 rounded-full bg-transparent"
        style={{
          boxShadow: `inset 0 0 0 1.5px color-mix(in srgb, ${accent} 40%, transparent)`,
        }}
      />
    </div>
  );
}

/** Compact Copilot-style budget ring (spent within budget). */
export function BudgetRing({
  spent,
  budgeted,
  size = 72,
  className,
}: {
  spent: number;
  budgeted: number;
  size?: number;
  className?: string;
}) {
  const stroke = 7;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = budgeted > 0 ? Math.min(1, spent / budgeted) : 0;
  const over = budgeted > 0 && spent > budgeted;
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className={cn("shrink-0 -rotate-90", className)}
      aria-hidden
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={over ? BAD : GOOD}
        strokeWidth={stroke}
        strokeOpacity={0.28}
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={over ? BAD : GOOD}
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={`${c * pct} ${c * (1 - pct)}`}
        className={over ? "finn-neon-bad" : "finn-neon-good"}
      />
    </svg>
  );
}

const BAR_COLOR = "var(--good)";
const BAR_OVER = "var(--bad)";

/** Monthly spend bars with optional budget guide line. Horizontally scrollable. */
export function MonthBars({
  months,
  budget,
  selectedKeys,
  onSelect,
  className,
}: {
  months: { key: string; label: string; spent: number }[];
  budget?: number;
  /** Highlighted month keys (single month or inclusive range). */
  selectedKeys?: string[];
  onSelect?: (key: string, event: MouseEvent) => void;
  className?: string;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const scrolledForKeyRef = useRef<string | null>(null);
  const selectedKey = selectedKeys?.length
    ? selectedKeys[selectedKeys.length - 1]
    : undefined;

  // Keep the active period visible horizontally when history is long.
  // Only adjust this scroller's scrollLeft; never scrollIntoView, which would
  // also yank vertical ancestor panels (e.g. category detail) back to the top.
  useLayoutEffect(() => {
    if (!selectedKey || !months.length) return;
    if (scrolledForKeyRef.current === selectedKey) return;
    const container = scrollerRef.current;
    if (!container) return;
    const el = container.querySelector<HTMLElement>(`[data-month-key="${selectedKey}"]`);
    if (!el) return;
    scrolledForKeyRef.current = selectedKey;
    const elLeft = el.offsetLeft;
    const elWidth = el.offsetWidth;
    const nextLeft = elLeft - (container.clientWidth - elWidth) / 2;
    container.scrollTo({ left: Math.max(0, nextLeft), behavior: "smooth" });
  }, [selectedKey, months]);

  if (!months.length) {
    return <div className={cn("h-36 w-full rounded-lg bg-muted/50", className)} />;
  }
  const max = Math.max(...months.map((m) => m.spent), budget || 0, 1);
  const selected = new Set(selectedKeys || []);
  const hasSelection = selected.size > 0;
  const clickable = typeof onSelect === "function";
  return (
    <div
      ref={scrollerRef}
      className={cn("overflow-x-auto [scrollbar-gutter:stable]", className)}
    >
      <div className="flex h-44 min-w-full items-end gap-1.5 px-0.5">
        {months.map((m) => {
          const h = Math.max(2, (m.spent / max) * 100);
          const over = budget != null && budget > 0 && m.spent > budget;
          const isSelected = selected.has(m.key);
          const tip = `${m.label}: ${money(m.spent)}`;
          return (
            <button
              key={m.key}
              type="button"
              data-month-key={m.key}
              disabled={!clickable}
              onClick={(e) => onSelect?.(m.key, e)}
              title={tip}
              aria-label={tip}
              className={cn(
                "group flex w-10 shrink-0 flex-col items-center gap-1 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring",
                clickable && "cursor-pointer",
                !clickable && "cursor-default",
              )}
            >
              <div className="relative flex h-32 w-full items-end justify-center">
                {budget != null && budget > 0 ? (
                  <div
                    className="pointer-events-none absolute inset-x-0 border-t border-dashed border-muted-foreground/40"
                    style={{ bottom: `${(budget / max) * 100}%` }}
                  />
                ) : null}
                <span
                  className={cn(
                    "pointer-events-none absolute left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded bg-card/95 px-1.5 py-1 text-[0.6875rem] font-medium leading-none opacity-0 shadow-sm ring-1 ring-border/60 transition-opacity",
                    "group-hover:opacity-100 group-focus-visible:opacity-100",
                    over ? "text-bad" : "text-foreground",
                  )}
                  style={{ bottom: `calc(${Math.min(h, 78)}% + 0.25rem)` }}
                >
                  <span className="flex flex-col items-center gap-0.5">
                    <span className="text-[0.625rem] font-medium leading-none text-muted-foreground">
                      {m.label}
                    </span>
                    <span className="tabular-nums leading-none">{money(m.spent)}</span>
                  </span>
                </span>
                <div
                  className={cn(
                    "w-[70%] max-w-[28px] rounded-t-md transition-all",
                    isSelected && "ring-2 ring-foreground/40 ring-offset-1 ring-offset-background",
                    clickable && "hover:brightness-95",
                    over ? "finn-neon-bar-over" : "finn-neon-bar",
                  )}
                  style={{
                    height: `${h}%`,
                    background: over ? BAR_OVER : BAR_COLOR,
                    opacity: hasSelection && !isSelected ? 0.35 : 1,
                  }}
                />
              </div>
              <span
                className={cn(
                  "truncate text-[0.5625rem]",
                  isSelected ? "font-semibold text-foreground" : "text-muted-foreground",
                )}
              >
                {m.label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Day ticks + numbers aligned under each calendar day column. */
function MonthDayAxis({ days }: { days: { day: number }[] }) {
  const today = new Date().getDate();
  return (
    <div className="mt-1 flex w-full select-none" aria-hidden>
      {days.map((d) => (
        <div key={d.day} className="flex min-w-0 flex-1 flex-col items-center">
          <span className="block h-1.5 w-px bg-border" />
          <span
            className={cn(
              "mono mt-0.5 text-[0.5rem] leading-none tabular-nums",
              d.day === today ? "font-medium text-foreground" : "text-muted-foreground",
            )}
          >
            {d.day}
          </span>
        </div>
      ))}
    </div>
  );
}

/** Daily spend bars for the current calendar month (1…N). */
export function MonthSpendBars({
  days,
  className,
  stroke = GOOD,
  barHref,
}: {
  days: { day: number; date?: string; spent: number }[];
  className?: string;
  stroke?: string;
  /** Build a Transactions URL for a day; omit / return null to keep it non-clickable. */
  barHref?: (day: { day: number; date?: string; spent: number }) => string | null;
}) {
  if (!days.length) {
    return <div className={cn("h-28 w-full rounded-lg bg-muted/50", className)} />;
  }
  const max = Math.max(...days.map((d) => d.spent), 1);
  const today = new Date().getDate();
  return (
    <div className={cn("w-full", className)}>
      <div className="flex h-28 w-full items-end gap-px">
        {days.map((d) => {
          const h = d.spent > 0 ? Math.max(3, (d.spent / max) * 100) : 2;
          const href = barHref?.(d) || null;
          const tip = `Day ${d.day}: ${money(d.spent)}`;
          const bar = (
            <div
              className={cn(
                "absolute bottom-0 left-1/2 w-[70%] max-w-[12px] -translate-x-1/2 rounded-t-sm transition-all",
                neonClassForStroke(stroke),
                d.day === today && "ring-1 ring-foreground/30 ring-offset-1 ring-offset-background",
              )}
              style={{
                height: `${h}%`,
                background: stroke,
                opacity: d.spent > 0 ? 1 : 0.12,
              }}
            />
          );
          const colClass = cn(
            "relative h-full min-w-0 flex-1 rounded-sm outline-none",
            href &&
              "cursor-pointer transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring",
          );
          if (href) {
            return (
              <a key={d.day} href={href} className={colClass} title={tip} aria-label={tip}>
                {bar}
              </a>
            );
          }
          return (
            <div key={d.day} className={colClass} title={tip}>
              {bar}
            </div>
          );
        })}
      </div>
      <MonthDayAxis days={days} />
    </div>
  );
}

/** Daily spend as a filled area across the full month. */
export function MonthSpendArea({
  days,
  className,
  stroke = GOOD,
  fill = GOOD_FILL,
}: {
  days: { day: number; spent: number }[];
  className?: string;
  stroke?: string;
  fill?: string;
}) {
  if (!days.length) {
    return <div className={cn("h-28 w-full rounded-lg bg-muted/50", className)} />;
  }
  const values = days.map((d) => d.spent);
  const max = Math.max(...values, 1);
  const w = 320;
  const h = 112;
  const pts = values.map((v, i) => {
    const x = values.length === 1 ? w / 2 : (i / (values.length - 1)) * w;
    const y = h - (v / max) * (h - 8) - 4;
    return [x, y] as const;
  });
  const line = pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const area = `${line} L${w},${h} L0,${h} Z`;

  return (
    <div className={cn("w-full", className)}>
      <svg viewBox={`0 0 ${w} ${h}`} className="h-28 w-full" preserveAspectRatio="none">
        <path d={area} fill={fill} />
        <path
          d={line}
          fill="none"
          stroke={stroke}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={neonClassForStroke(stroke)}
        />
      </svg>
      <MonthDayAxis days={days} />
    </div>
  );
}

/** Net worth area from dated snapshot points. */
export function NetWorthArea({
  series,
  className,
  stroke = GOOD,
  fill = GOOD_FILL,
}: {
  series: { day: string; total: number }[];
  className?: string;
  stroke?: string;
  fill?: string;
}) {
  if (series.length < 2) {
    return (
      <div
        className={cn(
          "flex h-28 w-full items-center justify-center rounded-lg bg-muted/40 px-4 text-center text-xs text-muted-foreground",
          className,
        )}
      >
        No history yet
      </div>
    );
  }
  const values = series.map((s) => s.total);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const w = 320;
  const h = 112;
  const pts = values.map((v, i) => {
    const x = (i / (values.length - 1)) * w;
    const y = h - ((v - min) / span) * (h - 10) - 5;
    return [x, y] as const;
  });
  const line = pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const area = `${line} L${w},${h} L0,${h} Z`;
  const first = series[0].day.slice(5);
  const last = series[series.length - 1].day.slice(5);

  return (
    <div className={cn("w-full", className)}>
      <svg viewBox={`0 0 ${w} ${h}`} className="h-28 w-full" preserveAspectRatio="none">
        <path d={area} fill={fill} />
        <path
          d={line}
          fill="none"
          stroke={stroke}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={neonClassForStroke(stroke)}
        />
      </svg>
      <div className="mt-1 flex justify-between text-[0.5625rem] text-muted-foreground">
        <span className="mono">{first}</span>
        <span className="mono">{last}</span>
      </div>
    </div>
  );
}

const MONTH_AXIS_LETTERS = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"] as const;
const MONTH_SHORT = [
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
] as const;

function monthAxisLetter(key: string) {
  const month = Number(key.slice(5, 7));
  if (!Number.isInteger(month) || month < 1 || month > 12) return key;
  return MONTH_AXIS_LETTERS[month - 1]!;
}

function softMonthRangeLabel(fromKey: string, toKey: string) {
  const fromMonth = Number(fromKey.slice(5, 7));
  const toMonth = Number(toKey.slice(5, 7));
  const fromYear = fromKey.slice(0, 4);
  const toYear = toKey.slice(0, 4);
  const fromName =
    Number.isInteger(fromMonth) && fromMonth >= 1 && fromMonth <= 12
      ? MONTH_SHORT[fromMonth - 1]!
      : fromKey;
  const toName =
    Number.isInteger(toMonth) && toMonth >= 1 && toMonth <= 12
      ? MONTH_SHORT[toMonth - 1]!
      : toKey;
  if (fromKey === toKey) return `${fromName} ${fromYear}`;
  if (fromYear === toYear) return `${fromName} – ${toName} ${fromYear}`;
  return `${fromName} ${fromYear} – ${toName} ${toYear}`;
}

/** Round up to a 1/2/5×10ⁿ scale so grid ticks stay readable. */
function niceCeiling(n: number) {
  if (!(n > 0) || !Number.isFinite(n)) return 1;
  const exp = Math.floor(Math.log10(n));
  const base = 10 ** exp;
  const frac = n / base;
  const nice = frac <= 1 ? 1 : frac <= 2 ? 2 : frac <= 5 ? 5 : 10;
  return nice * base;
}

function softAxisMoney(n: number) {
  if (n === 0) return "$0";
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  if (abs >= 1_000_000) {
    const v = abs / 1_000_000;
    return `${sign}$${v >= 10 ? Math.round(v) : Number(v.toFixed(1))}M`;
  }
  if (abs >= 1000) {
    const v = abs / 1000;
    return `${sign}$${v >= 10 ? Math.round(v) : Number(v.toFixed(1))}k`;
  }
  return `${sign}$${Math.round(abs)}`;
}

function NetFlowYAxis({
  ticks,
  scaleMax,
  side,
}: {
  ticks: number[];
  scaleMax: number;
  side: "left" | "right";
}) {
  const longest = ticks
    .map((value) => softAxisMoney(value))
    .reduce((best, label) => (label.length > best.length ? label : best), "$0");

  return (
    <div className="relative h-56 shrink-0 select-none overflow-visible" aria-hidden>
      {/* In-flow sizer: absolute ticks do not grow the column, so width follows the longest label. */}
      <span
        className={cn(
          "invisible block whitespace-nowrap px-1.5 text-[0.5625rem] tabular-nums leading-none",
          side === "left" ? "text-right" : "text-left",
        )}
      >
        {longest}
      </span>
      {ticks.map((value) => {
        const top = ((scaleMax - value) / (2 * scaleMax)) * 100;
        return (
          <span
            key={`${side}-${value}`}
            className={cn(
              "absolute whitespace-nowrap text-[0.5625rem] tabular-nums leading-none text-muted-foreground/45",
              side === "left" ? "right-1.5 text-right" : "left-1.5 text-left",
            )}
            style={{ top: `${top}%`, transform: "translateY(-50%)" }}
          >
            {softAxisMoney(value)}
          </span>
        );
      })}
    </div>
  );
}

/**
 * Diverging net cash-flow bars: positive above the axis (good), negative below (bad).
 * Columns flex to fill the available width, and grow to the label width when needed.
 * Horizontal scroll starts only after those columns no longer fit. Starts scrolled to the latest period.
 * Hover labels get a gutter above and below the plot, plus side padding, so the chart grows to fit them.
 * Month axis uses single letters; soft range sits top-right.
 * Soft Y grid with labels on both sides. Value labels show on hover only.
 */
export function NetFlowBars({
  bars,
  grain,
  className,
  barHref,
  heading,
}: {
  bars: { key: string; label: string; net: number }[];
  grain: "day" | "month";
  className?: string;
  /** Optional left caption; month grain also shows a soft range on the right. */
  heading?: string;
  /** Build a Transactions URL for a bar; omit / return null to keep it non-clickable. */
  barHref?: (bar: { key: string; label: string; net: number }) => string | null;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const labelProbeRef = useRef<HTMLSpanElement>(null);
  const hoverProbeRef = useRef<HTMLSpanElement>(null);
  const barsKey = bars.map((b) => b.key).join("|");
  const dayGrain = grain === "day";
  const axisText = dayGrain ? "text-[0.5625rem]" : "text-[0.625rem]";
  const axisLabels = bars.map((b) =>
    dayGrain ? b.key.slice(-2).replace(/^0/, "") || b.label : monthAxisLetter(b.key),
  );
  const longestAxisLabel = axisLabels.reduce(
    (best, label) => (label.length >= best.length ? label : best),
    "",
  );
  const longestHoverLabel = bars.reduce(
    (best, bar) => (bar.label.length >= best.length ? bar.label : best),
    "",
  );
  const longestHoverMoney = bars.reduce((best, bar) => {
    const text = money(Math.round(Number(bar.net) * 100) / 100);
    return text.length >= best.length ? text : best;
  }, "");
  const [labelColPx, setLabelColPx] = useState(0);
  const [hoverBox, setHoverBox] = useState({ w: 0, h: 0 });

  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollLeft = el.scrollWidth;
  }, [barsKey, grain, hoverBox.w, labelColPx]);

  useLayoutEffect(() => {
    const probe = labelProbeRef.current;
    if (!probe) return;
    const width = Math.ceil(probe.getBoundingClientRect().width);
    setLabelColPx(width > 0 ? width + 6 : 0);
  }, [barsKey, grain, longestAxisLabel]);

  useLayoutEffect(() => {
    const probe = hoverProbeRef.current;
    if (!probe) return;
    const rect = probe.getBoundingClientRect();
    setHoverBox({
      w: Math.ceil(rect.width),
      h: Math.ceil(rect.height),
    });
  }, [barsKey, grain, longestHoverLabel, longestHoverMoney]);

  if (!bars.length) {
    return (
      <div
        className={cn(
          "flex h-64 w-full items-center justify-center rounded-lg bg-muted/40 text-sm text-muted-foreground",
          className,
        )}
      >
        No cash flow in this period
      </div>
    );
  }

  const maxAbs = Math.max(...bars.map((b) => Math.abs(Number(b.net) || 0)), 1);
  const scaleMax = niceCeiling(maxAbs);
  const ticks = [scaleMax, scaleMax / 2, 0, -scaleMax / 2, -scaleMax];
  const minColPx = Math.max(dayGrain ? 10 : 14, labelColPx);
  const hoverGutterPx = hoverBox.h > 0 ? hoverBox.h + 6 : 0;
  const sidePadPx = hoverBox.w > 0 ? Math.ceil(hoverBox.w / 2) + 4 : 2;
  const trackMinWidth = `max(100%, ${bars.length * minColPx + sidePadPx * 2}px)`;
  const rangeLabel =
    !dayGrain && bars.length
      ? softMonthRangeLabel(bars[0]!.key, bars[bars.length - 1]!.key)
      : null;

  return (
    <div className={cn("space-y-2", className)}>
      {heading || rangeLabel ? (
        <div className="flex items-baseline justify-between gap-3">
          {heading ? <p className="text-xs text-muted-foreground">{heading}</p> : <span />}
          {rangeLabel ? (
            <p className="shrink-0 text-[0.6875rem] tabular-nums text-muted-foreground/50">
              {rangeLabel}
            </p>
          ) : null}
        </div>
      ) : null}
      <div className="relative flex w-full items-start gap-0.5">
        <span
          ref={labelProbeRef}
          className={cn(
            "pointer-events-none invisible absolute whitespace-nowrap leading-tight",
            axisText,
          )}
          aria-hidden
        >
          {longestAxisLabel}
        </span>
        <span
          ref={hoverProbeRef}
          className="pointer-events-none invisible absolute whitespace-nowrap rounded px-1.5 py-1 text-[0.6875rem] font-medium leading-none"
          aria-hidden
        >
          <span className="flex flex-col items-center gap-0.5">
            <span className="text-[0.625rem] font-medium leading-none">{longestHoverLabel}</span>
            <span className="tabular-nums leading-none">{longestHoverMoney}</span>
          </span>
        </span>
        <div className="flex shrink-0 flex-col" style={{ paddingTop: hoverGutterPx }}>
          <NetFlowYAxis ticks={ticks} scaleMax={scaleMax} side="left" />
        </div>
        <div ref={scrollerRef} className="min-w-0 flex-1 overflow-x-auto [scrollbar-gutter:stable]">
          <div className="relative w-full" style={{ minWidth: trackMinWidth }}>
            <div
              className="pointer-events-none absolute z-0 h-56"
              style={{ top: hoverGutterPx, left: sidePadPx, right: sidePadPx }}
              aria-hidden
            >
              {ticks.map((value) => {
                const top = ((scaleMax - value) / (2 * scaleMax)) * 100;
                const zero = value === 0;
                return (
                  <div
                    key={`grid-${value}`}
                    className={cn(
                      "absolute inset-x-0 border-t",
                      zero ? "border-border/80" : "border-border/35",
                    )}
                    style={{ top: `${top}%` }}
                  />
                );
              })}
            </div>
            <div
              className="relative z-[1] flex w-full items-stretch gap-px"
              style={{ paddingLeft: sidePadPx, paddingRight: sidePadPx }}
            >
              {bars.map((b, index) => {
                const net = Math.round(Number(b.net) * 100) / 100;
                const pct = Math.min(100, (Math.abs(net) / scaleMax) * 100);
                const positive = net > 0;
                const negative = net < 0;
                const href = barHref?.(b) || null;
                const tip = `${b.label}: ${money(net)}`;
                const barHeight = `${Math.max(pct > 0 ? 6 : 0, pct)}%`;
                const axisLabel = axisLabels[index] ?? b.label;
                const hoverLabel = (
                  <span className="flex flex-col items-center gap-0.5">
                    <span className="text-[0.625rem] font-medium leading-none text-muted-foreground">
                      {b.label}
                    </span>
                    <span className="tabular-nums leading-none">{money(net)}</span>
                  </span>
                );
                const valueClass = cn(
                  "pointer-events-none absolute left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded bg-card/95 px-1.5 py-1 text-[0.6875rem] font-medium leading-none opacity-0 shadow-sm ring-1 ring-border/60 transition-opacity",
                  "group-hover:opacity-100 group-focus-visible:opacity-100",
                  positive && "text-good",
                  negative && "text-bad",
                );
                const colClass = cn(
                  "group relative z-0 flex min-w-0 flex-1 flex-col items-center rounded-md outline-none hover:z-20 focus-visible:z-20",
                  href &&
                    "cursor-pointer transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring",
                );
                const colStyle = {
                  minWidth: minColPx,
                  paddingTop: hoverGutterPx,
                  paddingBottom: hoverGutterPx,
                };
                const body = (
                  <>
                    <div className="relative flex h-56 w-full flex-col">
                      <div className="relative flex min-h-0 flex-1 flex-col items-center justify-end">
                        {positive ? (
                          <>
                            <span
                              className={valueClass}
                              style={{ bottom: `calc(${barHeight} + 0.25rem)` }}
                            >
                              {hoverLabel}
                            </span>
                            <div
                              className="w-[70%] rounded-t-sm finn-neon-bar"
                              style={{ height: barHeight, background: GOOD }}
                            />
                          </>
                        ) : null}
                      </div>
                      <div className="relative flex min-h-0 flex-1 flex-col items-center justify-start">
                        {negative ? (
                          <>
                            <div
                              className="w-[70%] rounded-b-sm finn-neon-bar-over"
                              style={{ height: barHeight, background: BAD }}
                            />
                            <span
                              className={valueClass}
                              style={{ top: `calc(${barHeight} + 0.25rem)` }}
                            >
                              {hoverLabel}
                            </span>
                          </>
                        ) : null}
                      </div>
                    </div>
                    <span
                      className={cn(
                        "mt-1 whitespace-nowrap text-center leading-tight text-muted-foreground",
                        axisText,
                      )}
                    >
                      {axisLabel}
                    </span>
                  </>
                );

                if (href) {
                  return (
                    <a
                      key={b.key}
                      href={href}
                      className={colClass}
                      style={colStyle}
                      title={tip}
                      aria-label={tip}
                    >
                      {body}
                    </a>
                  );
                }

                return (
                  <div key={b.key} className={colClass} style={colStyle} title={tip}>
                    {body}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 flex-col" style={{ paddingTop: hoverGutterPx }}>
          <NetFlowYAxis ticks={ticks} scaleMax={scaleMax} side="right" />
        </div>
      </div>
    </div>
  );
}

export { GOOD, BAD, AMBER, GOOD_FILL, AMBER_FILL };

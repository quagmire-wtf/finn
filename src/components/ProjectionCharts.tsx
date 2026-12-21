"use client";

import { useState } from "react";
import { BAD, GOOD, GOOD_FILL } from "@/components/charts";
import { formatPeriodMonth, type DateFormat } from "@/lib/date-format";
import { money } from "@/lib/format";
import type { BalancePoint, TimelineMonthPoint } from "@/lib/projections-model";
import { cn } from "@/lib/utils";

const MONTH_LETTERS = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"] as const;
const BAD_FILL = "color-mix(in srgb, var(--bad) 18%, transparent)";
const PROJ_POS = "var(--neon-cyan, #06b6d4)";
const PROJ_NEG = "var(--neon-magenta, #c026d3)";

function niceCeiling(n: number) {
  if (!(n > 0) || !Number.isFinite(n)) return 1;
  const exp = Math.floor(Math.log10(n));
  const base = 10 ** exp;
  const frac = n / base;
  const nice = frac <= 1 ? 1 : frac <= 2 ? 2 : frac <= 5 ? 5 : 10;
  return nice * base;
}

function softAxisMoney(n: number) {
  if (Math.abs(n) < 0.5) return "$0";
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

function monthLetter(key: string) {
  const m = Number(key.slice(5, 7));
  if (!Number.isInteger(m) || m < 1 || m > 12) return key;
  return MONTH_LETTERS[m - 1]!;
}

function shortYearTag(key: string) {
  return `'${key.slice(2, 4)}`;
}

function signedMoney(n: number) {
  const rounded = Math.round(n * 100) / 100;
  if (rounded > 0) return `+${money(rounded)}`;
  return money(rounded);
}

/**
 * 24-month cash flow chart: trailing 12 actual months + divider + 12 projected months starting now.
 * Supports diverging Net Flow bars or paired Income / Expense bars with live breakdown readout.
 */
export function CashFlowTimelineChart({
  timeline,
  view,
  dateFormat,
  className,
}: {
  timeline: TimelineMonthPoint[];
  view: "net" | "in_out";
  dateFormat: DateFormat;
  className?: string;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (!timeline.length) {
    return (
      <div
        className={cn(
          "flex h-64 w-full items-center justify-center rounded-lg bg-muted/40 text-sm text-muted-foreground",
          className,
        )}
      >
        No cash flow data yet
      </div>
    );
  }

  const firstProjectedIdx = timeline.findIndex((p) => p.kind === "projected");
  const hovered = hoverIdx != null ? timeline[hoverIdx] ?? null : null;

  const isNet = view === "net";
  const maxAbsNet = Math.max(...timeline.map((p) => Math.abs(p.net)), 1);
  const maxInOut = Math.max(
    ...timeline.map((p) => Math.max(p.income, p.expenses)),
    1,
  );
  const scaleMax = niceCeiling(isNet ? maxAbsNet : maxInOut);
  const ticks = isNet
    ? [scaleMax, scaleMax / 2, 0, -scaleMax / 2, -scaleMax]
    : [scaleMax, scaleMax * 0.75, scaleMax * 0.5, scaleMax * 0.25, 0];

  const tickTopPct = (value: number) =>
    isNet
      ? ((scaleMax - value) / (2 * scaleMax)) * 100
      : ((scaleMax - value) / scaleMax) * 100;

  return (
    <div className={cn("space-y-3", className)}>
      {/* Live breakdown bar: shows hovered month details without ever clipping. */}
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/35 px-3 py-1.5 text-xs">
        {hovered ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-foreground">
                {formatPeriodMonth(hovered.month, dateFormat)}
              </span>
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 text-[0.625rem] font-medium",
                  hovered.kind === "projected"
                    ? "bg-cyan-500/15 text-cyan-700 dark:text-cyan-300"
                    : "bg-muted text-muted-foreground",
                )}
              >
                {hovered.kind === "projected" ? "Projected" : "Actual"}
              </span>
              {hovered.oneOffLabels.length > 0 ? (
                <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[0.625rem] font-medium text-amber-700 dark:text-amber-300">
                  One-off: {hovered.oneOffLabels.join(", ")}
                </span>
              ) : null}
            </div>
            <div className="mono flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
              <span
                className={
                  hovered.kind === "projected"
                    ? "text-cyan-700 dark:text-cyan-300"
                    : "text-good"
                }
              >
                In {money(hovered.income)}
              </span>
              <span
                className={
                  hovered.kind === "projected"
                    ? "text-fuchsia-700 dark:text-fuchsia-300"
                    : "text-bad"
                }
              >
                Out {money(hovered.expenses)}
              </span>
              <span
                className={cn(
                  "font-semibold",
                  hovered.kind === "projected"
                    ? hovered.net >= 0
                      ? "text-cyan-700 dark:text-cyan-300"
                      : "text-fuchsia-700 dark:text-fuchsia-300"
                    : hovered.net >= 0
                      ? "text-good"
                      : "text-bad",
                )}
              >
                Net {signedMoney(hovered.net)}
              </span>
              <span className="hidden text-muted-foreground sm:inline">
                Rec {money(hovered.recurringExpenses)} · Var {money(hovered.variableExpenses)}
              </span>
            </div>
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block size-2.5 rounded-sm" style={{ background: GOOD }} />
                {isNet ? "Actual (+)" : "Actual In"}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block size-2.5 rounded-sm" style={{ background: BAD }} />
                {isNet ? "Actual (-)" : "Actual Out"}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="inline-block size-2.5 rounded-sm"
                  style={{ background: PROJ_POS }}
                />
                {isNet ? "Projected (+)" : "Projected In"}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="inline-block size-2.5 rounded-sm"
                  style={{ background: PROJ_NEG }}
                />
                {isNet ? "Projected (-)" : "Projected Out"}
              </span>
            </div>
            <span className="text-muted-foreground/80">
              Hover any month for recurring vs. variable breakdown
            </span>
          </>
        )}
      </div>

      {/* Section header labels aligned over actual vs. projected halves */}
      <div className="flex items-center gap-1 px-10 text-[0.6875rem] font-medium text-muted-foreground">
        <span className="flex-1 text-left">Trailing 12 months (actual)</span>
        <span className="flex-1 text-right text-cyan-700 dark:text-cyan-300">
          12 months from now (projected)
        </span>
      </div>

      <div className="flex w-full items-start gap-1">
        {/* Left Y-axis */}
        <div className="relative h-56 w-10 shrink-0 select-none pr-1" aria-hidden>
          {ticks.map((value) => (
            <span
              key={`l-${value}`}
              className="absolute right-1 text-right text-[0.5625rem] leading-none tabular-nums text-muted-foreground/60"
              style={{ top: `${tickTopPct(value)}%`, transform: "translateY(-50%)" }}
            >
              {softAxisMoney(value)}
            </span>
          ))}
        </div>

        {/* Scrollable bar area */}
        <div className="min-w-0 flex-1 overflow-x-auto [scrollbar-gutter:stable]">
          <div className="relative h-[16.5rem] w-full" style={{ minWidth: "560px" }}>
            {/* Soft horizontal gridlines */}
            <div className="pointer-events-none absolute inset-x-0 top-0 z-0 h-56" aria-hidden>
              {ticks.map((value) => (
                <div
                  key={`g-${value}`}
                  className={cn(
                    "absolute inset-x-0 border-t",
                    value === 0 ? "border-border/90" : "border-border/35",
                  )}
                  style={{ top: `${tickTopPct(value)}%` }}
                />
              ))}
              {/* Projected half subtle background tint + vertical divider */}
              {firstProjectedIdx > 0 ? (
                <>
                  <div
                    className="absolute inset-y-0 right-0 rounded-r-md bg-cyan-500/[0.035] dark:bg-cyan-400/[0.04]"
                    style={{
                      left: `${(firstProjectedIdx / timeline.length) * 100}%`,
                    }}
                  />
                  <div
                    className="absolute inset-y-0 border-l border-dashed border-cyan-600/45 dark:border-cyan-400/45"
                    style={{
                      left: `${(firstProjectedIdx / timeline.length) * 100}%`,
                    }}
                  />
                </>
              ) : null}
            </div>

            {/* Bars */}
            <div className="relative z-[1] flex h-[16.5rem] w-full items-stretch gap-0.5 px-0.5">
              {timeline.map((pt, idx) => {
                const projected = pt.kind === "projected";
                const active = hoverIdx === idx;
                const hasOneOff = pt.oneOffIncome > 0 || pt.oneOffExpenses > 0;
                const showYear =
                  idx === 0 ||
                  pt.month.slice(5, 7) === "01" ||
                  idx === firstProjectedIdx;

                return (
                  <button
                    key={pt.month}
                    type="button"
                    onMouseEnter={() => setHoverIdx(idx)}
                    onMouseLeave={() => setHoverIdx((cur) => (cur === idx ? null : cur))}
                    onFocus={() => setHoverIdx(idx)}
                    onBlur={() => setHoverIdx((cur) => (cur === idx ? null : cur))}
                    className={cn(
                      "group relative flex min-w-0 flex-1 flex-col items-center rounded-md outline-none transition-colors",
                      active && "bg-muted/45",
                    )}
                    aria-label={`${formatPeriodMonth(pt.month, dateFormat)} (${pt.kind}): In ${money(pt.income)}, Out ${money(pt.expenses)}, Net ${signedMoney(pt.net)}`}
                  >
                    {isNet ? (
                      <div className="relative flex h-56 w-full flex-col">
                        <div className="relative flex min-h-0 flex-1 flex-col items-center justify-end">
                          {pt.net > 0 ? (
                            <div
                              className={cn(
                                "w-[68%] max-w-[20px] rounded-t-sm transition-all",
                                projected ? "finn-neon-bar-cyan" : "finn-neon-bar",
                              )}
                              style={{
                                height: `${Math.max(4, Math.min(100, (pt.net / scaleMax) * 100))}%`,
                                background: projected ? PROJ_POS : GOOD,
                              }}
                            />
                          ) : null}
                        </div>
                        <div className="relative flex min-h-0 flex-1 flex-col items-center justify-start">
                          {pt.net < 0 ? (
                            <div
                              className={cn(
                                "w-[68%] max-w-[20px] rounded-b-sm transition-all",
                                projected ? "finn-neon-bar-magenta" : "finn-neon-bar-over",
                              )}
                              style={{
                                height: `${Math.max(4, Math.min(100, (Math.abs(pt.net) / scaleMax) * 100))}%`,
                                background: projected ? PROJ_NEG : BAD,
                              }}
                            />
                          ) : null}
                        </div>
                        {hasOneOff ? (
                          <span
                            className="pointer-events-none absolute top-1 left-1/2 size-1.5 -translate-x-1/2 rounded-full bg-amber-500"
                            title={`Planned one-off: ${pt.oneOffLabels.join(", ")}`}
                          />
                        ) : null}
                      </div>
                    ) : (
                      <div className="relative flex h-56 w-full items-end justify-center gap-[2px] px-0.5">
                        <div
                          className={cn(
                            "w-[42%] max-w-[11px] rounded-t-sm transition-all",
                            projected ? "finn-neon-bar-cyan" : "finn-neon-bar",
                          )}
                          style={{
                            height:
                              pt.income > 0
                                ? `${Math.max(3, Math.min(100, (pt.income / scaleMax) * 100))}%`
                                : "0%",
                            background: projected ? PROJ_POS : GOOD,
                          }}
                        />
                        <div
                          className={cn(
                            "w-[42%] max-w-[11px] rounded-t-sm transition-all",
                            projected ? "finn-neon-bar-magenta" : "finn-neon-bar-over",
                          )}
                          style={{
                            height:
                              pt.expenses > 0
                                ? `${Math.max(3, Math.min(100, (pt.expenses / scaleMax) * 100))}%`
                                : "0%",
                            background: projected ? PROJ_NEG : BAD,
                          }}
                        />
                        {hasOneOff ? (
                          <span
                            className="pointer-events-none absolute top-1 left-1/2 size-1.5 -translate-x-1/2 rounded-full bg-amber-500"
                            title={`Planned one-off: ${pt.oneOffLabels.join(", ")}`}
                          />
                        ) : null}
                      </div>
                    )}

                    <span
                      className={cn(
                        "mt-1 text-[0.625rem] leading-none",
                        active
                          ? "font-semibold text-foreground"
                          : projected
                            ? "text-foreground/75"
                            : "text-muted-foreground",
                      )}
                    >
                      {monthLetter(pt.month)}
                    </span>
                    <span className="mt-0.5 h-3 text-[0.5rem] leading-none tabular-nums text-muted-foreground/65">
                      {showYear ? shortYearTag(pt.month) : ""}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right Y-axis */}
        <div className="relative h-56 w-10 shrink-0 select-none pl-1" aria-hidden>
          {ticks.map((value) => (
            <span
              key={`r-${value}`}
              className="absolute left-1 text-left text-[0.5625rem] leading-none tabular-nums text-muted-foreground/60"
              style={{ top: `${tickTopPct(value)}%`, transform: "translateY(-50%)" }}
            >
              {softAxisMoney(value)}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * 12-month projected Net Worth or Liquid Cash curve starting from today's balance.
 * Draws a dashed baseline ghost curve whenever What-If adjustments are active.
 */
export function BalanceTrajectoryChart({
  series,
  metric,
  showBaseline,
  dateFormat,
  className,
}: {
  series: BalancePoint[];
  metric: "netWorth" | "liquidCash";
  showBaseline: boolean;
  dateFormat: DateFormat;
  className?: string;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (series.length < 2) {
    return (
      <div
        className={cn(
          "flex h-52 w-full items-center justify-center rounded-lg bg-muted/40 text-sm text-muted-foreground",
          className,
        )}
      >
        No balance data to project
      </div>
    );
  }

  const values = series.map((p) => (metric === "netWorth" ? p.netWorth : p.liquidCash));
  const baseValues = series.map((p) =>
    metric === "netWorth" ? p.baselineNetWorth : p.baselineLiquidCash,
  );

  const allVals = showBaseline ? [...values, ...baseValues] : values;
  const rawMin = Math.min(...allVals);
  const rawMax = Math.max(...allVals);
  const pad = Math.max((rawMax - rawMin) * 0.12, Math.abs(rawMax) * 0.02, 50);
  const yMin = rawMin - pad;
  const yMax = rawMax + pad;
  const span = yMax - yMin || 1;

  const w = 640;
  const h = 180;
  const xFor = (i: number) => (i / (series.length - 1)) * w;
  const yFor = (v: number) => h - ((v - yMin) / span) * (h - 16) - 8;

  const pts = values.map((v, i) => [xFor(i), yFor(v)] as const);
  const line = pts
    .map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`)
    .join(" ");
  const area = `${line} L${w},${h} L0,${h} Z`;

  const basePts = baseValues.map((v, i) => [xFor(i), yFor(v)] as const);
  const baseLine = basePts
    .map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`)
    .join(" ");

  const startVal = values[0]!;
  const endVal = values[values.length - 1]!;
  const up = endVal >= startVal;
  const stroke = up ? GOOD : BAD;
  const fill = up ? GOOD_FILL : BAD_FILL;

  const activeIdx = hoverIdx != null ? hoverIdx : series.length - 1;
  const activePt = series[activeIdx]!;
  const activeVal = values[activeIdx]!;
  const activeBaseVal = baseValues[activeIdx]!;
  const deltaFromStart = activeVal - startVal;
  const deltaVsBase = activeVal - activeBaseVal;

  const yTicks = [yMax, (yMax + yMin) / 2, yMin];
  const zeroInView = yMin < 0 && yMax > 0;
  const zeroY = zeroInView ? yFor(0) : null;

  return (
    <div className={cn("space-y-3", className)}>
      {/* Interactive readout */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/35 px-3 py-1.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-foreground">
            {activePt.isStart ? "Today" : formatPeriodMonth(activePt.month, dateFormat)}
          </span>
          <span className="mono font-semibold tabular-nums text-foreground">
            {money(activeVal)}
          </span>
          {!activePt.isStart ? (
            <span
              className={cn(
                "mono tabular-nums",
                deltaFromStart >= 0 ? "text-good" : "text-bad",
              )}
            >
              ({signedMoney(deltaFromStart)} from today)
            </span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {showBaseline && !activePt.isStart ? (
            <span className="mono tabular-nums text-muted-foreground">
              Baseline {money(activeBaseVal)}{" "}
              <span
                className={cn(
                  "font-medium",
                  deltaVsBase >= 0 ? "text-good" : "text-bad",
                )}
              >
                ({signedMoney(deltaVsBase)})
              </span>
            </span>
          ) : (
            <span className="text-muted-foreground/80">
              {showBaseline ? "Dashed line shows unmodified baseline" : "Hover curve to inspect any month"}
            </span>
          )}
        </div>
      </div>

      <div className="flex items-start gap-1">
        {/* Left Y-axis */}
        <div className="relative h-44 w-12 shrink-0 select-none pr-1" aria-hidden>
          {yTicks.map((v, i) => (
            <span
              key={i}
              className="absolute right-1 text-right text-[0.5625rem] leading-none tabular-nums text-muted-foreground/60"
              style={{
                top: `${i === 0 ? 5 : i === 1 ? 50 : 95}%`,
                transform: "translateY(-50%)",
              }}
            >
              {softAxisMoney(v)}
            </span>
          ))}
        </div>

        {/* SVG + hover columns */}
        <div className="min-w-0 flex-1">
          <div className="relative h-44 w-full">
            <svg
              viewBox={`0 0 ${w} ${h}`}
              className="h-full w-full overflow-visible"
              preserveAspectRatio="none"
            >
              {/* Grid lines */}
              {[0.08, 0.5, 0.92].map((frac, idx) => (
                <line
                  key={idx}
                  x1={0}
                  x2={w}
                  y1={h * frac}
                  y2={h * frac}
                  stroke="var(--border)"
                  strokeOpacity={0.45}
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              {zeroY != null ? (
                <line
                  x1={0}
                  x2={w}
                  y1={zeroY}
                  y2={zeroY}
                  stroke="var(--border)"
                  strokeDasharray="3 3"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
              ) : null}

              {/* Area fill */}
              <path d={area} fill={fill} />

              {/* Baseline ghost line when What-If is active */}
              {showBaseline ? (
                <path
                  d={baseLine}
                  fill="none"
                  stroke="var(--muted-foreground)"
                  strokeOpacity={0.6}
                  strokeWidth={2}
                  strokeDasharray="6 4"
                  vectorEffect="non-scaling-stroke"
                />
              ) : null}

              {/* Active what-if line */}
              <path
                d={line}
                fill="none"
                stroke={stroke}
                strokeWidth={2.5}
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
                className={up ? "finn-neon-good" : "finn-neon-bad"}
              />

              {/* Hover vertical guide */}
              {hoverIdx != null ? (
                <line
                  x1={pts[hoverIdx]![0]}
                  x2={pts[hoverIdx]![0]}
                  y1={0}
                  y2={h}
                  stroke="var(--foreground)"
                  strokeOpacity={0.2}
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
              ) : null}
            </svg>

            {/* Crisp circular markers positioned in CSS so they stay round regardless of aspect ratio */}
            {hoverIdx != null ? (
              <>
                {showBaseline ? (
                  <span
                    aria-hidden
                    className="pointer-events-none absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-card bg-muted-foreground/75"
                    style={{
                      left: `${(basePts[hoverIdx]![0] / w) * 100}%`,
                      top: `${(basePts[hoverIdx]![1] / h) * 100}%`,
                    }}
                  />
                ) : null}
                <span
                  aria-hidden
                  className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card shadow-sm"
                  style={{
                    left: `${(pts[hoverIdx]![0] / w) * 100}%`,
                    top: `${(pts[hoverIdx]![1] / h) * 100}%`,
                    background: stroke,
                  }}
                />
              </>
            ) : null}

            {/* Interactive hover hit zones */}
            <div className="absolute inset-0 flex">
              {series.map((pt, idx) => (
                <button
                  key={`${pt.isStart ? "now" : "end"}-${pt.month}-${idx}`}
                  type="button"
                  onMouseEnter={() => setHoverIdx(idx)}
                  onMouseLeave={() => setHoverIdx((cur) => (cur === idx ? null : cur))}
                  onFocus={() => setHoverIdx(idx)}
                  onBlur={() => setHoverIdx((cur) => (cur === idx ? null : cur))}
                  className="h-full flex-1 cursor-crosshair bg-transparent outline-none"
                  aria-label={`${pt.isStart ? "Today" : formatPeriodMonth(pt.month, dateFormat)}: ${money(values[idx]!)}`}
                />
              ))}
            </div>
          </div>

          {/* X-axis month labels */}
          <div className="mt-1.5 flex w-full select-none">
            {series.map((pt, idx) => (
              <div
                key={`${pt.isStart ? "now" : "end"}-${pt.month}-${idx}`}
                className={cn(
                  "flex-1 text-center text-[0.5625rem] leading-none",
                  hoverIdx === idx
                    ? "font-semibold text-foreground"
                    : "text-muted-foreground",
                )}
              >
                {pt.isStart ? "Now" : monthLetter(pt.month)}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

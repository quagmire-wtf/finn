"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { useTheme } from "@/components/ThemeProvider";
import { Button } from "@/components/ui/button";
import { formatPeriodMonth } from "@/lib/date-format";
import { money, monthKey, todayIso } from "@/lib/format";
import { shiftMonth } from "@/lib/period";
import { buildMonthCells } from "@/lib/recurring-calendar";
import { cn } from "@/lib/utils";

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const MAX_CHIPS = 3;

function signedAmountClass(n: number) {
  if (n > 0) return "text-good";
  if (n < 0) return "text-foreground";
  return "text-muted-foreground";
}

export type CalendarMatchedEvent = {
  date: string;
  recurring_id: number;
  name: string;
  icon: string;
  amount: number;
  count: number;
  projected?: boolean;
  card_due?: boolean;
  account_id?: number;
};

type TitleTotal = {
  id: number;
  name: string;
  icon: string;
  count: number;
  total: number;
};

export function RecurringCalendar({
  selectedId,
  onSelect,
}: {
  selectedId: number | null;
  onSelect: (id: number) => void;
}) {
  const { dateFormat } = useTheme();
  const currentMonth = monthKey();
  const today = todayIso();
  const [month, setMonth] = useState(currentMonth);
  const [events, setEvents] = useState<CalendarMatchedEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErr("");
    fetch(`/api/recurrings?calendar=${encodeURIComponent(month)}`)
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        setEvents(Array.isArray(data.events) ? data.events : []);
      })
      .catch((e) => {
        if (cancelled) return;
        setErr(String(e?.message || e));
        setEvents([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [month]);

  const cells = useMemo(() => buildMonthCells(month), [month]);

  const eventsByDay = useMemo(() => {
    const map = new Map<string, CalendarMatchedEvent[]>();
    for (const e of events) {
      const list = map.get(e.date) || [];
      list.push(e);
      map.set(e.date, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.name.localeCompare(b.name));
    }
    return map;
  }, [events]);

  const { monthTotal, byTitle } = useMemo(() => {
    const titleMap = new Map<number, TitleTotal>();
    let total = 0;
    let count = 0;
    for (const e of events) {
      if (e.card_due) continue;
      total += e.amount;
      count += e.count;
      const cur = titleMap.get(e.recurring_id);
      if (cur) {
        cur.count += e.count;
        cur.total = Math.round((cur.total + e.amount) * 100) / 100;
      } else {
        titleMap.set(e.recurring_id, {
          id: e.recurring_id,
          name: e.name,
          icon: e.icon,
          count: e.count,
          total: e.amount,
        });
      }
    }
    return {
      monthTotal: { total: Math.round(total * 100) / 100, count },
      byTitle: [...titleMap.values()].sort((a, b) => a.name.localeCompare(b.name)),
    };
  }, [events]);

  const label = formatPeriodMonth(month, {
    ...dateFormat,
    month: dateFormat.month === "numeric" ? "long" : dateFormat.month,
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-2">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8"
          onClick={() => setMonth((m) => shiftMonth(m, -1))}
          aria-label="Previous month"
        >
          <ChevronLeft className="size-4" />
        </Button>
        <div className="min-w-0 flex-1 text-center">
          <p className="truncate text-sm font-semibold">{label}</p>
          <p className="text-[0.6875rem] text-muted-foreground">
            {loading
              ? "\u00a0"
              : err
                ? err
                : events.length === 0
                  ? "No recurrings this month"
                  : `${events.length.toLocaleString()} · ${money(monthTotal.total)}`}
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8"
          onClick={() => setMonth((m) => shiftMonth(m, 1))}
          aria-label="Next month"
        >
          <ChevronRight className="size-4" />
        </Button>
        {month !== currentMonth && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 shrink-0"
            onClick={() => setMonth(currentMonth)}
          >
            Today
          </Button>
        )}
      </div>

      {!loading && byTitle.length > 0 ? (
        <div className="shrink-0 border-b border-border px-4 py-2">
          <div className="flex flex-wrap gap-1.5">
            {byTitle.map((t) => {
              const active = selectedId === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onSelect(t.id)}
                  title={`${t.name} · ${money(t.total)}`}
                  className={cn(
                    "inline-flex max-w-full items-center gap-1.5 rounded-full border px-2 py-0.5 text-[0.6875rem] transition-colors",
                    active
                      ? "border-foreground/20 bg-accent text-foreground"
                      : "border-border bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  <span className="shrink-0 leading-none">{t.icon || "🔁"}</span>
                  <span className="min-w-0 truncate font-medium text-foreground">
                    {t.name}
                  </span>
                  <span className={cn("mono shrink-0 tabular-nums", signedAmountClass(t.total))}>
                    {money(t.total)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      <div className="relative flex min-h-0 flex-1 flex-col">
        {loading ? (
          <div
            className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-[color-mix(in_srgb,var(--background)_78%,transparent)] backdrop-blur-[2px]"
            aria-busy="true"
            aria-live="polite"
          >
            <Loader2 className="size-9 animate-spin text-primary" strokeWidth={2} />
            <p className="text-sm font-medium text-foreground">Loading calendar…</p>
          </div>
        ) : null}

        <div className="grid shrink-0 grid-cols-7 border-b border-table-divider bg-muted/50">
          {WEEKDAYS.map((d) => (
            <div
              key={d}
              className="px-1 py-2 text-center text-[0.7rem] font-semibold uppercase tracking-wide text-muted-foreground"
            >
              {d}
            </div>
          ))}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <div
            className="grid min-h-full grid-cols-7 border-l border-t border-table-divider"
            style={{ gridAutoRows: "minmax(7.5rem, 1fr)" }}
          >
            {cells.map((cell, i) => {
              if (!cell.iso) {
                return (
                  <div
                    key={`e-${i}`}
                    className="border-b border-r border-table-divider bg-muted/15"
                  />
                );
              }
              const dayEvents = eventsByDay.get(cell.iso) || [];
              const isToday = cell.iso === today;
              const visible = dayEvents.slice(0, MAX_CHIPS);
              const overflow = dayEvents.length - visible.length;
              const dayTotal = dayEvents.reduce((s, e) => s + e.amount, 0);
              const hasSelected = dayEvents.some((e) => !e.card_due && e.recurring_id === selectedId);
              const headerByTitle = dayEvents
                .map((e) => `${e.name} ${money(e.amount)}`)
                .join(" · ");

              return (
                <div
                  key={cell.iso}
                  className={cn(
                    "flex min-h-[7.5rem] flex-col border-b border-r border-table-divider p-1.5",
                    hasSelected && "bg-accent/40",
                    isToday && !hasSelected && "bg-primary/12",
                    isToday && hasSelected && "bg-primary/10",
                  )}
                >
                  <div className="mb-1 flex items-center justify-between gap-1 px-0.5">
                    <span
                      className={cn(
                        "flex size-7 items-center justify-center rounded-full text-xs tabular-nums",
                        isToday &&
                          "bg-primary font-semibold text-primary-foreground shadow-[0_0_0_2px_color-mix(in_srgb,var(--primary)_35%,transparent)]",
                        !isToday && "text-muted-foreground",
                      )}
                    >
                      {cell.day}
                    </span>
                    {dayEvents.length > 0 && (
                      <span
                        className={cn(
                          "mono truncate text-[0.625rem] tabular-nums",
                          signedAmountClass(dayTotal),
                        )}
                        title={headerByTitle}
                      >
                        {money(dayTotal)}
                      </span>
                    )}
                  </div>
                  <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-hidden">
                    {visible.map((e) => {
                      const active = selectedId === e.recurring_id;
                      const projected = !!e.projected;
                      return (
                        <button
                          key={`${e.card_due ? `card-${e.account_id}` : e.recurring_id}-${e.date}-${projected ? "p" : "m"}`}
                          type="button"
                          title={`${e.name} · ${money(e.amount)}${
                            e.card_due
                              ? " (card due)"
                              : projected
                                ? " (projected)"
                                : e.count > 1
                                  ? ` (${e.count} txs)`
                                  : ""
                          }`}
                          onClick={() => {
                            if (!e.card_due) onSelect(e.recurring_id);
                          }}
                          disabled={loading}
                          className={cn(
                            "flex w-full items-center gap-1 rounded-md px-1 py-0.5 text-left text-[0.6875rem] transition-colors",
                            active ? "bg-accent text-foreground" : "hover:bg-muted/70",
                            projected && "opacity-60",
                          )}
                        >
                          <span className="shrink-0 text-[0.75rem] leading-none">
                            {e.icon || "🔁"}
                          </span>
                          <span
                            className={cn(
                              "min-w-0 flex-1 truncate font-medium",
                              projected && "text-muted-foreground",
                            )}
                          >
                            {e.name}
                          </span>
                        <span
                          className={cn(
                            "mono shrink-0 text-[0.625rem] tabular-nums",
                            projected ? "text-muted-foreground" : signedAmountClass(e.amount),
                          )}
                        >
                          {money(e.amount)}
                        </span>
                        {!projected ? (
                          <Check
                            className="size-3 shrink-0 text-good"
                            aria-label="Paid"
                            strokeWidth={2.5}
                          />
                        ) : null}
                      </button>
                      );
                    })}
                    {overflow > 0 && (
                      <p className="px-1 text-[0.625rem] text-muted-foreground">
                        +{overflow} more
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

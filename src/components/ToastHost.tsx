"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Info, Loader2, X } from "lucide-react";
import {
  TOAST_DISMISS_EVENT,
  TOAST_EVENT,
  type ToastItem,
  type ToastTone,
} from "@/lib/toast";
import { cn } from "@/lib/utils";

const toneUi: Record<
  ToastTone,
  { wrap: string; icon: typeof CheckCircle2; iconClass: string }
> = {
  default: {
    wrap: "border-border/80 bg-card text-foreground",
    icon: Info,
    iconClass: "text-muted-foreground",
  },
  info: {
    wrap: "border-sky-200 bg-sky-50 text-sky-950 dark:border-sky-900/60 dark:bg-sky-950/80 dark:text-sky-50",
    icon: Info,
    iconClass: "text-sky-600 dark:text-sky-300",
  },
  good: {
    wrap: "border-emerald-200 bg-emerald-50 text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/80 dark:text-emerald-50",
    icon: CheckCircle2,
    iconClass: "text-emerald-600 dark:text-emerald-300",
  },
  bad: {
    wrap: "border-red-200 bg-red-50 text-red-950 dark:border-red-900/60 dark:bg-red-950/80 dark:text-red-50",
    icon: AlertCircle,
    iconClass: "text-red-600 dark:text-red-300",
  },
};

function ToastCard({
  t,
  onDismiss,
}: {
  t: ToastItem;
  onDismiss: (id: string) => void;
}) {
  const tone = t.tone || "default";
  const ui = toneUi[tone];
  const Icon = t.busy ? Loader2 : ui.icon;
  const body = (
    <>
      <Icon
        className={cn("size-4 shrink-0 stroke-[2]", ui.iconClass, t.busy && "animate-spin")}
        aria-hidden
      />
      <p className="min-w-0 flex-1 text-left leading-snug">{t.message}</p>
    </>
  );

  return (
    <div
      role="status"
      className={cn(
        "pointer-events-auto flex max-w-[80vw] items-center gap-2.5 rounded-full border px-3.5 py-2.5 text-[0.8125rem] font-medium shadow-[0_10px_30px_rgba(16,24,40,0.14)]",
        "animate-[toast-in_180ms_ease-out]",
        ui.wrap,
      )}
    >
      {t.href ? (
        <Link href={t.href} className="flex min-w-0 flex-1 items-center gap-2.5 text-inherit no-underline">
          {body}
        </Link>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-2.5">{body}</div>
      )}
      <button
        type="button"
        aria-label="Dismiss"
        onClick={() => onDismiss(t.id)}
        className="shrink-0 rounded-full p-0.5 text-current/50 transition-colors hover:bg-black/5 hover:text-current"
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}

export function ToastHost() {
  const [items, setItems] = useState<ToastItem[]>([]);
  const timers = useRef(new Map<string, number>());

  const clearTimer = (id: string) => {
    const prev = timers.current.get(id);
    if (prev != null) {
      window.clearTimeout(prev);
      timers.current.delete(id);
    }
  };

  const dismiss = (id: string) => {
    clearTimer(id);
    setItems((prev) => prev.filter((t) => t.id !== id));
  };

  const scheduleDismiss = (item: ToastItem) => {
    clearTimer(item.id);
    const ms = item.duration ?? 4000;
    if (!ms || ms <= 0) return;
    const handle = window.setTimeout(() => dismiss(item.id), ms);
    timers.current.set(item.id, handle);
  };

  useEffect(() => {
    const timerMap = timers.current;
    const onToast = (e: Event) => {
      const detail = (e as CustomEvent<ToastItem>).detail;
      if (!detail?.message) return;
      setItems((prev) => {
        const idx = prev.findIndex((t) => t.id === detail.id);
        if (idx >= 0) {
          const next = prev.slice();
          next[idx] = detail;
          return next;
        }
        return [...prev.slice(-3), detail];
      });
      scheduleDismiss(detail);
    };
    const onDismiss = (e: Event) => {
      const id = String((e as CustomEvent<{ id?: string }>).detail?.id || "").trim();
      if (id) dismiss(id);
    };
    window.addEventListener(TOAST_EVENT, onToast);
    window.addEventListener(TOAST_DISMISS_EVENT, onDismiss);
    return () => {
      window.removeEventListener(TOAST_EVENT, onToast);
      window.removeEventListener(TOAST_DISMISS_EVENT, onDismiss);
      for (const handle of timerMap.values()) window.clearTimeout(handle);
      timerMap.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only listeners
  }, []);

  const top = items.filter((t) => t.placement !== "bottom");
  const bottom = items.filter((t) => t.placement === "bottom");

  if (!items.length) return null;

  return (
    <>
      {top.length ? (
        <div
          className="pointer-events-none fixed inset-x-0 top-6 z-[200] flex flex-col items-center gap-2.5 px-4"
          aria-live="polite"
        >
          {top.map((t) => (
            <ToastCard key={t.id} t={t} onDismiss={dismiss} />
          ))}
        </div>
      ) : null}
      {bottom.length ? (
        <div
          className="pointer-events-none fixed inset-x-0 bottom-6 z-[200] flex flex-col-reverse items-center gap-2.5 px-4"
          aria-live="polite"
        >
          {bottom.map((t) => (
            <ToastCard key={t.id} t={t} onDismiss={dismiss} />
          ))}
        </div>
      ) : null}
    </>
  );
}

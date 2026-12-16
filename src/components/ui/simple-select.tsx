"use client";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

export type SimpleOption = { value: string; label: string };

/** Radix Select forbids empty string values; use this sentinel for “none”. */
export const NONE = "__none__";

export function SimpleSelect({
  value,
  onValueChange,
  options,
  placeholder = "Choose…",
  className,
  contentClassName,
  allowNone = false,
  noneLabel = "None",
  disabled = false,
}: {
  value: string;
  onValueChange: (value: string) => void;
  options: SimpleOption[];
  placeholder?: string;
  className?: string;
  /** Passed to the portaled menu; raise above overlays (e.g. z-[110]). */
  contentClassName?: string;
  allowNone?: boolean;
  noneLabel?: string;
  disabled?: boolean;
}) {
  const current = value === "" && allowNone ? NONE : value || undefined;

  return (
    <Select
      value={current}
      onValueChange={(v) => onValueChange(v === NONE ? "" : v)}
      disabled={disabled}
    >
      <SelectTrigger className={cn("h-10 w-full min-w-0 bg-secondary/40", className)}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent
        position="popper"
        className={cn("w-[var(--radix-select-trigger-width)]", contentClassName)}
      >
        {allowNone ? <SelectItem value={NONE}>{noneLabel}</SelectItem> : null}
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

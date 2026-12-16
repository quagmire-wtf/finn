"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

const MASK = "#";

export function PinBoxes({
  value,
  onChange,
  disabled = false,
  autoFocus = false,
  invalid = false,
  shake = false,
  id,
  "aria-label": ariaLabel = "PIN",
  onComplete,
  className,
}: {
  value: string;
  onChange: (pin: string) => void;
  disabled?: boolean;
  autoFocus?: boolean;
  invalid?: boolean;
  shake?: boolean;
  id?: string;
  "aria-label"?: string;
  onComplete?: (pin: string) => void;
  className?: string;
}) {
  const digits = [0, 1, 2, 3].map((i) => value[i] ?? "");
  const refs = useRef<Array<HTMLInputElement | null>>([null, null, null, null]);
  const completedRef = useRef<string | null>(null);
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);

  useEffect(() => {
    if (!autoFocus || disabled) return;
    const frame = window.requestAnimationFrame(() => refs.current[0]?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [autoFocus, disabled]);

  useEffect(() => {
    if (value.length === 4 && /^\d{4}$/.test(value)) {
      if (completedRef.current !== value) {
        completedRef.current = value;
        onComplete?.(value);
      }
    } else {
      completedRef.current = null;
    }
  }, [value, onComplete]);

  const displayFor = (index: number, digit: string) => {
    if (!digit) return "";
    if (focusedIndex === index) return digit;
    return MASK;
  };

  const setDigit = (index: number, raw: string) => {
    if (disabled) return;
    const cleaned = raw.replace(/\D/g, "");
    if (!cleaned) {
      const next = digits.map((d, i) => (i === index ? "" : d));
      onChange(next.join(""));
      return;
    }

    const chars = cleaned.slice(0, 4 - index).split("");
    const next = [...digits];
    for (let i = 0; i < chars.length; i++) {
      next[index + i] = chars[i]!;
    }
    const pin = next.join("");
    onChange(pin);

    if (pin.length < 4 || next.some((d) => d === "")) {
      const focusAt = Math.min(index + chars.length, 3);
      window.requestAnimationFrame(() => refs.current[focusAt]?.focus());
    }
  };

  const onKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace" && !digits[index] && index > 0) {
      e.preventDefault();
      const next = [...digits];
      next[index - 1] = "";
      onChange(next.join(""));
      refs.current[index - 1]?.focus();
    }
  };

  return (
    <div
      id={id}
      role="group"
      aria-label={ariaLabel}
      className={cn("flex gap-2.5", shake && "finn-pin-shake", className)}
    >
      {digits.map((digit, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          maxLength={i === 0 ? 4 : 1}
          value={displayFor(i, digit)}
          disabled={disabled}
          aria-invalid={invalid || undefined}
          aria-label={`${ariaLabel} digit ${i + 1}`}
          className={cn(
            "h-12 w-11 rounded-xl border bg-background text-center text-2xl font-semibold leading-none tabular-nums outline-none transition-colors",
            "focus-visible:ring-2 focus-visible:ring-ring/60",
            invalid
              ? "border-bad text-bad focus-visible:ring-bad/40"
              : "border-border text-foreground focus-visible:border-ring",
          )}
          onChange={(e) => setDigit(i, e.target.value)}
          onKeyDown={(e) => onKeyDown(i, e)}
          onFocus={(e) => {
            setFocusedIndex(i);
            e.target.select();
          }}
          onBlur={() => {
            setFocusedIndex((cur) => (cur === i ? null : cur));
          }}
        />
      ))}
    </div>
  );
}

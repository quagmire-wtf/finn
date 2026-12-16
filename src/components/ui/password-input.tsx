"use client";

import * as React from "react";
import { Eye, EyeOff } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Masked text field with show/hide toggle (eye icon).
 * Remounts the input when toggling type; required for reliable show/hide in WebKit.
 */
export function PasswordInput({
  className,
  disabled,
  ...props
}: Omit<React.ComponentProps<"input">, "type">) {
  const [visible, setVisible] = React.useState(false);

  return (
    <div className="relative w-full min-w-0">
      <input
        {...props}
        key={visible ? "text" : "password"}
        type={visible ? "text" : "password"}
        disabled={disabled}
        data-slot="input"
        className={cn(
          "h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 pr-9 text-base transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 md:text-sm dark:bg-input/30",
          className,
        )}
      />
      <button
        type="button"
        tabIndex={-1}
        disabled={disabled}
        className={cn(
          "absolute top-1/2 right-1.5 z-10 flex size-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors",
          "hover:bg-muted hover:text-foreground",
          "disabled:pointer-events-none disabled:opacity-50",
        )}
        aria-label={visible ? "Hide value" : "Show value"}
        aria-pressed={visible}
        onMouseDown={(e) => {
          // Keep focus in the field; avoid label/summary stealing the click.
          e.preventDefault();
          e.stopPropagation();
        }}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setVisible((v) => !v);
        }}
      >
        {visible ? <EyeOff className="size-3.5 stroke-[1.75]" /> : <Eye className="size-3.5 stroke-[1.75]" />}
      </button>
    </div>
  );
}

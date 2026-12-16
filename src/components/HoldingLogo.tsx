"use client";

import { useState } from "react";
import { CircleDollarSign } from "lucide-react";
import { logoDevTickerUrl } from "@/lib/bank-logo";
import { cn } from "@/lib/utils";

export function HoldingLogo({
  symbol,
  description,
  token,
  size = 28,
  className,
}: {
  symbol?: string | null;
  description?: string | null;
  token?: string | null;
  size?: number;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const ticker = String(symbol || "").trim();
  const src =
    token && ticker && !failed
      ? logoDevTickerUrl({ token, symbol: ticker, size: Math.max(size * 2, 128) })
      : null;
  const radius = size >= 48 ? "rounded-2xl" : size >= 28 ? "rounded-xl" : "rounded-lg";
  const pad = size >= 48 ? "p-2" : "p-1";
  const initial = (ticker || description || "?").trim().charAt(0).toUpperCase() || "?";
  const isCash = !ticker || /^(USD|CUR:|CASH|\$)/i.test(ticker);

  if (!src) {
    return (
      <span
        className={cn(
          "inline-flex shrink-0 items-center justify-center bg-muted text-muted-foreground ring-1 ring-border/60",
          radius,
          className,
        )}
        style={{ width: size, height: size }}
        aria-hidden
      >
        {isCash ? (
          <CircleDollarSign className="size-[42%] stroke-[1.75]" />
        ) : (
          <span className="text-[0.65rem] font-semibold leading-none">{initial}</span>
        )}
      </span>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      referrerPolicy="no-referrer-when-downgrade"
      onError={() => setFailed(true)}
      className={cn(
        "shrink-0 bg-white object-contain ring-1 ring-border/60 dark:bg-muted",
        radius,
        pad,
        className,
      )}
      style={{ width: size, height: size }}
    />
  );
}

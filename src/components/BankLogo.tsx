"use client";

import { useState } from "react";
import { Building2 } from "lucide-react";
import { logoDevUrl } from "@/lib/bank-logo";
import { cn } from "@/lib/utils";

export function BankLogo({
  name,
  domain,
  token,
  size = 32,
  className,
}: {
  name: string;
  domain?: string | null;
  token?: string | null;
  size?: number;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const src =
    token && !failed
      ? logoDevUrl({ token, name, domain, size: Math.max(size * 2, 128) })
      : null;
  const radius = size >= 48 ? "rounded-2xl" : size >= 28 ? "rounded-xl" : "rounded-lg";
  const pad = size >= 48 ? "p-2" : "p-1";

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
        <Building2 className="size-[42%] stroke-[1.75]" />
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

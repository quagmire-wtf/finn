"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { TriangleAlert } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { DUPLICATES_CHANGED_EVENT } from "@/lib/duplicate-attention";
import { cn } from "@/lib/utils";

type DuplicateAttentionValue = {
  /** True when persisted duplicate groups still need reconciliation. */
  pending: boolean;
  groupCount: number;
  refresh: () => void;
};

const DuplicateAttentionContext = createContext<DuplicateAttentionValue | null>(null);

export function DuplicateAttentionProvider({ children }: { children: ReactNode }) {
  const [groupCount, setGroupCount] = useState(0);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/data-quality/duplicates?summary=1", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      const next = Number(data?.groupCount);
      setGroupCount(Number.isFinite(next) && next > 0 ? next : 0);
    } catch {
      /* ignore; leave prior state */
    }
  }, []);

  useEffect(() => {
    void refresh();
    const onChanged = () => void refresh();
    window.addEventListener(DUPLICATES_CHANGED_EVENT, onChanged);
    window.addEventListener("focus", onChanged);
    return () => {
      window.removeEventListener(DUPLICATES_CHANGED_EVENT, onChanged);
      window.removeEventListener("focus", onChanged);
    };
  }, [refresh]);

  const value = useMemo<DuplicateAttentionValue>(
    () => ({
      pending: groupCount > 0,
      groupCount,
      refresh,
    }),
    [groupCount, refresh],
  );

  return (
    <DuplicateAttentionContext.Provider value={value}>
      {children}
    </DuplicateAttentionContext.Provider>
  );
}

export function useDuplicateAttentionOptional() {
  return useContext(DuplicateAttentionContext);
}

export function DuplicateWarningIcon({
  className,
  label = "Duplicates need review",
  side = "right",
}: {
  className?: string;
  label?: string;
  side?: "top" | "right" | "bottom" | "left";
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={cn(
            "inline-flex shrink-0 text-amber-600 dark:text-amber-400",
            className,
          )}
          aria-label={label}
        >
          <TriangleAlert className="size-3.5" />
        </span>
      </TooltipTrigger>
      <TooltipContent side={side} sideOffset={8} className="max-w-[220px]">
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

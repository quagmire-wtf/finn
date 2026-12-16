"use client";

import { useState } from "react";
import { Check, Copy, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

/** Client-safe mirror of server SuggestCategoriesDebug. */
export type CategorySuggestDebug = {
  aiCalled: boolean;
  model?: string;
  provider?: string;
  system?: string;
  user?: string;
  request?: unknown;
  responseRaw?: string;
  response?: unknown;
  transactions?: unknown[];
  categoryCount?: number;
  resolved?: {
    transaction_id: number;
    via: string;
    title: string;
    notes: string;
  }[];
};

function prettyJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function CopyableSection({
  label,
  text,
  mono = true,
}: {
  label: string;
  text: string;
  mono?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast("Copied.");
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      toast("Could not copy.", { tone: "bad" });
    }
  };

  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex items-center justify-between gap-2 border-b border-border/80 px-3 py-2">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 gap-1.5 px-2 text-xs"
          onClick={() => void copy()}
        >
          {copied ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      <pre
        className={cn(
          "max-h-64 overflow-auto px-3 py-2.5 text-[0.75rem] leading-relaxed text-foreground whitespace-pre-wrap break-words",
          mono && "font-mono",
        )}
      >
        {text || "(empty)"}
      </pre>
    </section>
  );
}

export function CategorySuggestDebugDialog({
  open,
  onOpenChange,
  debug,
  loading = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  debug: CategorySuggestDebug | null;
  loading?: boolean;
}) {
  const subtitle = !debug
    ? null
    : debug.aiCalled
      ? `${debug.provider || "ai"} / ${debug.model || "model"}`
      : "No model call (cache or history)";

  const requestJson = debug?.request != null ? prettyJson(debug.request) : "";
  const responseJson =
    debug?.response != null
      ? prettyJson(debug.response)
      : debug?.responseRaw
        ? debug.responseRaw
        : "";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[min(90vh,40rem)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="size-4 shrink-0" />
            Category suggestion
          </DialogTitle>
          {subtitle ? (
            <p className="text-xs text-muted-foreground">{subtitle}</p>
          ) : null}
        </DialogHeader>

        {loading ? (
          <p className="text-sm text-muted-foreground">Loading model request…</p>
        ) : !debug ? (
          <p className="text-sm text-muted-foreground">No debug data for this suggestion.</p>
        ) : (
          <div className="space-y-3">
            {debug.resolved?.length ? (
              <CopyableSection label="Resolved" text={prettyJson(debug.resolved)} />
            ) : null}
            {debug.aiCalled ? (
              <>
                <CopyableSection label="System prompt" text={debug.system || ""} />
                <CopyableSection
                  label={
                    debug.categoryCount != null
                      ? `Request · ${debug.categoryCount} categories`
                      : "Request"
                  }
                  text={requestJson || debug.user || ""}
                />
                <CopyableSection
                  label="Response"
                  text={responseJson || "(no response captured)"}
                />
              </>
            ) : (
              <p className="rounded-xl border border-dashed border-border bg-muted/30 px-3 py-3 text-sm text-muted-foreground">
                Suggestion came from title cache or ledger history; the model was not called.
                Add or change notes and reopen to force an AI pass.
              </p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Fetch suggest-category debug for a single transaction id. */
export async function fetchCategorySuggestDebug(
  txId: number,
): Promise<CategorySuggestDebug | null> {
  const res = await fetch("/api/transactions/suggest-category", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids: [txId], includeCategorized: true }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Could not load suggestion debug.");
  if (data.debug && typeof data.debug === "object") {
    return data.debug as CategorySuggestDebug;
  }
  return null;
}

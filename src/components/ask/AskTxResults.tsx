"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ExternalLink } from "lucide-react";
import {
  filtersFromMcpSql,
  formatAskTxAmount,
  sqlFromToolArgs,
  transactionsHrefForAskTx,
  type AskTxResultSet,
} from "@/lib/ask-tx-results";
import { cn } from "@/lib/utils";

export function AskTxResults({
  result,
  toolArgs,
  className,
}: {
  result: AskTxResultSet;
  /** Raw JSON args from the MCP tool call (includes `sql` / `query`). */
  toolArgs?: string;
  className?: string;
}) {
  const sql = sqlFromToolArgs(toolArgs) || result.sql || null;
  const sqlFilters = useMemo(() => filtersFromMcpSql(sql), [sql]);
  const categoryNamesKey = sqlFilters.categoryNames.join("|");
  const [categoryNameToId, setCategoryNameToId] = useState<Record<string, number>>(
    {},
  );

  useEffect(() => {
    if (!categoryNamesKey) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/categories");
        const data = await res.json().catch(() => ({}));
        const list = Array.isArray(data.categories) ? data.categories : [];
        if (cancelled) return;
        const map: Record<string, number> = {};
        for (const c of list) {
          const name = String(c?.name || "").trim();
          const id = Number(c?.id);
          if (!name || !Number.isInteger(id) || id <= 0) continue;
          map[name.toLowerCase()] = id;
        }
        setCategoryNameToId(map);
      } catch {
        /* ignore; href still works for non-category filters */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [categoryNamesKey]);

  const href = transactionsHrefForAskTx({
    sql,
    rows: result.rows,
    categoryNameToId,
  });
  const n = result.rows.length;
  const label =
    result.totalHint != null && result.totalHint > n
      ? `${n} of ${result.totalHint} transactions`
      : n === 1
        ? "1 transaction"
        : `${n} transactions`;

  return (
    <div
      className={cn(
        "w-full overflow-hidden rounded-xl border border-border bg-card text-foreground shadow-sm",
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-3 py-2">
        <div className="text-xs font-medium text-muted-foreground">{label}</div>
        {href ? (
          <Link
            href={href}
            className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2.5 text-xs font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-primary/10"
          >
            <ExternalLink className="size-3.5 opacity-70" />
            Open in Transactions
          </Link>
        ) : null}
      </div>
      <div className="max-h-72 overflow-auto">
        <table className="w-full min-w-[28rem] border-collapse text-left text-xs">
          <thead className="sticky top-0 bg-muted/80 text-[0.65rem] tracking-wide text-muted-foreground uppercase backdrop-blur-sm">
            <tr>
              <th className="px-3 py-2 font-semibold">Date</th>
              <th className="px-3 py-2 font-semibold">Title</th>
              <th className="px-3 py-2 font-semibold">Category</th>
              <th className="px-3 py-2 font-semibold">Account</th>
              <th className="px-3 py-2 text-right font-semibold">Amount</th>
            </tr>
          </thead>
          <tbody>
            {result.rows.map((r, i) => {
              const rowHref =
                r.id != null
                  ? transactionsHrefForAskTx({
                      sql,
                      rows: [r],
                      categoryNameToId,
                    })
                  : href;
              const amountCls =
                r.amount == null
                  ? "text-muted-foreground"
                  : r.amount < 0
                    ? "text-foreground"
                    : "text-emerald-700 dark:text-emerald-400";
              return (
                <tr
                  key={r.id != null ? `tx-${r.id}` : `row-${i}`}
                  className="border-t border-border/50 hover:bg-muted/30"
                >
                  <td className="whitespace-nowrap px-3 py-1.5 tabular-nums text-muted-foreground">
                    {r.date || "-"}
                  </td>
                  <td className="max-w-[14rem] px-3 py-1.5">
                    {rowHref ? (
                      <Link
                        href={rowHref}
                        className="line-clamp-2 font-medium text-foreground underline-offset-2 hover:underline"
                      >
                        {r.title || (r.id != null ? `#${r.id}` : "Transaction")}
                      </Link>
                    ) : (
                      <span className="line-clamp-2 font-medium">
                        {r.title || "-"}
                      </span>
                    )}
                  </td>
                  <td className="max-w-[8rem] truncate px-3 py-1.5 text-muted-foreground">
                    {r.category || "-"}
                  </td>
                  <td className="max-w-[8rem] truncate px-3 py-1.5 text-muted-foreground">
                    {r.account || "-"}
                  </td>
                  <td
                    className={cn(
                      "whitespace-nowrap px-3 py-1.5 text-right tabular-nums font-medium",
                      amountCls,
                    )}
                  >
                    {formatAskTxAmount(r.amount)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {result.capped ? (
        <div className="border-t border-border/60 px-3 py-1.5 text-[0.65rem] text-muted-foreground">
          Results capped; open in Transactions to browse the full set.
        </div>
      ) : null}
    </div>
  );
}

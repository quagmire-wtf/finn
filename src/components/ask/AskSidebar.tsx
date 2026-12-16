"use client";

import { ArrowLeft, Loader2, Plus, Search, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export type AskSidebarChat = {
  id: string;
  title: string;
  updatedAt: number;
  preview?: string;
  messageCount?: number;
};

function dateLabel(ts: number) {
  const d = new Date(ts);
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startYday = startToday - 86400000;
  if (ts >= startToday) return "Today";
  if (ts >= startYday) return "Yesterday";
  return d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

export function AskSidebar({
  chats,
  activeId,
  liveChatId,
  query,
  onQueryChange,
  onSelect,
  onNew,
  onDelete,
  onBack,
  className,
}: {
  chats: AskSidebarChat[];
  activeId?: string | null;
  liveChatId?: string | null;
  query: string;
  onQueryChange: (q: string) => void;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  /** When set, shows a Back control to return to the main app nav. */
  onBack?: () => void;
  className?: string;
}) {
  const groups: { label: string; items: AskSidebarChat[] }[] = [];
  for (const c of chats) {
    const label = dateLabel(c.updatedAt);
    const g = groups.find((x) => x.label === label);
    if (g) g.items.push(c);
    else groups.push({ label, items: [c] });
  }

  return (
    <div className={cn("flex h-full min-h-0 w-full flex-col bg-sidebar", className)}>
      <div className="flex shrink-0 flex-col gap-2 border-b border-sidebar-border/80 px-2.5 pt-3 pb-2.5">
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-[7px] text-[0.8125rem] font-medium text-sidebar-foreground transition-colors hover:bg-black/[0.04]"
          >
            <ArrowLeft className="size-[18px] shrink-0 stroke-[1.75] opacity-90" />
            Back
          </button>
        ) : null}
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              placeholder="Search chats…"
              className="finn-search-input h-8 border-sidebar-border bg-card pl-7 text-xs text-foreground shadow-none placeholder:text-muted-foreground dark:bg-card"
            />
          </div>
          <Button
            type="button"
            size="icon"
            variant="outline"
            className="size-8 shrink-0"
            onClick={onNew}
            title="New chat"
          >
            <Plus className="size-4" />
          </Button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {groups.length === 0 ? (
          <p className="px-2 py-6 text-center text-xs text-muted-foreground">
            {query.trim() ? "No matching chats" : "No chats yet"}
          </p>
        ) : (
          groups.map((g) => (
            <div key={g.label} className="mb-3">
              <div className="px-2 py-1 text-[0.65rem] font-semibold tracking-wide text-muted-foreground uppercase">
                {g.label}
              </div>
              <ul className="flex flex-col gap-0.5">
                {g.items.map((c) => {
                  const live = liveChatId === c.id;
                  const active = activeId === c.id;
                  return (
                    <li key={c.id} className="group relative">
                      <button
                        type="button"
                        onClick={() => onSelect(c.id)}
                        className={cn(
                          "flex w-full flex-col gap-0.5 rounded-lg px-2.5 py-2 text-left text-xs transition-colors",
                          active
                            ? "bg-sidebar-accent text-sidebar-accent-foreground"
                            : "text-sidebar-foreground hover:bg-black/[0.04]",
                        )}
                      >
                        <span className="flex items-center gap-1.5 pr-5 font-medium">
                          {live ? (
                            <Loader2 className="size-3 shrink-0 animate-spin text-primary" />
                          ) : null}
                          <span className="truncate">{c.title || "New chat"}</span>
                        </span>
                        <span className="text-[0.65rem] text-muted-foreground/80">
                          {new Date(c.updatedAt).toLocaleTimeString(undefined, {
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                          {c.messageCount != null ? ` · ${c.messageCount} msgs` : ""}
                        </span>
                      </button>
                      <button
                        type="button"
                        className="absolute top-1.5 right-1.5 hidden rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive group-hover:block"
                        title="Delete chat"
                        disabled={live}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!live) onDelete(c.id);
                        }}
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

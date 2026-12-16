"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DismissableLayerBranch } from "@radix-ui/react-dismissable-layer";
import { FocusScope, useFocusScopeBranch } from "@radix-ui/react-focus-scope";
import { ChevronDown, Plus, Search, Sparkles } from "lucide-react";
import {
  CategorySuggestDebugDialog,
  type CategorySuggestDebug,
} from "@/components/CategorySuggestDebugDialog";
import {
  CategorySuggestHint,
  normalizeSuggestSource,
} from "@/components/CategorySuggestHint";
import { EmojiPickerField } from "@/components/EmojiPickerField";
import { Input } from "@/components/ui/input";
import { useTheme } from "@/components/ThemeProvider";
import { categoryStyle } from "@/lib/category-style";
import { cn } from "@/lib/utils";

export type CategoryOption = {
  id: number;
  name: string;
  icon: string;
  kind: string;
  excluded?: boolean;
  notes?: string;
  /** Soft tag-style color for Sankey nodes and chips. */
  color?: string;
};

/** Existing ledger row, or an unsaved draft (split leg / new tx form). */
export type CategorySuggestFor =
  | { id: number; draft?: never }
  | {
      id?: never;
      draft: {
        date?: string;
        title: string;
        amount: number;
        account?: string;
        notes?: string;
      };
    };

export function CategoryPill({
  name,
  icon,
  className,
}: {
  name?: string | null;
  icon?: string | null;
  className?: string;
}) {
  useTheme(); // recompute pastel vs neon when theme toggles
  const style = categoryStyle(name);
  return (
    <span
      className={cn(
        "inline-flex h-5 max-w-[10.5rem] items-center gap-1 truncate rounded-full px-2 text-[0.625rem] leading-none font-semibold uppercase tracking-[0.04em]",
        className,
      )}
      style={{ background: style.bg, color: style.fg }}
    >
      <span className="shrink-0 text-[0.625rem] leading-none">{icon || "•"}</span>
      <span className="truncate leading-none">{name || "Uncategorized"}</span>
    </span>
  );
}

export function CategoryPicker({
  categories,
  categoryId,
  categoryName,
  categoryIcon,
  onPick,
  onCreated,
  trigger = "pill",
  preferAbove = false,
  suggestFor,
  className,
  tabIndex,
}: {
  categories: CategoryOption[];
  categoryId: number | null;
  categoryName?: string | null;
  categoryIcon?: string | null;
  onPick: (cat: CategoryOption | null) => void;
  onCreated?: (cat: CategoryOption) => void;
  /** Pill = row chip; button = bulk control; field = form/detail control. */
  trigger?: "pill" | "button" | "field";
  preferAbove?: boolean;
  /** When set, fetch an AI/history category suggestion while the menu is open. */
  suggestFor?: CategorySuggestFor | null;
  className?: string;
  tabIndex?: number;
}) {
  useTheme(); // recompute pastel vs neon when theme toggles
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newIcon, setNewIcon] = useState("📦");
  const [createBusy, setCreateBusy] = useState(false);
  const [createErr, setCreateErr] = useState("");
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const [suggestion, setSuggestion] = useState<CategoryOption | null>(null);
  const [suggestSource, setSuggestSource] = useState<"cache" | "history" | "ai" | null>(
    null,
  );
  const [suggestDebug, setSuggestDebug] = useState<CategorySuggestDebug | null>(null);
  const [debugOpen, setDebugOpen] = useState(false);
  const [suggestLoading, setSuggestLoading] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [menuNode, setMenuNode] = useState<HTMLDivElement | null>(null);
  // Portaled menus sit outside Dialog's DOM; register as a focus-scope branch so
  // the dialog trap does not steal focus from the search field.
  useFocusScopeBranch(menuNode);
  const setMenuRefs = useCallback((node: HTMLDivElement | null) => {
    menuRef.current = node;
    setMenuNode(node);
  }, []);
  const menuWidth = trigger === "pill" ? 248 : 280;
  const suggestId = suggestFor && "id" in suggestFor ? suggestFor.id ?? null : null;
  const suggestDraft =
    suggestFor && "draft" in suggestFor && suggestFor.draft ? suggestFor.draft : null;
  const suggestDraftKey = suggestDraft
    ? [
        suggestDraft.date || "",
        suggestDraft.title,
        String(suggestDraft.amount),
        suggestDraft.account || "",
        suggestDraft.notes || "",
      ].join("\u0001")
    : "";
  const suggestEnabled =
    suggestId != null ||
    (Boolean(suggestDraft?.title?.trim()) && Number.isFinite(suggestDraft?.amount));

  const placeMenu = useCallback(() => {
    const btn = btnRef.current;
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    const estimatedH = creating ? 360 : 320;
    const spaceBelow = window.innerHeight - r.bottom - 8;
    const spaceAbove = r.top - 8;
    const openUp =
      preferAbove || (spaceBelow < estimatedH && spaceAbove > spaceBelow);
    let top = openUp
      ? Math.max(8, r.top - estimatedH - 6)
      : r.bottom + 6;
    let left = trigger === "pill" ? r.right - menuWidth : r.left;
    left = Math.min(Math.max(8, left), window.innerWidth - menuWidth - 8);
    if (!openUp && top + estimatedH > window.innerHeight - 8) {
      top = Math.max(8, window.innerHeight - estimatedH - 8);
    }
    setMenuPos({ top, left });
  }, [creating, menuWidth, preferAbove, trigger]);

  useLayoutEffect(() => {
    if (!open) {
      setMenuPos(null);
      return;
    }
    placeMenu();
    const onReposition = () => placeMenu();
    window.addEventListener("resize", onReposition);
    // Capture scroll from the virtualized list too.
    window.addEventListener("scroll", onReposition, true);
    return () => {
      window.removeEventListener("resize", onReposition);
      window.removeEventListener("scroll", onReposition, true);
    };
  }, [open, placeMenu]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (rootRef.current?.contains(t) || menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      if (creating) {
        setCreating(false);
        setCreateErr("");
        return;
      }
      setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, creating]);

  useEffect(() => {
    if (!open) {
      setCreating(false);
      setCreateErr("");
      setNewName("");
      setNewIcon("📦");
      setSuggestion(null);
      setSuggestSource(null);
      setSuggestLoading(false);
      // Keep suggestDebug so the inspect dialog still works if the menu closed.
    }
  }, [open]);

  useEffect(() => {
    if (!open || !suggestEnabled) return;
    const hasId = suggestId != null;

    let cancelled = false;
    const ac = new AbortController();
    setSuggestLoading(true);
    setSuggestion(null);
    setSuggestSource(null);
    setSuggestDebug(null);

    void (async () => {
      try {
        const payload = hasId
          ? { ids: [suggestId], includeCategorized: true }
          : {
              drafts: [
                {
                  client_id: -1,
                  date: suggestDraft!.date,
                  title: suggestDraft!.title,
                  amount: suggestDraft!.amount,
                  account: suggestDraft!.account || "",
                  notes: suggestDraft!.notes || "",
                },
              ],
              includeCategorized: true,
            };
        const res = await fetch("/api/transactions/suggest-category", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: ac.signal,
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (data.debug && typeof data.debug === "object") {
          setSuggestDebug(data.debug as CategorySuggestDebug);
        }
        if (!res.ok) {
          setSuggestion(null);
          setSuggestSource(null);
          return;
        }
        const row = Array.isArray(data.suggestions) ? data.suggestions[0] : null;
        const id = Number(row?.category_id);
        if (!Number.isInteger(id) || id <= 0) {
          setSuggestion(null);
          setSuggestSource(null);
          return;
        }
        const fromList = categories.find((c) => c.id === id);
        setSuggestion(
          fromList || {
            id,
            name: String(row.category_name || "Suggested"),
            icon: String(row.category_icon || "✨"),
            kind: String(row.category_kind || "expense"),
          },
        );
        setSuggestSource(normalizeSuggestSource(String(row?.source || "")));
      } catch (e) {
        if (cancelled || (e instanceof DOMException && e.name === "AbortError")) return;
        setSuggestion(null);
        setSuggestSource(null);
        setSuggestDebug(null);
      } finally {
        if (!cancelled) setSuggestLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      ac.abort();
    };
  }, [open, suggestEnabled, suggestId, suggestDraftKey, suggestDraft, categories]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = needle
      ? categories.filter(
          (c) => c.name.toLowerCase().includes(needle) || c.icon.toLowerCase().includes(needle),
        )
      : categories.slice();
    return list.sort((a, b) => {
      const ex = Number(!!a.excluded) - Number(!!b.excluded);
      if (ex !== 0) return ex;
      return a.name.localeCompare(b.name);
    });
  }, [categories, q]);

  const exactMatch = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return null;
    return categories.find((c) => c.name.toLowerCase() === needle) || null;
  }, [categories, q]);

  const createCategory = async (name: string, icon = "📦") => {
    const trimmed = name.trim();
    if (!trimmed || createBusy) return;
    setCreateBusy(true);
    setCreateErr("");
    try {
      const res = await fetch("/api/categories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed, icon: icon.trim() || "📦", kind: "expense" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not create.");
      const cat: CategoryOption = {
        id: Number(data.id),
        name: String(data.name || trimmed),
        icon: String(data.icon || icon || "📦"),
        kind: String(data.kind || "expense"),
      };
      onCreated?.(cat);
      onPick(cat);
      setOpen(false);
      setQ("");
      setCreating(false);
      setNewName("");
      setNewIcon("📦");
    } catch (e) {
      setCreateErr(String((e as Error).message || e));
    } finally {
      setCreateBusy(false);
    }
  };

  const menu =
    open && menuPos
      ? createPortal(
          // FocusScope pauses the parent Dialog trap while this menu is open so
          // typeahead can keep focus (useFocusScopeBranch alone registers too late
          // for the initial autofocus race).
          <FocusScope
            asChild
            trapped={false}
            onMountAutoFocus={(event) => {
              event.preventDefault();
              if (!creating) searchRef.current?.focus({ preventScroll: true });
            }}
            onUnmountAutoFocus={(event) => {
              // Don't yank focus back to the trigger when the user clicked another
              // field in the dialog (amount, notes, etc.).
              event.preventDefault();
            }}
          >
          <DismissableLayerBranch
            ref={setMenuRefs}
            data-finn-picker-menu=""
            className={cn(
              // pointer-events-auto: modal dialogs set body to pointer-events:none.
              // Branch: keep dialogs from treating menu clicks as outside dismiss.
              "fixed z-[200] overflow-hidden rounded-xl border border-border bg-card pointer-events-auto shadow-[0_8px_28px_rgba(16,24,40,0.12)]",
              trigger === "pill" ? "w-[15.5rem]" : "w-[17.5rem]",
            )}
            style={{ top: menuPos.top, left: menuPos.left }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <div className="border-b border-border bg-card p-2">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  ref={searchRef}
                  className="finn-search-input h-8 bg-background pr-2 pl-8 text-xs"
                  placeholder="Search categories"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && q.trim() && !exactMatch) {
                      e.preventDefault();
                      void createCategory(q.trim());
                    }
                  }}
                />
              </div>
            </div>
            <ul className="max-h-64 overflow-y-auto bg-card py-1" role="listbox">
              {suggestEnabled ? (
                <li className="border-b border-border/70">
                  {suggestLoading ? (
                    <div className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
                      <Sparkles className="size-3.5 shrink-0 animate-pulse" />
                      <span className="finn-text-shimmer">Suggesting…</span>
                    </div>
                  ) : suggestion ? (
                    <CategorySuggestHint
                      name={suggestion.name}
                      icon={suggestion.icon}
                      source={suggestSource}
                      selected={categoryId === suggestion.id}
                      onAccept={() => {
                        onPick(suggestion);
                        setOpen(false);
                      }}
                      onInspect={
                        suggestDebug
                          ? () => {
                              setDebugOpen(true);
                            }
                          : undefined
                      }
                    />
                  ) : (
                    <div className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
                      {suggestDebug ? (
                        <button
                          type="button"
                          title="View AI request & response"
                          aria-label="View AI request and response"
                          className="inline-flex size-6 shrink-0 items-center justify-center rounded-md hover:bg-muted hover:text-foreground"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDebugOpen(true);
                          }}
                          onPointerDown={(e) => e.stopPropagation()}
                        >
                          <Sparkles className="size-3.5 opacity-60" />
                        </button>
                      ) : (
                        <Sparkles className="size-3.5 shrink-0 opacity-60" />
                      )}
                      <span>No suggestion</span>
                    </div>
                  )}
                </li>
              ) : null}
              <li>
                <button
                  type="button"
                  className={cn(
                    "flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs hover:bg-muted",
                    categoryId == null && "bg-muted/70 font-medium",
                  )}
                  // pointerdown: finish the pick before dialog focus/scroll can
                  // reposition this portaled menu and swallow the click.
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onPick(null);
                    setOpen(false);
                  }}
                >
                  <span className="text-muted-foreground">•</span>
                  Uncategorized
                </button>
              </li>
              {filtered.map((c) => {
                const style = categoryStyle(c.name);
                return (
                  <li key={c.id}>
                    <button
                      type="button"
                      className={cn(
                        "flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs hover:bg-muted",
                        categoryId === c.id && "bg-muted/70 font-medium",
                        c.excluded && "text-[color:var(--excluded-category-text)]",
                      )}
                      onPointerDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onPick(c);
                        setOpen(false);
                      }}
                    >
                      <span
                        className="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[0.625rem]"
                        style={{ background: style.bg, color: style.fg }}
                      >
                        {c.icon || "•"}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{c.name}</span>
                      {c.excluded ? (
                        <span
                          className="shrink-0 rounded-full px-1.5 py-0.5 text-[0.625rem] font-semibold uppercase tracking-wide"
                          style={{
                            background: "var(--excluded-category)",
                            color: "var(--excluded-category-fg)",
                          }}
                        >
                          Excluded
                        </span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
              {filtered.length === 0 && !q.trim() && (
                <li className="px-3 py-3 text-center text-xs text-muted-foreground">No matches</li>
              )}
              {q.trim() && !exactMatch ? (
                <li>
                  <button
                    type="button"
                    disabled={createBusy}
                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs font-medium text-foreground hover:bg-muted disabled:opacity-50"
                    onPointerDown={(e) => {
                      if (createBusy) return;
                      e.preventDefault();
                      e.stopPropagation();
                      void createCategory(q.trim());
                    }}
                  >
                    <Plus className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate">Create &ldquo;{q.trim()}&rdquo;</span>
                  </button>
                </li>
              ) : null}
            </ul>
            <div className="border-t border-border bg-card p-2">
              {creating ? (
                <div className="space-y-2">
                  <div className="flex gap-1.5">
                    <EmojiPickerField
                      value={newIcon}
                      onChange={setNewIcon}
                      aria-label="Icon"
                      triggerClassName="h-8 w-10 shrink-0 rounded-md text-base"
                    />
                    <Input
                      autoFocus
                      className="h-8 min-w-0 flex-1 bg-background text-xs"
                      placeholder="Category name"
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void createCategory(newName, newIcon);
                        }
                      }}
                    />
                  </div>
                  {createErr ? <p className="text-[0.6875rem] text-bad">{createErr}</p> : null}
                  <div className="flex justify-end gap-1.5">
                    <button
                      type="button"
                      className="rounded-md px-2 py-1 text-[0.6875rem] text-muted-foreground hover:bg-muted"
                      onClick={() => {
                        setCreating(false);
                        setCreateErr("");
                      }}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={createBusy || !newName.trim()}
                      className="rounded-md bg-foreground px-2 py-1 text-[0.6875rem] font-medium text-background disabled:opacity-40"
                      onClick={() => void createCategory(newName, newIcon)}
                    >
                      {createBusy ? "Saving…" : "Add"}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                  onClick={() => {
                    setCreating(true);
                    setNewName(q.trim());
                    setCreateErr("");
                  }}
                >
                  <Plus className="size-3.5 shrink-0" />
                  New category
                </button>
              )}
            </div>
          </DismissableLayerBranch>
          </FocusScope>,
          document.body,
        )
      : null;

  return (
    <div
      ref={rootRef}
      className={cn(
        "relative shrink-0 items-center",
        trigger === "field" ? "flex w-full" : "inline-flex",
        className,
      )}
    >
      <CategorySuggestDebugDialog
        open={debugOpen}
        onOpenChange={setDebugOpen}
        debug={suggestDebug}
      />
      <button
        ref={btnRef}
        type="button"
        tabIndex={tabIndex}
        className={cn(
          "outline-none ring-offset-background transition focus-visible:ring-2 focus-visible:ring-ring",
          trigger === "button" &&
            "inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs font-medium hover:bg-muted",
          trigger === "field" &&
            "inline-flex h-9 w-full items-center justify-between gap-1.5 rounded-lg border border-border bg-secondary/40 px-3 text-[0.8125rem] hover:bg-muted",
          trigger === "pill" &&
            "inline-flex h-5 items-center rounded-full p-0 leading-none hover:brightness-[0.97]",
        )}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
          setQ("");
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={
          trigger === "button"
            ? "Set category"
            : trigger === "field"
              ? "Category"
              : "Change category"
        }
      >
        {trigger === "button" ? (
          <>
            <span>Set category</span>
            <ChevronDown className="size-3.5 text-muted-foreground" />
          </>
        ) : trigger === "field" ? (
          <>
            <span className="inline-flex min-w-0 flex-1 items-center gap-1.5 truncate">
              <span className="shrink-0 text-[0.8125rem] leading-none">
                {categoryIcon || "•"}
              </span>
              <span
                className={cn(
                  "truncate",
                  !categoryName?.trim() && "text-muted-foreground",
                )}
              >
                {categoryName?.trim() || "Uncategorized"}
              </span>
            </span>
            <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
          </>
        ) : (
          <CategoryPill name={categoryName} icon={categoryIcon} />
        )}
      </button>
      {menu}
    </div>
  );
}

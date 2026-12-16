"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DismissableLayerBranch } from "@radix-ui/react-dismissable-layer";
import { FocusScope, useFocusScopeBranch } from "@radix-ui/react-focus-scope";
import { ChevronDown, Plus, Search, Wallet } from "lucide-react";
import {
  ACCOUNT_TYPE_LABELS,
  ACCOUNT_TYPES,
  CONNECTED_ACCOUNT_TYPES,
  isAccountType,
  isManualAccount,
  type AccountType,
} from "@/lib/account-types";
import { Input } from "@/components/ui/input";
import { SimpleSelect } from "@/components/ui/simple-select";
import { DEFAULT_TAG_COLOR, tagContrastText } from "@/lib/tag-colors";
import { cn } from "@/lib/utils";

export type AccountOption = {
  id: number;
  name: string;
  account_type?: string;
  archived?: boolean;
  color?: string | null;
};

const TYPE_OPTIONS = CONNECTED_ACCOUNT_TYPES.map((value) => ({
  value,
  label: ACCOUNT_TYPE_LABELS[value],
}));

function accountBucket(a: AccountOption): AccountType {
  if (isManualAccount(a)) return "manual";
  return isAccountType(a.account_type) ? a.account_type : "other";
}

export function AccountPill({
  name,
  color,
  className,
}: {
  name?: string | null;
  color?: string | null;
  className?: string;
}) {
  const label = name?.trim() || "No account";
  const hasAccount = Boolean(name?.trim());
  const bg = hasAccount ? color || DEFAULT_TAG_COLOR : undefined;
  return (
    <span
      className={cn(
        "inline-flex h-5 max-w-[11rem] items-center gap-1 truncate rounded-full px-2 text-[0.625rem] leading-none font-semibold tracking-[0.02em]",
        hasAccount
          ? undefined
          : "bg-muted font-medium normal-case text-muted-foreground",
        className,
      )}
      style={
        hasAccount
          ? {
              background: bg,
              color: tagContrastText(bg),
            }
          : undefined
      }
      title={label}
    >
      <Wallet className="size-2.5 shrink-0 opacity-70" />
      <span className="truncate leading-none">{label}</span>
    </span>
  );
}

export function AccountPicker({
  accounts,
  accountName,
  onPick,
  onCreated,
  trigger = "pill",
  preferAbove = false,
  allowCreate = true,
  emptyLabel = "No account",
  className,
}: {
  accounts: AccountOption[];
  accountName?: string | null;
  onPick: (account: AccountOption | null) => void;
  onCreated?: (account: AccountOption) => void;
  /** Pill = row chip; button = bulk control; field = form/detail control. */
  trigger?: "pill" | "button" | "field";
  preferAbove?: boolean;
  /** When false, hide in-menu create (e.g. Copilot import uses its own create panel). */
  allowCreate?: boolean;
  emptyLabel?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newType, setNewType] = useState<AccountType>("depository");
  const [createBusy, setCreateBusy] = useState(false);
  const [createErr, setCreateErr] = useState("");
  const [openTypes, setOpenTypes] = useState<Partial<Record<AccountType, boolean>>>({});
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [menuNode, setMenuNode] = useState<HTMLDivElement | null>(null);
  useFocusScopeBranch(menuNode);
  const setMenuRefs = useCallback((node: HTMLDivElement | null) => {
    menuRef.current = node;
    setMenuNode(node);
  }, []);
  const menuWidth = trigger === "pill" ? 300 : 340;
  const selectedName = (accountName || "").trim();
  const selected = useMemo(
    () => accounts.find((a) => a.name === selectedName) || null,
    [accounts, selectedName],
  );
  const selectedColor = selected?.color || DEFAULT_TAG_COLOR;

  const placeMenu = useCallback(() => {
    const btn = btnRef.current;
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    const estimatedH = creating ? 440 : 420;
    const spaceBelow = window.innerHeight - r.bottom - 8;
    const spaceAbove = r.top - 8;
    const openUp = preferAbove || (spaceBelow < estimatedH && spaceAbove > spaceBelow);
    let top = openUp ? Math.max(8, r.top - estimatedH - 6) : r.bottom + 6;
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
      setNewType("depository");
      setOpenTypes({});
    }
  }, [open]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = needle
      ? accounts.filter(
          (a) =>
            a.name.toLowerCase().includes(needle) ||
            (a.account_type || "").toLowerCase().includes(needle) ||
            ACCOUNT_TYPE_LABELS[accountBucket(a)].toLowerCase().includes(needle),
        )
      : accounts.slice();
    return list.sort((a, b) => {
      // Active ledger → archived within a type group.
      const ar = Number(!!a.archived) - Number(!!b.archived);
      if (ar !== 0) return ar;
      return a.name.localeCompare(b.name);
    });
  }, [accounts, q]);

  const grouped = useMemo(() => {
    const byType = new Map<AccountType, AccountOption[]>();
    for (const a of filtered) {
      const type = accountBucket(a);
      const rows = byType.get(type);
      if (rows) rows.push(a);
      else byType.set(type, [a]);
    }
    return ACCOUNT_TYPES.map((type) => ({ type, rows: byType.get(type) || [] })).filter(
      (g) => g.rows.length > 0,
    );
  }, [filtered]);

  const searching = Boolean(q.trim());

  const isTypeOpen = useCallback(
    (type: AccountType) => searching || openTypes[type] !== false,
    [openTypes, searching],
  );

  const toggleType = useCallback((type: AccountType) => {
    setOpenTypes((prev) => ({ ...prev, [type]: prev[type] === false }));
  }, []);

  const exactMatch = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return null;
    return accounts.find((a) => a.name.toLowerCase() === needle) || null;
  }, [accounts, q]);

  const createAccount = async (name: string, account_type: AccountType = newType) => {
    const trimmed = name.trim();
    if (!trimmed || createBusy) return;
    setCreateBusy(true);
    setCreateErr("");
    try {
      const res = await fetch("/api/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmed,
          account_type,
          archived: false,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not create.");
      const account: AccountOption = {
        id: Number(data.id),
        name: String(data.name || trimmed),
        account_type: String(data.account_type || account_type),
        archived: !!data.archived,
        color: typeof data.color === "string" ? data.color : DEFAULT_TAG_COLOR,
      };
      onCreated?.(account);
      onPick(account);
      setOpen(false);
      setQ("");
      setCreating(false);
      setNewName("");
      setNewType("depository");
    } catch (e) {
      setCreateErr(String((e as Error).message || e));
    } finally {
      setCreateBusy(false);
    }
  };

  const menu =
    open && menuPos
      ? createPortal(
          <FocusScope
            asChild
            trapped={false}
            onMountAutoFocus={(event) => {
              event.preventDefault();
              if (!creating) searchRef.current?.focus({ preventScroll: true });
            }}
            onUnmountAutoFocus={(event) => {
              event.preventDefault();
            }}
          >
          <DismissableLayerBranch
            ref={setMenuRefs}
            data-finn-picker-menu=""
            className={cn(
              // pointer-events-auto: modal dialogs set body to pointer-events:none.
              // Branch: keep dialogs from treating menu clicks as outside dismiss.
              "fixed z-[120] overflow-hidden rounded-xl border border-border bg-card pointer-events-auto shadow-[0_8px_28px_rgba(16,24,40,0.12)]",
              trigger === "pill" ? "w-[18.75rem]" : "w-[21.25rem]",
            )}
            style={{ top: menuPos.top, left: menuPos.left }}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <div className="border-b border-border bg-card p-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  ref={searchRef}
                  className="finn-search-input h-9 bg-background pr-2 pl-8 text-[0.8125rem]"
                  placeholder="Search accounts"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  onKeyDown={(e) => {
                    if (allowCreate && e.key === "Enter" && q.trim() && !exactMatch) {
                      e.preventDefault();
                      void createAccount(q.trim());
                    }
                  }}
                />
              </div>
            </div>
            <div className="max-h-80 overflow-y-auto bg-card py-1" role="listbox">
              <button
                type="button"
                className={cn(
                  "flex w-full items-center gap-2 px-3 py-2 text-left text-[0.8125rem] hover:bg-muted",
                  !selectedName && "bg-muted/70 font-medium",
                )}
                onClick={() => {
                  onPick(null);
                  setOpen(false);
                }}
              >
                <span className="size-2.5 shrink-0 rounded-full bg-muted-foreground/35" />
                {emptyLabel}
              </button>
              {grouped.map(({ type, rows }) => {
                const typeOpen = isTypeOpen(type);
                return (
                  <div key={type} className="mt-0.5">
                    <button
                      type="button"
                      className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-[0.6875rem] font-medium tracking-wide text-muted-foreground hover:bg-muted/60"
                      onClick={() => toggleType(type)}
                      aria-expanded={typeOpen}
                    >
                      <ChevronDown
                        className={cn(
                          "size-3 shrink-0 transition-transform",
                          typeOpen ? "rotate-0" : "-rotate-90",
                        )}
                      />
                      <span className="min-w-0 flex-1 truncate">{ACCOUNT_TYPE_LABELS[type]}</span>
                      <span className="shrink-0 tabular-nums text-muted-foreground/80">
                        {rows.length}
                      </span>
                    </button>
                    {typeOpen
                      ? rows.map((a) => {
                          const active = selectedName === a.name;
                          const dot = a.color || DEFAULT_TAG_COLOR;
                          return (
                            <button
                              key={a.id}
                              type="button"
                              className={cn(
                                "flex w-full items-center gap-2 py-2 pr-3 pl-7 text-left text-[0.8125rem] hover:bg-muted",
                                active && "bg-muted/70 font-medium",
                                a.archived && "text-muted-foreground",
                              )}
                              onClick={() => {
                                onPick(a);
                                setOpen(false);
                              }}
                            >
                              <span
                                className="size-2.5 shrink-0 rounded-full ring-1 ring-black/10"
                                style={{ background: dot }}
                                aria-hidden
                              />
                              <span className="min-w-0 flex-1 truncate">{a.name}</span>
                              {a.archived ? (
                                <span className="shrink-0 text-[0.625rem] font-semibold uppercase tracking-wide text-muted-foreground">
                                  Archived
                                </span>
                              ) : null}
                            </button>
                          );
                        })
                      : null}
                  </div>
                );
              })}
              {filtered.length === 0 && !q.trim() ? (
                <p className="px-3 py-4 text-center text-[0.8125rem] text-muted-foreground">
                  No accounts
                </p>
              ) : null}
              {filtered.length === 0 && q.trim() ? (
                <p className="px-3 py-3 text-center text-[0.8125rem] text-muted-foreground">
                  No matches
                </p>
              ) : null}
              {allowCreate && q.trim() && !exactMatch ? (
                <button
                  type="button"
                  disabled={createBusy}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-[0.8125rem] font-medium text-foreground hover:bg-muted disabled:opacity-50"
                  onClick={() => void createAccount(q.trim())}
                >
                  <Plus className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate">Create &ldquo;{q.trim()}&rdquo;</span>
                </button>
              ) : null}
            </div>

            {allowCreate ? (
              <div className="border-t border-border bg-card p-2">
                {creating ? (
                  <div className="space-y-2">
                    <Input
                      autoFocus
                      className="h-8 bg-background text-xs"
                      placeholder="Account name"
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void createAccount(newName, newType);
                        }
                      }}
                    />
                    <SimpleSelect
                      value={newType}
                      onValueChange={(v) => setNewType(v as AccountType)}
                      options={TYPE_OPTIONS}
                      className="h-8 text-xs"
                      contentClassName="z-[130]"
                    />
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
                        onClick={() => void createAccount(newName, newType)}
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
                    New account
                  </button>
                )}
              </div>
            ) : null}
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
      <button
        ref={btnRef}
        type="button"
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
          trigger === "button" ? "Set account" : trigger === "field" ? "Account" : "Change account"
        }
      >
        {trigger === "button" ? (
          <>
            <span>Set account</span>
            <ChevronDown className="size-3.5 text-muted-foreground" />
          </>
        ) : trigger === "field" ? (
          <>
            <span className="flex min-w-0 items-center gap-2">
              {selectedName ? (
                <span
                  className="size-2.5 shrink-0 rounded-full ring-1 ring-black/10"
                  style={{ background: selectedColor }}
                  aria-hidden
                />
              ) : null}
              <span className={cn("min-w-0 truncate", !selectedName && "text-muted-foreground")}>
                {selectedName || emptyLabel}
              </span>
            </span>
            <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
          </>
        ) : (
          <AccountPill name={selectedName || null} color={selected?.color} />
        )}
      </button>
      {menu}
    </div>
  );
}

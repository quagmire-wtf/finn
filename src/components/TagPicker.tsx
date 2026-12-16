"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DismissableLayerBranch } from "@radix-ui/react-dismissable-layer";
import { FocusScope, useFocusScopeBranch } from "@radix-ui/react-focus-scope";
import { ChevronDown, Plus, X } from "lucide-react";
import { FinnColorPicker } from "@/components/FinnColorPicker";
import { Input } from "@/components/ui/input";
import { DEFAULT_TAG_COLOR, tagContrastText } from "@/lib/tag-colors";
import { cn } from "@/lib/utils";

export type TagOption = { id: number; name: string; color: string };

export function TagPill({
  tag,
  className,
  onRemove,
}: {
  tag: TagOption;
  className?: string;
  onRemove?: () => void;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-5 max-w-[9rem] items-center gap-1 truncate rounded-full px-2 text-[0.625rem] leading-none font-semibold tracking-[0.02em]",
        className,
      )}
      style={{
        background: tag.color || DEFAULT_TAG_COLOR,
        color: tagContrastText(tag.color),
      }}
      title={tag.name}
    >
      <span className="truncate leading-none">{tag.name}</span>
      {onRemove ? (
        <button
          type="button"
          className="rounded-full p-0.5 hover:bg-black/10"
          aria-label={`Remove ${tag.name}`}
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
        >
          <X className="size-2.5" />
        </button>
      ) : null}
    </span>
  );
}

const MENU_WIDTH = 272;

export function TagPicker({
  tags,
  selected,
  onChange,
  onCreated,
  trigger = "chips",
  preferAbove = false,
  /** When true, chip row stays on one line (transaction list). */
  nowrap = false,
  className,
}: {
  tags: TagOption[];
  selected: TagOption[];
  onChange: (next: TagOption[]) => void;
  onCreated?: (tag: TagOption) => void;
  /** chips = row pills + add; button = bulk action-bar control. */
  trigger?: "chips" | "button";
  preferAbove?: boolean;
  nowrap?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [newColor, setNewColor] = useState(DEFAULT_TAG_COLOR);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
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
  const selectedIds = useMemo(() => new Set(selected.map((t) => t.id)), [selected]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = needle
      ? tags.filter((t) => t.name.toLowerCase().includes(needle))
      : tags.slice();
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }, [tags, q]);

  const exactMatch = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return null;
    return tags.find((t) => t.name.toLowerCase() === needle) || null;
  }, [tags, q]);

  const placeMenu = useCallback(() => {
    const btn = btnRef.current;
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    const menuEl = menuRef.current;
    const menuW = menuEl?.offsetWidth || MENU_WIDTH;
    const menuH = menuEl?.offsetHeight || 280;
    const spaceBelow = window.innerHeight - r.bottom - 8;
    const spaceAbove = r.top - 8;
    const openUp = preferAbove || (spaceBelow < menuH && spaceAbove > spaceBelow);
    // Tag control sits on the right of the row; grow left from the button.
    let left = trigger === "button" ? r.left : r.right - menuW;
    left = Math.min(Math.max(8, left), window.innerWidth - menuW - 8);
    let top = openUp ? Math.max(8, r.top - menuH - 6) : r.bottom + 6;
    if (!openUp && top + menuH > window.innerHeight - 8) {
      top = Math.max(8, window.innerHeight - menuH - 8);
    }
    if (openUp && top < 8) top = 8;
    setMenuPos({ top, left });
  }, [preferAbove, trigger]);

  useLayoutEffect(() => {
    if (!open) {
      setMenuPos(null);
      return;
    }
    placeMenu();
    // Remeasure after the portal mounts so real menu width/height clamp correctly.
    const raf = window.requestAnimationFrame(() => placeMenu());
    const onReposition = () => placeMenu();
    window.addEventListener("resize", onReposition);
    window.addEventListener("scroll", onReposition, true);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", onReposition);
      window.removeEventListener("scroll", onReposition, true);
    };
  }, [open, placeMenu, filtered.length, q]);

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
      setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const toggle = (tag: TagOption) => {
    if (selectedIds.has(tag.id)) {
      onChange(selected.filter((t) => t.id !== tag.id));
    } else {
      onChange([...selected, tag]);
    }
  };

  const createTag = async (name: string) => {
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setErr("");
    try {
      const res = await fetch("/api/tags", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed, color: newColor }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not create tag.");
      const fromList = Array.isArray(data.tags)
        ? (data.tags as TagOption[]).find((t) => Number(t.id) === Number(data.id))
        : undefined;
      const tag: TagOption = fromList || {
        id: Number(data.id),
        name: trimmed,
        color: newColor,
      };
      onCreated?.(tag);
      if (!selectedIds.has(tag.id)) onChange([...selected, tag]);
      setQ("");
      setNewColor(DEFAULT_TAG_COLOR);
    } catch (e) {
      setErr(String((e as Error).message || e));
    } finally {
      setBusy(false);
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
              searchRef.current?.focus({ preventScroll: true });
            }}
            onUnmountAutoFocus={(event) => {
              event.preventDefault();
            }}
          >
          <DismissableLayerBranch
            ref={setMenuRefs}
            data-finn-picker-menu=""
            className="fixed z-[200] w-[17rem] overflow-hidden rounded-xl border border-border bg-card pointer-events-auto shadow-[0_8px_28px_rgba(16,24,40,0.12)]"
            style={{ top: menuPos.top, left: menuPos.left }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="border-b border-border bg-card p-2">
              <Input
                ref={searchRef}
                className="finn-search-input h-8 bg-background text-xs"
                placeholder="Search or create"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && q.trim() && !exactMatch) {
                    e.preventDefault();
                    void createTag(q.trim());
                  }
                }}
              />
            </div>
            <ul className="max-h-48 overflow-y-auto bg-card py-1">
              {filtered.map((t) => (
                <li key={t.id}>
                  <button
                    type="button"
                    className={cn(
                      "flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs hover:bg-muted",
                      selectedIds.has(t.id) && "bg-muted/70 font-medium",
                    )}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      toggle(t);
                    }}
                  >
                    <span
                      className="size-2.5 shrink-0 rounded-full"
                      style={{ background: t.color || DEFAULT_TAG_COLOR }}
                    />
                    <span className="min-w-0 flex-1 truncate">{t.name}</span>
                    {selectedIds.has(t.id) ? (
                      <span className="text-[0.625rem] text-muted-foreground">On</span>
                    ) : null}
                  </button>
                </li>
              ))}
              {filtered.length === 0 && !q.trim() ? (
                <li className="px-3 py-3 text-center text-xs text-muted-foreground">
                  No tags yet
                </li>
              ) : null}
              {q.trim() && !exactMatch ? (
                <li className="border-t border-border">
                  <div className="flex items-center justify-between gap-2 bg-card px-3 pt-2 pb-1">
                    <p className="text-[0.625rem] font-medium uppercase tracking-wide text-muted-foreground">
                      Color
                    </p>
                    <FinnColorPicker
                      compact
                      label="New tag color"
                      value={newColor}
                      onChange={setNewColor}
                      align="end"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs font-medium hover:bg-muted disabled:opacity-50"
                    onPointerDown={(e) => {
                      if (busy) return;
                      e.preventDefault();
                      e.stopPropagation();
                      void createTag(q.trim());
                    }}
                  >
                    <Plus className="size-3.5 shrink-0 text-muted-foreground" />
                    Create &quot;{q.trim()}&quot;
                  </button>
                </li>
              ) : null}
            </ul>
            {err ? (
              <p className="border-t border-border bg-card px-3 py-2 text-[0.6875rem] text-bad">
                {err}
              </p>
            ) : null}
          </DismissableLayerBranch>
          </FocusScope>,
          document.body,
        )
      : null;

  const openMenu = (e: { stopPropagation: () => void }) => {
    e.stopPropagation();
    setOpen((o) => !o);
    setQ("");
    setNewColor(DEFAULT_TAG_COLOR);
    setErr("");
  };

  return (
    <div ref={rootRef} className={cn("relative inline-flex items-center", className)}>
      {trigger === "button" ? (
        <button
          ref={btnRef}
          type="button"
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs font-medium outline-none ring-offset-background transition hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
          onClick={openMenu}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label="Set tags"
        >
          <span>Set tags</span>
          <ChevronDown className="size-3.5 text-muted-foreground" />
        </button>
      ) : (
        <div
          className={cn(
            "flex items-center gap-1.5",
            nowrap ? "max-w-full flex-nowrap overflow-hidden" : "flex-wrap",
          )}
        >
          {selected.map((t) => (
            <TagPill
              key={t.id}
              tag={t}
              className={nowrap ? "shrink-0" : undefined}
              onRemove={() => onChange(selected.filter((x) => x.id !== t.id))}
            />
          ))}
          <button
            ref={btnRef}
            type="button"
            className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full border border-dashed border-border px-2 text-[0.625rem] leading-none font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={openMenu}
          >
            <Plus className="size-3 shrink-0" />
            Tag
          </button>
        </div>
      )}
      {menu}
    </div>
  );
}

/**
 * TagChips: compact tag row for list views.
 * Shows each tag as a removable pill plus the TagPicker add control.
 */
export function TagChips({
  tags,
  allTags,
  onChange,
  onCreated,
  className,
}: {
  tags: TagOption[];
  allTags: TagOption[];
  onChange: (next: TagOption[]) => void;
  onCreated?: (tag: TagOption) => void;
  className?: string;
}) {
  return (
    <TagPicker
      tags={allTags}
      selected={tags}
      onChange={onChange}
      onCreated={onCreated}
      nowrap
      className={cn("max-w-[7.5rem]", className)}
    />
  );
}

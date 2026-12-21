"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { GripVertical, Plus, Trash2, X } from "lucide-react";
import { AccountPicker, type AccountOption } from "@/components/AccountPicker";
import { CategoryPicker, CategoryPill, type CategoryOption } from "@/components/CategoryPicker";
import { OrAccountMatch, OrMatchField } from "@/components/OrMatchField";
import { FinnVanityComponent } from "@/components/FinnVanityComponent";
import { Shell } from "@/components/Shell";
import { TagPicker, TagPill, type TagOption } from "@/components/TagPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SimpleSelect } from "@/components/ui/simple-select";
import { Switch } from "@/components/ui/switch";
import { DetailPanelShell } from "@/components/DetailPanelShell";
import { Field, ShimmerText } from "@/components/desk";
import { money } from "@/lib/format";
import {
  formatOrList,
  parseMatchList,
  serializeMatchList,
} from "@/lib/rule-match";
import { toast } from "@/lib/toast";
import { useResizableDetailPanel } from "@/lib/use-resizable-detail-panel";
import { useEscapeToClose } from "@/lib/use-escape-to-close";
import { cn } from "@/lib/utils";

const DETAIL_WIDTH_KEY = "finn.rulesDetailWidth";

type RuleKind = "expense" | "income" | "transfer";

type RuleRow = {
  id: number;
  name: string;
  enabled: number;
  sort: number;
  title_contains: string;
  amount_min: number | null;
  amount_max: number | null;
  account: string;
  category_id: number | null;
  set_kind: RuleKind | null;
  set_title: string;
  category_name: string | null;
  category_icon: string | null;
  category_kind: string | null;
  tags: TagOption[];
};

const KIND_OPTIONS = [
  { value: "expense", label: "Expense" },
  { value: "income", label: "Income" },
  { value: "transfer", label: "Transfer" },
];

const emptyForm = {
  name: "",
  titles: [] as string[],
  amount_min: "",
  amount_max: "",
  accounts: [] as string[],
  set_kind: "" as "" | RuleKind,
  set_title: "",
  category_id: null as number | null,
  category_name: null as string | null,
  category_icon: null as string | null,
  tag_ids: [] as number[],
};

function formatAmountMatch(min: number | null, max: number | null) {
  if (min == null && max == null) return null;
  if (min != null && max != null) {
    if (min === max) return money(min);
    return `${money(min)} – ${money(max)}`;
  }
  if (min != null) return `≥ ${money(min)}`;
  return `≤ ${money(max!)}`;
}

function matchSummary(r: RuleRow) {
  const parts: string[] = [];
  const titles = parseMatchList(r.title_contains);
  if (titles.length) parts.push(`title “${formatOrList(titles)}”`);
  const amt = formatAmountMatch(r.amount_min, r.amount_max);
  if (amt) parts.push(`amount ${amt}`);
  const accts = parseMatchList(r.account);
  if (accts.length) parts.push(`account ${formatOrList(accts)}`);
  return parts.length ? parts.join(" · ") : "No match fields";
}

function actionSummary(r: RuleRow) {
  const parts: string[] = [];
  if (r.set_title?.trim()) parts.push(`title “${r.set_title.trim()}”`);
  if (r.set_kind) parts.push(r.set_kind);
  if (r.category_name) parts.push(r.category_name);
  if (r.tags.length) parts.push(r.tags.map((t) => t.name).join(", "));
  return parts.length ? parts.join(" · ") : "No actions";
}

export default function RulesPage() {
  const [rows, setRows] = useState<RuleRow[]>([]);
  const [cats, setCats] = useState<CategoryOption[]>([]);
  const [tags, setTags] = useState<TagOption[]>([]);
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [editor, setEditor] = useState<"add" | "edit" | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [formErr, setFormErr] = useState("");
  const [saving, setSaving] = useState(false);
  const [applying, setApplying] = useState(false);
  const [dragId, setDragId] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const [dragSize, setDragSize] = useState<{ width: number; height: number } | null>(null);
  const { detailWidth, splitRef, resizeHandlers } = useResizableDetailPanel(
    DETAIL_WIDTH_KEY,
    { defaultWidth: 440 },
  );
  const rowEls = useRef(new Map<number, HTMLDivElement>());
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const dragMeta = useRef<{
    from: number;
    height: number;
    offsetX: number;
    offsetY: number;
    startX: number;
    startY: number;
    /** Viewport tops at drag start (layout, pre-transform). */
    tops: number[];
    heights: number[];
  } | null>(null);
  const overIndexRef = useRef<number | null>(null);
  const commitOnEnd = useRef(false);

  const clearDrag = useCallback(() => {
    setDragId(null);
    setOverIndex(null);
    setDragSize(null);
    dragMeta.current = null;
    overIndexRef.current = null;
    commitOnEnd.current = false;
  }, []);

  const shiftY = useCallback(
    (index: number) => {
      const meta = dragMeta.current;
      if (dragId == null || overIndex == null || !meta) return 0;
      const from = meta.from;
      const to = overIndex;
      const h = meta.height;
      if (from === to) return 0;
      if (index === from) {
        if (from < to) {
          let s = 0;
          for (let j = from + 1; j <= to; j++) s += meta.heights[j] ?? h;
          return s;
        }
        let s = 0;
        for (let j = to; j < from; j++) s += meta.heights[j] ?? h;
        return -s;
      }
      if (from < to && index > from && index <= to) return -h;
      if (from > to && index >= to && index < from) return h;
      return 0;
    },
    [dragId, overIndex],
  );

  useEffect(() => {
    if (dragId == null) return;

    const indexFromY = (clientY: number) => {
      const meta = dragMeta.current;
      if (!meta) return overIndexRef.current ?? 0;
      let to = meta.tops.length - 1;
      for (let i = 0; i < meta.tops.length; i++) {
        const mid = meta.tops[i] + meta.heights[i] / 2;
        if (clientY < mid) {
          to = i;
          break;
        }
      }
      return to;
    };

    const onDragOver = (e: DragEvent) => {
      e.preventDefault();
      const meta = dragMeta.current;
      const ghost = ghostRef.current;
      if (meta && ghost) {
        const x = e.clientX - meta.offsetX;
        const y = e.clientY - meta.offsetY;
        ghost.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      }
      const next = indexFromY(e.clientY);
      if (overIndexRef.current !== next) {
        overIndexRef.current = next;
        setOverIndex(next);
      }
    };

    window.addEventListener("dragover", onDragOver);
    return () => window.removeEventListener("dragover", onDragOver);
  }, [dragId]);

  const draggedRow = dragId != null ? rows.find((r) => r.id === dragId) : null;

  useEffect(() => {
    if (dragId == null || !dragMeta.current || !ghostRef.current) return;
    const { startX, startY } = dragMeta.current;
    ghostRef.current.style.transform = `translate3d(${startX}px, ${startY}px, 0)`;
  }, [dragId]);

  const load = useCallback(async () => {
    try {
      const [r, c, t, a] = await Promise.all([
        fetch("/api/rules").then((x) => x.json()),
        fetch("/api/categories").then((x) => x.json()),
        fetch("/api/tags?light=1").then((x) => x.json()),
        fetch("/api/accounts?light=1").then((x) => x.json()),
      ]);
      setRows(r.rules || []);
      setCats(c.categories || []);
      setTags(t.tags || []);
      setAccounts(a.accounts || []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load().catch((e) => {
      setErr(String(e.message || e));
      setLoading(false);
    });
  }, [load]);

  const selectedTags = useMemo(
    () => tags.filter((t) => form.tag_ids.includes(t.id)),
    [tags, form.tag_ids],
  );

  const filteredCats = useMemo(() => {
    if (!form.set_kind) return cats;
    return cats.filter((c) => c.kind === form.set_kind);
  }, [cats, form.set_kind]);

  const closeEditor = () => {
    setEditor(null);
    setEditingId(null);
    setFormErr("");
    setForm(emptyForm);
  };

  useEscapeToClose({
    active: editor != null,
    onClose: closeEditor,
  });

  const openAdd = () => {
    setForm(emptyForm);
    setEditingId(null);
    setFormErr("");
    setEditor("add");
  };

  const openEdit = (r: RuleRow) => {
    setForm({
      name: r.name,
      titles: parseMatchList(r.title_contains),
      amount_min: r.amount_min != null ? String(r.amount_min) : "",
      amount_max: r.amount_max != null ? String(r.amount_max) : "",
      accounts: parseMatchList(r.account),
      set_kind: r.set_kind || "",
      set_title: r.set_title || "",
      category_id: r.category_id,
      category_name: r.category_name,
      category_icon: r.category_icon,
      tag_ids: r.tags.map((t) => t.id),
    });
    setEditingId(r.id);
    setFormErr("");
    setEditor("edit");
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr("");
    const name = form.name.trim();
    if (!name) return setFormErr("Name is required.");

    const payload = {
      name,
      title_contains: serializeMatchList(form.titles),
      amount_min: form.amount_min === "" ? null : Number(form.amount_min),
      amount_max: form.amount_max === "" ? null : Number(form.amount_max),
      account: serializeMatchList(form.accounts),
      set_kind: form.set_kind || null,
      set_title: form.set_title,
      category_id: form.category_id,
      tag_ids: form.tag_ids,
    };

    setSaving(true);
    try {
      const res =
        editor === "edit" && editingId != null
          ? await fetch("/api/rules", {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ id: editingId, ...payload }),
            })
          : await fetch("/api/rules", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload),
            });
      const data = await res.json();
      if (!res.ok) return setFormErr(data.error || "Could not save.");
      setRows(data.rules || []);
      closeEditor();
    } finally {
      setSaving(false);
    }
  };

  const toggleEnabled = async (r: RuleRow, enabled: boolean) => {
    setRows((list) => list.map((row) => (row.id === r.id ? { ...row, enabled: enabled ? 1 : 0 } : row)));
    const res = await fetch("/api/rules", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: r.id, enabled }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setErr(data.error || "Could not update rule.");
      await load();
      return;
    }
    setRows(data.rules || []);
  };

  const remove = async (id: number) => {
    if (!window.confirm("Delete this rule?")) return;
    if (editingId === id) closeEditor();
    const res = await fetch(`/api/rules?id=${id}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setErr(data.error || "Could not delete.");
      return;
    }
    setRows(data.rules || []);
    setErr("");
  };

  const applyUncategorized = async () => {
    setApplying(true);
    try {
      const res = await fetch("/api/rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apply: "uncategorized" }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErr(data.error || "Could not apply rules.");
        return;
      }
      setRows(data.rules || []);
      const applied = Number(data.applied) || 0;
      const scanned = Number(data.scanned) || 0;
      toast(
        applied
          ? `Applied rules to ${applied.toLocaleString()} of ${scanned.toLocaleString()} uncategorized`
          : scanned
            ? `No changes across ${scanned.toLocaleString()} uncategorized`
            : "No uncategorized transactions",
        { tone: applied ? "good" : "info" },
      );
    } finally {
      setApplying(false);
    }
  };

  const persistOrder = async (next: RuleRow[]) => {
    setRows(next);
    const res = await fetch("/api/rules", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ order: next.map((r) => r.id) }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setErr(data.error || "Could not reorder.");
      await load();
      return;
    }
    setRows(data.rules || []);
  };

  const commitDragOrder = async () => {
    const meta = dragMeta.current;
    const to = overIndexRef.current;
    const id = dragId;
    if (id == null || !meta || to == null || meta.from === to) {
      clearDrag();
      return;
    }
    const next = rows.slice();
    const [moved] = next.splice(meta.from, 1);
    next.splice(to, 0, moved);
    clearDrag();
    await persistOrder(next);
  };

  const actions = (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-8"
        disabled={applying || loading}
        onClick={applyUncategorized}
      >
        {applying ? "Applying…" : "Apply to uncategorized"}
      </Button>
      <Button
        type="button"
        size="icon"
        variant="outline"
        className="size-8"
        onClick={openAdd}
        disabled={editor === "add"}
        aria-label="Add a rule"
      >
        <Plus className="size-4" />
      </Button>
    </>
  );

  return (
    <Shell title="Rules" layout="fill" actions={actions}>
      {err ? <p className="border-b border-border px-4 py-2 text-sm text-bad">{err}</p> : null}
      <div ref={splitRef} className="flex min-h-0 flex-1">
        <div
          className={cn(
            "flex min-h-0 min-w-0 flex-1 flex-col",
            editor && "hidden border-r border-border md:flex",
          )}
        >
          <div className="flex shrink-0 items-center gap-2 border-b border-border px-5 py-1.5 text-[0.6875rem] text-muted-foreground">
            {loading ? (
              <ShimmerText>Loading rules…</ShimmerText>
            ) : (
              <span>
                {rows.length.toLocaleString()} rule{rows.length === 1 ? "" : "s"}
              </span>
            )}
          </div>

          <div className="finn-scroll-breath min-h-0 flex-1 overflow-y-auto">
            {loading ? (
              <div className="space-y-3 px-5 py-8">
                <ShimmerText as="p" className="text-sm">
                  Loading rules…
                </ShimmerText>
              </div>
            ) : rows.length === 0 && !editor ? (
              <div className="px-5 py-12 text-center">
                <p className="text-sm font-medium">No rules yet</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  Create a rule to auto-categorize, tag, or retype synced transactions.
                </p>
                <Button type="button" className="mt-4" onClick={openAdd}>
                  Add a rule
                </Button>
              </div>
            ) : (
              rows.map((r, index) => {
              const isDragging = dragId === r.id;
              const dy = shiftY(index);
              return (
                <div
                  key={r.id}
                  ref={(el) => {
                    if (el) rowEls.current.set(r.id, el);
                    else rowEls.current.delete(r.id);
                  }}
                  className={cn(
                    "relative px-5",
                    dragId != null
                      ? "border-b border-transparent"
                      : "border-b border-border/60",
                    isDragging &&
                      "z-[2] rounded-xl border-2 border-dotted border-foreground bg-transparent",
                    editingId === r.id && dragId == null && "bg-accent/30",
                  )}
                  style={{
                    transform: `translate3d(0, ${dy}px, 0)`,
                    transition:
                      dragId != null
                        ? "transform 200ms cubic-bezier(0.22, 1, 0.36, 1)"
                        : "none",
                    height: isDragging && dragSize ? dragSize.height : undefined,
                  }}
                >
                  <div
                    className={cn(
                      "finn-table-row flex items-start gap-3",
                      isDragging && "pointer-events-none invisible",
                      !r.enabled && !isDragging && "opacity-60",
                    )}
                  >
                    <span
                      draggable
                      onDragStart={(e) => {
                        const row = rowEls.current.get(r.id);
                        const rect = row?.getBoundingClientRect();
                        if (!rect) return;

                        const tops: number[] = [];
                        const heights: number[] = [];
                        for (const rowItem of rows) {
                          const el = rowEls.current.get(rowItem.id);
                          const rr = el?.getBoundingClientRect();
                          tops.push(rr?.top ?? 0);
                          heights.push(rr?.height ?? rect.height);
                        }

                        const from = index;
                        overIndexRef.current = from;
                        commitOnEnd.current = true;
                        dragMeta.current = {
                          from,
                          height: rect.height,
                          offsetX: e.clientX - rect.left,
                          offsetY: e.clientY - rect.top,
                          startX: rect.left,
                          startY: rect.top,
                          tops,
                          heights,
                        };

                        setDragId(r.id);
                        setOverIndex(from);
                        setDragSize({ width: rect.width, height: rect.height });

                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("text/plain", String(r.id));
                        const blank = document.createElement("canvas");
                        blank.width = 1;
                        blank.height = 1;
                        e.dataTransfer.setDragImage(blank, 0, 0);
                      }}
                      onDragEnd={() => {
                        if (commitOnEnd.current) void commitDragOrder();
                        else clearDrag();
                      }}
                      className="mt-1 cursor-grab touch-none text-muted-foreground active:cursor-grabbing"
                      aria-label={`Drag to reorder ${r.name}`}
                      title="Drag to reorder"
                    >
                      <GripVertical className="size-4" />
                    </span>

                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left"
                      onClick={() => openEdit(r)}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate font-medium">{r.name}</p>
                        {r.set_title?.trim() ? (
                          <span
                            className="rounded-full bg-muted px-2 py-0.5 text-[0.625rem] font-semibold tracking-[0.02em] text-muted-foreground"
                            title={`Set title to ${r.set_title.trim()}`}
                          >
                            → {r.set_title.trim()}
                          </span>
                        ) : null}
                        {r.set_kind ? (
                          <span className="rounded-full bg-muted px-2 py-0.5 text-[0.625rem] font-semibold uppercase tracking-[0.04em] text-muted-foreground">
                            {r.set_kind}
                          </span>
                        ) : null}
                        {r.category_name ? (
                          <CategoryPill name={r.category_name} icon={r.category_icon} />
                        ) : null}
                        {r.tags.map((t) => (
                          <TagPill key={t.id} tag={t} />
                        ))}
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">{matchSummary(r)}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">{actionSummary(r)}</p>
                    </button>

                    <div className="flex shrink-0 items-center gap-2 pt-0.5">
                      <Switch
                        checked={!!r.enabled}
                        onCheckedChange={(on) => void toggleEnabled(r, on)}
                        id={`rule-enabled-${r.id}`}
                      />
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="size-8 text-muted-foreground hover:text-bad"
                        onClick={() => void remove(r.id)}
                        aria-label={`Delete ${r.name}`}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })
            )}
            {!loading ? <FinnVanityComponent className="mb-2" /> : null}
          </div>
        </div>

        {editor ? (
          <DetailPanelShell width={detailWidth} resize={resizeHandlers}>
            <form
              onSubmit={save}
              className="finn-scroll-breath flex min-h-0 flex-1 flex-col overflow-y-auto"
            >
              <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-5 py-3">
                <p className="text-sm font-medium">
                  {editor === "edit" ? "Edit rule" : "Add a rule"}
                </p>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="size-8"
                  onClick={closeEditor}
                  aria-label="Close editor"
                >
                  <X className="size-4" />
                </Button>
              </div>

              <div className="space-y-3 px-5 py-4">
                <Field label="Name">
                  <Input
                    className="h-9"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="Starbucks → Dining"
                    required
                    autoFocus
                  />
                </Field>

                <div className="grid gap-3">
                  <div className="grid gap-3 rounded-xl border border-border p-3">
                    <p className="text-sm font-medium">Match</p>
                    <Field label="Title contains">
                      <OrMatchField
                        values={form.titles}
                        onChange={(titles) => setForm({ ...form, titles })}
                        placeholder="Ahold Delhaize"
                      />
                    </Field>
                    <div className="grid grid-cols-2 gap-3">
                      <Field label="Amount min">
                        <Input
                          className="h-9"
                          type="number"
                          step="0.01"
                          value={form.amount_min}
                          onChange={(e) => setForm({ ...form, amount_min: e.target.value })}
                          placeholder="Signed"
                        />
                      </Field>
                      <Field label="Amount max">
                        <Input
                          className="h-9"
                          type="number"
                          step="0.01"
                          value={form.amount_max}
                          onChange={(e) => setForm({ ...form, amount_max: e.target.value })}
                          placeholder="Signed"
                        />
                      </Field>
                    </div>
                    <Field label="Account">
                      <OrAccountMatch
                        values={form.accounts}
                        onChange={(next) => setForm({ ...form, accounts: next })}
                        emptyLabel="Any account"
                        colorByName={Object.fromEntries(accounts.map((a) => [a.name, a.color]))}
                        addControl={
                          <AccountPicker
                            accounts={accounts}
                            accountName={null}
                            allowCreate={false}
                            emptyLabel="Add account"
                            trigger="field"
                            onPick={(acct) => {
                              if (!acct?.name) return;
                              const name = acct.name.trim();
                              if (!name) return;
                              if (
                                form.accounts.some((a) => a.toLowerCase() === name.toLowerCase())
                              ) {
                                return;
                              }
                              setForm({ ...form, accounts: [...form.accounts, name] });
                            }}
                          />
                        }
                      />
                    </Field>
                  </div>

                  <div className="grid gap-3 rounded-xl border border-border p-3">
                    <p className="text-sm font-medium">Actions</p>
                    <Field label="Set title">
                      <Input
                        className="h-9"
                        value={form.set_title}
                        onChange={(e) => setForm({ ...form, set_title: e.target.value })}
                        placeholder="Leave blank to keep original"
                      />
                    </Field>
                    <Field label="Set type">
                      <SimpleSelect
                        value={form.set_kind}
                        allowNone
                        noneLabel="Any / from category"
                        onValueChange={(v) => {
                          const kind = (v || "") as "" | RuleKind;
                          const nextCat =
                            form.category_id != null && kind
                              ? cats.find((c) => c.id === form.category_id)
                              : null;
                          const clearCat = Boolean(kind && nextCat && nextCat.kind !== kind);
                          setForm({
                            ...form,
                            set_kind: kind,
                            category_id: clearCat ? null : form.category_id,
                            category_name: clearCat ? null : form.category_name,
                            category_icon: clearCat ? null : form.category_icon,
                          });
                        }}
                        options={KIND_OPTIONS}
                        className="h-9"
                      />
                    </Field>
                    <Field label="Category">
                      <CategoryPicker
                        categories={filteredCats}
                        categoryId={form.category_id}
                        categoryName={form.category_name}
                        categoryIcon={form.category_icon}
                        trigger="field"
                        onPick={(cat) =>
                          setForm({
                            ...form,
                            category_id: cat?.id ?? null,
                            category_name: cat?.name ?? null,
                            category_icon: cat?.icon ?? null,
                            set_kind:
                              cat?.kind === "expense" ||
                              cat?.kind === "income" ||
                              cat?.kind === "transfer"
                                ? form.set_kind || (cat.kind as RuleKind)
                                : form.set_kind,
                          })
                        }
                        onCreated={(cat) => {
                          setCats((list) => [...list, cat]);
                          setForm({
                            ...form,
                            category_id: cat.id,
                            category_name: cat.name,
                            category_icon: cat.icon,
                            set_kind:
                              cat.kind === "expense" ||
                              cat.kind === "income" ||
                              cat.kind === "transfer"
                                ? (cat.kind as RuleKind)
                                : form.set_kind,
                          });
                        }}
                      />
                    </Field>
                    <Field label="Tags">
                      <TagPicker
                        tags={tags}
                        selected={selectedTags}
                        onChange={(next) => setForm({ ...form, tag_ids: next.map((t) => t.id) })}
                        onCreated={(tag) => {
                          setTags((list) =>
                            [...list, tag].sort((a, b) => a.name.localeCompare(b.name)),
                          );
                          setForm((f) => ({ ...f, tag_ids: [...f.tag_ids, tag.id] }));
                        }}
                      />
                    </Field>
                  </div>
                </div>

                {formErr ? <p className="text-sm text-bad">{formErr}</p> : null}
                <div className="flex items-center justify-end gap-2 pb-2">
                  <Button type="button" variant="outline" onClick={closeEditor}>
                    Cancel
                  </Button>
                  <Button type="submit" disabled={saving}>
                    {saving ? "Saving…" : editor === "edit" ? "Save" : "Add"}
                  </Button>
                </div>
              </div>
            </form>
          </DetailPanelShell>
        ) : null}
      </div>

      {dragId != null && draggedRow && dragSize && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={ghostRef}
              className="pointer-events-none fixed top-0 left-0 z-[100] rounded-xl border-2 border-dotted border-foreground bg-card px-5 py-3 shadow-[0_12px_40px_rgba(0,0,0,0.18)] will-change-transform"
              style={{
                width: dragSize.width,
                boxSizing: "border-box",
                transform: "translate3d(-9999px, -9999px, 0)",
              }}
            >
              <div className="flex items-start gap-3">
                <span className="mt-1 text-muted-foreground">
                  <GripVertical className="size-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate font-medium">{draggedRow.name}</p>
                    {draggedRow.set_kind ? (
                      <span className="rounded-full bg-muted px-2 py-0.5 text-[0.625rem] font-semibold uppercase tracking-[0.04em] text-muted-foreground">
                        {draggedRow.set_kind}
                      </span>
                    ) : null}
                    {draggedRow.category_name ? (
                      <CategoryPill
                        name={draggedRow.category_name}
                        icon={draggedRow.category_icon}
                      />
                    ) : null}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {matchSummary(draggedRow)}
                  </p>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </Shell>
  );
}

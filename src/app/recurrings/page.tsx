"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarDays, Check, ChevronDown, List, Plus, X } from "lucide-react";
import type { AccountOption } from "@/components/AccountPicker";
import { type CategoryOption } from "@/components/CategoryPicker";
import { RecurringCalendar } from "@/components/RecurringCalendar";
import {
  emptyRecurringForm,
  RecurringFormDialog,
  recurringFormFromTransaction,
  type RecurringFormValues,
} from "@/components/RecurringFormDialog";
import { FinnVanityComponent } from "@/components/FinnVanityComponent";
import { Shell } from "@/components/Shell";
import {
  emptySplitLegs,
  legsFromChildren,
  SplitTransactionDialog,
  type SplitLegDraft,
} from "@/components/SplitTransactionDialog";
import { type TagOption } from "@/components/TagPicker";
import { txListShareParams } from "@/components/TransactionFilters";
import { TransactionRow, type TxRowLayout } from "@/components/TransactionRow";
import { TransactionSideListToolbar } from "@/components/TransactionSideListToolbar";
import {
  isSplitParentTx,
  TransactionDetailPanel,
  type DetailTx as PanelTx,
} from "@/components/TransactionDetailPanel";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ShimmerText } from "@/components/desk";
import { useTheme } from "@/components/ThemeProvider";
import { readStorage, writeStorage } from "@/lib/brand";
import { formatPeriodDay, formatTxWhen, type DateFormat } from "@/lib/date-format";
import { money } from "@/lib/format";
import { formatOrList, parseMatchList } from "@/lib/rule-match";
import { DetailPanelShell } from "@/components/DetailPanelShell";
import { useResizableDetailPanel } from "@/lib/use-resizable-detail-panel";
import { useEscapeToClose } from "@/lib/use-escape-to-close";
import { cn } from "@/lib/utils";

type CardDue = {
  account_id: number;
  name: string;
  payment_due_date: string | null;
  statement_date: string | null;
  statement_balance: number | null;
  minimum_payment: number | null;
  overdue: boolean;
  paid: boolean;
};

type ViewMode = "list" | "calendar";
const VIEW_STORE = "recurrings.view";
const DETAIL_WIDTH_KEY = "finn.recurringDetailWidth";

type Recurring = {
  id: number;
  name: string;
  icon: string;
  amount: number;
  frequency: string;
  account: string;
  next_date: string | null;
  occurrence_date?: string | null;
  paid_dates?: string[];
  archived: number;
  paid: boolean;
  section: "this_month" | "future" | "archived";
  /** Day window for matching posted txs (1 | 2 | 3). */
  match_days?: number;
};

type HistoryTx = {
  id: number;
  date: string;
  title: string;
  amount: number;
  account: string;
  notes: string;
  external_id?: string | null;
  category_id: number | null;
  category_name: string | null;
  category_icon: string | null;
  posted_at?: number | null;
  transacted_at?: number | null;
  created_at?: number | null;
  pending?: number | boolean;
  parent_id?: number | null;
  split_index?: number | null;
  tags?: TagOption[];
  recurring?: boolean;
  recurring_id?: number | null;
  recurring_name?: string | null;
  possible_duplicate?: boolean;
  duplicate_confirmed?: boolean;
};

type Detail = Recurring & {
  history: HistoryTx[];
  yearly: { year: string; spent: number; count: number }[];
  rule: {
    name: string;
    min: number;
    max: number;
    frequency: string;
    match_days?: number;
    accounts: string[];
  };
};

function historyTxMatchesQuery(t: HistoryTx, query: string) {
  const raw = query.trim().toLowerCase();
  if (!raw) return true;
  const amountNeedle = raw.replace(/[$,\s]/g, "");
  if (t.title.toLowerCase().includes(raw)) return true;
  if ((t.notes || "").toLowerCase().includes(raw)) return true;
  if ((t.account || "").toLowerCase().includes(raw)) return true;
  if ((t.category_name || "").toLowerCase().includes(raw)) return true;
  if ((t.tags || []).some((tag) => tag.name.toLowerCase().includes(raw))) return true;
  if (amountNeedle) {
    const abs = Math.abs(Number(t.amount) || 0).toFixed(2);
    const signed = (Number(t.amount) || 0).toFixed(2);
    if (abs.includes(amountNeedle) || signed.includes(amountNeedle)) return true;
    if (String(t.amount).toLowerCase().includes(amountNeedle)) return true;
  }
  return false;
}

const FREQ_LABEL: Record<string, string> = {
  weekly: "Weekly",
  biweekly: "Bi-Weekly",
  monthly: "Monthly",
  annually: "Annually",
};

function freqLabel(f: string) {
  return FREQ_LABEL[f] || f;
}

function dayOrdinal(iso: string | null, fmt: DateFormat) {
  if (!iso) return "-";
  return formatPeriodDay(iso, fmt);
}

function Donut({ paid, left }: { paid: number; left: number }) {
  const total = paid + left || 1;
  const paidPct = (paid / total) * 100;
  const r = 36;
  const c = 2 * Math.PI * r;
  const paidLen = (paidPct / 100) * c;
  return (
    <svg width="96" height="96" viewBox="0 0 96 96" className="shrink-0">
      <circle cx="48" cy="48" r={r} fill="none" stroke="currentColor" strokeWidth="10" className="text-muted" />
      <circle
        cx="48"
        cy="48"
        r={r}
        fill="none"
        stroke="var(--good)"
        strokeWidth="10"
        strokeDasharray={`${paidLen} ${c - paidLen}`}
        strokeLinecap="round"
        transform="rotate(-90 48 48)"
        className="finn-neon-good"
      />
      {left > 0 && (
        <circle
          cx="48"
          cy="48"
          r={r}
          fill="none"
          stroke="var(--neon-amber, #f97316)"
          strokeWidth="10"
          strokeDasharray={`${(left / total) * c} ${c}`}
          strokeDashoffset={-paidLen}
          className="finn-neon-amber"
          strokeLinecap="round"
          transform="rotate(-90 48 48)"
        />
      )}
    </svg>
  );
}

function readStoredView(): ViewMode {
  if (typeof window === "undefined") return "list";
  return readStorage(window.localStorage, VIEW_STORE) === "calendar"
    ? "calendar"
    : "list";
}

export default function RecurringsPage() {
  const { dateFormat } = useTheme();
  const [rows, setRows] = useState<Recurring[]>([]);
  const [cardDues, setCardDues] = useState<CardDue[]>([]);
  const [summary, setSummary] = useState({ leftToPay: 0, paidSoFar: 0 });
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [checked, setChecked] = useState<Record<number, boolean>>({});
  const [detail, setDetail] = useState<Detail | null>(null);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(true);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [view, setView] = useState<ViewMode>("list");
  const [dialog, setDialog] = useState<"add" | "edit" | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [cats, setCats] = useState<CategoryOption[]>([]);
  const [allTags, setAllTags] = useState<TagOption[]>([]);
  const [form, setForm] = useState<RecurringFormValues>(emptyRecurringForm);
  const [txQuery, setTxQuery] = useState("");
  const [selectedTxId, setSelectedTxId] = useState<number | null>(null);
  const [txSelected, setTxSelected] = useState<PanelTx | null>(null);
  const [txDetail, setTxDetail] = useState<Partial<PanelTx> | null>(null);
  const [txParent, setTxParent] = useState<PanelTx | null>(null);
  const [txLoading, setTxLoading] = useState(false);
  const [splitOpen, setSplitOpen] = useState(false);
  const [splitParent, setSplitParent] = useState<PanelTx | null>(null);
  const [splitLegs, setSplitLegs] = useState<SplitLegDraft[]>([]);
  const [splitBusy, setSplitBusy] = useState(false);
  const [splitErr, setSplitErr] = useState("");
  const [txRowLayout, setTxRowLayout] = useState<TxRowLayout>("stacked");
  const { detailWidth, splitRef, resizeHandlers } =
    useResizableDetailPanel(DETAIL_WIDTH_KEY);

  const closeTxDetail = useCallback(() => {
    setSelectedTxId(null);
    setTxSelected(null);
    setTxDetail(null);
    setTxParent(null);
    setTxLoading(false);
  }, []);

  useEscapeToClose([
    { active: selectedTxId != null, onClose: closeTxDetail },
    {
      active: selectedId != null,
      onClose: () => {
        closeTxDetail();
        setSelectedId(null);
      },
    },
  ]);

  const load = useCallback(async () => {
    try {
      const [r, a, c, t, s] = await Promise.all([
        fetch("/api/recurrings").then((x) => x.json()),
        fetch("/api/accounts?light=1").then((x) => x.json()),
        fetch("/api/categories").then((x) => x.json()),
        fetch("/api/tags?light=1").then((x) => x.json()),
        fetch("/api/settings").then((x) => x.json()).catch(() => ({})),
      ]);
      setRows(r.recurrings || []);
      setCardDues(Array.isArray(r.cardDues) ? r.cardDues : []);
      setSummary(r.summary || { leftToPay: 0, paidSoFar: 0 });
      setAccounts(a.accounts || []);
      setCats(c.categories || []);
      setAllTags(t.tags || []);
      if (s.prefs?.txRowLayout === "compact" || s.prefs?.txRowLayout === "stacked") {
        setTxRowLayout(s.prefs.txRowLayout);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const loadDetail = useCallback(async (id: number) => {
    const res = await fetch(`/api/recurrings?id=${id}`);
    const d = await res.json();
    setDetail(d.recurring || null);
  }, []);

  useEffect(() => {
    setView(readStoredView());
    // Back Track returns here as /recurrings?id=N to reopen that detail.
    const id = Number(new URLSearchParams(window.location.search).get("id"));
    if (Number.isInteger(id) && id > 0) setSelectedId(id);
  }, []);

  useEffect(() => {
    load().catch((e) => {
      setErr(String(e.message || e));
      setLoading(false);
    });
  }, [load]);

  useEffect(() => {
    closeTxDetail();
    setTxQuery("");
  }, [selectedId, closeTxDetail]);

  useEffect(() => {
    if (selectedId == null) {
      setDetail(null);
      return;
    }
    loadDetail(selectedId).catch(() => setDetail(null));
  }, [selectedId, rows, loadDetail]);

  const filteredHistory = useMemo(() => {
    const list = detail?.history || [];
    if (!txQuery.trim()) return list;
    return list.filter((t) => historyTxMatchesQuery(t, txQuery));
  }, [detail?.history, txQuery]);

  const shownHistoryTotal = useMemo(
    () => filteredHistory.reduce((sum, t) => sum + (Number(t.amount) || 0), 0),
    [filteredHistory],
  );

  const openInTransactionsHref = useMemo(() => {
    if (!detail) return "/transactions";
    const sp = txListShareParams(
      [{ id: "rec-detail", kind: "recurring", values: ["yes"] }],
      { q: detail.name },
    );
    return `/transactions?${sp.toString()}`;
  }, [detail]);

  const sections = useMemo(() => {
    const order: { key: Recurring["section"]; label: string }[] = [
      { key: "this_month", label: "This month" },
      { key: "future", label: "In the future" },
      { key: "archived", label: "Archived" },
    ];
    return order.map((s) => ({
      ...s,
      items: rows.filter((r) => r.section === s.key),
    }));
  }, [rows]);

  const uniqueRecurringIds = useMemo(
    () => [...new Set(rows.map((r) => r.id))],
    [rows],
  );
  const rowIdSet = useMemo(() => new Set(uniqueRecurringIds), [uniqueRecurringIds]);
  const checkedIds = useMemo(
    () =>
      Object.entries(checked)
        .filter(([id, on]) => on && rowIdSet.has(Number(id)))
        .map(([id]) => Number(id)),
    [checked, rowIdSet],
  );
  const allChecked =
    uniqueRecurringIds.length > 0 && checkedIds.length === uniqueRecurringIds.length;
  const someChecked = checkedIds.length > 0 && !allChecked;

  const clearChecked = () => setChecked({});

  const setViewMode = (next: ViewMode) => {
    setView(next);
    writeStorage(window.localStorage, VIEW_STORE, next);
    if (next === "calendar") clearChecked();
  };

  const toggleChecked = (id: number, on?: boolean) => {
    setChecked((c) => {
      const next = { ...c };
      const value = on ?? !c[id];
      if (value) next[id] = true;
      else delete next[id];
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (allChecked) {
      clearChecked();
      return;
    }
    const next: Record<number, boolean> = {};
    for (const id of uniqueRecurringIds) next[id] = true;
    setChecked(next);
  };

  const closeDialog = () => {
    setDialog(null);
    setEditingId(null);
  };

  const openAdd = () => {
    setForm(emptyRecurringForm());
    setEditingId(null);
    setDialog("add");
  };

  const openEdit = (d: Detail) => {
    const days = d.rule.match_days ?? 2;
    setForm({
      name: d.name,
      match_min: String(d.rule.min ?? ""),
      match_max: String(d.rule.max ?? ""),
      accounts: d.rule.accounts?.length
        ? d.rule.accounts
        : parseMatchList(d.account),
      frequency: d.frequency || "monthly",
      match_days: days === 1 || days === 3 ? String(days) as "1" | "3" : "2",
      icon: d.icon || "🔁",
    });
    setEditingId(d.id);
    setDialog("edit");
  };

  const archive = async (id: number, archived: boolean) => {
    await fetch("/api/recurrings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, archived }),
    });
    await load();
  };

  const remove = async (ids: number | number[]) => {
    const list = (Array.isArray(ids) ? ids : [ids]).filter(
      (n) => Number.isInteger(n) && n > 0,
    );
    if (!list.length) return;

    const n = list.length;
    if (
      !window.confirm(
        n === 1 ? "Delete this recurring?" : `Delete ${n.toLocaleString()} selected recurrings?`,
      )
    ) {
      return;
    }

    const qs =
      list.length === 1 ? `id=${list[0]}` : `ids=${list.join(",")}`;
    const res = await fetch(`/api/recurrings?${qs}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setErr(data.error || "Could not delete.");
      return;
    }
    if (selectedId != null && list.includes(selectedId)) setSelectedId(null);
    setChecked((c) => {
      const next = { ...c };
      for (const id of list) delete next[id];
      return next;
    });
    setRows(data.recurrings || []);
    setSummary(data.summary || { leftToPay: 0, paidSoFar: 0 });
    setErr("");
  };

  const bulkRemove = async () => {
    await remove(checkedIds);
  };

  const loadTxDetail = useCallback(
    async (id: number) => {
      setTxLoading(true);
      try {
        const res = await fetch(`/api/transactions?id=${id}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Could not load transaction.");
        const tx = data.transaction as PanelTx;
        const parent = (data.parent as PanelTx | null) || null;
        setTxSelected(tx);
        setTxDetail({ ...tx, tags: tx.tags ? [...tx.tags] : [] });
        setTxParent(parent);
        setSelectedTxId(tx.id);
      } catch (e) {
        setErr(String((e as Error).message || e));
        closeTxDetail();
      } finally {
        setTxLoading(false);
      }
    },
    [closeTxDetail],
  );

  const rememberCategory = (cat: CategoryOption) => {
    setCats((list) =>
      list.some((c) => c.id === cat.id)
        ? list
        : [...list, cat].sort((a, b) => a.name.localeCompare(b.name)),
    );
  };

  const rememberAccount = (account: AccountOption) => {
    setAccounts((list) =>
      list.some((a) => a.id === account.id)
        ? list
        : [...list, account].sort((a, b) => a.name.localeCompare(b.name)),
    );
  };

  const rememberTag = (tag: TagOption) => {
    setAllTags((list) =>
      list.some((t) => t.id === tag.id)
        ? list
        : [...list, tag].sort((a, b) => a.name.localeCompare(b.name)),
    );
  };

  const setCategoryForHistoryTx = async (tx: HistoryTx, cat: CategoryOption | null) => {
    setDetail((d) =>
      d
        ? {
            ...d,
            history: d.history.map((t) =>
              t.id === tx.id
                ? {
                    ...t,
                    category_id: cat?.id ?? null,
                    category_name: cat?.name ?? null,
                    category_icon: cat?.icon ?? null,
                  }
                : t,
            ),
          }
        : d,
    );
    const res = await fetch("/api/transactions", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: tx.id, category_id: cat?.id ?? null }),
    });
    if (!res.ok && selectedId != null) {
      loadDetail(selectedId).catch(() => null);
    }
  };

  const setTagsForHistoryTx = async (tx: HistoryTx, next: TagOption[]) => {
    setDetail((d) =>
      d
        ? {
            ...d,
            history: d.history.map((t) => (t.id === tx.id ? { ...t, tags: next } : t)),
          }
        : d,
    );
    const res = await fetch("/api/transactions", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: tx.id, tag_ids: next.map((t) => t.id) }),
    });
    if (!res.ok && selectedId != null) {
      loadDetail(selectedId).catch(() => null);
    }
  };

  const saveRowNotes = async (tx: HistoryTx, notes: string) => {
    setDetail((d) =>
      d
        ? {
            ...d,
            history: d.history.map((t) => (t.id === tx.id ? { ...t, notes } : t)),
          }
        : d,
    );
    setTxDetail((d) => (d?.id === tx.id ? { ...d, notes } : d));
    const res = await fetch("/api/transactions", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: tx.id, notes }),
    });
    if (!res.ok) {
      if (selectedId != null) loadDetail(selectedId).catch(() => null);
      throw new Error("Could not update notes.");
    }
  };

  const refreshAfterTxMutation = async () => {
    await load();
    if (selectedId != null) {
      try {
        await loadDetail(selectedId);
      } catch {
        /* ignore */
      }
    }
    if (selectedTxId == null) return;
    try {
      const res = await fetch(`/api/transactions?id=${selectedTxId}`);
      const data = await res.json();
      if (!res.ok) {
        closeTxDetail();
        return;
      }
      const tx = data.transaction as PanelTx;
      setTxSelected(tx);
      setTxDetail({ ...tx, tags: tx.tags ? [...tx.tags] : [] });
      setTxParent((data.parent as PanelTx | null) || null);
    } catch {
      closeTxDetail();
    }
  };

  const saveTxDetail = async (
    overrides?: Partial<Pick<PanelTx, "notes">> & { close?: boolean },
  ) => {
    if (!txDetail?.id || !txSelected) return false;
    setErr("");
    const notes = overrides?.notes !== undefined ? overrides.notes : txDetail.notes;
    const isChild = !!txParent;
    const isParent = isSplitParentTx(txSelected);
    const body: Record<string, unknown> = {
      id: txDetail.id,
      title: txDetail.title,
      notes,
      tag_ids: (txDetail.tags || []).map((t) => t.id),
    };
    if (isChild) {
      body.category_id = txDetail.category_id ?? null;
    } else if (isParent) {
      body.date = txDetail.date;
      body.account = txDetail.account;
    } else {
      body.date = txDetail.date;
      body.amount = txDetail.amount;
      body.account = txDetail.account;
      body.category_id = txDetail.category_id ?? null;
    }
    const res = await fetch("/api/transactions", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) {
      setErr(data.error || "Could not update.");
      return false;
    }
    if (overrides?.close) {
      closeTxDetail();
      await load();
      if (selectedId != null) loadDetail(selectedId).catch(() => null);
      return true;
    }
    await refreshAfterTxMutation();
    return true;
  };

  const clearTxNotes = async () => {
    if (!txDetail?.id || !String(txDetail.notes || "").trim()) return;
    await saveTxDetail({ notes: "" });
  };

  const resetTxTitle = async () => {
    if (!txDetail?.id) return;
    setErr("");
    const res = await fetch("/api/transactions", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: txDetail.id, resetTitle: true }),
    });
    const data = await res.json();
    if (!res.ok) return setErr(data.error || "Could not reset title.");
    const title =
      typeof data.title === "string"
        ? data.title
        : txDetail.original_title || txDetail.title;
    setTxDetail({ ...txDetail, title });
    await refreshAfterTxMutation();
  };

  const deleteTx = async () => {
    const id = txSelected?.id ?? txDetail?.id;
    if (!id || txParent) return;
    if (!window.confirm("Delete this transaction?")) return;
    setErr("");
    const res = await fetch(`/api/transactions?id=${id}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setErr((data as { error?: string }).error || "Could not delete.");
      return;
    }
    closeTxDetail();
    await load();
    if (selectedId != null) loadDetail(selectedId).catch(() => null);
  };

  const openSplitEditor = (parent: PanelTx) => {
    const kids = parent.children || [];
    setSplitLegs(
      kids.length
        ? legsFromChildren(kids)
        : emptySplitLegs(parent.title || "Split", parent.amount),
    );
    setSplitParent(parent);
    setSplitErr("");
    setSplitOpen(true);
  };

  const openSplitFromRow = async (tx: HistoryTx) => {
    if (tx.parent_id != null) return;
    try {
      const res = await fetch(`/api/transactions?id=${tx.id}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not load transaction.");
      openSplitEditor(data.transaction as PanelTx);
    } catch (e) {
      setErr(String((e as Error).message || e));
    }
  };

  const saveSplit = async () => {
    if (!splitParent) return;
    setSplitBusy(true);
    setSplitErr("");
    try {
      const legs = splitLegs.map((leg) => ({
        title: leg.title.trim(),
        amount: Number(leg.amount),
        category_id: leg.category_id ? Number(leg.category_id) : null,
        notes: leg.notes.trim(),
        tag_ids: leg.tag_ids,
      }));
      const res = await fetch("/api/transactions/split", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: splitParent.id, legs }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save split.");
      setSplitOpen(false);
      setSplitParent(null);
      closeTxDetail();
      await load();
      if (selectedId != null) await loadDetail(selectedId);
    } catch (e) {
      setSplitErr(String((e as Error).message || e));
    } finally {
      setSplitBusy(false);
    }
  };

  const unsplitParent = async () => {
    if (!txSelected) return;
    setErr("");
    const res = await fetch(`/api/transactions/split?id=${txSelected.id}`, {
      method: "DELETE",
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setErr((data as { error?: string }).error || "Could not unsplit.");
      return;
    }
    await refreshAfterTxMutation();
  };

  const headerActions = (
    <>
      <div className="flex items-center rounded-lg border border-border p-0.5">
        <Button
          type="button"
          size="icon"
          variant={view === "list" ? "secondary" : "ghost"}
          className="size-7"
          onClick={() => setViewMode("list")}
          aria-label="List view"
          title="List view"
        >
          <List className="size-3.5" />
        </Button>
        <Button
          type="button"
          size="icon"
          variant={view === "calendar" ? "secondary" : "ghost"}
          className="size-7"
          onClick={() => setViewMode("calendar")}
          aria-label="Calendar view"
          title="Calendar view"
        >
          <CalendarDays className="size-3.5" />
        </Button>
      </div>
      <Button type="button" size="icon" variant="outline" className="size-8" onClick={openAdd}>
        <Plus className="size-4" />
      </Button>
      <RecurringFormDialog
        open={dialog != null}
        onOpenChange={(next) => {
          if (!next) closeDialog();
        }}
        mode={dialog === "edit" ? "edit" : "add"}
        editingId={editingId}
        initial={form}
        accounts={accounts}
        onAccountsChange={setAccounts}
        onSaved={({ id, data }) => {
          setForm(emptyRecurringForm());
          setRows((data.recurrings as Recurring[]) || []);
          setSummary(
            (data.summary as { leftToPay: number; paidSoFar: number }) || {
              leftToPay: 0,
              paidSoFar: 0,
            },
          );
          if (id) setSelectedId(id);
          else void load();
        }}
      />
    </>
  );

  const showDetail = selectedId != null;

  return (
    <Shell title="Recurrings" layout="fill" actions={headerActions}>
      {err && <p className="border-b border-border px-4 py-2 text-sm text-bad">{err}</p>}
      <div ref={splitRef} className="flex min-h-0 flex-1">
        <div
          className={cn(
            "flex min-h-0 min-w-0 flex-1 flex-col",
            showDetail && "hidden border-r border-border md:flex",
          )}
        >
          <div className="shrink-0 border-b border-border bg-card px-5 py-4">
            <div className="flex items-center gap-6 rounded-2xl border border-border/80 bg-background/60 px-5 py-4">
              <div>
                {loading ? (
                  <ShimmerText className="text-2xl font-semibold tracking-tight">Loading…</ShimmerText>
                ) : (
                  <p className="text-2xl font-semibold tracking-tight">{money(summary.leftToPay)}</p>
                )}
                <p className="text-sm text-muted-foreground">left to pay</p>
              </div>
              <Donut paid={loading ? 0 : summary.paidSoFar} left={loading ? 0 : summary.leftToPay} />
              <div className="ml-auto text-right">
                {loading ? (
                  <ShimmerText className="text-2xl font-semibold tracking-tight">Loading…</ShimmerText>
                ) : (
                  <p className="text-2xl font-semibold tracking-tight">{money(summary.paidSoFar)}</p>
                )}
                <p className="text-sm text-muted-foreground">paid so far</p>
              </div>
            </div>
          </div>

          {view === "calendar" ? (
            <div className="finn-scroll-breath relative min-h-0 flex-1 overflow-y-auto">
              <RecurringCalendar selectedId={selectedId} onSelect={setSelectedId} />
              <FinnVanityComponent className="mb-2" />
            </div>
          ) : (
            <div className="relative flex min-h-0 flex-1 flex-col">
              <div className="flex shrink-0 items-center gap-2.5 border-b border-border px-5 py-1.5 text-[0.6875rem] text-muted-foreground">
                <Checkbox
                  className="size-[18px] rounded-[5px] [&_svg]:size-3.5"
                  checked={allChecked ? true : someChecked ? "indeterminate" : false}
                  onCheckedChange={() => toggleSelectAll()}
                  disabled={loading || rows.length === 0}
                  aria-label={allChecked ? "Deselect all" : "Select all"}
                  title={allChecked ? "Deselect all" : "Select all"}
                />
                {loading ? (
                  <ShimmerText>Loading recurrings…</ShimmerText>
                ) : (
                  <span>
                    {checkedIds.length > 0
                      ? `${checkedIds.length.toLocaleString()} selected`
                      : `${uniqueRecurringIds.length.toLocaleString()} recurring${
                          uniqueRecurringIds.length === 1 ? "" : "s"
                        }`}
                  </span>
                )}
              </div>
              <div className="finn-scroll-breath min-h-0 flex-1 overflow-y-auto">
                {loading ? (
                  <div className="space-y-3 px-5 py-8">
                    <ShimmerText as="p" className="text-sm">
                      Loading recurrings…
                    </ShimmerText>
                    <ShimmerText as="p" className="text-sm">
                      Matching paid status…
                    </ShimmerText>
                  </div>
                ) : (
                  <>
                    {cardDues.length > 0 ? (
                      <div>
                        <button
                          type="button"
                          onClick={() =>
                            setCollapsed((c) => ({ ...c, card_dues: !c.card_dues }))
                          }
                          className="sticky top-0 z-10 flex w-full items-center gap-2 bg-background/95 px-5 py-2.5 text-left text-sm font-medium backdrop-blur"
                        >
                          <ChevronDown
                            className={cn(
                              "size-4 text-muted-foreground transition-transform",
                              collapsed.card_dues && "-rotate-90",
                            )}
                          />
                          Card payments
                          <span className="text-muted-foreground">({cardDues.length})</span>
                        </button>
                        {!collapsed.card_dues &&
                          cardDues.map((due) => (
                            <div
                              key={`card-${due.account_id}`}
                              className="finn-table-row flex w-full items-center gap-3 border-b border-border/60 px-5 text-left"
                            >
                              <span className="size-[18px] shrink-0" />
                              <span className="w-16 shrink-0 text-xs text-muted-foreground">
                                {dayOrdinal(due.payment_due_date, dateFormat)}
                              </span>
                              <span className="text-lg">💳</span>
                              <div className="min-w-0 flex-1">
                                <p className="truncate font-medium">{due.name}</p>
                                <p className="text-xs text-muted-foreground">
                                  {due.statement_date
                                    ? `Statement ${dayOrdinal(due.statement_date, dateFormat)}`
                                    : "Plaid statement"}
                                  {due.minimum_payment != null
                                    ? ` · Min ${money(due.minimum_payment)}`
                                    : ""}
                                  {due.overdue ? " · Overdue" : ""}
                                </p>
                              </div>
                              <span className="mono shrink-0 font-medium">
                                {due.statement_balance != null ? money(due.statement_balance) : "-"}
                              </span>
                              {due.paid ? (
                                <Check className="size-4 shrink-0 text-good" />
                              ) : (
                                <span className="size-4 shrink-0" />
                              )}
                            </div>
                          ))}
                      </div>
                    ) : null}
                    {sections.map((sec) => (
                      <div key={sec.key}>
                        <button
                          type="button"
                          onClick={() =>
                            setCollapsed((c) => ({ ...c, [sec.key]: !c[sec.key] }))
                          }
                          className="sticky top-0 z-10 flex w-full items-center gap-2 bg-background/95 px-5 py-2.5 text-left text-sm font-medium backdrop-blur"
                        >
                          <ChevronDown
                            className={cn(
                              "size-4 text-muted-foreground transition-transform",
                              collapsed[sec.key] && "-rotate-90",
                            )}
                          />
                          {sec.label}
                          <span className="text-muted-foreground">({sec.items.length})</span>
                        </button>
                        {!collapsed[sec.key] &&
                          sec.items.map((r) => (
                            <div
                              key={`${r.id}-${r.occurrence_date || r.next_date || "x"}`}
                              role="button"
                              tabIndex={0}
                              onClick={() => setSelectedId(r.id)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  setSelectedId(r.id);
                                }
                              }}
                              className={cn(
                                "finn-table-row flex w-full cursor-pointer items-center gap-3 border-b border-border/60 px-5 text-left transition-colors hover:bg-muted/40",
                                selectedId === r.id && "bg-accent/50",
                                checked[r.id] && "bg-muted/30",
                              )}
                            >
                              <span
                                className="shrink-0"
                                onClick={(e) => e.stopPropagation()}
                                onKeyDown={(e) => e.stopPropagation()}
                              >
                                <Checkbox
                                  className="size-[18px] rounded-[5px] [&_svg]:size-3.5"
                                  checked={!!checked[r.id]}
                                  onCheckedChange={(v) => toggleChecked(r.id, v === true)}
                                  aria-label={`Select ${r.name}`}
                                />
                              </span>
                              <span className="w-16 shrink-0 text-xs text-muted-foreground">
                                {dayOrdinal(r.occurrence_date || r.next_date, dateFormat)}
                              </span>
                              <span className="text-lg">{r.icon}</span>
                              <div className="min-w-0 flex-1">
                                <p className="truncate font-medium">{r.name}</p>
                                <p className="text-xs text-muted-foreground">{freqLabel(r.frequency)}</p>
                              </div>
                              <span className="mono shrink-0 font-medium">{money(r.amount)}</span>
                              {r.paid ? (
                                <Check className="size-4 shrink-0 text-good" />
                              ) : (
                                <span className="size-4 shrink-0" />
                              )}
                            </div>
                          ))}
                        {!collapsed[sec.key] && sec.items.length === 0 && (
                          <p className="px-5 py-3 text-sm text-muted-foreground">Nothing here.</p>
                        )}
                      </div>
                    ))}
                    {rows.length === 0 && (
                      <p className="px-5 py-8 text-sm text-muted-foreground">
                        No recurrings yet. Add one to track a repeating expense.
                      </p>
                    )}
                    {!loading ? <FinnVanityComponent className="mb-2" /> : null}
                  </>
                )}
              </div>
              {checkedIds.length > 0 ? (
                <div className="pointer-events-none absolute inset-x-0 bottom-4 z-30 flex justify-center px-4">
                  <div className="pointer-events-auto flex max-w-full flex-wrap items-center gap-2 rounded-2xl border border-border bg-card px-3 py-2 shadow-[0_8px_30px_rgba(0,0,0,0.12)]">
                    <span className="whitespace-nowrap px-1 text-xs font-medium text-foreground">
                      {checkedIds.length.toLocaleString()} selected
                    </span>
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      className="h-8"
                      onClick={() => void bulkRemove()}
                    >
                      Delete
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-8 text-muted-foreground"
                      onClick={clearChecked}
                    >
                      Clear
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </div>

        {showDetail ? (
          <DetailPanelShell width={detailWidth} resize={resizeHandlers}>
            <div className="finn-scroll-breath min-h-0 flex-1 overflow-y-auto">
              {!detail ? (
                <div className="flex h-full flex-col items-center justify-center gap-3">
                  <ShimmerText className="text-sm">Loading details…</ShimmerText>
                </div>
              ) : (
                <div className="p-6">
                  <div className="mb-4 flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm text-muted-foreground">
                        {freqLabel(detail.frequency)} recurring
                      </p>
                      <div className="mt-2 flex items-center gap-3">
                        <span className="text-3xl">{detail.icon}</span>
                        <div>
                          <h2 className="text-xl font-semibold">{detail.name}</h2>
                          <p className="text-sm text-muted-foreground">
                            Next {money(detail.amount)} around{" "}
                            {dayOrdinal(detail.next_date, dateFormat)}
                          </p>
                        </div>
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => {
                        closeTxDetail();
                        setSelectedId(null);
                      }}
                      aria-label="Close details"
                    >
                      <X className="size-4" />
                    </Button>
                  </div>

                  <div className="mb-6 rounded-xl border border-border p-4 text-sm leading-relaxed text-muted-foreground">
                    Matches named{" "}
                    <span className="font-medium text-foreground">{detail.rule.name}</span> from{" "}
                    <span className="font-medium text-foreground">{money(detail.rule.min)}</span> to{" "}
                    <span className="font-medium text-foreground">{money(detail.rule.max)}</span>
                    {detail.rule.accounts.length > 0 ? (
                      <>
                        {" "}
                        on{" "}
                        <span className="font-medium text-foreground">
                          {formatOrList(detail.rule.accounts)}
                        </span>
                      </>
                    ) : null}{" "}
                    every{" "}
                    <span className="font-medium text-foreground">
                      {detail.frequency === "biweekly"
                        ? "two weeks"
                        : detail.frequency.replace("ly", "").replace("al", "ally")}
                    </span>
                    , within{" "}
                    <span className="font-medium text-foreground">
                      {detail.rule.match_days ?? 2} day
                      {(detail.rule.match_days ?? 2) === 1 ? "" : "s"}
                    </span>{" "}
                    of each occurrence.
                  </div>

                  {detail.yearly.length > 0 && (
                    <div className="mb-6">
                      <h3 className="mb-2 text-sm font-medium">Yearly spend</h3>
                      <div className="overflow-hidden rounded-xl border border-border">
                        <table className="w-full text-sm">
                          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                            <tr>
                              <th className="px-3 py-2 font-medium">Year</th>
                              <th className="px-3 py-2 font-medium">Spent</th>
                              <th className="px-3 py-2 font-medium">#</th>
                            </tr>
                          </thead>
                          <tbody>
                            {detail.yearly.map((y) => (
                              <tr key={y.year} className="border-t border-border">
                                <td className="px-3 py-2">{y.year}</td>
                                <td className="mono px-3 py-2">{money(y.spent)}</td>
                                <td className="px-3 py-2">{y.count}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  <div className="mb-6">
                    <TransactionSideListToolbar
                      title="Transactions"
                      countLabel={
                        txQuery.trim()
                          ? ` · ${filteredHistory.length} match · ${detail.history.length} loaded`
                          : ` · ${detail.history.length}`
                      }
                      amountTotal={shownHistoryTotal}
                      query={txQuery}
                      onQueryChange={setTxQuery}
                      openHref={openInTransactionsHref}
                      openContext={detail?.name}
                      openReturnHref={selectedId != null ? `/recurrings?id=${selectedId}` : null}
                    />
                    <ul className="overflow-hidden rounded-xl border border-border">
                      {filteredHistory.map((t) => (
                        <li key={t.id} className="last:[&>*]:border-b-0">
                          <TransactionRow
                            tx={t}
                            layout={txRowLayout}
                            active={t.id === selectedTxId}
                            depth={0}
                            accounts={accounts}
                            categories={cats}
                            tags={allTags}
                            when={formatTxWhen(t, dateFormat)}
                            onSelect={() => void loadTxDetail(t.id)}
                            onSaveNotes={(notes) => saveRowNotes(t, notes)}
                            onTagsChange={(next) => void setTagsForHistoryTx(t, next)}
                            onTagCreated={rememberTag}
                            onCategoryPick={(cat) => void setCategoryForHistoryTx(t, cat)}
                            onCategoryCreated={rememberCategory}
                            onSplit={
                              t.parent_id != null
                                ? undefined
                                : () => void openSplitFromRow(t)
                            }
                            className="hover:bg-black/[0.015]"
                          />
                        </li>
                      ))}
                      {detail.history.length === 0 ? (
                        <li className="px-3 py-8 text-center text-sm text-muted-foreground">
                          No matched history yet.
                        </li>
                      ) : filteredHistory.length === 0 ? (
                        <li className="px-3 py-8 text-center text-sm text-muted-foreground">
                          No transactions match “{txQuery.trim()}”.
                        </li>
                      ) : null}
                    </ul>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" onClick={() => openEdit(detail)}>
                      Edit
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => archive(detail.id, !detail.archived)}
                    >
                      {detail.archived ? "Unarchive" : "Archive"}
                    </Button>
                    <Button type="button" variant="outline" onClick={() => void remove(detail.id)}>
                      Delete
                    </Button>
                  </div>
                </div>
              )}
            </div>

            {selectedTxId != null ? (
              <>
                <button
                  type="button"
                  aria-label="Dismiss transaction details"
                  className="absolute inset-0 z-20 bg-black/40 backdrop-blur-[1px] transition-opacity"
                  onClick={closeTxDetail}
                />
                <div className="absolute inset-y-3 left-5 right-0 z-30 flex min-h-0 overflow-hidden rounded-l-2xl border border-border bg-card shadow-[0_16px_48px_rgba(16,24,40,0.28)] md:left-8">
                  {txLoading && !txSelected ? (
                    <div className="flex h-full flex-1 items-center justify-center p-6">
                      <ShimmerText className="text-sm">Loading transaction…</ShimmerText>
                    </div>
                  ) : txSelected && txDetail ? (
                    <TransactionDetailPanel
                      detail={txDetail}
                      selected={txSelected}
                      parent={txParent}
                      categories={cats}
                      accounts={accounts}
                      tags={allTags}
                      className="h-full"
                      backLabel="Back"
                      onBack={closeTxDetail}
                      onClose={closeTxDetail}
                      onDetailChange={setTxDetail}
                      onSave={() => void saveTxDetail({ close: true })}
                      onDelete={() => void deleteTx()}
                      onClearNotes={() => void clearTxNotes()}
                      onResetTitle={() => void resetTxTitle()}
                      onAddRecurring={() => {
                        setForm(recurringFormFromTransaction(txDetail));
                        setEditingId(null);
                        setDialog("add");
                      }}
                      onSplit={() => openSplitEditor(txSelected)}
                      onUnsplit={() => void unsplitParent()}
                      onSelectTx={(id) => void loadTxDetail(id)}
                      onCategoryCreated={rememberCategory}
                      onAccountCreated={rememberAccount}
                      onTagCreated={rememberTag}
                    />
                  ) : null}
                </div>
              </>
            ) : null}
          </DetailPanelShell>
        ) : null}
      </div>

      <SplitTransactionDialog
        open={splitOpen}
        onOpenChange={(next) => {
          setSplitOpen(next);
          if (!next) {
            setSplitParent(null);
            setSplitErr("");
            setSplitBusy(false);
          }
        }}
        mode={splitParent && isSplitParentTx(splitParent) ? "edit" : "create"}
        parentTitle={splitParent?.title || "Split"}
        parentAmount={splitParent?.amount || 0}
        legs={splitLegs}
        onLegsChange={setSplitLegs}
        categories={cats}
        tags={allTags}
        onCategoryCreated={rememberCategory}
        onTagCreated={rememberTag}
        busy={splitBusy}
        error={splitErr}
        onSave={saveSplit}
      />
    </Shell>
  );
}

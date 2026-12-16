"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Loader2, RotateCcw, ScanSearch, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { money } from "@/lib/format";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import type { DuplicateAiStatus, DuplicateGroup, DuplicateTxMember } from "@/lib/tx-dedupe";
import type { TrashTx } from "@/lib/tx-trash";

type Tab = "duplicates" | "trash";

type ScanResult = {
  ok: true;
  groups: DuplicateGroup[];
  groupCount: number;
  extraCount: number;
  truncated: boolean;
  scannedAt: number;
  aiEnabled?: boolean;
  looseGroups?: number;
  aiChecked?: number;
  aiConfirmed?: number;
  aiRejected?: number;
  aiErrors?: number;
  aiRemaining?: number;
  aiCap?: number;
};

type TrashResult = {
  ok: true;
  rows: TrashTx[];
  total: number;
  truncated: boolean;
  retentionDays: number;
  scannedAt: number;
};

function sourceLabel(source: DuplicateTxMember["source"] | string) {
  if (source === "copilot") return "Copilot Money";
  if (source === "simplefin") return "SimpleFIN";
  return "Other";
}

function trashSource(externalId: string | null | undefined) {
  const id = String(externalId || "");
  if (id.includes("copilot:")) return "copilot";
  if (id.includes("sf:")) return "simplefin";
  return "other";
}

export function DataQualityPanel() {
  const [tab, setTab] = useState<Tab>("duplicates");

  return (
    <div className="space-y-4">
      <div className="flex gap-1 rounded-xl border border-border p-1">
        {(
          [
            { id: "duplicates", label: "Duplicates" },
            { id: "trash", label: "Trash" },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={cn(
              "flex-1 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
              tab === t.id
                ? "bg-accent text-accent-foreground"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "duplicates" ? <DuplicatesSection /> : <TrashSection />}
    </div>
  );
}

function aiStatusLabel(status?: DuplicateAiStatus | null) {
  if (status === "confirmed") return "Confirmed";
  if (status === "rejected") return "Rejected";
  if (status === "error") return "AI error";
  if (status === "unreviewed") return "Pending AI";
  return "Loose match";
}

function defaultSelectedExtras(groups: DuplicateGroup[], aiEnabled: boolean) {
  const extras = new Set<number>();
  const confirmed = groups.filter((g) => g.ai_status === "confirmed");
  const pool = aiEnabled && confirmed.length ? confirmed : groups;
  for (const g of pool) {
    for (const m of g.members) {
      if (!m.isKeeper) extras.add(m.id);
    }
  }
  return extras;
}

function DuplicatesSection() {
  const [scanning, setScanning] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [savingAi, setSavingAi] = useState(false);
  const [result, setResult] = useState<ScanResult | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [aiEnabled, setAiEnabled] = useState(false);
  const [aiMsg, setAiMsg] = useState<string | null>(null);

  const applyScanResult = useCallback((next: ScanResult, toastSummary: boolean) => {
    setResult(next);
    const enabled = !!next.aiEnabled;
    setAiEnabled(enabled);
    setSelected(defaultSelectedExtras(next.groups, enabled));
    if (!toastSummary) return;
    if (next.groupCount === 0) {
      toast("No possible duplicates found.");
      return;
    }
    const parts = [
      `${next.extraCount.toLocaleString()} possible extra row${next.extraCount === 1 ? "" : "s"}`,
      `${next.groupCount.toLocaleString()} group${next.groupCount === 1 ? "" : "s"}`,
    ];
    if (enabled && (next.aiChecked || 0) > 0) {
      parts.push(
        `AI checked ${next.aiChecked}: ${next.aiConfirmed || 0} confirmed, ${next.aiRejected || 0} rejected`,
      );
    }
    toast(parts.join(" · "));
  }, []);

  const loadPersisted = useCallback(async () => {
    try {
      const res = await fetch("/api/data-quality/duplicates", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not load duplicates.");
      applyScanResult(data as ScanResult, false);
    } catch {
      /* first open; empty until rescan */
    }
  }, [applyScanResult]);

  useEffect(() => {
    void loadPersisted();
  }, [loadPersisted]);

  const scan = useCallback(async () => {
    setScanning(true);
    setError(null);
    try {
      const startRes = await fetch("/api/data-quality/duplicates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "start" }),
      });
      const startData = await startRes.json();
      if (!startRes.ok) throw new Error(startData.error || "Could not start scan.");
      // Progress is shown via the persistent duplicate-scan toast (DuplicateScanBanner).

      // Poll until the background job finishes, then reload persisted groups.
      for (;;) {
        await new Promise((r) => setTimeout(r, 1000));
        const jobRes = await fetch("/api/data-quality/duplicates?job=1", { cache: "no-store" });
        const jobData = await jobRes.json();
        if (!jobRes.ok) throw new Error(jobData.error || "Could not read scan status.");
        const job = jobData.job as {
          status?: string;
          message?: string;
          error?: string | null;
          aiChecked?: number;
          aiCompleted?: number;
          aiConfirmed?: number;
          aiRejected?: number;
          aiRemaining?: number;
          looseGroups?: number;
        };
        if (job?.status === "running") continue;
        if (job?.status === "error") {
          throw new Error(job.error || job.message || "Scan failed.");
        }
        break;
      }

      const res = await fetch("/api/data-quality/duplicates", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Scan failed.");
      applyScanResult(data as ScanResult, true);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
      toast(msg);
    } finally {
      setScanning(false);
    }
  }, [applyScanResult]);

  const saveAiToggle = async (on: boolean) => {
    setAiEnabled(on);
    setSavingAi(true);
    setAiMsg(null);
    try {
      const res = await fetch("/api/data-quality/duplicates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "config", enabled: on }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save AI setting.");
      setAiEnabled(!!data.aiEnabled);
      toast(data.aiEnabled ? "AI match enabled." : "AI match disabled.");
    } catch (e) {
      setAiEnabled(!on);
      const msg = e instanceof Error ? e.message : String(e);
      setAiMsg(msg);
      toast(msg);
    } finally {
      setSavingAi(false);
    }
  };

  const allExtraIds = useMemo(() => {
    if (!result) return [] as number[];
    const ids: number[] = [];
    for (const g of result.groups) {
      for (const m of g.members) {
        if (!m.isKeeper) ids.push(m.id);
      }
    }
    return ids;
  }, [result]);

  const confirmedExtraIds = useMemo(() => {
    if (!result) return [] as number[];
    const ids: number[] = [];
    for (const g of result.groups) {
      if (g.ai_status !== "confirmed") continue;
      for (const m of g.members) {
        if (!m.isKeeper) ids.push(m.id);
      }
    }
    return ids;
  }, [result]);

  const allMemberIds = useMemo(() => {
    if (!result) return [] as number[];
    return result.groups.flatMap((g) => g.members.map((m) => m.id));
  }, [result]);

  const selectedCount = selected.size;
  const selectedIncludesKeeper = useMemo(() => {
    if (!result) return false;
    for (const g of result.groups) {
      if (selected.has(g.keepId)) return true;
    }
    return false;
  }, [result, selected]);

  const toggle = (id: number, on: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const toggleGroupExtras = (group: DuplicateGroup, on: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const m of group.members) {
        if (m.isKeeper) continue;
        if (on) next.add(m.id);
        else next.delete(m.id);
      }
      return next;
    });
  };

  const selectAllExtras = () =>
    setSelected(
      new Set(aiEnabled && confirmedExtraIds.length ? confirmedExtraIds : allExtraIds),
    );
  const clearSelection = () => setSelected(new Set());

  const bulkDelete = async () => {
    const ids = [...selected];
    if (!ids.length) return;
    const keeperNote = selectedIncludesKeeper
      ? " Selection includes suggested keepers."
      : "";
    if (
      !window.confirm(
        `Move ${ids.length.toLocaleString()} selected transaction${ids.length === 1 ? "" : "s"} to trash?${keeperNote} You can restore them within 30 days.`,
      )
    ) {
      return;
    }
    setDeleting(true);
    setError(null);
    try {
      const res = await fetch("/api/data-quality/duplicates", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Delete failed.");
      toast(`Moved ${Number(data.deleted || 0).toLocaleString()} transaction(s) to trash.`);
      // Refresh the list only; do not start another loose+AI rescan.
      await loadPersisted();
      setSelected(new Set());
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
      toast(msg);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border p-4">
        <p className="font-medium">Transaction duplicates</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Pass 1 finds loose matches (same account/amount, similar titles, non-conflicting notes)
          plus Copilot Money↔SimpleFIN pairs that share account/amount within ±1 day. Pass 2 optionally
          asks your local OpenAI-compatible model to confirm. Results are stored so AI is not
          re-asked for unchanged groups. Suggests keeping the oldest id. Removals go to trash for 30
          days.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button type="button" onClick={() => void scan()} disabled={scanning || deleting}>
            {scanning ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <ScanSearch className="size-4" />
            )}
            {scanning ? "Scanning…" : result ? "Re-scan" : "Find duplicates"}
          </Button>
          {result ? (
            <p className="text-xs text-muted-foreground">
              {result.groupCount.toLocaleString()} group
              {result.groupCount === 1 ? "" : "s"} · {result.extraCount.toLocaleString()} extra
              row{result.extraCount === 1 ? "" : "s"}
              {result.truncated ? " (showing first 500 groups)" : ""}
              {aiEnabled
                ? ` · AI ${result.aiConfirmed || 0} confirmed / ${result.aiRejected || 0} rejected`
                : ""}
            </p>
          ) : null}
        </div>
        {error ? <p className="mt-2 text-sm text-bad">{error}</p> : null}
      </div>

      <div className="rounded-xl border border-border p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="font-medium">AI match</p>
            <p className="mt-1 text-sm text-muted-foreground">
              When on, Re-scan runs loose matching then verifies every pending candidate with your
              local model (batches of 100, no pause for Re-scan). Progress stays in a persistent
              toast while you navigate.
            </p>
          </div>
          <Switch
            checked={aiEnabled}
            disabled={savingAi || scanning}
            onCheckedChange={(on) => void saveAiToggle(on)}
          />
        </div>

        {aiEnabled ? (
          <p className="mt-3 text-sm text-muted-foreground">
            Uses the shared model from{" "}
            <Link
              href="/settings?section=ai"
              className="font-medium text-foreground underline-offset-2 hover:underline"
            >
              Settings → AI Configuration
            </Link>
            .
            {aiMsg ? <span className="mt-1 block text-bad">{aiMsg}</span> : null}
          </p>
        ) : aiMsg ? (
          <p className="mt-3 text-sm text-bad">{aiMsg}</p>
        ) : null}
      </div>

      {result && result.groups.length > 0 ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={deleting}
              onClick={selectAllExtras}
            >
              {aiEnabled && confirmedExtraIds.length ? "Select AI confirmed" : "Select extras"}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={deleting || selectedCount === 0}
              onClick={clearSelection}
            >
              Clear selection
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="border-bad text-bad hover:bg-bad/10"
              disabled={deleting || selectedCount === 0}
              onClick={() => void bulkDelete()}
            >
              {deleting ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Trash2 className="size-4" />
              )}
              Move to trash ({selectedCount.toLocaleString()})
            </Button>
            {selectedIncludesKeeper ? (
              <p className="text-xs text-amber-700 dark:text-amber-400">
                Selection includes suggested keepers.
              </p>
            ) : null}
          </div>

          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[40rem] border-collapse text-left text-sm">
              <thead className="bg-muted/60">
                <tr className="border-b border-border text-xs text-muted-foreground">
                  <th className="w-10 px-3 py-2 font-medium">
                    <span className="sr-only">Select</span>
                  </th>
                  <th className="px-2 py-2 font-medium">Date</th>
                  <th className="px-2 py-2 font-medium">Title</th>
                  <th className="px-2 py-2 text-right font-medium">Amount</th>
                  <th className="px-2 py-2 font-medium">Account</th>
                  <th className="px-2 py-2 font-medium">Source</th>
                  <th className="px-2 py-2 font-medium">Id</th>
                </tr>
              </thead>
              <tbody>
                {result.groups.map((group) => {
                  const extras = group.members.filter((m) => !m.isKeeper);
                  const extrasSelected =
                    extras.length > 0 && extras.every((m) => selected.has(m.id));
                  const extrasPartial =
                    !extrasSelected && extras.some((m) => selected.has(m.id));
                  return (
                    <GroupRows
                      key={group.key}
                      group={group}
                      selected={selected}
                      extrasSelected={extrasSelected}
                      extrasPartial={extrasPartial}
                      onToggle={toggle}
                      onToggleExtras={toggleGroupExtras}
                      disabled={deleting}
                    />
                  );
                })}
              </tbody>
            </table>
          </div>

          {allMemberIds.length > 0 && selectedCount === allMemberIds.length ? (
            <p className="text-xs text-bad">
              Every row in the scan is selected, including suggested keepers.
            </p>
          ) : null}
        </div>
      ) : null}

      {result && result.groups.length === 0 ? (
        <p className="rounded-xl border border-border px-4 py-6 text-center text-sm text-muted-foreground">
          No possible duplicates in the ledger.
        </p>
      ) : null}
    </div>
  );
}

function TrashSection() {
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<TrashResult | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/data-quality/trash", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not load trash.");
      const next = data as TrashResult;
      setResult(next);
      setSelected(new Set());
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
      toast(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggle = (id: number, on: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const allIds = result?.rows.map((r) => r.id) || [];
  const allSelected = allIds.length > 0 && allIds.every((id) => selected.has(id));
  const someSelected = !allSelected && allIds.some((id) => selected.has(id));

  const restoreSelected = async () => {
    const ids = [...selected];
    if (!ids.length) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/data-quality/trash", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "restore", ids }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Restore failed.");
      toast(`Restored ${Number(data.restored || 0).toLocaleString()} transaction(s).`);
      await load();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
      toast(msg);
    } finally {
      setBusy(false);
    }
  };

  const purgeSelected = async () => {
    const ids = [...selected];
    if (!ids.length) return;
    if (
      !window.confirm(
        `Permanently delete ${ids.length.toLocaleString()} transaction${ids.length === 1 ? "" : "s"}? This cannot be undone.`,
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/data-quality/trash", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Delete failed.");
      toast(`Permanently deleted ${Number(data.deleted || 0).toLocaleString()} transaction(s).`);
      await load();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
      toast(msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border p-4">
        <p className="font-medium">Trash</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Soft-deleted transactions stay here for{" "}
          {result?.retentionDays ?? 30} days, then are removed permanently. Restore anytime
          before then.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" onClick={() => void load()} disabled={loading || busy}>
            {loading ? <Loader2 className="size-4 animate-spin" /> : null}
            {loading ? "Loading…" : "Refresh"}
          </Button>
          {result ? (
            <p className="text-xs text-muted-foreground">
              {result.total.toLocaleString()} in trash
              {result.truncated ? " (showing first 500)" : ""}
            </p>
          ) : null}
        </div>
        {error ? <p className="mt-2 text-sm text-bad">{error}</p> : null}
      </div>

      {result && result.rows.length > 0 ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() =>
                setSelected(allSelected ? new Set() : new Set(allIds))
              }
            >
              {allSelected ? "Clear selection" : "Select all"}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={busy || selected.size === 0}
              onClick={() => void restoreSelected()}
            >
              {busy ? <Loader2 className="size-4 animate-spin" /> : <RotateCcw className="size-4" />}
              Restore ({selected.size.toLocaleString()})
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="border-bad text-bad hover:bg-bad/10"
              disabled={busy || selected.size === 0}
              onClick={() => void purgeSelected()}
            >
              <Trash2 className="size-4" />
              Delete forever
            </Button>
          </div>

          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[44rem] border-collapse text-left text-sm">
              <thead className="bg-muted/60">
                <tr className="border-b border-border text-xs text-muted-foreground">
                  <th className="w-10 px-3 py-2 font-medium">
                    <Checkbox
                      checked={allSelected ? true : someSelected ? "indeterminate" : false}
                      disabled={busy}
                      onCheckedChange={(v) =>
                        setSelected(v === true ? new Set(allIds) : new Set())
                      }
                      aria-label="Select all trash rows"
                    />
                  </th>
                  <th className="px-2 py-2 font-medium">Date</th>
                  <th className="px-2 py-2 font-medium">Title</th>
                  <th className="px-2 py-2 text-right font-medium">Amount</th>
                  <th className="px-2 py-2 font-medium">Account</th>
                  <th className="px-2 py-2 font-medium">Source</th>
                  <th className="px-2 py-2 font-medium">Days left</th>
                  <th className="px-2 py-2 font-medium">Id</th>
                </tr>
              </thead>
              <tbody>
                {result.rows.map((row) => {
                  const checked = selected.has(row.id);
                  return (
                    <tr
                      key={row.id}
                      className={cn(
                        "border-b border-border last:border-b-0",
                        checked && "bg-bad/5",
                      )}
                    >
                      <td className="px-3 py-2 align-middle">
                        <Checkbox
                          checked={checked}
                          disabled={busy}
                          onCheckedChange={(v) => toggle(row.id, v === true)}
                          aria-label={`Select trashed transaction ${row.id}`}
                        />
                      </td>
                      <td className="px-2 py-2 align-middle whitespace-nowrap tabular-nums">
                        {row.date}
                      </td>
                      <td className="max-w-[14rem] truncate px-2 py-2 align-middle font-medium">
                        {row.title}
                      </td>
                      <td
                        className={cn(
                          "px-2 py-2 text-right align-middle tabular-nums",
                          row.amount < 0 ? "text-bad" : row.amount > 0 ? "text-good" : "",
                        )}
                      >
                        {money(row.amount)}
                      </td>
                      <td className="max-w-[8rem] truncate px-2 py-2 align-middle text-muted-foreground">
                        {row.account || "-"}
                      </td>
                      <td className="px-2 py-2 align-middle text-xs text-muted-foreground">
                        {sourceLabel(trashSource(row.external_id))}
                      </td>
                      <td className="px-2 py-2 align-middle tabular-nums text-muted-foreground">
                        {row.days_remaining}
                      </td>
                      <td className="px-2 py-2 align-middle font-mono text-xs text-muted-foreground">
                        {row.id}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {!loading && result && result.rows.length === 0 ? (
        <p className="rounded-xl border border-border px-4 py-6 text-center text-sm text-muted-foreground">
          Trash is empty.
        </p>
      ) : null}
    </div>
  );
}

function GroupRows({
  group,
  selected,
  extrasSelected,
  extrasPartial,
  onToggle,
  onToggleExtras,
  disabled,
}: {
  group: DuplicateGroup;
  selected: Set<number>;
  extrasSelected: boolean;
  extrasPartial: boolean;
  onToggle: (id: number, on: boolean) => void;
  onToggleExtras: (group: DuplicateGroup, on: boolean) => void;
  disabled: boolean;
}) {
  return (
    <>
      <tr className="border-b border-border bg-muted/40">
        <td className="px-3 py-2">
          <Checkbox
            checked={extrasSelected ? true : extrasPartial ? "indeterminate" : false}
            disabled={disabled || group.members.length < 2}
            onCheckedChange={(v) => onToggleExtras(group, v === true)}
            aria-label={`Select extras in group of ${group.copies}`}
          />
        </td>
        <td colSpan={6} className="px-2 py-2 text-xs font-medium text-muted-foreground">
          <span className="inline-flex flex-wrap items-center gap-2">
            <span>
              {group.copies} copies · keep #{group.keepId}
              {group.notes ? ` · note: ${group.notes}` : ""}
            </span>
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-[0.65rem] font-semibold tracking-wide uppercase",
                group.ai_status === "confirmed" && "bg-good/15 text-good",
                group.ai_status === "rejected" && "bg-muted text-muted-foreground",
                group.ai_status === "error" && "bg-bad/10 text-bad",
                (group.ai_status === "unreviewed" || !group.ai_status) &&
                  "bg-muted text-muted-foreground",
              )}
              title={group.ai_reason || undefined}
            >
              {aiStatusLabel(group.ai_status)}
            </span>
          </span>
        </td>
      </tr>
      {group.members.map((m) => {
        const checked = selected.has(m.id);
        return (
          <tr
            key={m.id}
            className={cn(
              "border-b border-border last:border-b-0",
              m.isKeeper ? "bg-background" : "bg-background/80",
              checked && !m.isKeeper && "bg-bad/5",
            )}
          >
            <td
              className={cn(
                "py-2 align-middle",
                m.isKeeper ? "pl-6 pr-3" : "pl-10 pr-3",
              )}
            >
              <Checkbox
                checked={checked}
                disabled={disabled}
                onCheckedChange={(v) => onToggle(m.id, v === true)}
                aria-label={`Select transaction ${m.id}`}
              />
            </td>
            <td
              className={cn(
                "py-2 align-middle whitespace-nowrap tabular-nums",
                m.isKeeper ? "pl-2 pr-2" : "pl-4 pr-2",
              )}
            >
              {m.date}
            </td>
            <td
              className={cn(
                "max-w-[14rem] py-2 align-middle",
                m.isKeeper ? "px-2" : "pl-4 pr-2",
              )}
            >
              <div className="truncate font-medium" title={m.title}>
                {m.title}
              </div>
              {m.isKeeper ? (
                <span className="text-[0.65rem] font-medium tracking-wide text-muted-foreground uppercase">
                  Keep
                </span>
              ) : (
                <span className="text-[0.65rem] font-medium tracking-wide text-muted-foreground uppercase">
                  Duplicate
                </span>
              )}
            </td>
            <td
              className={cn(
                "px-2 py-2 text-right align-middle tabular-nums",
                m.amount < 0 ? "text-bad" : m.amount > 0 ? "text-good" : "",
              )}
            >
              {money(m.amount)}
            </td>
            <td className="max-w-[8rem] truncate px-2 py-2 align-middle text-muted-foreground">
              {m.account || "-"}
            </td>
            <td className="px-2 py-2 align-middle text-xs text-muted-foreground">
              {sourceLabel(m.source)}
              {m.pending ? " · pending" : ""}
            </td>
            <td className="px-2 py-2 align-middle font-mono text-xs text-muted-foreground">
              {m.id}
            </td>
          </tr>
        );
      })}
    </>
  );
}

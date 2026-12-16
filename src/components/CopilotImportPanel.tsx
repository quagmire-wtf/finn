"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, FileUp, Loader2 } from "lucide-react";
import {
  ACCOUNT_TYPE_LABELS,
  CONNECTED_ACCOUNT_TYPES,
  isAccountType,
  type AccountType,
} from "@/lib/account-types";
import { AccountPicker, type AccountOption } from "@/components/AccountPicker";
import { CategoryPicker } from "@/components/CategoryPicker";
import { Field } from "@/components/desk";
import { EmojiPickerField } from "@/components/EmojiPickerField";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { SimpleSelect } from "@/components/ui/simple-select";
import {
  accountLabel,
  categoryLabel,
  clearPendingCopilotImport,
  readPendingCopilotImport,
  type CopilotAccountMapping,
  type CopilotMapping,
} from "@/lib/copilot-import";
import { useTheme } from "@/components/ThemeProvider";
import { formatDate } from "@/lib/date-format";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";

type FinnCat = {
  id: number;
  name: string;
  icon: string;
  kind: string;
  excluded?: boolean;
};

type FinnAccount = {
  id: number;
  name: string;
  bank_name: string;
  provider_name: string;
  account_type: string;
  archived?: boolean;
};

type SourceCat = {
  key: string;
  name: string;
  parent: string;
  label: string;
  count: number;
  suggestedKind: "expense" | "income" | "transfer";
};

type SourceAccount = {
  key: string;
  name: string;
  label: string;
  mask: string;
  count: number;
  suggestedType: AccountType;
};

type Preview = {
  rowCount: number;
  categories: SourceCat[];
  accounts: SourceAccount[];
  defaultMapping: Record<string, CopilotMapping>;
  defaultAccountMapping: Record<string, CopilotAccountMapping>;
  categoriesAvailable: FinnCat[];
  accountsAvailable: FinnAccount[];
};

type SkippedDuplicate = {
  index: number;
  date: string;
  name: string;
  amount: number;
  account: string;
  category: string;
  parentCategory: string;
  externalId: string;
  existingId: number;
};

type Result = {
  imported: number;
  skipped: number;
  skippedDuplicates: number;
  skippedZero: number;
  skippedDuplicateRows: SkippedDuplicate[];
  tagged: number;
  rowCount: number;
  categoriesCreated: number;
  accountsCreated: number;
};

const KIND_OPTIONS = [
  { value: "expense", label: "Expense" },
  { value: "income", label: "Income" },
  { value: "transfer", label: "Transfer" },
];

const ACCOUNT_TYPE_OPTIONS = CONNECTED_ACCOUNT_TYPES.map((value) => ({
  value,
  label: ACCOUNT_TYPE_LABELS[value],
}));

function mappingMode(m: CopilotMapping | undefined): "existing" | "create" | "skip" {
  return m?.action || "skip";
}

function accountMappingMode(
  m: CopilotAccountMapping | undefined,
): "existing" | "create" | "skip" {
  return m?.action || "skip";
}

export function CopilotImportPanel() {
  const { dateFormat } = useTheme();
  const fileRef = useRef<HTMLInputElement>(null);
  const [csv, setCsv] = useState("");
  const [fileName, setFileName] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [mapping, setMapping] = useState<Record<string, CopilotMapping>>({});
  const [accountMapping, setAccountMapping] = useState<Record<string, CopilotAccountMapping>>(
    {},
  );
  const [mappingView, setMappingView] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [mapErr, setMapErr] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [selectedForce, setSelectedForce] = useState<Set<number>>(new Set());

  const unmappedCats = useMemo(() => {
    if (!preview) return 0;
    return preview.categories.filter((c) => !mapping[c.key]).length;
  }, [preview, mapping]);

  const unmappedAccounts = useMemo(() => {
    if (!preview) return 0;
    return (preview.accounts || []).filter((a) => !accountMapping[a.key]).length;
  }, [preview, accountMapping]);

  const invalidCreates = useMemo(() => {
    if (!preview) return 0;
    return preview.categories.filter((c) => {
      const m = mapping[c.key];
      return m?.action === "create" && !String(m.name || "").trim();
    }).length;
  }, [preview, mapping]);

  const invalidAccountCreates = useMemo(() => {
    if (!preview) return 0;
    return (preview.accounts || []).filter((a) => {
      const m = accountMapping[a.key];
      return m?.action === "create" && !String(m.name || "").trim();
    }).length;
  }, [preview, accountMapping]);

  const canImport =
    !!preview &&
    !!csv &&
    unmappedCats === 0 &&
    unmappedAccounts === 0 &&
    invalidCreates === 0 &&
    invalidAccountCreates === 0 &&
    !result;

  const createCount = useMemo(
    () => Object.values(mapping).filter((m) => m.action === "create").length,
    [mapping],
  );

  const accountCreateCount = useMemo(
    () => Object.values(accountMapping).filter((m) => m.action === "create").length,
    [accountMapping],
  );

  const loadFile = async (file: File) => {
    setErr("");
    setMsg("");
    setResult(null);
    setSelectedForce(new Set());
    setPreview(null);
    setMapping({});
    setAccountMapping({});
    setMappingView(false);
    const text = await file.text();
    setCsv(text);
    setFileName(file.name);
    await runPreview(text);
  };

  const runPreview = async (text: string) => {
    setBusy(true);
    setErr("");
    setMapErr("");
    setMsg("");
    try {
      const res = await fetch("/api/import/copilot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csv: text }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Preview failed (${res.status}).`);
      const next = data as Preview;
      setPreview({
        ...next,
        accounts: Array.isArray(next.accounts) ? next.accounts : [],
        accountsAvailable: Array.isArray(next.accountsAvailable) ? next.accountsAvailable : [],
        defaultAccountMapping: next.defaultAccountMapping || {},
      });
      setMapping(next.defaultMapping || {});
      setAccountMapping(next.defaultAccountMapping || {});
      const acctN = Array.isArray(next.accounts) ? next.accounts.length : 0;
      setMsg(
        `Loaded ${next.rowCount} transactions · ${acctN} Copilot Money accounts · ${next.categories.length} Copilot Money categories.`,
      );
      setMappingView(true);
      clearPendingCopilotImport();
    } catch (e) {
      setErr(String((e as Error).message || e));
    } finally {
      setBusy(false);
    }
  };

  // Setup wizard may stash a CSV; open the mapping dialog once Settings → Import mounts.
  useEffect(() => {
    const pending = readPendingCopilotImport();
    if (!pending) return;
    let cancelled = false;
    void (async () => {
      setErr("");
      setMsg("");
      setResult(null);
      setSelectedForce(new Set());
      setPreview(null);
      setMapping({});
      setAccountMapping({});
      setMappingView(false);
      setCsv(pending.csv);
      setFileName(pending.fileName);
      if (cancelled) return;
      await runPreview(pending.csv);
    })();
    return () => {
      cancelled = true;
    };
    // Intentionally once on mount for the setup → Settings handoff.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const mapSkip = (key: string) => {
    setMapping((m) => ({ ...m, [key]: { action: "skip" } }));
  };

  const mapExisting = (key: string, categoryId: number) => {
    setMapping((m) => ({ ...m, [key]: { action: "existing", categoryId } }));
  };

  const mapCreate = (key: string, source: SourceCat) => {
    setMapping((m) => ({
      ...m,
      [key]: {
        action: "create",
        name: source.name === "Uncategorized" ? "Imported" : source.name,
        kind: source.suggestedKind,
        icon:
          source.suggestedKind === "income"
            ? "💵"
            : source.suggestedKind === "transfer"
              ? "↔️"
              : "📦",
      },
    }));
  };

  const mapAccountSkip = (key: string) => {
    setAccountMapping((m) => ({ ...m, [key]: { action: "skip" } }));
  };

  const mapAccountExisting = (key: string, accountId: number) => {
    setAccountMapping((m) => ({ ...m, [key]: { action: "existing", accountId } }));
  };

  const mapAccountCreate = (key: string, source: SourceAccount) => {
    setAccountMapping((m) => ({
      ...m,
      [key]: {
        action: "create",
        name: source.name === "No account" ? "Imported account" : source.name,
        account_type: source.suggestedType,
        archived: false,
      },
    }));
  };

  const addAvailableCategory = (cat: FinnCat) => {
    setPreview((p) => {
      if (!p) return p;
      if (p.categoriesAvailable.some((c) => c.id === cat.id)) return p;
      return {
        ...p,
        categoriesAvailable: [...p.categoriesAvailable, cat],
      };
    });
  };

  const updateCreate = (
    key: string,
    patch: Partial<{ name: string; icon: string; kind: "expense" | "income" | "transfer" }>,
  ) => {
    setMapping((m) => {
      const cur = m[key];
      if (!cur || cur.action !== "create") return m;
      return {
        ...m,
        [key]: {
          action: "create",
          name: patch.name !== undefined ? patch.name : cur.name,
          icon: patch.icon !== undefined ? patch.icon : cur.icon,
          kind: patch.kind !== undefined ? patch.kind : cur.kind,
        },
      };
    });
  };

  const updateAccountCreate = (
    key: string,
    patch: Partial<{ name: string; account_type: AccountType; archived: boolean }>,
  ) => {
    setAccountMapping((m) => {
      const cur = m[key];
      if (!cur || cur.action !== "create") return m;
      return {
        ...m,
        [key]: {
          action: "create",
          name: patch.name !== undefined ? patch.name : cur.name,
          account_type:
            patch.account_type !== undefined ? patch.account_type : cur.account_type,
          archived: patch.archived !== undefined ? patch.archived : !!cur.archived,
        },
      };
    });
  };

  const normalizeResult = (data: Partial<Result> & { imported?: number }): Result => ({
    imported: Number(data.imported) || 0,
    skipped: Number(data.skipped) || 0,
    skippedDuplicates: Number(data.skippedDuplicates) || 0,
    skippedZero: Number(data.skippedZero) || 0,
    skippedDuplicateRows: Array.isArray(data.skippedDuplicateRows)
      ? data.skippedDuplicateRows
      : [],
    tagged: Number(data.tagged) || 0,
    rowCount: Number(data.rowCount) || 0,
    categoriesCreated: Number(data.categoriesCreated) || 0,
    accountsCreated: Number(data.accountsCreated) || 0,
  });

  const resultSummary = (data: Result) => {
    const parts = [`Imported ${data.imported}`];
    if (data.skippedDuplicates) {
      parts.push(`${data.skippedDuplicates} already present`);
    }
    if (data.skippedZero) {
      parts.push(`${data.skippedZero} zero-amount skipped`);
    }
    if (data.accountsCreated) {
      parts.push(`${data.accountsCreated} accounts created`);
    }
    if (data.categoriesCreated) {
      parts.push(`${data.categoriesCreated} categories created`);
    }
    return parts.join(" · ");
  };

  const commit = async () => {
    if (!canImport || busy) {
      setMapErr(
        !preview || !csv
          ? "Load a CSV first."
          : unmappedAccounts > 0
            ? `Map ${unmappedAccounts} remaining account${unmappedAccounts === 1 ? "" : "s"} before importing.`
            : unmappedCats > 0
              ? `Map ${unmappedCats} remaining categor${unmappedCats === 1 ? "y" : "ies"} before importing.`
              : invalidAccountCreates > 0
                ? "Fill in a name for every new account."
                : invalidCreates > 0
                  ? "Fill in a name for every new category."
                  : "Import already finished.",
      );
      return;
    }
    setBusy(true);
    setErr("");
    setMapErr("");
    setMsg("");
    try {
      const res = await fetch("/api/import/copilot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csv, mapping, accountMapping, commit: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Import failed (${res.status}).`);
      const next = normalizeResult(data);
      setResult(next);
      setSelectedForce(new Set());
      setMsg(resultSummary(next));
      setMappingView(false);
    } catch (e) {
      const message = String((e as Error).message || e);
      setMapErr(message);
      setErr(message);
    } finally {
      setBusy(false);
    }
  };

  const forceImport = async (indexes: number[]) => {
    if (!csv || !preview || busy || !indexes.length) return;
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      const res = await fetch("/api/import/copilot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csv, mapping, accountMapping, commit: true, forceIndexes: indexes }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Force import failed (${res.status}).`);
      const forcedCount = Number(data.imported) || 0;
      const forcedSet = new Set(indexes);
      setResult((prev) => {
        if (!prev) return prev;
        const remaining = prev.skippedDuplicateRows.filter((row) => !forcedSet.has(row.index));
        return {
          ...prev,
          imported: prev.imported + forcedCount,
          skippedDuplicates: remaining.length,
          skipped: remaining.length + prev.skippedZero,
          skippedDuplicateRows: remaining,
          tagged: prev.tagged + (Number(data.tagged) || 0),
        };
      });
      setSelectedForce((prev) => {
        const next = new Set(prev);
        for (const i of indexes) next.delete(i);
        return next;
      });
      setMsg(
        forcedCount
          ? `Imported ${forcedCount} override${forcedCount === 1 ? "" : "s"}.`
          : "No rows imported.",
      );
    } catch (e) {
      setErr(String((e as Error).message || e));
    } finally {
      setBusy(false);
    }
  };

  const toggleForce = (index: number) => {
    setSelectedForce((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const reset = () => {
    setCsv("");
    setFileName("");
    setPreview(null);
    setMapping({});
    setAccountMapping({});
    setMappingView(false);
    setResult(null);
    setSelectedForce(new Set());
    setMsg("");
    setErr("");
    setMapErr("");
    if (fileRef.current) fileRef.current.value = "";
  };

  if (mappingView && preview) {
    const accounts = preview.accounts || [];
    const accountOptions = [...(preview.accountsAvailable || [])].sort((a, b) => {
      const ar = Number(!!a.archived) - Number(!!b.archived);
      if (ar !== 0) return ar;
      const man =
        Number((a.account_type || "") === "manual") -
        Number((b.account_type || "") === "manual");
      if (man !== 0) return man;
      return a.name.localeCompare(b.name);
    });
    return (
      <div className="-mx-5 -my-5 flex min-h-[calc(100svh-3.5rem)] flex-col md:-mx-6 md:-my-6 lg:-mx-8 lg:-my-7">
        <header className="shrink-0 border-b border-border px-5 py-4 md:px-6 lg:px-8">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 px-2"
              disabled={busy}
              onClick={() => setMappingView(false)}
            >
              <ArrowLeft className="size-4" />
              Back
            </Button>
          </div>
          <h3 className="text-base font-semibold">Map Copilot Money import</h3>
          <p className="text-sm text-muted-foreground">
            {fileName ? `${fileName} · ` : ""}
            {preview.rowCount} transactions · {accounts.length} accounts
            {accountCreateCount ? ` (${accountCreateCount} new)` : ""} ·{" "}
            {preview.categories.length} categories
            {createCount ? ` (${createCount} new)` : ""}
          </p>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 md:px-6 lg:px-8">
          <section className="mb-8">
            <h4 className="mb-3 text-sm font-semibold">Accounts</h4>
            <div className="mb-3 hidden grid-cols-[minmax(0,1.35fr)_4.5rem_minmax(14rem,1.65fr)] gap-3 px-1 text-[0.6875rem] font-medium text-muted-foreground md:grid">
              <span>Copilot Money account</span>
              <span className="text-right">Rows</span>
              <span>Finn account</span>
            </div>
            <ul className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border">
              {accounts.map((src) => {
                const acctMap = accountMapping[src.key];
                const mode = accountMappingMode(acctMap);
                const create = acctMap?.action === "create" ? acctMap : null;
                const existingId = acctMap?.action === "existing" ? acctMap.accountId : null;
                const existing =
                  existingId != null
                    ? preview.accountsAvailable.find((a) => a.id === existingId)
                    : null;
                const pickerAccounts: AccountOption[] = accountOptions.map((a) => ({
                  id: a.id,
                  name: a.name,
                  account_type: a.account_type,
                  archived: !!a.archived,
                }));
                const pickerName =
                  mode === "existing"
                    ? existing?.name || null
                    : mode === "create" && create && create.action === "create"
                      ? create.name
                      : null;
                return (
                  <li key={src.key} className="bg-card px-4 py-3.5">
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1.35fr)_4.5rem_minmax(14rem,1.65fr)] md:items-start">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">
                          {accountLabel(src.key, src.name)}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {src.mask
                            ? `Mask · ${src.mask} · suggested ${ACCOUNT_TYPE_LABELS[src.suggestedType]}`
                            : `Suggested · ${ACCOUNT_TYPE_LABELS[src.suggestedType]}`}
                        </p>
                      </div>
                      <p className="mono text-[0.8125rem] tabular-nums text-muted-foreground md:pt-2 md:text-right">
                        {src.count}
                      </p>
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <AccountPicker
                            className="min-w-[12rem] flex-1"
                            trigger="field"
                            allowCreate={false}
                            accounts={pickerAccounts}
                            accountName={pickerName}
                            emptyLabel={mode === "create" ? "Creating new…" : "No account"}
                            onPick={(account) => {
                              if (!account) mapAccountSkip(src.key);
                              else mapAccountExisting(src.key, account.id);
                            }}
                          />
                          {mode !== "create" ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-7 text-xs"
                              onClick={() => mapAccountCreate(src.key, src)}
                            >
                              Create new
                            </Button>
                          ) : null}
                        </div>
                        {mode === "existing" && existing ? (
                          <p className="text-xs text-muted-foreground">
                            {ACCOUNT_TYPE_LABELS[
                              isAccountType(existing.account_type)
                                ? existing.account_type
                                : "other"
                            ]}
                            {existing.archived ? " · archived" : ""}
                            {existing.provider_name &&
                            existing.provider_name !== existing.name
                              ? ` · was ${existing.provider_name}`
                              : existing.bank_name && existing.bank_name !== existing.name
                                ? ` · ${existing.bank_name}`
                                : ""}
                          </p>
                        ) : null}
                        {mode === "create" && create && create.action === "create" ? (
                          <div className="rounded-xl border border-border bg-muted/30 p-3">
                            <p className="mb-2 text-[0.6875rem] font-medium uppercase tracking-wide text-muted-foreground">
                              New account
                            </p>
                            <div className="grid gap-3">
                              <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_9rem]">
                                <Field label="Name">
                                  <Input
                                    className="h-9"
                                    value={create.name}
                                    placeholder="Account name"
                                    onKeyDown={(e) => e.stopPropagation()}
                                    onPointerDown={(e) => e.stopPropagation()}
                                    onChange={(e) =>
                                      updateAccountCreate(src.key, { name: e.target.value })
                                    }
                                  />
                                </Field>
                                <Field label="Type">
                                  <SimpleSelect
                                    value={create.account_type || src.suggestedType}
                                    onValueChange={(t) =>
                                      updateAccountCreate(src.key, {
                                        account_type: t as AccountType,
                                      })
                                    }
                                    options={ACCOUNT_TYPE_OPTIONS}
                                    className="h-9"
                                  />
                                </Field>
                              </div>
                              <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border/80 bg-background/60 px-3 py-2.5">
                                <Checkbox
                                  className="mt-0.5"
                                  checked={!!create.archived}
                                  onCheckedChange={(v) =>
                                    updateAccountCreate(src.key, { archived: v === true })
                                  }
                                />
                                <span className="min-w-0">
                                  <span className="block text-[0.8125rem] font-medium">
                                    Archived / closed account
                                  </span>
                                  <span className="block text-xs text-muted-foreground">
                                    Ignored by SimpleFIN sync, kept for historical transactions.
                                  </span>
                                </span>
                              </label>
                            </div>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>

          <section>
            <h4 className="mb-3 text-sm font-semibold">Categories</h4>
            <div className="mb-3 hidden grid-cols-[minmax(0,1.35fr)_4.5rem_minmax(14rem,1.65fr)] gap-3 px-1 text-[0.6875rem] font-medium text-muted-foreground md:grid">
              <span>Copilot Money category</span>
              <span className="text-right">Rows</span>
              <span>Finn category</span>
            </div>
            <ul className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border">
              {preview.categories.map((src) => {
                const catMap = mapping[src.key];
                const mode = mappingMode(catMap);
                const create = catMap?.action === "create" ? catMap : null;
                const existingId = catMap?.action === "existing" ? catMap.categoryId : null;
                const existing =
                  existingId != null
                    ? preview.categoriesAvailable.find((c) => c.id === existingId)
                    : null;
                return (
                  <li key={src.key} className="bg-card px-4 py-3.5">
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1.35fr)_4.5rem_minmax(14rem,1.65fr)] md:items-start">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">
                          {categoryLabel(src.key, src.name, src.parent)}
                        </p>
                        {src.parent ? (
                          <p className="truncate text-xs text-muted-foreground">
                            Parent · {src.parent}
                          </p>
                        ) : (
                          <p className="text-xs text-muted-foreground">
                            Suggested · {src.suggestedKind}
                          </p>
                        )}
                      </div>
                      <p className="mono text-[0.8125rem] tabular-nums text-muted-foreground md:pt-2 md:text-right">
                        {src.count}
                      </p>
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <CategoryPicker
                            categories={preview.categoriesAvailable}
                            categoryId={mode === "existing" ? existingId : null}
                            categoryName={
                              mode === "create" && create && create.action === "create"
                                ? create.name
                                : existing?.name
                            }
                            categoryIcon={
                              mode === "create" && create && create.action === "create"
                                ? create.icon || "📦"
                                : existing?.icon
                            }
                            onPick={(cat) => {
                              if (!cat) mapSkip(src.key);
                              else mapExisting(src.key, cat.id);
                            }}
                            onCreated={(cat) => {
                              addAvailableCategory(cat);
                              mapExisting(src.key, cat.id);
                            }}
                          />
                          {mode !== "create" ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-7 text-xs"
                              onClick={() => mapCreate(src.key, src)}
                            >
                              Create new
                            </Button>
                          ) : null}
                        </div>
                        {mode === "create" && create && create.action === "create" ? (
                          <div className="rounded-xl border border-border bg-muted/30 p-3">
                            <p className="mb-2 text-[0.6875rem] font-medium uppercase tracking-wide text-muted-foreground">
                              New category
                            </p>
                            <div className="grid gap-3">
                              <Field label="Icon">
                                <EmojiPickerField
                                  value={create.icon || "📦"}
                                  onChange={(icon) => updateCreate(src.key, { icon })}
                                  triggerClassName="h-10 w-14"
                                />
                              </Field>
                              <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_9rem]">
                                <Field label="Name">
                                  <Input
                                    className="h-10"
                                    value={create.name}
                                    placeholder="Category name"
                                    onKeyDown={(e) => e.stopPropagation()}
                                    onPointerDown={(e) => e.stopPropagation()}
                                    onChange={(e) =>
                                      updateCreate(src.key, { name: e.target.value })
                                    }
                                  />
                                </Field>
                                <Field label="Kind">
                                  <SimpleSelect
                                    value={create.kind || src.suggestedKind}
                                    onValueChange={(kind) =>
                                      updateCreate(src.key, {
                                        kind: kind as "expense" | "income" | "transfer",
                                      })
                                    }
                                    options={KIND_OPTIONS}
                                    className="h-10"
                                  />
                                </Field>
                              </div>
                            </div>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>

        <footer className="shrink-0 border-t border-border bg-muted/20 px-5 py-4 md:px-6 lg:px-8">
          {mapErr ? <p className="mb-3 text-sm text-bad">{mapErr}</p> : null}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-muted-foreground">
              {unmappedAccounts > 0
                ? `${unmappedAccounts} accounts still need a mapping.`
                : invalidAccountCreates > 0
                  ? `${invalidAccountCreates} new account${invalidAccountCreates === 1 ? " needs" : "s need"} a name.`
                  : unmappedCats > 0
                    ? `${unmappedCats} categories still need a mapping.`
                    : invalidCreates > 0
                      ? `${invalidCreates} new categor${invalidCreates === 1 ? "y needs" : "ies need"} a name.`
                      : busy
                        ? "Importing… this can take a few seconds."
                        : "All accounts and categories mapped. Ready to import."}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setMappingView(false)}
              >
                Back
              </Button>
              <Button
                type="button"
                disabled={busy || !canImport}
                onClick={() => {
                  void commit();
                }}
              >
                {busy ? <Loader2 className="size-4 animate-spin" /> : null}
                Import {preview.rowCount} transactions
              </Button>
            </div>
          </div>
        </footer>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h3 className="mb-4 text-base font-semibold">Import from Copilot Money</h3>
      </div>

      <div className="rounded-xl border border-border p-4">
        <div className="flex flex-wrap items-center gap-3">
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void loadFile(file);
            }}
          />
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => fileRef.current?.click()}
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : <FileUp className="size-4" />}
            {fileName ? "Choose another CSV" : "Choose Copilot Money CSV"}
          </Button>
          {fileName ? (
            <span className="truncate text-sm text-muted-foreground">{fileName}</span>
          ) : null}
          {preview ? (
            <>
              <Button
                type="button"
                size="sm"
                disabled={busy || !!result}
                onClick={() => setMappingView(true)}
              >
                {result ? "Mapping done" : "Continue mapping"}
              </Button>
              <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={reset}>
                Clear
              </Button>
            </>
          ) : null}
        </div>
        {msg ? <p className="mt-3 text-sm text-muted-foreground">{msg}</p> : null}
        {err ? <p className="mt-3 text-sm text-bad">{err}</p> : null}
        {result ? (
          <div className="mt-3 space-y-3">
            <div
              className={cn(
                "rounded-xl border border-border bg-emerald-50/60 px-4 py-3 text-sm text-emerald-900",
              )}
            >
              Done. Imported {result.imported}
              {result.skippedDuplicates
                ? ` · ${result.skippedDuplicates} already present`
                : ""}
              {result.skippedZero
                ? ` · ${result.skippedZero} zero-amount skipped`
                : ""}
              {result.accountsCreated
                ? ` · ${result.accountsCreated} accounts created`
                : ""}
              {result.categoriesCreated
                ? ` · ${result.categoriesCreated} categories created`
                : ""}
              {result.tagged ? ` · ${result.tagged} tag links` : ""}.
            </div>

            {result.skippedDuplicateRows.length > 0 ? (
              <div className="rounded-xl border border-border">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
                  <div>
                    <p className="text-sm font-medium">
                      {result.skippedDuplicateRows.length} duplicate
                      {result.skippedDuplicateRows.length === 1 ? "" : "s"} skipped
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-8 text-xs"
                      disabled={busy}
                      onClick={() => {
                        const all = result.skippedDuplicateRows.map((r) => r.index);
                        setSelectedForce(
                          selectedForce.size === all.length ? new Set() : new Set(all),
                        );
                      }}
                    >
                      {selectedForce.size === result.skippedDuplicateRows.length
                        ? "Clear selection"
                        : "Select all"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      className="h-8"
                      disabled={busy || selectedForce.size === 0}
                      onClick={() => void forceImport([...selectedForce])}
                    >
                      {busy ? <Loader2 className="size-4 animate-spin" /> : null}
                      Import selected
                      {selectedForce.size ? ` (${selectedForce.size})` : ""}
                    </Button>
                  </div>
                </div>
                <ul className="max-h-72 divide-y divide-border/70 overflow-y-auto">
                  {result.skippedDuplicateRows.map((row) => {
                    const checked = selectedForce.has(row.index);
                    const cat = row.category.trim()
                      ? row.parentCategory.trim()
                        ? `${row.category} · ${row.parentCategory}`
                        : row.category
                      : "Uncategorized";
                    return (
                      <li
                        key={row.index}
                        className="flex items-start gap-3 px-4 py-2.5 text-sm"
                      >
                        <Checkbox
                          className="mt-1"
                          checked={checked}
                          disabled={busy}
                          onCheckedChange={() => toggleForce(row.index)}
                          aria-label={`Select ${row.name} on ${formatDate(row.date, dateFormat)}`}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                            <p className="truncate font-medium">{row.name}</p>
                            <p className="mono shrink-0 text-[0.8125rem] tabular-nums">
                              {money(row.amount)}
                            </p>
                          </div>
                          <p className="truncate text-xs text-muted-foreground">
                            {formatDate(row.date, dateFormat)}
                            {row.account ? ` · ${row.account}` : ""}
                            {` · ${cat}`}
                          </p>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 shrink-0 text-xs"
                          disabled={busy}
                          onClick={() => void forceImport([row.index])}
                        >
                          Import
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

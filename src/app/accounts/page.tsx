"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Building2,
  Check,
  CreditCard,
  Landmark,
  Pencil,
  Plus,
  Search,
  TrendingUp,
  Home,
  CircleDot,
  Gem,
  X,
} from "lucide-react";
import { BankLogo } from "@/components/BankLogo";
import { Field, ShimmerText } from "@/components/desk";
import { FinnColorPicker } from "@/components/FinnColorPicker";
import { Shell } from "@/components/Shell";
import { useTheme } from "@/components/ThemeProvider";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { SimpleSelect } from "@/components/ui/simple-select";
import {
  ACCOUNT_TYPES,
  ACCOUNT_TYPE_LABELS,
  CONNECTED_ACCOUNT_TYPES,
  compareAccountsByBalance,
  isManualAccount,
  type AccountType,
} from "@/lib/account-types";
import { noteBackTrack } from "@/lib/back-track";
import { dispatchAccountsChanged, readStorage, writeStorage } from "@/lib/brand";
import { money } from "@/lib/format";
import { accountCardSurfaceStyle, DEFAULT_TAG_COLOR, normalizeTagColor } from "@/lib/tag-colors";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

function notifyAccountsChanged() {
  dispatchAccountsChanged();
}

type AccountRow = {
  id: number;
  name: string;
  bank_name: string;
  bank_domain: string;
  provider_name: string;
  external_id: string | null;
  balance: number | null;
  account_type: string;
  sort: number;
  color?: string | null;
  archived?: number;
  /** 1 = feed pulls txs; 0 = skip on sync. */
  sync_transactions?: number;
  feed?: "simplefin" | "plaid" | "both" | "manual";
  tx_count: number;
  tx_sum: number;
  statement_balance?: number | null;
  statement_date?: string | null;
  payment_due_date?: string | null;
  minimum_payment?: number | null;
  liability_overdue?: number | null;
};

function isSyncTransactionsEnabled(account: Pick<AccountRow, "sync_transactions">) {
  return Number(account.sync_transactions ?? 1) !== 0;
}

function accountColor(account: Pick<AccountRow, "color">) {
  return normalizeTagColor(account.color) || DEFAULT_TAG_COLOR;
}

function isDeskDark() {
  if (typeof document === "undefined") return false;
  return document.documentElement.classList.contains("dark");
}

function accountAmountLabel(account: AccountRow) {
  if (account.balance != null) return money(account.balance);
  if (account.tx_count > 0) return money(account.tx_sum);
  return "-";
}

function creditCardBillLabel(account: AccountRow) {
  if (account.account_type !== "credit_card") return "";
  const bits: string[] = [];
  if (account.payment_due_date) bits.push(`Due ${account.payment_due_date}`);
  if (account.statement_balance != null) bits.push(`Statement ${money(account.statement_balance)}`);
  if (account.minimum_payment != null) bits.push(`Min ${money(account.minimum_payment)}`);
  if (Number(account.liability_overdue) === 1) bits.push("Overdue");
  return bits.join(" · ");
}

function isArchivedRow(a: AccountRow) {
  return Number(a.archived) === 1;
}

function accountTxHref(name: string) {
  return `/transactions?account=${encodeURIComponent(name)}`;
}

function accountMatchesQuery(a: AccountRow, raw: string) {
  const q = raw.trim().toLowerCase();
  if (!q) return true;
  const type = asType(a.account_type);
  const hay = [
    a.name,
    a.provider_name,
    a.bank_name,
    a.bank_domain,
    connectionOf(a),
    ACCOUNT_TYPE_LABELS[type],
    isManualAccount(a) ? "manual asset" : "",
    a.feed === "plaid" || a.feed === "both" ? "plaid" : "",
    a.external_id ? "simplefin" : "",
  ]
    .join(" ")
    .toLowerCase();
  return hay.includes(q);
}

type GroupBy = "type" | "connection";

const GROUP_BY_SUFFIX = "accounts.groupBy";

function readStoredGroupBy(): GroupBy {
  if (typeof window === "undefined") return "type";
  try {
    const v = readStorage(window.localStorage, GROUP_BY_SUFFIX);
    return v === "connection" || v === "type" ? v : "type";
  } catch {
    return "type";
  }
}

const TYPE_OPTIONS = CONNECTED_ACCOUNT_TYPES.map((t) => ({
  value: t,
  label: ACCOUNT_TYPE_LABELS[t],
}));

const TYPE_ICONS: Record<AccountType, typeof CreditCard> = {
  credit_card: CreditCard,
  depository: Landmark,
  investment: TrendingUp,
  loan: Home,
  real_estate: Home,
  other: CircleDot,
  manual: Gem,
};

function asType(v: string | undefined): AccountType {
  if (v && (ACCOUNT_TYPES as readonly string[]).includes(v)) return v as AccountType;
  return "other";
}

/** Institution / connection label for grouping and display. */
function feedLabel(a: AccountRow): string {
  if (a.feed === "both") return "SimpleFIN + Plaid";
  if (a.feed === "plaid" || String(a.external_id || "").startsWith("plaid:")) return "Plaid";
  if (a.feed === "simplefin" || String(a.external_id || "").startsWith("sf:") || a.external_id) {
    return "SimpleFIN";
  }
  return "";
}

function connectionOf(a: AccountRow): string {
  const bank = (a.bank_name || "").trim();
  // Legacy syncs stored the account name as bank_name; treat that as unknown until refresh.
  if (bank && bank !== a.name) return bank;
  const feed = feedLabel(a);
  if (feed) return feed;
  return "Manual";
}

function isFeedAccount(a: AccountRow) {
  return Boolean(feedLabel(a));
}

function AccountCard({
  account,
  highlighted,
  draftName,
  draftType,
  draftBalance,
  onDraftName,
  onDraftType,
  onDraftBalance,
  onSave,
  onResetName,
  onColor,
  onSyncTransactions,
  onArchive,
  onRestore,
  onDelete,
  onReconcile,
  editing,
  onEdit,
  onCancel,
  groupBy,
  logoToken,
}: {
  account: AccountRow;
  highlighted: boolean;
  draftName: string;
  draftType: string;
  draftBalance: string;
  onDraftName: (v: string) => void;
  onDraftType: (v: string) => void;
  onDraftBalance: (v: string) => void;
  onSave: () => void;
  onResetName: () => void;
  onColor: (color: string) => void;
  onSyncTransactions?: (enabled: boolean) => void;
  onArchive?: () => void;
  onRestore?: () => void;
  onDelete?: () => void;
  onReconcile?: () => void;
  editing: boolean;
  onEdit: () => void;
  onCancel: () => void;
  groupBy: GroupBy;
  logoToken: string;
}) {
  const archived = isArchivedRow(account);
  const manual = isManualAccount(account);
  const simplefin = isFeedAccount(account);
  const syncOn = isSyncTransactionsEnabled(account);
  const draftBalNum = Number(draftBalance);
  const dirty =
    draftName.trim() !== account.name ||
    (!manual && (draftType || "other") !== (account.account_type || "other")) ||
    (manual && Number.isFinite(draftBalNum) && draftBalNum !== Number(account.balance));
  const type = asType(account.account_type);
  const connection = connectionOf(account);
  const eyebrow = groupBy === "type" ? (manual ? "Asset" : connection) : ACCOUNT_TYPE_LABELS[type];
  const original = (account.provider_name || "").trim();
  const canReset = !manual && !archived && !!original && original !== account.name;
  const color = accountColor(account);
  const cardRef = useRef<HTMLElement>(null);
  const canEdit = !archived;
  // Recompute ink when theme toggles (auto/light/dark).
  useTheme();
  const surface = accountCardSurfaceStyle(color, isDeskDark());

  useEffect(() => {
    if (highlighted && cardRef.current) {
      cardRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [highlighted]);

  const syncToggle =
    simplefin && onSyncTransactions && !archived ? (
      <label
        className="flex shrink-0 cursor-pointer items-center gap-2 text-xs"
        style={{ color: surface.mutedColor }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <Checkbox
          checked={syncOn}
          onCheckedChange={(v) => onSyncTransactions(v === true)}
          aria-label={`Sync transactions for ${account.name}`}
        />
        <span>Sync</span>
      </label>
    ) : null;

  return (
    <article
      ref={cardRef}
      role={editing || archived ? undefined : "button"}
      tabIndex={editing || archived ? undefined : 0}
      onClick={editing || archived ? undefined : onEdit}
      onKeyDown={
        editing || archived
          ? undefined
          : (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onEdit();
              }
            }
      }
      className={cn(
        "group relative flex flex-col rounded-2xl border p-4 shadow-[0_1px_2px_rgba(16,24,40,0.03)] transition-shadow hover:shadow-[0_4px_16px_rgba(16,24,40,0.06)] dark:shadow-[0_1px_2px_rgba(0,0,0,0.35)] dark:hover:shadow-[0_6px_20px_rgba(0,0,0,0.35)]",
        canEdit && !editing && "cursor-pointer",
        archived && "opacity-80",
        highlighted && "ring-2 ring-primary/35",
        editing && "ring-2 ring-primary/25",
      )}
      style={{
        background: surface.background,
        borderColor: surface.borderColor,
      }}
    >
      <div className="mb-3 flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          {groupBy === "type" && connection !== "Manual" && connection !== "SimpleFIN" ? (
            <BankLogo
              name={connection}
              domain={account.bank_domain}
              token={logoToken}
              size={28}
            />
          ) : null}
          <span
            className="truncate text-[0.6875rem] font-medium uppercase tracking-[0.06em]"
            style={{ color: surface.mutedColor }}
          >
            {eyebrow}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <div
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <FinnColorPicker
              compact
              value={color}
              onChange={onColor}
              label={`Color for ${account.name}`}
              className="bg-background/80"
            />
          </div>
          {archived ? (
            <span className="rounded-md bg-muted px-2 py-0.5 text-[0.625rem] font-semibold uppercase tracking-wide text-muted-foreground">
              Archived
            </span>
          ) : !editing ? (
            <Button
              type="button"
              size="icon-sm"
              variant="outline"
              className="text-foreground"
              aria-label="Edit"
              onClick={(e) => {
                e.stopPropagation();
                onEdit();
              }}
            >
              <Pencil className="size-3.5 stroke-[1.75]" />
            </Button>
          ) : (
            <Button
              type="button"
              size="icon-sm"
              variant="outline"
              className="text-foreground"
              aria-label="Cancel"
              onClick={(e) => {
                e.stopPropagation();
                onCancel();
              }}
            >
              <X className="size-3.5" />
            </Button>
          )}
        </div>
      </div>

      {archived ? (
        <>
          <h3
            className="truncate text-[0.9375rem] font-semibold tracking-[-0.01em]"
            style={{ color: surface.color }}
          >
            {account.name}
          </h3>
          <p
            className="mono mt-2 text-[1.375rem] font-semibold tracking-[-0.02em] tabular-nums"
            style={{ color: surface.color }}
          >
            {accountAmountLabel(account)}
          </p>
          <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-4 text-foreground">
            <div className="flex flex-wrap items-center gap-2">
              <Button asChild type="button" size="sm" variant="outline" className="text-foreground">
                <Link
                  href={accountTxHref(account.name)}
                  onClick={(e) => {
                    e.stopPropagation();
                    noteBackTrack({ context: account.name });
                  }}
                >
                  {account.tx_count} tx{account.tx_count === 1 ? "" : "s"}
                </Link>
              </Button>
              {feedLabel(account) ? (
                <span className="text-xs" style={{ color: surface.mutedColor }}>
                  {feedLabel(account)}
                </span>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {onReconcile && account.tx_count > 0 ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="text-foreground"
                  onClick={(e) => {
                    e.stopPropagation();
                    onReconcile();
                  }}
                >
                  Reconcile
                </Button>
              ) : null}
              {onDelete && account.tx_count === 0 ? (
                <Button type="button" size="sm" variant="destructive" onClick={onDelete}>
                  Delete
                </Button>
              ) : null}
              {onRestore ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="text-foreground"
                  onClick={onRestore}
                >
                  Restore
                </Button>
              ) : null}
            </div>
          </div>
        </>
      ) : !editing ? (
        <>
          <h3
            className="truncate text-[0.9375rem] font-semibold tracking-[-0.01em]"
            style={{ color: surface.color }}
          >
            {account.name}
          </h3>
          <p
            className="mono mt-2 text-[1.375rem] font-semibold tracking-[-0.02em] tabular-nums"
            style={{ color: surface.color }}
          >
            {accountAmountLabel(account)}
          </p>
          {creditCardBillLabel(account) ? (
            <p className="mt-1 text-xs" style={{ color: surface.mutedColor }}>
              {creditCardBillLabel(account)}
            </p>
          ) : null}
          <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-4 text-foreground">
            <div className="flex flex-wrap items-center gap-2">
              <Button asChild type="button" size="sm" variant="outline" className="text-foreground">
                <Link
                  href={accountTxHref(account.name)}
                  onClick={(e) => {
                    e.stopPropagation();
                    noteBackTrack({ context: account.name });
                  }}
                >
                  {account.tx_count} tx{account.tx_count === 1 ? "" : "s"}
                </Link>
              </Button>
              {feedLabel(account) ? (
                <span className="text-xs" style={{ color: surface.mutedColor }}>
                  {feedLabel(account)}
                </span>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {syncToggle}
              {onReconcile && account.tx_count > 0 ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="text-foreground"
                  onClick={(e) => {
                    e.stopPropagation();
                    onReconcile();
                  }}
                >
                  Reconcile
                </Button>
              ) : null}
            </div>
          </div>
        </>
      ) : (
        <div
          className="flex flex-1 flex-col gap-3"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <div>
            <label
              className="mb-1 block text-[0.6875rem] font-medium"
              style={{ color: surface.mutedColor }}
            >
              Display name
            </label>
            <Input
              className="h-9"
              value={draftName}
              autoFocus
              onChange={(e) => onDraftName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (dirty && draftName.trim()) onSave();
                }
                if (e.key === "Escape") onCancel();
              }}
            />
          </div>
          {original ? (
            <div>
              <label
                className="mb-1 block text-[0.6875rem] font-medium"
                style={{ color: surface.mutedColor }}
              >
                Original name
              </label>
              <p className="truncate rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                {original}
              </p>
            </div>
          ) : null}
          {manual ? (
            <div>
              <label
                className="mb-1 block text-[0.6875rem] font-medium"
                style={{ color: surface.mutedColor }}
              >
                Value
              </label>
              <Input
                className="mono h-9"
                type="number"
                step="0.01"
                value={draftBalance}
                onChange={(e) => onDraftBalance(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (dirty && draftName.trim() && Number.isFinite(Number(draftBalance))) onSave();
                  }
                  if (e.key === "Escape") onCancel();
                }}
              />
            </div>
          ) : (
            <>
              <div>
                <label
                  className="mb-1 block text-[0.6875rem] font-medium"
                  style={{ color: surface.mutedColor }}
                >
                  Type
                </label>
                <SimpleSelect
                  value={draftType || "other"}
                  onValueChange={onDraftType}
                  options={TYPE_OPTIONS}
                />
              </div>
              <div>
                <label
                  className="mb-1 block text-[0.6875rem] font-medium"
                  style={{ color: surface.mutedColor }}
                >
                  Connection
                </label>
                <p className="flex h-9 items-center gap-2 rounded-md border border-border bg-muted/40 px-3 text-[0.8125rem] text-muted-foreground">
                  <BankLogo
                    name={connection}
                    domain={account.bank_domain}
                    token={logoToken}
                    size={18}
                    className="rounded-md p-0.5"
                  />
                  <span className="truncate">{connection}</span>
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="mono text-[0.8125rem]" style={{ color: surface.mutedColor }}>
                  {account.balance != null
                    ? money(account.balance)
                    : account.tx_count > 0
                      ? money(account.tx_sum)
                      : "No balance"}{" "}
                  · {account.tx_count} tx
                </p>
                {syncToggle}
              </div>
            </>
          )}
          <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap gap-2">
              {onArchive ? (
                <Button type="button" variant="destructive" size="sm" onClick={onArchive}>
                  Archive
                </Button>
              ) : null}
              {canReset ? (
                <Button type="button" variant="ghost" size="sm" onClick={onResetName}>
                  Reset name
                </Button>
              ) : null}
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                className="gap-1.5"
                disabled={
                  !dirty ||
                  !draftName.trim() ||
                  (manual && !Number.isFinite(Number(draftBalance)))
                }
                onClick={onSave}
              >
                <Check className="size-3.5" />
                Save
              </Button>
            </div>
          </div>
        </div>
      )}
    </article>
  );
}

function GroupBySwitch({
  value,
  onChange,
}: {
  value: GroupBy;
  onChange: (v: GroupBy) => void;
}) {
  const options: { id: GroupBy; label: string }[] = [
    { id: "type", label: "Account type" },
    { id: "connection", label: "Connection" },
  ];
  return (
    <div
      className="inline-flex h-8 items-center rounded-xl border border-border/90 bg-card p-0.5 shadow-[0_1px_2px_rgba(16,24,40,0.05)] dark:border-border dark:bg-[#152033] dark:shadow-[0_1px_2px_rgba(0,0,0,0.35)]"
      role="group"
      aria-label="Group accounts by"
    >
      {options.map((opt) => (
        <button
          key={opt.id}
          type="button"
          onClick={() => onChange(opt.id)}
          className={cn(
            "inline-flex h-full items-center rounded-[10px] px-3 text-xs font-medium transition-colors",
            value === opt.id
              ? "bg-muted text-foreground shadow-[0_1px_2px_rgba(16,24,40,0.06)] dark:bg-[#1a2a42] dark:text-foreground dark:shadow-[0_1px_2px_rgba(0,0,0,0.4)] dark:ring-1 dark:ring-primary/25"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

function AccountsBody() {
  const search = useSearchParams();
  const highlight = Number(search.get("highlight")) || null;
  const [rows, setRows] = useState<AccountRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [types, setTypes] = useState<Record<number, string>>({});
  const [balances, setBalances] = useState<Record<number, string>>({});
  const [editingId, setEditingId] = useState<number | null>(null);
  const [groupBy, setGroupBy] = useState<GroupBy>("type");
  const [logoToken, setLogoToken] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [addName, setAddName] = useState("");
  const [addValue, setAddValue] = useState("");
  const [addErr, setAddErr] = useState("");
  const [reconcileFromId, setReconcileFromId] = useState<number | null>(null);
  const [reconcileToId, setReconcileToId] = useState("");
  const [reconcileBusy, setReconcileBusy] = useState(false);
  const [reconcileErr, setReconcileErr] = useState("");
  const [query, setQuery] = useState("");

  useEffect(() => {
    setGroupBy(readStoredGroupBy());
  }, []);

  const setGroupByPersist = (v: GroupBy) => {
    setGroupBy(v);
    try {
      writeStorage(window.localStorage, GROUP_BY_SUFFIX, v);
    } catch {
      /* ignore */
    }
  };

  const load = useCallback(async () => {
    try {
      const data = await fetch("/api/accounts?include_archived=1").then((r) => r.json());
      const list: AccountRow[] = data.accounts || [];
      setRows(list);
      setLogoToken(String(data.logoDevToken || ""));
      setDrafts(Object.fromEntries(list.map((a) => [a.id, a.name])));
      setTypes(Object.fromEntries(list.map((a) => [a.id, a.account_type || "other"])));
      setBalances(
        Object.fromEntries(
          list.map((a) => [a.id, a.balance == null ? "" : String(a.balance)]),
        ),
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load().catch((e) => {
      toast(String(e.message || e), { tone: "bad" });
      setLoading(false);
    });
  }, [load]);

  const activeRows = useMemo(() => rows.filter((a) => !isArchivedRow(a)), [rows]);
  const archivedRows = useMemo(() => rows.filter((a) => isArchivedRow(a)), [rows]);
  const searching = query.trim().length > 0;
  const filteredActive = useMemo(
    () => (searching ? activeRows.filter((a) => accountMatchesQuery(a, query)) : activeRows),
    [activeRows, query, searching],
  );
  const filteredArchived = useMemo(
    () => (searching ? archivedRows.filter((a) => accountMatchesQuery(a, query)) : archivedRows),
    [archivedRows, query, searching],
  );
  const reconcileTargets = useMemo(
    () =>
      activeRows
        .filter((a) => a.id !== reconcileFromId)
        .slice()
        .sort((a, b) => a.name.localeCompare(b.name)),
    [activeRows, reconcileFromId],
  );

  const groups = useMemo(() => {
    if (groupBy === "type") {
      return ACCOUNT_TYPES.map((type) => {
        const items = filteredActive
          .filter((a) =>
            type === "manual"
              ? isManualAccount(a)
              : !isManualAccount(a) && asType(a.account_type) === type,
          )
          .slice()
          .sort((a, b) => compareAccountsByBalance(a, b, type));
        const total = items.reduce((s, a) => s + (a.balance ?? 0), 0);
        const hasBalance = items.some((a) => a.balance != null);
        return {
          key: type,
          title: ACCOUNT_TYPE_LABELS[type],
          icon: TYPE_ICONS[type],
          domain: "",
          items,
          total,
          hasBalance,
          alwaysShow: !searching && type === "manual",
        };
      }).filter((g) => g.items.length > 0 || g.alwaysShow);
    }

    const byConn = new Map<string, AccountRow[]>();
    for (const a of filteredActive) {
      const key = isManualAccount(a) ? "Manual" : connectionOf(a);
      const list = byConn.get(key) || [];
      list.push(a);
      byConn.set(key, list);
    }
    if (!searching && ![...byConn.keys()].includes("Manual")) byConn.set("Manual", []);
    return [...byConn.entries()]
      .sort(([a], [b]) => {
        if (a === "Manual") return 1;
        if (b === "Manual") return -1;
        return a.localeCompare(b);
      })
      .map(([title, items]) => {
        const sorted = items.slice().sort((a, b) => compareAccountsByBalance(a, b));
        const total = sorted.reduce((s, a) => s + (a.balance ?? 0), 0);
        const hasBalance = sorted.some((a) => a.balance != null);
        const domain = sorted.find((a) => a.bank_domain)?.bank_domain || "";
        return {
          key: title,
          title,
          icon: (title === "Manual" ? Gem : Building2) as typeof CreditCard,
          domain,
          items: sorted,
          total,
          hasBalance,
          alwaysShow: !searching && title === "Manual",
        };
      });
  }, [filteredActive, groupBy, searching]);

  const netWorth = useMemo(() => {
    return filteredActive.reduce((s, a) => s + (a.balance ?? 0), 0);
  }, [filteredActive]);

  const visibleCount = filteredActive.length + filteredArchived.length;
  const noSearchMatches = searching && visibleCount === 0;

  const save = async (id: number) => {
    const row = rows.find((a) => a.id === id);
    const name = (drafts[id] || "").trim();
    const payload: Record<string, unknown> = { id, name };
    if (row && isManualAccount(row)) {
      const balance = Number(balances[id]);
      if (!Number.isFinite(balance)) {
        toast("Enter a value.", { tone: "bad" });
        return;
      }
      payload.balance = balance;
    } else {
      payload.account_type = types[id] || "other";
    }
    const res = await fetch("/api/accounts", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      toast(data.error || "Could not save.", { tone: "bad" });
      return;
    }
    toast("Saved.", { tone: "good" });
    setEditingId(null);
    await load();
    notifyAccountsChanged();
  };

  const resetName = async (id: number) => {
    const res = await fetch("/api/accounts", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, resetName: true }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast(data.error || "Could not reset name.", { tone: "bad" });
      return;
    }
    toast("Name reset to original.", { tone: "good" });
    setEditingId(null);
    await load();
    notifyAccountsChanged();
  };

  const saveColor = async (id: number, color: string) => {
    const prev = rows.find((a) => a.id === id)?.color;
    setRows((list) => list.map((a) => (a.id === id ? { ...a, color } : a)));
    const res = await fetch("/api/accounts", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, color }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setRows((list) => list.map((a) => (a.id === id ? { ...a, color: prev } : a)));
      toast((data as { error?: string }).error || "Could not save color.", { tone: "bad" });
      return;
    }
    notifyAccountsChanged();
  };

  const saveSyncTransactions = async (id: number, enabled: boolean) => {
    const prev = rows.find((a) => a.id === id)?.sync_transactions;
    const next = enabled ? 1 : 0;
    setRows((list) => list.map((a) => (a.id === id ? { ...a, sync_transactions: next } : a)));
    const res = await fetch("/api/accounts", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, sync_transactions: next }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setRows((list) =>
        list.map((a) => (a.id === id ? { ...a, sync_transactions: prev ?? 1 } : a)),
      );
      toast((data as { error?: string }).error || "Could not update sync.", { tone: "bad" });
      return;
    }
    toast(
      enabled ? "Finn will sync transactions for this account." : "Transaction sync paused for this account.",
      { tone: "good" },
    );
  };

  const archiveAccount = async (id: number) => {
    if (
      !window.confirm(
        "Archive this account? It will leave net worth and bank sync will ignore it. Transaction history is kept, and you can restore later.",
      )
    ) {
      return;
    }
    const res = await fetch(`/api/accounts?id=${id}`, { method: "DELETE" });
    const data = await res.json();
    if (!res.ok) {
      toast(data.error || "Could not archive.", { tone: "bad" });
      return;
    }
    setEditingId(null);
    toast("Archived.", { tone: "good" });
    await load();
    notifyAccountsChanged();
  };

  const restoreAccount = async (id: number) => {
    const res = await fetch("/api/accounts", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, archived: false }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast(data.error || "Could not restore.", { tone: "bad" });
      return;
    }
    toast("Restored.", { tone: "good" });
    await load();
    notifyAccountsChanged();
  };

  const deleteArchivedAccount = async (id: number) => {
    if (
      !window.confirm(
        "Permanently delete this archived account? This cannot be undone.",
      )
    ) {
      return;
    }
    const res = await fetch(`/api/accounts?id=${id}`, { method: "DELETE" });
    const data = await res.json();
    if (!res.ok) {
      toast(data.error || "Could not delete.", { tone: "bad" });
      return;
    }
    toast("Deleted.", { tone: "good" });
    await load();
    notifyAccountsChanged();
  };

  const openReconcile = (id: number) => {
    setReconcileFromId(id);
    setReconcileToId("");
    setReconcileErr("");
  };

  const submitReconcile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reconcileFromId == null) return;
    const toId = Number(reconcileToId);
    if (!Number.isInteger(toId)) {
      setReconcileErr("Choose a target account.");
      return;
    }
    setReconcileBusy(true);
    setReconcileErr("");
    try {
      const res = await fetch("/api/accounts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: reconcileFromId, moveToId: toId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setReconcileErr(data.error || "Could not move transactions.");
        return;
      }
      const moved = Number(data.moved) || 0;
      setReconcileFromId(null);
      toast(moved === 1 ? "Moved 1 transaction." : `Moved ${moved} transactions.`, {
        tone: "good",
      });
      await load();
      notifyAccountsChanged();
    } finally {
      setReconcileBusy(false);
    }
  };

  const createManual = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddErr("");
    const name = addName.trim();
    const balance = Number(addValue);
    if (!name) return setAddErr("Enter a name.");
    if (!Number.isFinite(balance)) return setAddErr("Enter a value.");
    const res = await fetch("/api/accounts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, balance }),
    });
    const data = await res.json();
    if (!res.ok) return setAddErr(data.error || "Could not add asset.");
    setAddOpen(false);
    setAddName("");
    setAddValue("");
    toast("Asset added.", { tone: "good" });
    await load();
    notifyAccountsChanged();
    if (data.id) setEditingId(Number(data.id));
  };

  const startEdit = (a: AccountRow) => {
    setDrafts((d) => ({ ...d, [a.id]: a.name }));
    setTypes((t) => ({ ...t, [a.id]: a.account_type || "other" }));
    setBalances((b) => ({
      ...b,
      [a.id]: a.balance == null ? "" : String(a.balance),
    }));
    setEditingId(a.id);
  };

  const cancelEdit = (a: AccountRow) => {
    setDrafts((d) => ({ ...d, [a.id]: a.name }));
    setTypes((t) => ({ ...t, [a.id]: a.account_type || "other" }));
    setBalances((b) => ({
      ...b,
      [a.id]: a.balance == null ? "" : String(a.balance),
    }));
    setEditingId(null);
  };

  const reconcileDialog = (
    <Dialog
      open={reconcileFromId != null}
      onOpenChange={(next) => {
        if (!next) {
          setReconcileFromId(null);
          setReconcileErr("");
          setReconcileToId("");
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Reconcile account</DialogTitle>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={submitReconcile}>
          <Field label="Move to">
            <SimpleSelect
              value={reconcileToId}
              onValueChange={setReconcileToId}
              placeholder="Choose account…"
              contentClassName="z-[110]"
              options={reconcileTargets.map((a) => ({
                value: String(a.id),
                label: a.name,
              }))}
            />
          </Field>
          {reconcileErr ? <p className="text-sm text-bad">{reconcileErr}</p> : null}
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setReconcileFromId(null)}
              disabled={reconcileBusy}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={reconcileBusy || !reconcileToId || !reconcileTargets.length}>
              {reconcileBusy ? "Moving…" : "Move transactions"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );

  const addDialog = (
    <Dialog
      open={addOpen}
      onOpenChange={(next) => {
        setAddOpen(next);
        if (next) setAddErr("");
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" size="sm" className="gap-1.5">
          <Plus className="size-3.5" />
          Add asset
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add manual asset</DialogTitle>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={createManual}>
          <Field label="Name">
            <Input
              className="h-10"
              value={addName}
              placeholder="Tesla Model Y"
              autoFocus
              onChange={(e) => setAddName(e.target.value)}
            />
          </Field>
          <Field label="Value">
            <Input
              className="mono h-10"
              type="number"
              step="0.01"
              value={addValue}
              placeholder="42000"
              onChange={(e) => setAddValue(e.target.value)}
            />
          </Field>
          {addErr ? <p className="text-sm text-bad">{addErr}</p> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Add asset</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          {loading ? (
            <ShimmerText as="p" className="text-[0.8125rem]">
              Loading accounts…
            </ShimmerText>
          ) : (
            <p className="text-[0.8125rem] text-muted-foreground">
              {searching
                ? `${visibleCount} match${visibleCount === 1 ? "" : "es"}`
                : `${rows.length} account${rows.length === 1 ? "" : "s"}`}
            </p>
          )}
          {!loading && filteredActive.some((a) => a.balance != null) && (
            <p className="mono mt-1 text-[1.75rem] font-semibold tracking-[-0.03em] tabular-nums">
              {money(netWorth)}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative w-[14rem] shrink-0 sm:w-[16rem]">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              className={cn(
                "finn-search-input h-8 rounded-lg border-border/90 bg-card pl-8 text-[0.8125rem] shadow-[0_1px_2px_rgba(16,24,40,0.05)] dark:border-border dark:bg-[#152033] dark:shadow-[0_1px_2px_rgba(0,0,0,0.35)]",
                query ? "pr-8" : "pr-2.5",
              )}
              placeholder="Search accounts"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search accounts"
              autoFocus
            />
            {query ? (
              <button
                type="button"
                aria-label="Clear search"
                className="absolute top-1/2 right-1.5 flex size-5 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                onClick={() => setQuery("")}
              >
                <X className="size-3.5" />
              </button>
            ) : null}
          </div>
          <GroupBySwitch value={groupBy} onChange={setGroupByPersist} />
          {addDialog}
          {reconcileDialog}
        </div>
      </div>

      {noSearchMatches ? (
        <div className="rounded-2xl border border-dashed border-border bg-card/60 px-6 py-10 text-center">
          <p className="text-[0.9375rem] font-medium text-foreground">No matches for that search.</p>
          <p className="mt-1 text-[0.8125rem] text-muted-foreground">
            Try a name, bank, or account type.
          </p>
        </div>
      ) : null}

      {groups.map((group) => {
        const Icon = group.icon;
        const showBankLogo =
          groupBy === "connection" &&
          group.title !== "Manual" &&
          group.title !== "SimpleFIN" &&
          group.title !== "Plaid" &&
          group.title !== "SimpleFIN + Plaid";
        const isManualGroup = group.key === "manual" || group.title === "Manual";
        return (
          <section
            key={group.key}
            className="overflow-hidden rounded-2xl border border-border/80 bg-card shadow-[0_1px_2px_rgba(16,24,40,0.04)] dark:border-border/90 dark:bg-[#101826] dark:shadow-[0_1px_2px_rgba(0,0,0,0.35)]"
          >
            <header className="flex items-center gap-4 border-b border-border/70 bg-gradient-to-r from-card via-card to-muted/35 px-4 py-3.5 sm:gap-5 sm:px-5 sm:py-4 dark:from-[#101826] dark:via-[#101826] dark:to-[#152033]/70">
              {showBankLogo ? (
                <BankLogo
                  name={group.title}
                  domain={group.domain}
                  token={logoToken}
                  size={56}
                />
              ) : (
                <div className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-muted text-muted-foreground ring-1 ring-border/60">
                  <Icon className="size-6 stroke-[1.75]" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-xl font-semibold tracking-[-0.03em] text-foreground sm:text-[1.375rem]">
                  {group.title}
                </h2>
                <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">
                  {group.items.length} account{group.items.length === 1 ? "" : "s"}
                </p>
              </div>
              {group.hasBalance ? (
                <div className="shrink-0 text-right">
                  <p className="mono text-[1.375rem] font-semibold tracking-[-0.03em] tabular-nums text-foreground sm:text-[1.625rem]">
                    {money(group.total)}
                  </p>
                  <p className="text-[0.6875rem] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                    Total
                  </p>
                </div>
              ) : null}
            </header>

            <div className="grid gap-3 bg-muted/20 p-3 sm:grid-cols-2 sm:p-4 xl:grid-cols-3 dark:bg-[#0a101a]/80">
              {group.items.map((a) => (
                <AccountCard
                  key={a.id}
                  account={a}
                  highlighted={highlight === a.id}
                  draftName={drafts[a.id] ?? a.name}
                  draftType={types[a.id] || "other"}
                  draftBalance={balances[a.id] ?? ""}
                  onDraftName={(v) => setDrafts((d) => ({ ...d, [a.id]: v }))}
                  onDraftType={(v) => setTypes((t) => ({ ...t, [a.id]: v }))}
                  onDraftBalance={(v) => setBalances((b) => ({ ...b, [a.id]: v }))}
                  onSave={() => save(a.id)}
                  onResetName={() => resetName(a.id)}
                  onColor={(color) => void saveColor(a.id, color)}
                  onSyncTransactions={(enabled) => void saveSyncTransactions(a.id, enabled)}
                  onArchive={() => archiveAccount(a.id)}
                  onReconcile={() => openReconcile(a.id)}
                  editing={editingId === a.id}
                  onEdit={() => startEdit(a)}
                  onCancel={() => cancelEdit(a)}
                  groupBy={groupBy}
                  logoToken={logoToken}
                />
              ))}
              {isManualGroup ? (
                <button
                  type="button"
                  onClick={() => setAddOpen(true)}
                  className="flex min-h-[9.5rem] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border bg-card/50 p-4 text-muted-foreground transition-colors hover:border-foreground/25 hover:bg-card hover:text-foreground dark:bg-[#152033]/50 dark:hover:bg-[#152033]"
                >
                  <Plus className="size-5 stroke-[1.75]" />
                  <span className="text-[0.8125rem] font-medium">Add asset</span>
                </button>
              ) : null}
            </div>
          </section>
        );
      })}

      {filteredArchived.length > 0 ? (
        <section className="overflow-hidden rounded-2xl border border-border/80 bg-card shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          <header className="border-b border-border/70 px-4 py-3.5 sm:px-5 sm:py-4">
            <h2 className="text-lg font-semibold tracking-[-0.03em] text-foreground">
              Archived
            </h2>
            <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">
              {filteredArchived.length} account{filteredArchived.length === 1 ? "" : "s"}
            </p>
          </header>
          <div className="grid gap-3 bg-muted/20 p-3 sm:grid-cols-2 sm:p-4 xl:grid-cols-3">
            {filteredArchived.map((a) => (
              <AccountCard
                key={a.id}
                account={a}
                highlighted={highlight === a.id}
                draftName={drafts[a.id] ?? a.name}
                draftType={types[a.id] || "other"}
                draftBalance={balances[a.id] ?? ""}
                onDraftName={(v) => setDrafts((d) => ({ ...d, [a.id]: v }))}
                onDraftType={(v) => setTypes((t) => ({ ...t, [a.id]: v }))}
                onDraftBalance={(v) => setBalances((b) => ({ ...b, [a.id]: v }))}
                onSave={() => save(a.id)}
                onResetName={() => resetName(a.id)}
                onColor={(color) => void saveColor(a.id, color)}
                onRestore={() => restoreAccount(a.id)}
                onDelete={() => deleteArchivedAccount(a.id)}
                onReconcile={() => openReconcile(a.id)}
                editing={false}
                onEdit={() => undefined}
                onCancel={() => undefined}
                groupBy={groupBy}
                logoToken={logoToken}
              />
            ))}
          </div>
        </section>
      ) : null}

      {loading ? (
        <div className="rounded-2xl border border-dashed border-border bg-card/60 px-6 py-10 text-center">
          <ShimmerText as="p" className="text-[0.9375rem] font-medium">
            Loading accounts…
          </ShimmerText>
        </div>
      ) : !searching && !activeRows.some((a) => !isManualAccount(a)) ? (
        <div className="rounded-2xl border border-dashed border-border bg-card/60 px-6 py-10 text-center">
          <p className="text-[0.9375rem] font-medium text-foreground">No connected accounts yet</p>
          <p className="mt-1 text-[0.8125rem] text-muted-foreground">
            Sync SimpleFIN in Settings to pull bank accounts here. Plaid backup can also add accounts.
          </p>
        </div>
      ) : null}
    </div>
  );
}

export default function AccountsPage() {
  return (
    <Shell title="Accounts">
      <Suspense
        fallback={
          <ShimmerText as="p" className="text-sm">
            Loading accounts…
          </ShimmerText>
        }
      >
        <AccountsBody />
      </Suspense>
    </Shell>
  );
}

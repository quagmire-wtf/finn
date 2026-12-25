"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { DetailPanelShell } from "@/components/DetailPanelShell";
import { FinnVanityComponent } from "@/components/FinnVanityComponent";
import { HoldingLogo } from "@/components/HoldingLogo";
import { Shell } from "@/components/Shell";
import { useTheme } from "@/components/ThemeProvider";
import { Panel, ShimmerText } from "@/components/desk";
import { formatTxWhen } from "@/lib/date-format";
import { money } from "@/lib/format";
import { useResizableDetailPanel } from "@/lib/use-resizable-detail-panel";
import { useEscapeToClose } from "@/lib/use-escape-to-close";
import { cn } from "@/lib/utils";

type AccountRow = {
  id: number;
  name: string;
  bank_name: string;
  balance: number | null;
  account_type: string;
  tx_count: number;
};

type Tx = {
  id: number;
  date: string;
  title: string;
  amount: number;
  account: string;
  category_name?: string | null;
  posted_at?: number | null;
  transacted_at?: number | null;
  created_at?: number | null;
};

type HoldingRow = {
  id: number;
  account_id: number;
  symbol: string;
  description: string;
  shares: number | null;
  market_value: number | null;
  cost_basis: number | null;
};

type SortKey = "name" | "balance";
type SortDir = "asc" | "desc";

const DETAIL_WIDTH_KEY = "finn.investDetailWidth";

function formatShares(n: number) {
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: n >= 100 ? 2 : 4,
  }).format(n);
}

function compareAccounts(a: AccountRow, b: AccountRow, key: SortKey, dir: SortDir) {
  const sign = dir === "asc" ? 1 : -1;
  let cmp = 0;
  if (key === "name") {
    cmp = a.name.localeCompare(b.name);
  } else {
    const av = a.balance;
    const bv = b.balance;
    if (av == null && bv == null) cmp = 0;
    else if (av == null) return 1;
    else if (bv == null) return -1;
    else cmp = av - bv;
  }
  if (cmp === 0) cmp = a.name.localeCompare(b.name);
  return cmp * sign;
}

function SortHeader({
  label,
  active,
  dir,
  align = "left",
  onClick,
}: {
  label: string;
  active: boolean;
  dir: SortDir;
  align?: "left" | "right";
  onClick: () => void;
}) {
  const Icon = dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-1 text-[0.6875rem] font-medium transition-colors hover:text-foreground",
        active ? "text-foreground" : "text-muted-foreground",
        align === "right" && "ml-auto",
      )}
    >
      {label}
      {active ? <Icon className="size-3 opacity-70" aria-hidden /> : null}
    </button>
  );
}

export default function InvestmentsPage() {
  const { dateFormat } = useTheme();
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [txs, setTxs] = useState<Tx[]>([]);
  const [holdings, setHoldings] = useState<HoldingRow[]>([]);
  const [logoToken, setLogoToken] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(true);
  const [sortKey, setSortKey] = useState<SortKey>("balance");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const { detailWidth, splitRef, resizeHandlers } =
    useResizableDetailPanel(DETAIL_WIDTH_KEY);

  const load = useCallback(async () => {
    try {
      const [a, t, h] = await Promise.all([
        fetch("/api/accounts").then((r) => r.json()),
        fetch("/api/transactions?sort=date&dir=desc&limit=500").then((r) => r.json()),
        fetch("/api/holdings").then((r) => r.json()),
      ]);
      const list: AccountRow[] = (a.accounts || []).filter(
        (x: AccountRow) => x.account_type === "investment",
      );
      setAccounts(list);
      setTxs(t.transactions || []);
      setHoldings(h.holdings || []);
      setLogoToken(String(h.logoDevToken || a.logoDevToken || ""));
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

  const didAutoSelect = useRef(false);
  useEffect(() => {
    if (didAutoSelect.current || !accounts.length) return;
    didAutoSelect.current = true;
    setSelectedId(accounts[0].id);
  }, [accounts]);

  useEscapeToClose({
    active: selectedId != null,
    onClose: () => setSelectedId(null),
  });

  const sortedAccounts = useMemo(
    () => accounts.slice().sort((a, b) => compareAccounts(a, b, sortKey, sortDir)),
    [accounts, sortKey, sortDir],
  );

  const selected = useMemo(
    () => accounts.find((a) => a.id === selectedId) || null,
    [accounts, selectedId],
  );

  const total = useMemo(
    () => accounts.reduce((s, a) => s + (a.balance ?? 0), 0),
    [accounts],
  );

  const accountHoldings = useMemo(() => {
    if (!selected) return [];
    return holdings.filter((h) => h.account_id === selected.id);
  }, [holdings, selected]);

  const recent = useMemo(() => {
    if (!selected) return [];
    return txs.filter((t) => t.account === selected.name).slice(0, 30);
  }, [txs, selected]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
      return;
    }
    setSortKey(key);
    setSortDir(key === "name" ? "asc" : "desc");
  };

  return (
    <Shell title="Investments" layout="fill">
      {err && <p className="border-b border-border px-4 py-2 text-sm text-bad">{err}</p>}
      <div ref={splitRef} className="flex min-h-0 flex-1">
        <div
          className={cn(
            "flex min-h-0 min-w-0 flex-1 flex-col border-r border-border",
            selected && "hidden md:flex",
          )}
        >
          <div className="shrink-0 border-b border-border px-5 py-5">
            <p className="text-sm text-muted-foreground">Investment accounts</p>
            {loading ? (
              <ShimmerText as="p" className="mt-1 text-3xl font-semibold tracking-tight">
                Loading…
              </ShimmerText>
            ) : (
              <p className="mt-1 text-3xl font-semibold tracking-tight">{money(total)}</p>
            )}
            <p className="mt-1 text-sm text-muted-foreground">
              {loading
                ? "Loading accounts…"
                : `${accounts.length} account${accounts.length === 1 ? "" : "s"}`}
            </p>
          </div>

          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-5 py-2">
            <SortHeader
              label="Account"
              active={sortKey === "name"}
              dir={sortDir}
              onClick={() => toggleSort("name")}
            />
            <SortHeader
              label="Balance"
              active={sortKey === "balance"}
              dir={sortDir}
              align="right"
              onClick={() => toggleSort("balance")}
            />
          </div>

          <div className="finn-scroll-breath min-h-0 flex-1 overflow-y-auto">
            {loading ? (
              <div className="space-y-2 px-5 py-8">
                <ShimmerText as="p" className="text-sm">
                  Loading investments…
                </ShimmerText>
              </div>
            ) : (
              <>
                {sortedAccounts.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => setSelectedId(a.id)}
                    className={cn(
                      "finn-table-row flex w-full items-center justify-between gap-3 border-b border-border/60 px-5 text-left hover:bg-muted/40",
                      selectedId === a.id && "bg-accent/50",
                    )}
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium">{a.name}</p>
                      {a.bank_name && a.bank_name !== a.name && (
                        <p className="truncate text-xs text-muted-foreground">{a.bank_name}</p>
                      )}
                    </div>
                    <span className="mono shrink-0 font-medium">
                      {a.balance != null ? money(a.balance) : "-"}
                    </span>
                  </button>
                ))}
                {accounts.length === 0 && (
                  <p className="px-5 py-8 text-sm text-muted-foreground">
                    No investment accounts yet. Rename or set type to Investment on the Accounts page
                    after a SimpleFIN or Plaid sync.
                  </p>
                )}
                {!loading ? <FinnVanityComponent className="mb-2" /> : null}
              </>
            )}
          </div>
        </div>

        {selected ? (
          <DetailPanelShell width={detailWidth} resize={resizeHandlers} bordered={false}>
            <div className="finn-scroll-breath min-h-0 flex-1 overflow-y-auto p-6">
              <h2 className="text-xl font-semibold">{selected.name}</h2>
              <p className="mt-1 text-3xl font-semibold tracking-tight">
                {selected.balance != null ? money(selected.balance) : "No balance"}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {selected.tx_count} linked transaction{selected.tx_count === 1 ? "" : "s"}
              </p>

              <Panel className="mt-6 !p-0 overflow-hidden">
                <div className="border-b border-border px-4 py-3 text-sm font-medium">
                  Holdings
                  {accountHoldings.length > 0 && (
                    <span className="ml-2 font-normal text-muted-foreground">
                      {accountHoldings.length}
                    </span>
                  )}
                </div>
                <div className="divide-y divide-border">
                  {accountHoldings.map((h) => {
                    const label = h.symbol || h.description || "Holding";
                    const sub =
                      h.symbol && h.description && h.description !== h.symbol
                        ? h.description
                        : h.shares != null
                          ? `${formatShares(h.shares)} shares`
                          : null;
                    const gain =
                      h.market_value != null && h.cost_basis != null
                        ? h.market_value - h.cost_basis
                        : null;
                    return (
                      <div
                        key={h.id}
                        className="finn-table-row flex items-center gap-3 px-4 text-sm"
                      >
                        <HoldingLogo
                          symbol={h.symbol}
                          description={h.description}
                          token={logoToken}
                          size={28}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium">{label}</p>
                          {sub && (
                            <p className="truncate text-xs text-muted-foreground">{sub}</p>
                          )}
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="mono font-medium">
                            {h.market_value != null ? money(h.market_value) : "-"}
                          </p>
                          {gain != null && Math.abs(gain) >= 0.005 && (
                            <p
                              className={cn(
                                "mono text-xs",
                                gain >= 0 ? "text-good" : "text-bad",
                              )}
                            >
                              {gain >= 0 ? "+" : ""}
                              {money(gain)}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  {accountHoldings.length === 0 && (
                    <p className="px-4 py-6 text-sm text-muted-foreground">
                      No holdings yet. Run a SimpleFIN or Plaid sync; not every investment account
                      returns positions.
                    </p>
                  )}
                </div>
              </Panel>

              <Panel className="mt-6 !p-0 overflow-hidden">
                <div className="border-b border-border px-4 py-3">
                  <p className="text-sm font-medium">Recent activity</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Sync transactions must be turned on for this account on Accounts to show
                    activity here.
                  </p>
                </div>
                <div className="divide-y divide-border">
                  {recent.map((t) => (
                    <div key={t.id} className="finn-table-row flex items-center gap-3 px-4 text-sm">
                      <span className="w-28 shrink-0 truncate text-muted-foreground">
                        {formatTxWhen(t, dateFormat)}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{t.title}</span>
                      <span
                        className={cn(
                          "mono shrink-0",
                          t.amount >= 0 ? "text-good" : "text-foreground",
                        )}
                      >
                        {money(t.amount)}
                      </span>
                    </div>
                  ))}
                  {recent.length === 0 && (
                    <p className="px-4 py-6 text-sm text-muted-foreground">No transactions yet.</p>
                  )}
                </div>
              </Panel>
            </div>
          </DetailPanelShell>
        ) : (
          <div className="hidden min-h-0 flex-1 items-center justify-center bg-card text-sm text-muted-foreground md:flex">
            Select an account
          </div>
        )}
      </div>
    </Shell>
  );
}

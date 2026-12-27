"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  LayoutDashboard,
  ArrowLeftRight,
  Wallet,
  LineChart,
  Loader2,
  Tags,
  RefreshCw,
  Repeat,
  ListOrdered,
  Settings,
  Menu,
  ChevronDown,
  MessageSquare,
  TriangleAlert,
  TrendingUp,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AI_SETUP_CHANGED_EVENT, isAiSetupComplete } from "@/lib/ai-setup";
import {
  ACCOUNT_TYPES,
  ACCOUNT_TYPE_LABELS,
  compareAccountsByBalance,
  isManualAccount,
  type AccountType,
} from "@/lib/account-types";
import { money } from "@/lib/format";
import { DEFAULT_TAG_COLOR } from "@/lib/tag-colors";
import {
  ACCOUNTS_CHANGED_EVENT,
  PRODUCT_NAME,
  readStorage,
  writeStorage,
} from "@/lib/brand";
import { BackTrackBar } from "@/components/BackTrack";
import { FinnLogo } from "@/components/FinnLogo";
import { FinnVanityComponent } from "@/components/FinnVanityComponent";
import { AskSidebar } from "@/components/ask/AskSidebar";
import { useAskSidebarHostOptional } from "@/components/ask/AskSidebarHost";
import { useSettingsSidebarHostOptional } from "@/components/SettingsSidebarHost";
import {
  DuplicateWarningIcon,
  useDuplicateAttentionOptional,
} from "@/components/DuplicateAttention";
import { useQuorumPresence } from "@/components/QuorumPresence";
import { useTheme } from "@/components/ThemeProvider";
import { isBankSyncing, runBankSync, subscribeBankSync } from "@/lib/bank-sync";
import { skipNextBackTrack } from "@/lib/back-track";
import { cn } from "@/lib/utils";

type NavItem = {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
};

const PRIMARY_NAV_TOP = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/categories", label: "Categories", icon: Tags },
  { href: "/transactions", label: "Transactions", icon: ArrowLeftRight },
];

const PRIMARY_NAV_BOTTOM = [
  { href: "/accounts", label: "Accounts", icon: Wallet },
  { href: "/investments", label: "Investments", icon: LineChart },
  { href: "/projections", label: "Projections", icon: TrendingUp },
  { href: "/rules", label: "Rules", icon: ListOrdered },
  { href: "/recurrings", label: "Recurrings", icon: Repeat },
];

const SIDEBAR_WIDTH_SUFFIX = "sidebarWidth";
const SIDEBAR_COLLAPSED_SUFFIX = "sidebarCollapsed";
const SIDEBAR_SECTIONS_SUFFIX = "sidebarSections";
const SIDEBAR_SCROLL_SUFFIX = "sidebarScroll";
const SIDEBAR_MIN = 200;
const SIDEBAR_MAX = 420;
const SIDEBAR_DEFAULT = 220;
const SIDEBAR_RAIL = 24;

type SideAccount = {
  id: number;
  name: string;
  balance: number | null;
  account_type: string;
  color?: string | null;
};

function clampSidebarWidth(px: number) {
  return Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(px)));
}

function readStoredWidth() {
  if (typeof window === "undefined") return SIDEBAR_DEFAULT;
  const raw = readStorage(window.localStorage, SIDEBAR_WIDTH_SUFFIX);
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? clampSidebarWidth(n) : SIDEBAR_DEFAULT;
}

function readStoredCollapsed() {
  if (typeof window === "undefined") return false;
  return readStorage(window.localStorage, SIDEBAR_COLLAPSED_SUFFIX) === "1";
}

function readStoredSections(): Record<string, boolean> {
  if (typeof window === "undefined") return {};
  try {
    const raw = readStorage(window.localStorage, SIDEBAR_SECTIONS_SUFFIX);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, boolean> = {};
    for (const t of ACCOUNT_TYPES) {
      if (typeof parsed[t] === "boolean") out[t] = parsed[t];
    }
    return out;
  } catch {
    return {};
  }
}

function writeStoredSections(next: Record<string, boolean>) {
  writeStorage(window.localStorage, SIDEBAR_SECTIONS_SUFFIX, JSON.stringify(next));
}

function readStoredScroll() {
  if (typeof window === "undefined") return 0;
  const n = Number(readStorage(window.localStorage, SIDEBAR_SCROLL_SUFFIX));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** One Ask link: Quorum when preferred + up, otherwise built-in Ask Finn. */
function ChatNavLinks({
  pathname,
  pendingHref,
  onLinkStart,
  onNavigate,
  onAskFinn,
}: {
  pathname: string;
  pendingHref?: string | null;
  onLinkStart?: (href: string) => void;
  onNavigate?: () => void;
  /** When already on Ask, slide the chat list in instead of a no-op navigate. */
  onAskFinn?: () => void;
}) {
  const { available, finnUrl } = useQuorumPresence();
  const { askChatProvider } = useTheme();
  const preferQuorum = askChatProvider === "quorum" && available;
  const askActive = pathname === "/ask" || pathname.startsWith("/ask/");
  const askPending = !!pendingHref && pendingHref === "/ask" && !askActive;
  const [aiReady, setAiReady] = useState<boolean | null>(null);

  const refreshAiSetup = useCallback(async () => {
    try {
      const res = await fetch("/api/settings", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      setAiReady(isAiSetupComplete(data?.ai));
    } catch {
      /* ignore; leave prior state */
    }
  }, []);

  useEffect(() => {
    void refreshAiSetup();
    const onChanged = () => void refreshAiSetup();
    window.addEventListener(AI_SETUP_CHANGED_EVENT, onChanged);
    window.addEventListener("focus", onChanged);
    return () => {
      window.removeEventListener(AI_SETUP_CHANGED_EVENT, onChanged);
      window.removeEventListener("focus", onChanged);
    };
  }, [refreshAiSetup]);

  const showAiWarning = !preferQuorum && aiReady === false;

  return (
    <>
      <nav className="flex flex-col gap-0.5 px-2.5" aria-label="Chat">
        {preferQuorum ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <a
                href={finnUrl}
                target="_blank"
                rel="noreferrer"
                onClick={() => onNavigate?.()}
                className="flex items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-[0.8125rem] font-medium text-sidebar-accent-foreground transition-colors hover:bg-sidebar-accent"
              >
                <MessageSquare className="size-[18px] shrink-0 stroke-[1.75] text-primary opacity-90" />
                <span className="text-primary">Ask Quorum/Finn</span>
              </a>
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={8}>
              Opens Quorum → Finn chat
            </TooltipContent>
          </Tooltip>
        ) : showAiWarning ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <div className="flex items-center gap-1 rounded-lg pr-1.5 text-muted-foreground">
                <Link
                  href="/settings?section=ai"
                  aria-disabled="true"
                  aria-label="Ask Finn unavailable: set up AI in Settings"
                  onClick={() => onNavigate?.()}
                  className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-[0.8125rem] font-medium opacity-60"
                >
                  <MessageSquare className="size-[18px] shrink-0 stroke-[1.75] opacity-90" />
                  <span className="truncate">Ask Finn</span>
                </Link>
                <span
                  className="inline-flex shrink-0 rounded-md p-1 text-amber-600 dark:text-amber-400"
                  aria-hidden
                >
                  <TriangleAlert className="size-3.5" />
                </span>
              </div>
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={8} className="max-w-[220px]">
              Set up an AI provider in Settings before using Ask Finn.
            </TooltipContent>
          </Tooltip>
        ) : (
          <div
            className={cn(
              "flex items-center gap-1 rounded-lg pr-1.5 text-primary transition-colors hover:bg-sidebar-accent",
              askActive && "bg-sidebar-accent",
            )}
          >
            <Link
              href="/ask"
              onClick={(e) => {
                if (askActive && onAskFinn) {
                  e.preventDefault();
                  onAskFinn();
                  onNavigate?.();
                  return;
                }
                onLinkStart?.("/ask");
                onNavigate?.();
              }}
              className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-[0.8125rem] font-medium"
            >
              {askPending ? (
                <Loader2 className="size-[18px] shrink-0 animate-spin stroke-[1.75] text-primary opacity-90" />
              ) : (
                <MessageSquare className="size-[18px] shrink-0 stroke-[1.75] text-primary opacity-90" />
              )}
              <span className="truncate">Ask Finn</span>
            </Link>
          </div>
        )}
      </nav>
      <div className="mx-2.5 my-1.5 border-t border-sidebar-border/80" role="separator" />
    </>
  );
}

function NavLinks({
  pathname,
  pendingHref,
  onLinkStart,
  onNavigate,
  items,
}: {
  pathname: string;
  pendingHref?: string | null;
  onLinkStart?: (href: string) => void;
  onNavigate?: () => void;
  items: readonly NavItem[];
}) {
  return (
    <nav className="flex flex-col gap-0.5 px-2.5">
      {items.map((item) => {
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        const pending = !!pendingHref && pendingHref === item.href && !active;
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={() => {
              // Primary nav is a fresh visit, not a drill-down; no Back Track.
              skipNextBackTrack();
              onLinkStart?.(item.href);
              onNavigate?.();
            }}
            className={cn(
              "flex items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-[0.8125rem] font-medium transition-colors",
              active
                ? "bg-sidebar-accent text-sidebar-accent-foreground"
                : "text-sidebar-foreground hover:bg-black/[0.04]",
            )}
          >
            {pending ? (
              <Loader2 className="size-[18px] shrink-0 animate-spin stroke-[1.75] opacity-90" />
            ) : (
              <Icon className="size-[18px] shrink-0 stroke-[1.75] opacity-90" />
            )}
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

function AccountGroups({
  accounts,
  open,
  toggle,
  onNavigate,
}: {
  accounts: SideAccount[];
  open: Record<string, boolean>;
  toggle: (t: AccountType) => void;
  onNavigate?: () => void;
}) {
  return (
    <div className="mt-3 flex flex-col gap-0.5 px-2.5">
      {ACCOUNT_TYPES.map((type) => {
        const rows = accounts
          .filter((a) =>
            type === "manual"
              ? isManualAccount(a)
              : !isManualAccount(a) && (a.account_type || "other") === type,
          )
          .slice()
          .sort((a, b) => compareAccountsByBalance(a, b, type));
        if (!rows.length) return null;
        const isOpen = open[type] !== false;
        const hasBalance = rows.some((a) => a.balance != null);
        const total = rows.reduce((s, a) => s + (a.balance ?? 0), 0);
        return (
          <div key={type} className="mb-0.5">
            <button
              type="button"
              onClick={() => toggle(type)}
              className="flex w-full items-center gap-1.5 rounded-md px-2.5 py-1 text-left text-[0.6875rem] font-medium tracking-wide text-muted-foreground hover:bg-black/[0.03]"
            >
              <ChevronDown
                className={cn(
                  "size-3 shrink-0 transition-transform",
                  isOpen ? "rotate-0" : "-rotate-90",
                )}
              />
              <span className="min-w-0 flex-1 truncate capitalize">{ACCOUNT_TYPE_LABELS[type]}</span>
              {hasBalance ? (
                <span className="mono shrink-0 text-[0.6875rem] tabular-nums text-muted-foreground">
                  {money(total)}
                </span>
              ) : null}
            </button>
            {isOpen && (
              <div className="flex flex-col">
                {rows.map((a) => (
                  <Link
                    key={a.id}
                    href={
                      type === "manual"
                        ? `/accounts?highlight=${a.id}`
                        : `/transactions?account=${encodeURIComponent(a.name)}`
                    }
                    onClick={onNavigate}
                    className="flex items-center gap-2 rounded-md px-2.5 py-[5px] text-xs hover:bg-black/[0.04]"
                  >
                    <span
                      className="size-2 shrink-0 rounded-full ring-1 ring-black/10"
                      style={{ background: a.color || DEFAULT_TAG_COLOR }}
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1 truncate text-foreground/90">{a.name}</span>
                    {a.balance != null && (
                      <span className="mono shrink-0 text-[0.6875rem] text-muted-foreground">
                        {money(a.balance)}
                      </span>
                    )}
                  </Link>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function SidebarBody({
  pathname,
  onNavigate,
}: {
  pathname: string;
  onNavigate?: () => void;
}) {
  const [accounts, setAccounts] = useState<SideAccount[]>([]);
  const [openTypes, setOpenTypes] = useState<Record<string, boolean>>({});
  const [syncing, setSyncing] = useState(isBankSyncing);
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadAccounts = useCallback(async () => {
    const data = await fetch("/api/accounts?light=1").then((r) => r.json());
    setAccounts(data.accounts || []);
  }, []);

  useEffect(() => {
    loadAccounts().catch(() => {});
  }, [loadAccounts]);

  useEffect(() => {
    const onChange = () => {
      loadAccounts().catch(() => {});
    };
    window.addEventListener(ACCOUNTS_CHANGED_EVENT, onChange);
    return () => {
      window.removeEventListener(ACCOUNTS_CHANGED_EVENT, onChange);
    };
  }, [loadAccounts]);

  useEffect(() => subscribeBankSync(setSyncing), []);

  useEffect(() => {
    setOpenTypes(readStoredSections());
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const y = readStoredScroll();
    if (y > 0) el.scrollTop = y;
  }, [accounts]);

  useEffect(() => {
    setPendingHref(null);
  }, [pathname]);

  const toggleType = useCallback((t: AccountType) => {
    setOpenTypes((o) => {
      const next = { ...o, [t]: o[t] === false };
      writeStoredSections(next);
      return next;
    });
  }, []);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    if (scrollTimer.current) clearTimeout(scrollTimer.current);
    scrollTimer.current = setTimeout(() => {
      writeStorage(window.localStorage, SIDEBAR_SCROLL_SUFFIX, String(Math.round(el.scrollTop)));
    }, 120);
  };

  const refresh = () => {
    void runBankSync();
  };

  const askHost = useAskSidebarHostOptional();
  const settingsHost = useSettingsSidebarHostOptional();
  const duplicateAttention = useDuplicateAttentionOptional();
  const duplicatesPending = !!duplicateAttention?.pending;
  const chatsPanel = askHost?.chats ?? null;
  const settingsActive = !!settingsHost?.active;
  const slideToChats = !!chatsPanel && askHost?.panel === "chats";
  const slideToSettings = settingsActive && settingsHost?.panel === "settings";
  const slideSecondary = slideToChats || slideToSettings;
  const onSettingsRoute =
    pathname === "/settings" || pathname.startsWith("/settings/");

  const mainNav = (
    <>
      <div className="flex items-center justify-between px-3 pt-3 pb-2">
        <Link
          href="/dashboard"
          className="flex items-center gap-2 px-1 text-[0.8125rem] font-semibold tracking-tight text-foreground"
        >
          <FinnLogo variant="mark" className="size-[1.125rem]" />
          {PRODUCT_NAME}
        </Link>
        <button
          type="button"
          title="Refresh all connections"
          disabled={syncing}
          onClick={refresh}
          className="rounded-md p-1.5 text-muted-foreground hover:bg-black/[0.05] hover:text-foreground disabled:opacity-50"
        >
          <RefreshCw className={cn("size-4 stroke-[1.75]", syncing && "animate-spin")} />
        </button>
      </div>

      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto pb-3"
        onScroll={onScroll}
      >
        <NavLinks
          pathname={pathname}
          pendingHref={pendingHref}
          onLinkStart={setPendingHref}
          onNavigate={onNavigate}
          items={PRIMARY_NAV_TOP}
        />
        <AccountGroups
          accounts={accounts}
          open={openTypes}
          toggle={toggleType}
          onNavigate={onNavigate}
        />
        <div className="mt-3 border-t border-sidebar-border/80 pt-2">
          <NavLinks
            pathname={pathname}
            pendingHref={pendingHref}
            onLinkStart={setPendingHref}
            onNavigate={onNavigate}
            items={PRIMARY_NAV_BOTTOM}
          />
        </div>
        <div className="mt-2 border-t border-sidebar-border/80 pt-2">
          <ChatNavLinks
            pathname={pathname}
            pendingHref={pendingHref}
            onLinkStart={setPendingHref}
            onNavigate={onNavigate}
            onAskFinn={() => askHost?.showChatsPanel()}
          />
          <nav className="flex flex-col gap-0.5 px-2.5" aria-label="Settings">
            <Link
              href="/settings"
              onClick={(e) => {
                if (onSettingsRoute && settingsActive) {
                  e.preventDefault();
                  settingsHost?.showSettingsPanel();
                  onNavigate?.();
                  return;
                }
                setPendingHref("/settings");
                onNavigate?.();
              }}
              className={cn(
                "flex items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-[0.8125rem] font-medium transition-colors",
                onSettingsRoute
                  ? "bg-sidebar-accent text-sidebar-accent-foreground"
                  : "text-sidebar-foreground hover:bg-black/[0.04]",
              )}
            >
              {pendingHref === "/settings" && !onSettingsRoute ? (
                <Loader2 className="size-[18px] shrink-0 animate-spin stroke-[1.75] opacity-90" />
              ) : (
                <Settings className="size-[18px] shrink-0 stroke-[1.75] opacity-90" />
              )}
              <span className="min-w-0 flex-1 truncate">Settings</span>
              {duplicatesPending ? <DuplicateWarningIcon /> : null}
            </Link>
          </nav>
        </div>
      </div>
    </>
  );

  // Dual-pane slider: main nav ↔ Ask chats or Settings nav (Back returns to main).
  if (chatsPanel || settingsActive) {
    return (
      <div className="flex h-full min-w-[200px] flex-col overflow-hidden bg-sidebar">
        <div
          className={cn(
            "flex h-full w-[200%] flex-1 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform",
            slideSecondary ? "-translate-x-1/2" : "translate-x-0",
          )}
        >
          <div className="flex h-full w-1/2 min-w-0 flex-col">{mainNav}</div>
          <div className="flex h-full w-1/2 min-w-0 flex-col">
            {chatsPanel ? (
              <AskSidebar
                {...chatsPanel}
                onBack={() => {
                  askHost?.showMainPanel();
                }}
                onSelect={(id) => {
                  chatsPanel.onSelect(id);
                  onNavigate?.();
                }}
                onNew={() => {
                  chatsPanel.onNew();
                  onNavigate?.();
                }}
              />
            ) : (
              <div
                ref={(el) => settingsHost?.setSlotEl(el)}
                className="flex h-full min-h-0 w-full flex-col bg-sidebar"
              />
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-w-[200px] flex-col bg-sidebar">{mainNav}</div>
  );
}

function useSidebarChrome() {
  const [width, setWidth] = useState(SIDEBAR_DEFAULT);
  const [collapsed, setCollapsed] = useState(false);
  const [ready, setReady] = useState(false);
  const dragRef = useRef<{ startX: number; moved: boolean } | null>(null);

  useEffect(() => {
    setWidth(readStoredWidth());
    setCollapsed(readStoredCollapsed());
    setReady(true);
  }, []);

  useEffect(() => {
    document.body.classList.toggle("finn-sidebar-resizing", false);
    return () => document.body.classList.remove("finn-sidebar-resizing");
  }, []);

  const persistWidth = useCallback((px: number) => {
    const n = clampSidebarWidth(px);
    setWidth(n);
    writeStorage(window.localStorage, SIDEBAR_WIDTH_SUFFIX, String(n));
  }, []);

  const persistCollapsed = useCallback((next: boolean) => {
    setCollapsed(next);
    writeStorage(window.localStorage, SIDEBAR_COLLAPSED_SUFFIX, next ? "1" : "0");
  }, []);

  const onResizePointerDown = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      if (collapsed) return;
      e.preventDefault();
      e.stopPropagation();
      dragRef.current = { startX: e.clientX, moved: false };
      e.currentTarget.setPointerCapture(e.pointerId);
      document.body.classList.add("finn-sidebar-resizing");
    },
    [collapsed],
  );

  const onResizePointerMove = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      const drag = dragRef.current;
      if (!drag) return;
      if (Math.abs(e.clientX - drag.startX) > 4) drag.moved = true;
      if (drag.moved) persistWidth(e.clientX);
    },
    [persistWidth],
  );

  const onResizePointerUp = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      const drag = dragRef.current;
      if (!drag) return;
      dragRef.current = null;
      document.body.classList.remove("finn-sidebar-resizing");
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      // Click (no meaningful drag) collapses; same as Quorum.
      if (!drag.moved) persistCollapsed(true);
    },
    [persistCollapsed],
  );

  return {
    width,
    collapsed,
    ready,
    persistCollapsed,
    onResizePointerDown,
    onResizePointerMove,
    onResizePointerUp,
  };
}

export function Shell({
  title,
  children,
  actions,
  toolbar,
  layout = "default",
}: {
  title: string;
  children: React.ReactNode;
  actions?: React.ReactNode;
  toolbar?: React.ReactNode;
  /** fill = edge-to-edge split panes (transactions-style) */
  layout?: "default" | "fill";
}) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const fill = layout === "fill";
  const {
    width,
    collapsed,
    ready,
    persistCollapsed,
    onResizePointerDown,
    onResizePointerMove,
    onResizePointerUp,
  } = useSidebarChrome();

  return (
    <div className="flex h-full min-h-0 w-full flex-1 overflow-hidden bg-background">
      <aside
        className={cn(
          "relative hidden h-full shrink-0 border-r border-sidebar-border lg:flex lg:flex-col",
          collapsed && "cursor-pointer hover:bg-black/[0.02]",
          !ready && "w-[220px]",
        )}
        style={
          ready
            ? { width: collapsed ? SIDEBAR_RAIL : width }
            : undefined
        }
        onClick={() => {
          if (collapsed) persistCollapsed(false);
        }}
        onKeyDown={(e) => {
          if (!collapsed) return;
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          persistCollapsed(false);
        }}
        role={collapsed ? "button" : undefined}
        tabIndex={collapsed ? 0 : undefined}
        aria-label={collapsed ? "Expand sidebar" : undefined}
        title={collapsed ? "Expand sidebar" : undefined}
      >
        <div
          className={cn(
            "h-full min-h-0 overflow-hidden",
            collapsed && "pointer-events-none opacity-0",
          )}
          aria-hidden={collapsed}
        >
          <SidebarBody pathname={pathname} />
        </div>

        {!collapsed ? (
          <button
            type="button"
            className={cn(
              "group absolute top-1/2 right-0 z-10 h-14 w-2.5 -translate-y-1/2 translate-x-1/2 touch-none rounded-full",
              "cursor-col-resize border-0 bg-transparent p-0",
            )}
            aria-label="Resize or collapse sidebar"
            title="Drag to resize · Click to collapse"
            onPointerDown={onResizePointerDown}
            onPointerMove={onResizePointerMove}
            onPointerUp={onResizePointerUp}
            onPointerCancel={onResizePointerUp}
            onClick={(e) => {
              // Stop bubble so collapse click doesn't immediately re-expand the rail.
              e.preventDefault();
              e.stopPropagation();
            }}
          >
            <span
              className={cn(
                "finn-sidebar-resize-pill pointer-events-none absolute top-1/2 left-1/2 block h-8 w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full",
                "transition-[background,height] duration-100",
                "group-hover:h-10 group-focus-visible:h-10",
              )}
            />
          </button>
        ) : null}
      </aside>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-card">
        <header className="z-20 flex shrink-0 items-center gap-3 border-b border-border px-4 py-2.5 md:px-5">
          <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
            <SheetTrigger asChild>
              <Button type="button" variant="outline" size="icon" className="lg:hidden">
                <Menu className="size-4" />
                <span className="sr-only">Open menu</span>
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-[240px] p-0">
              <SheetHeader className="sr-only">
                <SheetTitle>Navigation</SheetTitle>
              </SheetHeader>
              <SidebarBody pathname={pathname} onNavigate={() => setMobileOpen(false)} />
            </SheetContent>
          </Sheet>

          <h1 className="min-w-0 shrink truncate text-[1.375rem] font-semibold tracking-[-0.02em] text-foreground">
            {title}
          </h1>

          <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-2">
            {actions}
            {toolbar ? <div className="min-w-0 max-w-full flex-1">{toolbar}</div> : null}
          </div>
        </header>

        <BackTrackBar />

        <main
          data-finn-scroll-root={fill ? undefined : ""}
          className={cn(
            "min-h-0 w-full flex-1",
            fill
              ? "flex flex-col overflow-hidden p-0"
              : "finn-scroll-breath overflow-y-auto bg-background px-4 py-5 md:px-6 md:py-6 lg:px-8 lg:py-7",
          )}
        >
          {fill ? (
            children
          ) : (
            <div className="mx-auto flex w-full max-w-6xl flex-col">
              {children}
              <FinnVanityComponent className="mb-2" />
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

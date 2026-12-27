"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { startRegistration } from "@simplewebauthn/browser";
import {
  ArrowLeft,
  Building2,
  ChevronRight,
  Copy,
  Database,
  ExternalLink,
  FileUp,
  Info,
  Loader2,
  Lock,
  Menu,
  Palette,
  Plug,
  Search,
  Sparkles,
  Wallet,
  X,
} from "lucide-react";
import { CopilotImportPanel } from "@/components/CopilotImportPanel";
import { DataQualityPanel } from "@/components/DataQualityPanel";
import { Field } from "@/components/desk";
import { FinnLogo } from "@/components/FinnLogo";
import { FinnVanityComponent } from "@/components/FinnVanityComponent";
import { ModelTypeahead, type ModelTypeaheadOption } from "@/components/ModelTypeahead";
import { PathPicker } from "@/components/PathPicker";
import { SplitDbPanel } from "@/components/SplitDbPanel";
import { FinnColorPicker } from "@/components/FinnColorPicker";
import { PinBoxes } from "@/components/PinBoxes";
import { DateRangePeriodPicker } from "@/components/PeriodPickers";
import { useQuorumPresence } from "@/components/QuorumPresence";
import { useTheme, type ThemePref } from "@/components/ThemeProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { SimpleSelect } from "@/components/ui/simple-select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { DEFAULT_CATEGORY_SUGGEST_SYSTEM_PROMPT } from "@/lib/category-suggest-prompts";
import { DEFAULT_DUPLICATE_DETECT_SYSTEM_PROMPT } from "@/lib/duplicate-detect-prompts";
import { publishAiSetupChanged } from "@/lib/ai-setup";
import { useAutofocus } from "@/lib/use-autofocus";
import { SettingsDetails } from "@/components/SettingsDetails";
import { useSettingsSidebarHost } from "@/components/SettingsSidebarHost";
import {
  DuplicateWarningIcon,
  useDuplicateAttentionOptional,
} from "@/components/DuplicateAttention";
import { PRODUCT_ABOUT, PRODUCT_BLURB, PRODUCT_GITHUB_URL, PRODUCT_NAME, PRODUCT_VERSION } from "@/lib/brand";
import { todayIso } from "@/lib/format";
import {
  dateFormatPreview,
  DEFAULT_DATE_FORMAT,
  formatDateTime,
  parseDateFormat,
  type DateFormat,
  type DateOrder,
  type HourCycle,
  type MonthStyle,
  type WeekdayStyle,
  type YearStyle,
} from "@/lib/date-format";
import {
  DEFAULT_EXCLUDED_CATEGORY_COLOR,
  normalizeExcludedCategoryColor,
  resolveExcludedCategoryColors,
} from "@/lib/excluded-category-color";
import { FONT_SIZE_STOPS, parseFontSizeStop, type FontSizeStop } from "@/lib/font-size";
import {
  CHAT_BUBBLE_WIDTH_DEFAULT,
  CHAT_BUBBLE_WIDTH_MAX,
  CHAT_BUBBLE_WIDTH_MIN,
  CHAT_BUBBLE_WIDTH_STEP,
  CHAT_PROGRESS_STYLES,
  parseAskChatProvider,
  parseChatBubbleWidth,
  parseChatProgressStyle,
  publishChatPrefs,
  type AskChatProvider,
  type ChatProgressStyle,
} from "@/lib/chat-prefs";
import {
  DEFAULT_TABLE_DENSITY,
  parseTableDensity,
  TABLE_DENSITY_OPTIONS,
  type TableDensity,
} from "@/lib/table-density";
import {
  DEFAULT_TX_PAGE_SIZE,
  parseTxPageSize,
  TX_PAGE_SIZE_SELECT_OPTIONS,
  type TxPageSize,
} from "@/lib/tx-page-size";
import {
  CRON_INTERVAL_OPTIONS,
  cronIntervalMeta,
  cronUsesMinuteOfHour,
  DEFAULT_CRON_INTERVAL,
  DEFAULT_CRON_MINUTE,
  parseCronInterval,
  type CronInterval,
} from "@/lib/simplefin-cron-prefs";
import { openPlaidLink } from "@/lib/plaid-link";
import { runSimplefinSync } from "@/lib/simplefin-sync";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { extractPrfFirst, withPrfEval } from "@/lib/webauthn-client";

type SimplefinCronMeta = {
  armed: boolean;
  minute: number;
  interval?: CronInterval;
  nextRunAt: number | null;
  msUntilNext: number | null;
  lastRunAt: number | null;
  lastOk: boolean | null;
  lastDetail: string | null;
};

type SimplefinMeta = {
  connected: boolean;
  lastSync: string;
  configPath: string;
  requests24h?: number;
  cronMinute?: number;
  cronInterval?: CronInterval;
  cron?: SimplefinCronMeta;
  lastErrors?: { code?: string; msg?: string }[];
};

type PlaidPending = {
  itemId: string;
  institutionName: string;
  accountId: string;
  name: string;
  officialName: string;
  mask: string;
  type: string;
  suggestedAccountId: number | null;
};

type PlaidMeta = {
  enabled?: boolean;
  configured?: boolean;
  clientId?: string;
  hasSecret?: boolean;
  env?: "sandbox" | "production";
  items?: { itemId: string; institutionId: string; institutionName: string }[];
  itemCount?: number;
  itemsCreated?: number;
  itemLimit?: number;
  lastSync?: string;
  lastError?: string;
  pending?: PlaidPending[];
  configPath?: string;
};

type FinnAccountOption = { id: number; name: string };

type LogoDevMeta = {
  publishableKey: string;
  hasKey?: boolean;
};

type Prefs = {
  txRowLayout: "stacked" | "compact";
  theme: ThemePref;
  budgetingEnabled: boolean;
  rolloverEnabled: boolean;
  fontSize: FontSizeStop;
  tableDensity: TableDensity;
  excludedCategoryColor: string;
  autoLockMinutes: number;
  chatBubbleWidth: number;
  chatProgressStyle: ChatProgressStyle;
  askChatProvider: AskChatProvider;
  dateFormat: DateFormat;
  txPageSize: TxPageSize;
  backTrackEnabled: boolean;
};

const DATE_ORDER_OPTIONS: { value: DateOrder; label: string; title: string }[] = [
  { value: "mdy", label: "MDY", title: "Month / Day / Year" },
  { value: "dmy", label: "DMY", title: "Day / Month / Year" },
  { value: "ymd", label: "YMD", title: "Year / Month / Day" },
];

const MONTH_STYLE_OPTIONS: { value: MonthStyle; label: string }[] = [
  { value: "short", label: "Short" },
  { value: "long", label: "Long" },
  { value: "numeric", label: "Number" },
];

const YEAR_STYLE_OPTIONS: { value: YearStyle; label: string }[] = [
  { value: "numeric", label: "4-digit" },
  { value: "2-digit", label: "2-digit" },
];

const HOUR_CYCLE_OPTIONS: { value: HourCycle; label: string }[] = [
  { value: "12", label: "12-hour" },
  { value: "24", label: "24-hour" },
];

const WEEKDAY_OPTIONS: { value: WeekdayStyle; label: string }[] = [
  { value: "none", label: "Off" },
  { value: "short", label: "Short" },
];

type ArchiveMeta = {
  name: string;
  path: string;
  sizeBytes: number;
  mtimeMs: number;
  isActive: boolean;
  isLive: boolean;
};

type StorageMeta = {
  dbPath: string;
  dbBootstrapPath: string;
  settingsPath?: string;
  transactionsPath?: string;
  liveTransactionsPath?: string;
  readOnly?: boolean;
  archivesDir?: string;
  archives?: ArchiveMeta[];
  settingsSizeBytes?: number;
  dbMainSizeBytes: number;
  dbWalSizeBytes: number;
  dbTotalSizeBytes: number;
};

type Section = "appearance" | "budgeting" | "ai" | "security" | "data" | "import" | "banks" | "mcp" | "about";

const SECTIONS: Section[] = ["appearance", "budgeting", "security", "data", "import", "banks", "ai", "mcp", "about"];

function isSection(value: string): value is Section {
  return (SECTIONS as string[]).includes(value);
}

function sectionFromSearchParams(sp: URLSearchParams): Section {
  const raw = String(sp.get("section") || "").trim();
  return isSection(raw) ? raw : "appearance";
}

function dataSubviewFromSearchParams(sp: URLSearchParams, section: Section): "quality" | null {
  if (section !== "data") return null;
  const quality = String(sp.get("quality") || "").trim();
  return quality === "1" || quality === "true" ? "quality" : null;
}

/** Shareable settings path query (`section`, optional `quality`). */
function settingsSearchString(section: Section, dataSubview: "quality" | null) {
  const sp = new URLSearchParams();
  if (section !== "appearance") sp.set("section", section);
  if (section === "data" && dataSubview === "quality") sp.set("quality", "1");
  return sp.toString();
}

type NavIcon = typeof Palette;

type AiProvider = "lmstudio" | "openrouter" | "custom";

type AiProviderSlotUi = {
  baseUrl: string;
  model: string;
  apiKey: string;
  hasKey: boolean;
};

const FINN_MCP_URL = "http://127.0.0.1:1688/api/mcp";

const TX_LAYOUT_OPTIONS = [
  { value: "stacked", label: "Two lines: account under title" },
  { value: "compact", label: "Single line: account as pill" },
];

const NAV_GROUPS = ["SETTINGS", "CONNECTIONS", "SUPPORT"] as const;

const NAV: { id: Section; label: string; group: (typeof NAV_GROUPS)[number]; icon: NavIcon }[] = [
  { id: "appearance", label: "Appearance", group: "SETTINGS", icon: Palette },
  { id: "budgeting", label: "Budgeting", group: "SETTINGS", icon: Wallet },
  { id: "security", label: "Security", group: "SETTINGS", icon: Lock },
  { id: "data", label: "Data & Storage", group: "SETTINGS", icon: Database },
  { id: "import", label: "Import", group: "SETTINGS", icon: FileUp },
  { id: "banks", label: "Banks & Institutions", group: "CONNECTIONS", icon: Building2 },
  { id: "ai", label: "AI Configuration", group: "CONNECTIONS", icon: Sparkles },
  { id: "mcp", label: "MCP", group: "CONNECTIONS", icon: Plug },
  { id: "about", label: "About", group: "SUPPORT", icon: Info },
];

type SettingEntry = {
  id: string;
  section: Section;
  label: string;
  hint?: string;
  keywords: string[];
};

/** Searchable catalog: keep in sync with rendered setting blocks. */
const SETTINGS_INDEX: SettingEntry[] = [
  {
    id: "theme",
    section: "appearance",
    label: "Theme",
    hint: "Light, dark, or auto",
    keywords: ["theme", "dark", "light", "auto", "mode", "appearance", "color scheme"],
  },
  {
    id: "table-density",
    section: "appearance",
    label: "Table density",
    hint: "Compact, cozy, or comfortable rows",
    keywords: ["density", "compact", "cozy", "comfortable", "rows", "spacing", "table", "list"],
  },
  {
    id: "text-size",
    section: "appearance",
    label: "Text size",
    hint: "UI font scale",
    keywords: ["font", "text", "size", "scale", "accessibility", "larger", "smaller"],
  },
  {
    id: "ask-chat-provider",
    section: "appearance",
    label: "Ask chat",
    hint: "Built-in Ask Finn or Quorum → Finn in the sidebar",
    keywords: ["ask", "chat", "quorum", "builtin", "built-in", "sidebar", "provider", "link"],
  },
  {
    id: "chat-bubble-width",
    section: "appearance",
    label: "Chat bubble width",
    hint: "Built-in Ask Finn bubble width",
    keywords: ["chat", "bubble", "width", "ask", "message"],
  },
  {
    id: "chat-progress",
    section: "appearance",
    label: "Chat progress style",
    hint: "Built-in Ask Finn progress indicator",
    keywords: ["chat", "progress", "spinner", "loading", "ask", "indicator"],
  },
  {
    id: "date-format",
    section: "appearance",
    label: "Date & time",
    hint: "Format for dates across Finn",
    keywords: ["date", "time", "format", "mdy", "dmy", "ymd", "weekday", "clock", "12-hour", "24-hour"],
  },
  {
    id: "tx-row-layout",
    section: "appearance",
    label: "Transaction rows",
    hint: "Stacked or single-line layout",
    keywords: ["transaction", "rows", "layout", "stacked", "compact", "account", "pill"],
  },
  {
    id: "ai-connection",
    section: "ai",
    label: "Model provider configuration",
    hint: "Provider, base URL, API key, and model",
    keywords: [
      "ai",
      "llm",
      "model",
      "provider",
      "lm studio",
      "lmstudio",
      "openrouter",
      "api key",
      "base url",
      "connection",
      "configuration",
    ],
  },
  {
    id: "category-suggest-prompt",
    section: "ai",
    label: "Category suggestion prompt",
    hint: "Used when Finn suggests a category on a transaction",
    keywords: ["ai", "prompt", "category", "suggest", "suggestion", "system", "model", "llm"],
  },
  {
    id: "duplicate-detect-prompt",
    section: "ai",
    label: "Duplicate detection prompt",
    hint: "Used by AI match in Data quality → Duplicates",
    keywords: ["ai", "prompt", "duplicate", "duplicates", "dedupe", "match", "data quality", "system", "model", "llm"],
  },
  {
    id: "tx-page-size",
    section: "appearance",
    label: "Load transactions at a time",
    hint: "Page size for Transactions and category lists",
    keywords: [
      "transaction",
      "page",
      "size",
      "limit",
      "load",
      "more",
      "pagination",
      "batch",
      "50",
      "100",
      "200",
      "500",
    ],
  },
  {
    id: "back-track",
    section: "appearance",
    label: "Back Track",
    hint: "Breadcrumb bar with Go back after opening Transactions from another page",
    keywords: ["back", "track", "backtrack", "breadcrumb", "return", "navigation", "go back"],
  },
  {
    id: "budgeting-enabled",
    section: "budgeting",
    label: "Enable budgeting",
    keywords: ["budget", "budgeting", "enable", "categories", "limits"],
  },
  {
    id: "rollover-enabled",
    section: "budgeting",
    label: "Enable rollover",
    keywords: ["rollover", "budget", "carry", "unused"],
  },
  {
    id: "excluded-color",
    section: "budgeting",
    label: "Excluded category color",
    keywords: ["excluded", "category", "color", "accent"],
  },
  {
    id: "auto-lock",
    section: "security",
    label: "Auto-lock",
    keywords: ["lock", "auto-lock", "timeout", "security", "vault", "pin", "idle"],
  },
  {
    id: "lock-now",
    section: "security",
    label: "Lock now",
    keywords: ["lock", "security", "vault", "logout"],
  },
  {
    id: "pin",
    section: "security",
    label: "Unlock PIN",
    hint: "Set or reset your 4-digit PIN",
    keywords: ["pin", "code", "4 digit", "unlock", "security", "vault", "passcode"],
  },
  {
    id: "passphrase",
    section: "security",
    label: "Recovery passphrase",
    hint: "Change or remove your vault password",
    keywords: ["password", "passphrase", "recovery", "change password", "remove password", "security", "vault"],
  },
  {
    id: "passkey",
    section: "security",
    label: "Passkeys",
    hint: "Add or remove device passkeys",
    keywords: [
      "passkey",
      "passkeys",
      "webauthn",
      "touch id",
      "face id",
      "fingerprint",
      "security",
      "vault",
      "prf",
      "devices",
    ],
  },
  {
    id: "database",
    section: "data",
    label: "Database",
    hint: "Path and size",
    keywords: ["database", "db", "path", "storage", "sqlite", "file"],
  },
  {
    id: "data-quality",
    section: "data",
    label: "Data quality",
    hint: "Duplicates and 30-day trash",
    keywords: [
      "data quality",
      "duplicate",
      "duplicates",
      "dedupe",
      "deduplicate",
      "clean",
      "merge",
      "trash",
      "restore",
      "soft delete",
      "recycle",
    ],
  },
  {
    id: "export-csv",
    section: "data",
    label: "Export all transactions",
    keywords: ["export", "csv", "download", "transactions", "backup"],
  },
  {
    id: "clear-cache",
    section: "data",
    label: "Clear local cache",
    keywords: ["cache", "clear", "local"],
  },
  {
    id: "factory-reset",
    section: "data",
    label: "Factory reset",
    hint: "Danger zone",
    keywords: ["reset", "factory", "wipe", "delete", "danger"],
  },
  {
    id: "import-copilot",
    section: "import",
    label: "Import from Copilot Money",
    keywords: ["import", "copilot", "copilot money", "csv", "migrate", "upload"],
  },
  {
    id: "banks-setup-guides",
    section: "banks",
    label: "Setup guides",
    hint: "How to connect SimpleFIN Bridge and Logo.dev",
    keywords: ["setup", "guide", "how to", "instructions", "simplefin", "bridge", "plaid", "logo.dev", "token", "help"],
  },
  {
    id: "simplefin",
    section: "banks",
    label: "SimpleFIN connection",
    hint: "Claim a Bridge setup token to sync banks",
    keywords: [
      "simplefin",
      "bank",
      "sync",
      "bridge",
      "setup",
      "token",
      "access url",
      "beta-bridge",
      "claim",
      "connect",
    ],
  },
  {
    id: "plaid",
    section: "banks",
    label: "Plaid backup",
    hint: "Optional backup feed beside SimpleFIN",
    keywords: ["plaid", "backup", "link", "trial", "bank", "sync", "institution"],
  },
  {
    id: "auto-sync",
    section: "banks",
    label: "Auto-sync",
    keywords: ["cron", "hourly", "auto", "sync", "schedule", "minute", "interval", "rate limit", "bridge"],
  },
  {
    id: "bank-logos",
    section: "banks",
    label: "Bank logos",
    hint: "Logo.dev publishable key for institution icons",
    keywords: ["logo", "logo.dev", "publishable", "institutions", "pk_", "accounts", "icons"],
  },
  {
    id: "mcp-connect",
    section: "mcp",
    label: "Finn MCP",
    hint: "Turn MCP on/off and connect clients",
    keywords: [
      "mcp",
      "cursor",
      "claude",
      "tools",
      "api",
      "chat",
      "finn_sql",
      "ask",
      "model context protocol",
      "enable",
      "disable",
      "on",
      "off",
    ],
  },
  {
    id: "mcp-tokens",
    section: "mcp",
    label: "MCP access tokens",
    hint: "Named bearer tokens with expiry and revoke",
    keywords: ["mcp", "token", "bearer", "auth", "authorization", "revoke", "expiry", "security", "api key", "quorum"],
  },
  {
    id: "about-finn",
    section: "about",
    label: "About Finn",
    keywords: ["about", "version", "finn", "info", "github", "source", "repo"],
  },
];

type McpTokenExpiryUnit = "days" | "months" | "years";

type McpAccessTokenRow = {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
  status: "active" | "expired" | "revoked";
};

type McpAuthStatus = {
  enabled: boolean;
  requiresBearer: boolean;
  envTokenConfigured: boolean;
  tokens: McpAccessTokenRow[];
};

function normalizeSearch(q: string) {
  return q.trim().toLowerCase().replace(/\s+/g, " ");
}

function settingMatches(entry: SettingEntry, q: string) {
  if (!q) return true;
  const hay = [entry.label, entry.hint || "", entry.section, ...entry.keywords].join(" ").toLowerCase();
  return q.split(" ").every((part) => hay.includes(part));
}

function SettingsBlock({
  id,
  focused,
  children,
  className,
}: {
  id: string;
  focused?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      id={`settings-${id}`}
      data-settings-id={id}
      className={cn(className, focused && "rounded-xl ring-2 ring-primary/50 ring-offset-2 ring-offset-background")}
    >
      {children}
    </div>
  );
}

function FeedStatusPill({ label, tone }: { label: string; tone: "good" | "muted" | "bad" }) {
  return (
    <span
      className={cn(
        "rounded-full px-2 py-0.5 text-[0.625rem] font-semibold uppercase tracking-wide",
        tone === "good" && "bg-good/15 text-good",
        tone === "muted" && "bg-muted text-muted-foreground",
        tone === "bad" && "bg-bad/10 text-bad"
      )}
    >
      {label}
    </span>
  );
}

function PlaidTrialMeter({ used, limit }: { used: number; limit: number }) {
  const total = Math.max(1, Math.floor(limit) || 10);
  const filled = Math.min(total, Math.max(0, Math.floor(used) || 0));
  return (
    <div
      className="mt-2 flex items-center justify-between gap-3"
      aria-label={`Trial connections used: ${filled} of ${total}`}
    >
      <span className="text-xs text-muted-foreground">Trial used</span>
      <div className="flex items-center gap-2">
        <div className="flex items-center gap-1" aria-hidden>
          {Array.from({ length: total }, (_, i) => (
            <span
              key={i}
              className={cn(
                "size-2 rounded-full",
                i < filled
                  ? "bg-[color-mix(in_srgb,var(--neon-cyan)_82%,var(--foreground))]"
                  : "border border-[color-mix(in_srgb,var(--neon-cyan)_45%,var(--border))] bg-transparent"
              )}
            />
          ))}
        </div>
        <span className="text-xs font-medium tabular-nums text-foreground">
          {filled}/{total}
        </span>
      </div>
    </div>
  );
}

const CRON_MINUTE_OPTIONS = Array.from({ length: 60 }, (_, i) => ({
  value: String(i),
  label: `:${String(i).padStart(2, "0")}`,
}));

function formatCountdown(ms: number | null | undefined) {
  if (ms == null || !Number.isFinite(ms)) return "-";
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}h ${m}m ${String(sec).padStart(2, "0")}s`;
  if (m > 0) return `${m}m ${String(sec).padStart(2, "0")}s`;
  return `${sec}s`;
}

function formatCronTime(raw: number | null | undefined, fmt: DateFormat) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return "-";
  try {
    return formatDateTime(n, fmt) || "-";
  } catch {
    return "-";
  }
}

function formatLastSync(raw: string, fmt: DateFormat) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return raw || "never";
  const ms = n > 1e12 ? n : n * 1000;
  return formatDateTime(ms, fmt) || "never";
}

function formatBytes(n: number) {
  const bytes = Number(n) || 0;
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value.toFixed(value >= 100 ? 0 : value >= 10 ? 1 : 2)} ${units[idx]}`;
}

function ExcludedColorPreview({ color }: { color: string }) {
  const preview = resolveExcludedCategoryColors(color);
  return (
    <span
      className="inline-flex items-center rounded-full px-2 py-0.5 text-[0.625rem] font-semibold uppercase tracking-wide"
      style={{
        background: preview.accent,
        color: preview.onAccent,
      }}
    >
      Excluded
    </span>
  );
}

/** Settings desk content; nav slides in via Shell dual-pane (Ask-style). */
export function SettingsScreen() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const {
    slotEl,
    registerActive,
    showSettingsPanel,
    showMainPanel,
  } = useSettingsSidebarHost();
  const {
    setTheme,
    setFontSize,
    setTableDensity,
    setExcludedCategoryColor,
    setDateFormat,
    setTxPageSize,
    setTxRowLayout,
    setAskChatProvider,
    setBackTrackEnabled,
    dateFormat,
  } = useTheme();
  const { available: quorumAvailable, url: quorumUrl } = useQuorumPresence();
  const [mcpAuth, setMcpAuth] = useState<McpAuthStatus>({
    enabled: true,
    requiresBearer: false,
    envTokenConfigured: false,
    tokens: [],
  });
  const [mcpTokenName, setMcpTokenName] = useState("");
  const [mcpTokenExpiryKind, setMcpTokenExpiryKind] = useState<"never" | McpTokenExpiryUnit>("never");
  const [mcpTokenExpiryAmount, setMcpTokenExpiryAmount] = useState("90");
  const [mcpCreatedSecret, setMcpCreatedSecret] = useState<string | null>(null);
  const [mcpTokensBusy, setMcpTokensBusy] = useState(false);
  const [section, setSection] = useState<Section>(() =>
    sectionFromSearchParams(new URLSearchParams(searchParams.toString()))
  );
  const [dataSubview, setDataSubview] = useState<"quality" | null>(() => {
    const sp = new URLSearchParams(searchParams.toString());
    return dataSubviewFromSearchParams(sp, sectionFromSearchParams(sp));
  });
  const [search, setSearch] = useState("");
  const [navOpen, setNavOpen] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const mobileSearchInputRef = useRef<HTMLInputElement>(null);
  const duplicateAttention = useDuplicateAttentionOptional();
  const duplicatesPending = !!duplicateAttention?.pending;
  useAutofocus(searchInputRef);
  const focusClearRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const skipUrlWrite = useRef(false);
  const [simplefin, setSimplefin] = useState<SimplefinMeta>({
    connected: false,
    lastSync: "",
    configPath: "config/simplefin.json",
    cronMinute: DEFAULT_CRON_MINUTE,
    cronInterval: DEFAULT_CRON_INTERVAL,
  });
  const [cronNow, setCronNow] = useState(() => Date.now());
  const [plaid, setPlaid] = useState<PlaidMeta>({ enabled: false });
  const [plaidClientId, setPlaidClientId] = useState("");
  const [plaidSecret, setPlaidSecret] = useState("");
  const [plaidEnv, setPlaidEnv] = useState<"sandbox" | "production">("production");
  const [plaidAccounts, setPlaidAccounts] = useState<FinnAccountOption[]>([]);
  const [plaidMapDraft, setPlaidMapDraft] = useState<Record<string, string>>({});
  const [setupToken, setSetupToken] = useState("");
  const [accessUrl, setAccessUrl] = useState("");
  const [syncFrom, setSyncFrom] = useState("");
  const [syncTo, setSyncTo] = useState("");
  const [logoDevKey, setLogoDevKey] = useState("");
  const [prefs, setPrefs] = useState<Prefs>({
    txRowLayout: "stacked",
    theme: "light",
    budgetingEnabled: true,
    rolloverEnabled: false,
    fontSize: 1,
    tableDensity: DEFAULT_TABLE_DENSITY,
    excludedCategoryColor: DEFAULT_EXCLUDED_CATEGORY_COLOR,
    autoLockMinutes: 15,
    chatBubbleWidth: CHAT_BUBBLE_WIDTH_DEFAULT,
    chatProgressStyle: "spinner",
    askChatProvider: "builtin",
    dateFormat: DEFAULT_DATE_FORMAT,
    txPageSize: DEFAULT_TX_PAGE_SIZE,
    backTrackEnabled: true,
  });
  const [busy, setBusy] = useState(false);
  const [resetConfirm, setResetConfirm] = useState("");
  const [aiProvider, setAiProvider] = useState<AiProvider>("lmstudio");
  const [aiBaseUrl, setAiBaseUrl] = useState("http://127.0.0.1:1234");
  const [aiApiKey, setAiApiKey] = useState("");
  const [aiModel, setAiModel] = useState("");
  const [aiModels, setAiModels] = useState<ModelTypeaheadOption[]>([]);
  const [aiConnMsg, setAiConnMsg] = useState<string | null>(null);
  const [aiTesting, setAiTesting] = useState(false);
  const [categorySuggestDraftBody, setCategorySuggestDraftBody] = useState(DEFAULT_CATEGORY_SUGGEST_SYSTEM_PROMPT);
  const [duplicateDetectDraftBody, setDuplicateDetectDraftBody] = useState(DEFAULT_DUPLICATE_DETECT_SYSTEM_PROMPT);
  const [storage, setStorage] = useState<StorageMeta>({
    dbPath: "",
    dbBootstrapPath: "",
    dbMainSizeBytes: 0,
    dbWalSizeBytes: 0,
    dbTotalSizeBytes: 0,
    archives: [],
  });
  const [dbPathInput, setDbPathInput] = useState("");
  const [dbPickerOpen, setDbPickerOpen] = useState(false);
  const [vault, setVault] = useState<{
    hasPassphrase: boolean;
    hasPin: boolean;
    hasPasskey: boolean;
    prfEnabled: boolean;
    passkeys: { id: string; name: string; createdAt: number; prfEnabled: boolean }[];
  }>({
    hasPassphrase: true,
    hasPin: false,
    hasPasskey: false,
    prfEnabled: false,
    passkeys: [],
  });
  const [passphraseForm, setPassphraseForm] = useState({
    open: false,
    current: "",
    next: "",
    confirm: "",
  });
  const [pinForm, setPinForm] = useState({
    open: false,
    current: "",
    next: "",
    confirm: "",
  });
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [passkeyNameDraft, setPasskeyNameDraft] = useState<Record<string, string>>({});

  const applyProviderSlot = useCallback((next: AiProvider, slots: Partial<Record<AiProvider, AiProviderSlotUi>>) => {
    const slot = slots[next];
    setAiProvider(next);
    if (slot) {
      setAiBaseUrl(slot.baseUrl || "");
      setAiModel(slot.model || "");
      const key = slot.apiKey && slot.apiKey !== "••••••••" ? slot.apiKey : "";
      setAiApiKey(key);
    } else if (next === "lmstudio") {
      setAiBaseUrl("http://127.0.0.1:1234");
      setAiModel("");
      setAiApiKey("");
    } else if (next === "openrouter") {
      setAiBaseUrl("https://openrouter.ai/api/v1");
      setAiModel("openai/gpt-4o-mini");
      setAiApiKey("");
    } else {
      setAiBaseUrl("http://127.0.0.1:1234");
      setAiModel("");
      setAiApiKey("");
    }
    setAiModels([]);
  }, []);

  const applyPayload = useCallback(
    (data: {
      simplefin?: SimplefinMeta;
      plaid?: PlaidMeta;
      logoDev?: LogoDevMeta;
      prefs?: Prefs;
      storage?: StorageMeta;
      ai?: {
        provider?: string;
        baseUrl?: string;
        model?: string;
        apiKey?: string;
        hasKey?: boolean;
        providers?: Partial<Record<AiProvider, AiProviderSlotUi>>;
        models?: { id?: string; label?: string; loaded?: boolean }[];
        categorySuggestSystemPrompt?: string;
        duplicateDetectSystemPrompt?: string;
      };
    }) => {
      if (data.simplefin) setSimplefin(data.simplefin);
      if (data.plaid) {
        setPlaid(data.plaid);
        if (data.plaid.clientId) setPlaidClientId(data.plaid.clientId);
        if (data.plaid.env === "sandbox" || data.plaid.env === "production") setPlaidEnv(data.plaid.env);
        const draft: Record<string, string> = {};
        for (const row of data.plaid.pending || []) {
          draft[row.accountId] = row.suggestedAccountId ? String(row.suggestedAccountId) : "new";
        }
        if (Object.keys(draft).length) setPlaidMapDraft((prev) => ({ ...draft, ...prev }));
      }
      if (data.logoDev) {
        setLogoDevKey(
          data.logoDev.publishableKey && data.logoDev.publishableKey !== "••••••••" ? data.logoDev.publishableKey : ""
        );
      }
      if (data.ai) {
        const slots = data.ai.providers && typeof data.ai.providers === "object" ? data.ai.providers : {};
        const active: AiProvider =
          data.ai.provider === "lmstudio" || data.ai.provider === "openrouter" || data.ai.provider === "custom"
            ? data.ai.provider
            : "lmstudio";
        applyProviderSlot(active, {
          ...slots,
          [active]: slots[active] || {
            baseUrl: String(data.ai.baseUrl || ""),
            model: String(data.ai.model || ""),
            apiKey: "",
            hasKey: !!data.ai.hasKey,
          },
        });
        if (Array.isArray(data.ai.models)) {
          setAiModels(
            data.ai.models.map((m) => ({
              id: String(m.id || ""),
              label: String(m.label || m.id || ""),
              loaded: !!m.loaded,
            }))
          );
        }

        if (data.ai.categorySuggestSystemPrompt !== undefined) {
          setCategorySuggestDraftBody(
            String(data.ai.categorySuggestSystemPrompt || "").trim() || DEFAULT_CATEGORY_SUGGEST_SYSTEM_PROMPT
          );
        }
        if (data.ai.duplicateDetectSystemPrompt !== undefined) {
          setDuplicateDetectDraftBody(
            String(data.ai.duplicateDetectSystemPrompt || "").trim() || DEFAULT_DUPLICATE_DETECT_SYSTEM_PROMPT
          );
        }
      }
      if (data.prefs) {
        const nextSize = parseFontSizeStop(data.prefs.fontSize);
        const nextDensity = parseTableDensity(data.prefs.tableDensity);
        const nextExcluded = normalizeExcludedCategoryColor(data.prefs.excludedCategoryColor);
        const nextDateFormat = parseDateFormat(data.prefs.dateFormat);
        const nextTxPageSize = parseTxPageSize(data.prefs.txPageSize);
        setPrefs({
          txRowLayout: data.prefs.txRowLayout === "compact" ? "compact" : "stacked",
          theme: data.prefs.theme === "dark" || data.prefs.theme === "auto" ? data.prefs.theme : "light",
          budgetingEnabled: data.prefs.budgetingEnabled !== false,
          rolloverEnabled: !!data.prefs.rolloverEnabled,
          fontSize: nextSize,
          tableDensity: nextDensity,
          excludedCategoryColor: nextExcluded,
          autoLockMinutes: Number.isFinite(Number(data.prefs.autoLockMinutes))
            ? Number(data.prefs.autoLockMinutes)
            : 15,
          chatBubbleWidth: parseChatBubbleWidth(data.prefs.chatBubbleWidth),
          chatProgressStyle: parseChatProgressStyle(data.prefs.chatProgressStyle),
          askChatProvider: parseAskChatProvider(data.prefs.askChatProvider),
          dateFormat: nextDateFormat,
          txPageSize: nextTxPageSize,
          backTrackEnabled: data.prefs.backTrackEnabled !== false,
        });
        if (data.prefs.theme) setTheme(data.prefs.theme);
        setFontSize(nextSize);
        setTableDensity(nextDensity);
        setExcludedCategoryColor(nextExcluded);
        setDateFormat(nextDateFormat);
        setTxPageSize(nextTxPageSize);
        setTxRowLayout(data.prefs.txRowLayout === "compact" ? "compact" : "stacked");
        setAskChatProvider(parseAskChatProvider(data.prefs.askChatProvider));
        publishChatPrefs({
          chatBubbleWidth: data.prefs.chatBubbleWidth,
          chatProgressStyle: data.prefs.chatProgressStyle,
          askChatProvider: data.prefs.askChatProvider,
        });
      }
      if (data.storage) {
        setStorage(data.storage);
        setDbPathInput(data.storage.settingsPath || data.storage.dbPath || data.storage.dbBootstrapPath || "");
      }
    },
    [
      applyProviderSlot,
      setTheme,
      setFontSize,
      setTableDensity,
      setExcludedCategoryColor,
      setDateFormat,
      setTxPageSize,
      setTxRowLayout,
      setAskChatProvider,
    ]
  );

  const applyVaultStatus = useCallback(
    (data: {
      hasPassphrase?: boolean;
      hasPin?: boolean;
      hasPasskey?: boolean;
      prfEnabled?: boolean;
      passkeys?: { id: string; name: string; createdAt: number; prfEnabled: boolean }[];
    }) => {
      const passkeys = Array.isArray(data.passkeys) ? data.passkeys : [];
      setVault({
        hasPassphrase: data.hasPassphrase !== false,
        hasPin: Boolean(data.hasPin),
        hasPasskey: Boolean(data.hasPasskey ?? passkeys.length),
        prfEnabled: Boolean(data.prfEnabled),
        passkeys,
      });
      setPasskeyNameDraft((prev) => {
        const next: Record<string, string> = {};
        for (const pk of passkeys) {
          next[pk.id] = prev[pk.id] ?? pk.name;
        }
        return next;
      });
    },
    []
  );

  const loadVault = useCallback(async () => {
    const res = await fetch("/api/vault");
    if (!res.ok) return;
    const data = await res.json();
    applyVaultStatus(data);
  }, [applyVaultStatus]);

  const load = useCallback(async () => {
    const data = await fetch("/api/settings?include_models=1").then((r) => r.json());
    applyPayload(data);
    await loadVault().catch(() => {});
  }, [applyPayload, loadVault]);

  useEffect(() => {
    load().catch((e) => fail(String((e as Error).message || e)));
  }, [load]);

  useEffect(() => {
    if (section !== "security") return;
    void loadVault().catch(() => {});
  }, [section, loadVault]);

  const loadMcpAuth = useCallback(async () => {
    const res = await fetch("/api/mcp/tokens");
    if (!res.ok) throw new Error("Could not load MCP settings.");
    const data = (await res.json()) as McpAuthStatus;
    setMcpAuth({
      enabled: data.enabled !== false,
      requiresBearer: !!data.requiresBearer,
      envTokenConfigured: !!data.envTokenConfigured,
      tokens: Array.isArray(data.tokens) ? data.tokens : [],
    });
  }, []);

  useEffect(() => {
    if (section !== "mcp") return;
    void loadMcpAuth().catch((e) => fail(String((e as Error).message || e)));
  }, [section, loadMcpAuth]);

  // Live countdown + light status refresh while Banks is open.
  useEffect(() => {
    if (section !== "banks") return;
    setCronNow(Date.now());
    const tick = window.setInterval(() => setCronNow(Date.now()), 1000);
    const refresh = window.setInterval(() => {
      void fetch("/api/settings")
        .then((r) => r.json())
        .then((data) => {
          if (data?.simplefin) setSimplefin(data.simplefin);
          if (data?.plaid) setPlaid(data.plaid);
        })
        .catch(() => {});
    }, 30_000);
    return () => {
      window.clearInterval(tick);
      window.clearInterval(refresh);
    };
  }, [section]);

  useEffect(() => {
    if (section !== "banks" || !plaid.enabled) return;
    void fetch("/api/accounts?light=1")
      .then((r) => r.json())
      .then((data) => {
        const rows = Array.isArray(data.accounts) ? data.accounts : [];
        setPlaidAccounts(
          rows
            .filter((a: { archived?: number }) => Number(a.archived) !== 1)
            .map((a: { id: number; name: string }) => ({ id: a.id, name: a.name })),
        );
      })
      .catch(() => {});
  }, [section, plaid.enabled, plaid.pending]);

  const cronMsLeft = useMemo(() => {
    const at = simplefin.cron?.nextRunAt;
    if (at == null || !Number.isFinite(Number(at))) return null;
    return Math.max(0, Number(at) - cronNow);
  }, [simplefin.cron?.nextRunAt, cronNow]);

  const lockNow = async () => {
    setBusy(true);
    try {
      await fetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "lock" }),
      });
      window.location.reload();
    } finally {
      setBusy(false);
    }
  };

  const vaultPost = async (body: Record<string, unknown>) => {
    const res = await fetch("/api/vault", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Request failed");
    if (
      data.hasPassphrase !== undefined ||
      data.hasPin !== undefined ||
      data.hasPasskey !== undefined ||
      data.prfEnabled !== undefined ||
      data.passkeys !== undefined
    ) {
      applyVaultStatus(data);
    }
    return data;
  };

  const savePassphrase = async (e: React.FormEvent) => {
    e.preventDefault();
    const wasSet = vault.hasPassphrase;
    setBusy(true);
    try {
      await vaultPost({
        action: "change-passphrase",
        current: passphraseForm.current,
        passphrase: passphraseForm.next,
        confirm: passphraseForm.confirm,
      });
      setPassphraseForm({ open: false, current: "", next: "", confirm: "" });
      flash(wasSet ? "Passphrase updated." : "Passphrase set.");
    } catch (err) {
      fail(String((err as Error).message || err));
    } finally {
      setBusy(false);
    }
  };

  const clearPassphrase = async () => {
    if (!window.confirm("Remove your recovery passphrase? You will unlock with your PIN and/or passkeys.")) {
      return;
    }
    setBusy(true);
    try {
      await vaultPost({ action: "remove-passphrase" });
      setPassphraseForm({ open: false, current: "", next: "", confirm: "" });
      flash("Passphrase removed.");
    } catch (err) {
      fail(String((err as Error).message || err));
    } finally {
      setBusy(false);
    }
  };

  const savePin = async (e: React.FormEvent) => {
    e.preventDefault();
    const wasSet = vault.hasPin;
    setBusy(true);
    try {
      await vaultPost({
        action: "change-pin",
        current: pinForm.current,
        pin: pinForm.next,
        confirm: pinForm.confirm,
      });
      setPinForm({ open: false, current: "", next: "", confirm: "" });
      flash(wasSet ? "PIN updated." : "PIN set.");
    } catch (err) {
      fail(String((err as Error).message || err));
    } finally {
      setBusy(false);
    }
  };

  const clearPin = async () => {
    if (!window.confirm("Remove your unlock PIN? You will unlock with your passphrase and/or passkeys.")) {
      return;
    }
    setBusy(true);
    try {
      await vaultPost({ action: "remove-pin" });
      setPinForm({ open: false, current: "", next: "", confirm: "" });
      flash("PIN removed.");
    } catch (err) {
      fail(String((err as Error).message || err));
    } finally {
      setBusy(false);
    }
  };

  const addPasskey = async () => {
    setPasskeyBusy(true);
    setBusy(true);
    try {
      const begin = await vaultPost({ action: "begin-passkey" });
      const credential = await startRegistration({
        optionsJSON: withPrfEval(begin.options, begin.prfEvalFirst),
      });
      const prfFirst = extractPrfFirst(credential);
      const result = await vaultPost({
        action: "finish-passkey",
        response: credential,
        prfFirst,
        prfEvalFirst: begin.prfEvalFirst,
      });
      if (result.prfEnabled) {
        flash("Passkey added with secure unlock.");
      } else {
        flash("Passkey added. Unlock still uses your recovery passphrase.");
      }
    } catch (err) {
      fail(String((err as Error).message || err));
    } finally {
      setPasskeyBusy(false);
      setBusy(false);
    }
  };

  const clearPasskey = async (credentialId: string, label: string) => {
    if (!window.confirm(`Remove “${label}” from Finn?`)) return;
    setBusy(true);
    try {
      await vaultPost({ action: "remove-passkey", credentialId });
      flash("Passkey removed.");
    } catch (err) {
      fail(String((err as Error).message || err));
    } finally {
      setBusy(false);
    }
  };

  const savePasskeyName = async (credentialId: string) => {
    const name = String(passkeyNameDraft[credentialId] || "").trim();
    if (!name) {
      fail("Name required.");
      return;
    }
    const current = vault.passkeys.find((p) => p.id === credentialId);
    if (current && current.name === name) return;
    setBusy(true);
    try {
      await vaultPost({ action: "rename-passkey", credentialId, name });
      flash("Passkey renamed.");
    } catch (err) {
      fail(String((err as Error).message || err));
    } finally {
      setBusy(false);
    }
  };

  const canRemovePasskey = (credentialId: string) => {
    if (vault.hasPassphrase || vault.hasPin) return true;
    return vault.passkeys.some((p) => p.id !== credentialId && p.prfEnabled);
  };

  const canRemovePassphrase = vault.hasPin || vault.prfEnabled;
  const canRemovePin = vault.hasPassphrase || vault.prfEnabled;

  const factoryReset = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ step: "factory-reset", confirm: resetConfirm }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Reset failed.");
      router.replace("/setup");
    } catch (e) {
      fail(String((e as Error).message || e));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    registerActive(true);
    return () => registerActive(false);
  }, [registerActive]);

  // Land on Settings: slide main nav → settings nav after the dual-pane mounts.
  useEffect(() => {
    const id = window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => showSettingsPanel());
    });
    return () => window.cancelAnimationFrame(id);
  }, [showSettingsPanel]);

  const flash = (message: string, tone: "default" | "good" | "bad" = "good") => {
    toast(message, { tone });
  };

  const fail = (message: string) => {
    toast(message, { tone: "bad" });
  };

  const put = async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (body.exportCsv) {
        if (!res.ok) throw new Error("Export failed");
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "finn-transactions.csv";
        a.click();
        URL.revokeObjectURL(url);
        flash("CSV downloaded.");
        return { ok: true };
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Request failed");
      applyPayload(data);
      return data;
    } catch (e) {
      fail(String((e as Error).message || e));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const onAiProviderChange = async (next: AiProvider) => {
    if (next === aiProvider) return;
    setBusy(true);
    setAiConnMsg(null);
    try {
      const body: Record<string, unknown> = {
        ai: { provider: aiProvider, baseUrl: aiBaseUrl, model: aiModel },
      };
      if (aiApiKey.trim()) {
        (body.ai as Record<string, unknown>).apiKey = aiApiKey.trim();
      }
      const saveCurrent = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!saveCurrent.ok) {
        const data = await saveCurrent.json().catch(() => ({}));
        throw new Error(data.error || "Could not save current provider.");
      }
      const activate = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ai: { provider: next } }),
      });
      if (!activate.ok) {
        const data = await activate.json().catch(() => ({}));
        throw new Error(data.error || "Could not switch provider.");
      }
      const data = await activate.json();
      applyPayload(data);
      publishAiSetupChanged();
      flash(`Active provider: ${next === "lmstudio" ? "LM Studio" : next === "openrouter" ? "OpenRouter" : "Custom"}`);
    } catch (e) {
      const msg = String((e as Error).message || e);
      setAiConnMsg(msg);
      fail(msg);
    } finally {
      setBusy(false);
    }
  };

  const saveAiConnection = async () => {
    setBusy(true);
    setAiConnMsg(null);
    try {
      const body: Record<string, unknown> = {
        ai: {
          provider: aiProvider,
          baseUrl: aiBaseUrl,
          model: aiModel,
        },
      };
      if (aiApiKey.trim()) {
        (body.ai as Record<string, unknown>).apiKey = aiApiKey.trim();
      }
      const data = await put(body);
      if (data) {
        publishAiSetupChanged();
        flash("AI connection saved.");
        setAiConnMsg(null);
      }
    } finally {
      setBusy(false);
    }
  };

  const testAiConnection = async () => {
    setAiTesting(true);
    setAiConnMsg(null);
    try {
      const res = await fetch("/api/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "test",
          provider: aiProvider,
          baseUrl: aiBaseUrl,
          apiKey: aiApiKey.trim() || undefined,
          model: aiModel,
        }),
      });
      const data = await res.json();
      const list = Array.isArray(data.models) ? data.models : [];
      setAiModels(
        list.map((m: { id?: string; label?: string; loaded?: boolean }) => ({
          id: String(m.id || ""),
          label: String(m.label || m.id || ""),
          loaded: !!m.loaded,
        }))
      );
      const msg = String(data.message || (data.ok ? "Connected." : data.error || "Failed."));
      setAiConnMsg(msg);
      if (!res.ok || !data.ok) fail(msg);
      else flash(msg);
    } catch (e) {
      const msg = String((e as Error).message || e);
      setAiConnMsg(msg);
      fail(msg);
    } finally {
      setAiTesting(false);
    }
  };

  const persistCategorySuggestDraft = async () => {
    const data = await put({
      ai: {
        categorySuggestSystemPrompt: categorySuggestDraftBody.trim() || DEFAULT_CATEGORY_SUGGEST_SYSTEM_PROMPT,
      },
    });
    if (data) flash("Category suggestion prompt saved.");
  };

  const resetCategorySuggestPromptDefault = async () => {
    setCategorySuggestDraftBody(DEFAULT_CATEGORY_SUGGEST_SYSTEM_PROMPT);
    const data = await put({
      ai: { categorySuggestSystemPrompt: DEFAULT_CATEGORY_SUGGEST_SYSTEM_PROMPT },
    });
    if (data) flash("Category suggestion prompt reset.");
  };

  const persistDuplicateDetectDraft = async () => {
    const data = await put({
      ai: {
        duplicateDetectSystemPrompt: duplicateDetectDraftBody.trim() || DEFAULT_DUPLICATE_DETECT_SYSTEM_PROMPT,
      },
    });
    if (data) flash("Duplicate detection prompt saved.");
  };

  const resetDuplicateDetectPromptDefault = async () => {
    setDuplicateDetectDraftBody(DEFAULT_DUPLICATE_DETECT_SYSTEM_PROMPT);
    const data = await put({
      ai: { duplicateDetectSystemPrompt: DEFAULT_DUPLICATE_DETECT_SYSTEM_PROMPT },
    });
    if (data) flash("Duplicate detection prompt reset.");
  };

  const savePrefs = async (next: Prefs) => {
    const normalized = {
      ...next,
      tableDensity: parseTableDensity(next.tableDensity),
      excludedCategoryColor: normalizeExcludedCategoryColor(next.excludedCategoryColor),
      chatBubbleWidth: parseChatBubbleWidth(next.chatBubbleWidth),
      chatProgressStyle: parseChatProgressStyle(next.chatProgressStyle),
      askChatProvider: parseAskChatProvider(next.askChatProvider),
      dateFormat: parseDateFormat(next.dateFormat),
      txPageSize: parseTxPageSize(next.txPageSize),
    };
    setPrefs(normalized);
    setTheme(normalized.theme);
    setFontSize(normalized.fontSize);
    setTableDensity(normalized.tableDensity);
    setExcludedCategoryColor(normalized.excludedCategoryColor);
    setDateFormat(normalized.dateFormat);
    setTxPageSize(normalized.txPageSize);
    setTxRowLayout(normalized.txRowLayout);
    setAskChatProvider(normalized.askChatProvider);
    setBackTrackEnabled(normalized.backTrackEnabled);
    publishChatPrefs({
      chatBubbleWidth: normalized.chatBubbleWidth,
      chatProgressStyle: normalized.chatProgressStyle,
      askChatProvider: normalized.askChatProvider,
    });
    const data = await put({ prefs: normalized });
    if (data) flash("Preferences saved.");
  };

  const datePreview = useMemo(() => dateFormatPreview(prefs.dateFormat), [prefs.dateFormat]);

  const copyMcpUrl = async () => {
    try {
      await navigator.clipboard.writeText(FINN_MCP_URL);
      flash("MCP URL copied.");
    } catch {
      fail("Could not copy.");
    }
  };

  const copyMcpSecret = async (secret: string) => {
    try {
      await navigator.clipboard.writeText(secret);
      flash("Token copied.");
    } catch {
      fail("Could not copy.");
    }
  };

  const setMcpEnabledToggle = async (enabled: boolean) => {
    setMcpTokensBusy(true);
    try {
      const res = await fetch("/api/mcp/tokens", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Could not update MCP.");
      setMcpAuth({
        enabled: data.enabled !== false,
        requiresBearer: !!data.requiresBearer,
        envTokenConfigured: !!data.envTokenConfigured,
        tokens: Array.isArray(data.tokens) ? data.tokens : [],
      });
      flash(enabled ? "Finn MCP turned on." : "Finn MCP turned off.");
    } catch (e) {
      fail(String((e as Error).message || e));
    } finally {
      setMcpTokensBusy(false);
    }
  };

  const createMcpToken = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = mcpTokenName.trim();
    if (!name) {
      fail("Name this token (e.g. Quorum, Cursor).");
      return;
    }
    const amount = Number(mcpTokenExpiryAmount);
    const expiry =
      mcpTokenExpiryKind === "never"
        ? { kind: "never" as const }
        : {
            kind: "duration" as const,
            amount: Number.isFinite(amount) && amount >= 1 ? Math.floor(amount) : 1,
            unit: mcpTokenExpiryKind,
          };
    setMcpTokensBusy(true);
    try {
      const res = await fetch("/api/mcp/tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, expiry }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Could not create token.");
      setMcpAuth({
        enabled: data.enabled !== false,
        requiresBearer: !!data.requiresBearer,
        envTokenConfigured: !!data.envTokenConfigured,
        tokens: Array.isArray(data.tokens) ? data.tokens : [],
      });
      setMcpCreatedSecret(String(data.created?.secret || "") || null);
      setMcpTokenName("");
      flash("Access token created: copy it now; it won’t be shown again.");
    } catch (err) {
      fail(String((err as Error).message || err));
    } finally {
      setMcpTokensBusy(false);
    }
  };

  const revokeMcpToken = async (id: string, name: string) => {
    if (!window.confirm(`Revoke token “${name}”? Clients using it will stop working.`)) return;
    setMcpTokensBusy(true);
    try {
      const res = await fetch("/api/mcp/tokens", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Could not revoke token.");
      setMcpAuth({
        enabled: data.enabled !== false,
        requiresBearer: !!data.requiresBearer,
        envTokenConfigured: !!data.envTokenConfigured,
        tokens: Array.isArray(data.tokens) ? data.tokens : [],
      });
      flash("Token revoked.");
    } catch (err) {
      fail(String((err as Error).message || err));
    } finally {
      setMcpTokensBusy(false);
    }
  };

  const claimSimplefin = async (e: React.FormEvent) => {
    e.preventDefault();
    const data = await put({ simplefin: { setupToken } });
    if (data) {
      setSetupToken("");
      flash("SimpleFIN connected. Sync to pull history.");
    }
  };

  const saveAccessUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const data = await put({ simplefin: { accessUrl } });
    if (data) {
      setAccessUrl("");
      flash("Access URL saved.");
    }
  };

  const savePlaidKeys = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch("/api/plaid", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: plaidClientId,
          secret: plaidSecret,
          env: plaidEnv,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save Plaid keys.");
      if (data.plaid) setPlaid(data.plaid);
      setPlaidSecret("");
      flash("Plaid keys saved.");
    } catch (err) {
      fail(String((err as Error).message || err));
    } finally {
      setBusy(false);
    }
  };

  const connectPlaid = async (itemId?: string) => {
    setBusy(true);
    try {
      const tokenRes = await fetch("/api/plaid/link-token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(itemId ? { itemId } : {}),
      });
      const tokenData = await tokenRes.json();
      if (!tokenRes.ok) throw new Error(tokenData.error || "Could not start Plaid Link.");
      const publicToken = await openPlaidLink(String(tokenData.linkToken || ""));
      if (!publicToken) return;
      const exRes = await fetch("/api/plaid/exchange", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ publicToken }),
      });
      const exData = await exRes.json();
      if (!exRes.ok) throw new Error(exData.error || "Could not finish Plaid Link.");
      if (exData.plaid) setPlaid(exData.plaid);
      const draft: Record<string, string> = {};
      for (const row of (exData.pending || exData.plaid?.pending || []) as PlaidPending[]) {
        draft[row.accountId] = row.suggestedAccountId ? String(row.suggestedAccountId) : "new";
      }
      setPlaidMapDraft(draft);
      flash("Plaid connected. Map accounts next.");
    } catch (err) {
      fail(String((err as Error).message || err));
    } finally {
      setBusy(false);
    }
  };

  const savePlaidMaps = async () => {
    const pending = plaid.pending || [];
    if (!pending.length) return;
    setBusy(true);
    try {
      const maps = pending.map((row) => {
        const choice = plaidMapDraft[row.accountId] || "new";
        if (choice === "new") return { accountId: row.accountId, createNew: true };
        return { accountId: row.accountId, finnAccountId: Number(choice) };
      });
      const res = await fetch("/api/plaid/map", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ maps, sync: true }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not map Plaid accounts.");
      if (data.plaid) setPlaid(data.plaid);
      const imported = Number(data.sync?.imported) || 0;
      flash(imported ? `Mapped accounts and imported ${imported} Plaid transactions.` : "Plaid accounts mapped.");
    } catch (err) {
      fail(String((err as Error).message || err));
    } finally {
      setBusy(false);
    }
  };

  const syncPlaidNow = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/plaid/sync", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Plaid sync failed.");
      if (data.plaid) setPlaid(data.plaid);
      const imported = Number(data.sync?.imported) || 0;
      flash(imported ? `Plaid backup imported ${imported} transactions.` : "Plaid backup sync finished.");
    } catch (err) {
      fail(String((err as Error).message || err));
    } finally {
      setBusy(false);
    }
  };

  const cronInterval = parseCronInterval(simplefin.cronInterval ?? simplefin.cron?.interval ?? DEFAULT_CRON_INTERVAL);
  const cronMinute = Number.isFinite(Number(simplefin.cronMinute))
    ? Math.min(59, Math.max(0, Math.floor(Number(simplefin.cronMinute))))
    : (simplefin.cron?.minute ?? DEFAULT_CRON_MINUTE);

  const saveCronSchedule = async (next: { cronMinute?: number; cronInterval?: CronInterval }) => {
    const minute =
      next.cronMinute !== undefined ? Math.min(59, Math.max(0, Math.floor(Number(next.cronMinute)))) : cronMinute;
    const interval = next.cronInterval !== undefined ? next.cronInterval : cronInterval;
    if (!Number.isFinite(minute)) return;
    setSimplefin((s) => ({ ...s, cronMinute: minute, cronInterval: interval }));
    const data = await put({ simplefin: { cronMinute: minute, cronInterval: interval } });
    if (!data) return;
    const meta = cronIntervalMeta(interval);
    if (meta.hours <= 0) {
      flash("Auto-sync set to every minute.");
    } else if (meta.hours === 1) {
      flash(`Auto-sync set to hourly at :${String(minute).padStart(2, "0")}.`);
    } else if (meta.hours >= 24) {
      flash(`Auto-sync set to daily at 00:${String(minute).padStart(2, "0")}.`);
    } else {
      flash(`Auto-sync set to every ${meta.hours} hours at :${String(minute).padStart(2, "0")}.`);
    }
  };

  const sync = async () => {
    const from = syncFrom.trim();
    const to = syncTo.trim();
    if ((from && !to) || (!from && to)) {
      fail("Choose both From and To dates, or leave both blank for the usual sync window.");
      return;
    }
    setBusy(true);
    try {
      const data = await runSimplefinSync(from && to ? { startDate: from, endDate: to } : {});
      if (data) applyPayload(data);
    } finally {
      setBusy(false);
    }
  };

  const saveLogoDev = async (e: React.FormEvent) => {
    e.preventDefault();
    const data = await put({ logoDev: { publishableKey: logoDevKey } });
    if (data) flash("Logo.dev key saved.");
  };

  const searchQuery = normalizeSearch(search);
  const settingsIndex = useMemo(() => {
    const base = !quorumAvailable
      ? SETTINGS_INDEX
      : SETTINGS_INDEX.map((entry) => {
          if (entry.id !== "mcp-connect") return entry;
          return {
            ...entry,
            hint: "Connect Quorum, Cursor, or other MCP clients",
            keywords: [...entry.keywords, "quorum"],
          };
        });
    return plaid.enabled ? base : base.filter((entry) => entry.id !== "plaid");
  }, [quorumAvailable, plaid.enabled]);
  const searchHits = useMemo(
    () => (searchQuery ? settingsIndex.filter((e) => settingMatches(e, searchQuery)) : []),
    [searchQuery, settingsIndex]
  );
  const matchedSections = useMemo(() => new Set(searchHits.map((h) => h.section)), [searchHits]);
  const visibleNav = useMemo(() => {
    if (!searchQuery) return NAV;
    return NAV.filter(
      (n) => matchedSections.has(n.id) || normalizeSearch(n.label).includes(searchQuery) || n.id.includes(searchQuery)
    );
  }, [searchQuery, matchedSections]);
  const activeNav = NAV.find((n) => n.id === section) ?? NAV[0]!;

  const goToSetting = useCallback((entry: SettingEntry) => {
    setSection(entry.section);
    if (entry.section === "data" && entry.id === "data-quality") {
      setDataSubview("quality");
    } else if (entry.section === "data") {
      setDataSubview(null);
    }
    setFocusId(entry.id);
    if (focusClearRef.current) clearTimeout(focusClearRef.current);
    focusClearRef.current = setTimeout(() => setFocusId(null), 1600);
  }, []);

  useEffect(() => {
    if (section !== "data") setDataSubview(null);
  }, [section]);

  // Keep the address bar in sync so reload / share restores this settings view.
  useEffect(() => {
    if (skipUrlWrite.current) {
      skipUrlWrite.current = false;
      return;
    }
    const nextStr = settingsSearchString(section, dataSubview);
    const cur = new URLSearchParams(searchParams.toString());
    const curStr = settingsSearchString(
      sectionFromSearchParams(cur),
      dataSubviewFromSearchParams(cur, sectionFromSearchParams(cur))
    );
    if (nextStr === curStr) return;
    router.replace(nextStr ? `${pathname}?${nextStr}` : pathname, { scroll: false });
  }, [section, dataSubview, pathname, router, searchParams]);

  // Browser back/forward or inbound deep links (e.g. duplicate scan toast).
  useEffect(() => {
    const sp = new URLSearchParams(searchParams.toString());
    const nextSection = sectionFromSearchParams(sp);
    const nextSubview = dataSubviewFromSearchParams(sp, nextSection);
    if (nextSection === section && nextSubview === dataSubview) return;
    skipUrlWrite.current = true;
    setSection(nextSection);
    setDataSubview(nextSubview);
  }, [searchParams]); // eslint-disable-line react-hooks/exhaustive-deps -- intentional URL→state sync

  useEffect(() => {
    if (!focusId) return;
    const t = window.setTimeout(() => {
      document.getElementById(`settings-${focusId}`)?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    }, 40);
    return () => window.clearTimeout(t);
  }, [focusId, section]);

  useEffect(() => {
    return () => {
      if (focusClearRef.current) clearTimeout(focusClearRef.current);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        const mobile = window.matchMedia("(max-width: 1023px)").matches;
        if (mobile) {
          setNavOpen(true);
          window.setTimeout(() => {
            mobileSearchInputRef.current?.focus();
            mobileSearchInputRef.current?.select();
          }, 50);
        } else {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        }
      }
      if (
        e.key === "Escape" &&
        (document.activeElement === searchInputRef.current || document.activeElement === mobileSearchInputRef.current)
      ) {
        setSearch("");
        (document.activeElement as HTMLElement | null)?.blur();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const isFocused = (id: string) => focusId === id;

  const renderSettingsNav = (opts: {
    searchRef: RefObject<HTMLInputElement | null>;
    onNavigate?: () => void;
    showShortcutHint?: boolean;
  }) => (
    <>
      <div className="flex items-center gap-1 border-b border-sidebar-border/80 px-2.5 pt-3 pb-2">
        <button
          type="button"
          onClick={() => {
            showMainPanel();
            opts.onNavigate?.();
          }}
          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-[0.8125rem] font-medium text-sidebar-foreground transition-colors hover:bg-black/[0.04]"
        >
          <ArrowLeft className="size-[18px] shrink-0 stroke-[1.75] opacity-90" />
          Back
        </button>
      </div>
      <div className="border-b border-sidebar-border/80 px-3 py-2.5">
        <label className="relative block">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={opts.searchRef}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search settings…"
            aria-label="Search settings"
            className="finn-search-input h-9 bg-background pr-8 pl-8 text-sm shadow-sm dark:bg-card"
          />
          {search ? (
            <button
              type="button"
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
              aria-label="Clear search"
              onClick={() => {
                setSearch("");
                opts.searchRef.current?.focus();
              }}
            >
              <X className="size-3.5" />
            </button>
          ) : opts.showShortcutHint ? (
            <kbd className="pointer-events-none absolute top-1/2 right-2 hidden -translate-y-1/2 rounded border border-border bg-muted px-1 py-0.5 font-mono text-[0.625rem] text-muted-foreground sm:inline">
              ⌘K
            </kbd>
          ) : null}
        </label>
      </div>
      <div className="finn-scroll-breath flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-2.5 py-3">
        {searchQuery ? (
          <div>
            <p className="mb-1.5 px-2 text-[0.6875rem] font-semibold tracking-wider text-muted-foreground">
              RESULTS
            </p>
            {searchHits.length === 0 ? (
              <p className="px-2.5 py-2 text-[0.8125rem] text-muted-foreground">No matching settings</p>
            ) : (
              <div className="flex flex-col gap-0.5">
                {searchHits.map((hit) => {
                  const nav = NAV.find((n) => n.id === hit.section);
                  return (
                    <button
                      key={hit.id}
                      type="button"
                      onClick={() => {
                        goToSetting(hit);
                        opts.onNavigate?.();
                      }}
                      className={cn(
                        "rounded-lg px-2.5 py-[7px] text-left transition-colors",
                        focusId === hit.id
                          ? "bg-sidebar-accent text-sidebar-accent-foreground"
                          : "text-sidebar-foreground hover:bg-black/[0.04]",
                      )}
                    >
                      <span className="block text-[0.8125rem] font-medium">{hit.label}</span>
                      <span className="mt-0.5 block text-[0.6875rem] text-muted-foreground">
                        {nav?.label}
                        {hit.hint ? ` · ${hit.hint}` : ""}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : null}

        {NAV_GROUPS.map((g) => {
          const items = visibleNav.filter((n) => n.group === g);
          if (!items.length) return null;
          return (
            <div key={g}>
              <p className="mb-1.5 px-2 text-[0.6875rem] font-semibold tracking-wider text-muted-foreground">
                {g}
              </p>
              <div className="flex flex-col gap-0.5">
                {items.map((n) => {
                  const Icon = n.icon;
                  const active = section === n.id;
                  return (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => {
                        setSection(n.id);
                        setFocusId(null);
                        setDataSubview(null);
                        opts.onNavigate?.();
                      }}
                      className={cn(
                        "flex items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-left text-[0.8125rem] font-medium transition-colors",
                        active
                          ? "bg-sidebar-accent text-sidebar-accent-foreground"
                          : "text-sidebar-foreground hover:bg-black/[0.04]",
                      )}
                    >
                      <Icon className="size-[18px] shrink-0 stroke-[1.75] opacity-90" />
                      <span className="min-w-0 flex-1 truncate">{n.label}</span>
                      {n.id === "data" && duplicatesPending ? (
                        <DuplicateWarningIcon />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );

  const settingsNav = renderSettingsNav({
    searchRef: searchInputRef,
    showShortcutHint: true,
  });

  return (
    <div className="flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden bg-card">
      {slotEl
        ? createPortal(
            <div className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-sidebar">
              {settingsNav}
            </div>,
            slotEl,
          )
        : null}

      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-card">
        <header className="flex shrink-0 items-start gap-3 border-b border-border px-4 py-3 md:px-5">
          <Sheet open={navOpen} onOpenChange={setNavOpen}>
            <SheetTrigger asChild>
              <Button type="button" variant="outline" size="icon" className="mt-0.5 lg:hidden">
                <Menu className="size-4" />
                <span className="sr-only">Open settings menu</span>
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="flex w-[15rem] flex-col bg-sidebar p-0 md:w-60">
              <SheetHeader className="sr-only">
                <SheetTitle>Settings</SheetTitle>
              </SheetHeader>
              {renderSettingsNav({
                searchRef: mobileSearchInputRef,
                onNavigate: () => setNavOpen(false),
              })}
            </SheetContent>
          </Sheet>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <p className="text-[0.6875rem] font-medium tracking-wide text-muted-foreground">
              {section === "data" && dataSubview === "quality" ? "Settings · Data & Storage" : "Settings"}
            </p>
            <h1 className="text-[1.375rem] font-semibold tracking-[-0.02em]">
              {section === "data" && dataSubview === "quality" ? "Data quality" : activeNav.label}
            </h1>
          </div>
        </header>
        <div className="finn-scroll-breath min-h-0 flex-1 overflow-y-auto p-5 md:p-6 lg:px-8 lg:py-7">
          <div className="mx-auto w-full max-w-5xl">
            {section === "appearance" && (
              <div className="space-y-4">
                <SettingsBlock
                  id="theme"
                  focused={isFocused("theme") || isFocused("table-density") || isFocused("text-size")}
                  className="rounded-xl border border-border"
                >
                  <SettingsDetails
                    id="look-feel"
                    className="group open:pb-0"
                    forceOpen={isFocused("theme") || isFocused("table-density") || isFocused("text-size")}
                  >
                    <summary className="cursor-pointer list-none px-4 py-3 marker:content-none [&::-webkit-details-marker]:hidden">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h4 className="text-sm font-semibold">Look &amp; feel</h4>
                          <p className="mt-1 text-sm text-muted-foreground">Theme, density, and text size</p>
                        </div>
                        <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
                      </div>
                    </summary>
                    <div className="space-y-4 border-t border-border p-4">
                      <div data-settings-id="theme" id="settings-theme">
                        <p className="mb-3 font-medium">Theme</p>
                        <div className="inline-flex rounded-lg border border-border bg-muted/40 p-1">
                          {(["light", "auto", "dark"] as ThemePref[]).map((t) => (
                            <button
                              key={t}
                              type="button"
                              onClick={() => savePrefs({ ...prefs, theme: t })}
                              className={cn(
                                "rounded-md px-3 py-1.5 text-sm capitalize transition-colors",
                                prefs.theme === t
                                  ? "bg-primary font-medium text-primary-foreground shadow-sm"
                                  : "text-muted-foreground hover:text-foreground"
                              )}
                            >
                              {t}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div data-settings-id="table-density" id="settings-table-density">
                        <p className="mb-1 font-medium">Table density</p>
                        <p className="mb-3 text-xs text-muted-foreground">
                          Row spacing for lists and tables across Finn.
                        </p>
                        <div className="inline-flex rounded-lg border border-border bg-muted/40 p-1">
                          {TABLE_DENSITY_OPTIONS.map((opt) => (
                            <button
                              key={opt.value}
                              type="button"
                              title={opt.hint}
                              onClick={() => savePrefs({ ...prefs, tableDensity: opt.value })}
                              className={cn(
                                "rounded-md px-3 py-1.5 text-sm transition-colors",
                                prefs.tableDensity === opt.value
                                  ? "bg-primary font-medium text-primary-foreground shadow-sm"
                                  : "text-muted-foreground hover:text-foreground"
                              )}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div data-settings-id="text-size" id="settings-text-size">
                        <p className="mb-3 font-medium">Text size</p>
                        <div className="px-0.5">
                          <div className="relative h-6">
                            <div
                              className="pointer-events-none absolute inset-x-[0.375rem] top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-muted-foreground/25"
                              aria-hidden
                            />
                            <div
                              className="pointer-events-none absolute inset-x-[0.375rem] top-1/2 flex -translate-y-1/2 justify-between"
                              aria-hidden
                            >
                              {FONT_SIZE_STOPS.map((s) => (
                                <span
                                  key={s.stop}
                                  className={cn(
                                    "size-2.5 rounded-full border-2 border-card shadow-[0_0_0_1px_color-mix(in_srgb,var(--muted-foreground)_35%,transparent)]",
                                    prefs.fontSize >= s.stop
                                      ? "bg-primary shadow-[0_0_0_1px_color-mix(in_srgb,var(--primary)_40%,transparent)]"
                                      : "bg-muted-foreground/35"
                                  )}
                                />
                              ))}
                            </div>
                            <input
                              type="range"
                              min={1}
                              max={5}
                              step={1}
                              value={prefs.fontSize}
                              aria-label="Text size"
                              aria-valuetext={FONT_SIZE_STOPS[prefs.fontSize - 1].label}
                              onChange={(e) =>
                                savePrefs({
                                  ...prefs,
                                  fontSize: parseFontSizeStop(e.target.value),
                                })
                              }
                              className="finn-font-slider absolute inset-0 z-10 w-full"
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  </SettingsDetails>
                </SettingsBlock>

                <SettingsBlock
                  id="ask-chat-provider"
                  focused={
                    isFocused("ask-chat-provider") || isFocused("chat-bubble-width") || isFocused("chat-progress")
                  }
                  className="rounded-xl border border-border"
                >
                  <SettingsDetails
                    id="ask-chat"
                    className="group open:pb-0"
                    forceOpen={
                      isFocused("ask-chat-provider") ||
                      isFocused("chat-bubble-width") ||
                      isFocused("chat-progress")
                    }
                  >
                    <summary className="cursor-pointer list-none px-4 py-3 marker:content-none [&::-webkit-details-marker]:hidden">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h4 className="text-sm font-semibold">Chat</h4>
                          <p className="mt-1 text-sm text-muted-foreground">
                            Sidebar Ask link and built-in Ask Finn chrome
                          </p>
                        </div>
                        <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
                      </div>
                    </summary>
                    <div className="space-y-4 border-t border-border p-4">
                      {quorumAvailable ? (
                        <div data-settings-id="ask-chat-provider" id="settings-ask-chat-provider">
                          <p className="mb-1 font-medium">Ask chat</p>
                          <div className="inline-flex rounded-lg border border-border bg-muted/40 p-1">
                            {(
                              [
                                { value: "builtin" as const, label: "Built-in" },
                                { value: "quorum" as const, label: "Quorum" },
                              ] as const
                            ).map((opt) => (
                              <button
                                key={opt.value}
                                type="button"
                                disabled={opt.value === "quorum" && !quorumAvailable}
                                title={
                                  opt.value === "quorum" && !quorumAvailable
                                    ? "Start Quorum to enable this option"
                                    : undefined
                                }
                                onClick={() => savePrefs({ ...prefs, askChatProvider: opt.value })}
                                className={cn(
                                  "rounded-md px-3 py-1.5 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-40",
                                  prefs.askChatProvider === opt.value
                                    ? "bg-primary font-medium text-primary-foreground shadow-sm"
                                    : "text-muted-foreground hover:text-foreground"
                                )}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      ) : null}
                      <div data-settings-id="chat-bubble-width" id="settings-chat-bubble-width">
                        <div className="mb-1 flex items-center justify-between gap-2">
                          <p className="font-medium">Chat bubble width</p>
                          <span className="text-xs tabular-nums text-muted-foreground">{prefs.chatBubbleWidth}%</span>
                        </div>
                        <p className="mb-3 text-xs text-muted-foreground">
                          Applies to built-in Ask Finn. Quorum uses its own chat chrome.
                        </p>
                        <div className="px-0.5">
                          <div className="relative h-6">
                            <div
                              className="pointer-events-none absolute inset-x-[0.375rem] top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-muted-foreground/25"
                              aria-hidden
                            />
                            <div
                              className="pointer-events-none absolute left-[0.375rem] top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-primary/70"
                              style={{
                                width: `calc((100% - 0.75rem) * ${
                                  (prefs.chatBubbleWidth - CHAT_BUBBLE_WIDTH_MIN) /
                                  (CHAT_BUBBLE_WIDTH_MAX - CHAT_BUBBLE_WIDTH_MIN)
                                })`,
                              }}
                              aria-hidden
                            />
                            <input
                              type="range"
                              min={CHAT_BUBBLE_WIDTH_MIN}
                              max={CHAT_BUBBLE_WIDTH_MAX}
                              step={CHAT_BUBBLE_WIDTH_STEP}
                              value={prefs.chatBubbleWidth}
                              aria-label="Chat bubble width"
                              onChange={(e) =>
                                savePrefs({
                                  ...prefs,
                                  chatBubbleWidth: parseChatBubbleWidth(e.target.value),
                                })
                              }
                              className="finn-font-slider absolute inset-0 z-10 w-full"
                            />
                          </div>
                        </div>
                      </div>
                      <div data-settings-id="chat-progress" id="settings-chat-progress">
                        <p className="mb-1 font-medium">Chat progress style</p>
                        <p className="mb-3 text-xs text-muted-foreground">Built-in Ask Finn progress indicator.</p>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                          {CHAT_PROGRESS_STYLES.map((s) => (
                            <button
                              key={s.id}
                              type="button"
                              onClick={() => savePrefs({ ...prefs, chatProgressStyle: s.id })}
                              className={cn(
                                "rounded-xl border px-2.5 py-2 text-left transition-colors",
                                prefs.chatProgressStyle === s.id
                                  ? "border-primary/55 bg-primary/10"
                                  : "border-border hover:bg-muted/40"
                              )}
                            >
                              <span
                                className={cn("finn-pq mb-1.5", `finn-pq-${s.id}`)}
                                data-indeterminate="true"
                                aria-hidden
                              />
                              <span className="block text-xs font-medium">{s.label}</span>
                              <span className="block text-[0.6875rem] text-muted-foreground">{s.hint}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </SettingsDetails>
                </SettingsBlock>

                <SettingsBlock
                  id="date-format"
                  focused={
                    isFocused("date-format") ||
                    isFocused("tx-row-layout") ||
                    isFocused("tx-page-size") ||
                    isFocused("back-track")
                  }
                  className="rounded-xl border border-border"
                >
                  <SettingsDetails
                    id="format-lists"
                    className="group open:pb-0"
                    forceOpen={
                      isFocused("date-format") ||
                      isFocused("tx-row-layout") ||
                      isFocused("tx-page-size") ||
                      isFocused("back-track")
                    }
                  >
                    <summary className="cursor-pointer list-none px-4 py-3 marker:content-none [&::-webkit-details-marker]:hidden">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h4 className="text-sm font-semibold">Format &amp; lists</h4>
                          <p className="mt-1 text-sm text-muted-foreground">
                            Dates, transaction rows, page size, and Back Track
                          </p>
                        </div>
                        <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
                      </div>
                    </summary>
                    <div className="space-y-4 border-t border-border p-4">
                      <div data-settings-id="date-format" id="settings-date-format">
                        <p className="mb-1 font-medium">Date &amp; time</p>
                        <p className="mb-3 text-xs text-muted-foreground">
                          How dates and timestamps appear across Finn.
                        </p>
                        <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
                          <div className="min-w-0">
                            <p className="mb-1.5 text-xs font-medium text-muted-foreground">Order</p>
                            <div className="inline-flex rounded-lg border border-border bg-muted/40 p-1">
                              {DATE_ORDER_OPTIONS.map((o) => (
                                <button
                                  key={o.value}
                                  type="button"
                                  title={o.title}
                                  onClick={() =>
                                    savePrefs({
                                      ...prefs,
                                      dateFormat: { ...prefs.dateFormat, order: o.value },
                                    })
                                  }
                                  className={cn(
                                    "rounded-md px-2.5 py-1.5 text-xs tabular-nums transition-colors",
                                    prefs.dateFormat.order === o.value
                                      ? "bg-primary font-medium text-primary-foreground shadow-sm"
                                      : "text-muted-foreground hover:text-foreground"
                                  )}
                                >
                                  {o.label}
                                </button>
                              ))}
                            </div>
                          </div>
                          <div className="min-w-0">
                            <p className="mb-1.5 text-xs font-medium text-muted-foreground">Month</p>
                            <div className="inline-flex rounded-lg border border-border bg-muted/40 p-1">
                              {MONTH_STYLE_OPTIONS.map((o) => (
                                <button
                                  key={o.value}
                                  type="button"
                                  onClick={() =>
                                    savePrefs({
                                      ...prefs,
                                      dateFormat: { ...prefs.dateFormat, month: o.value },
                                    })
                                  }
                                  className={cn(
                                    "rounded-md px-2.5 py-1.5 text-xs transition-colors",
                                    prefs.dateFormat.month === o.value
                                      ? "bg-primary font-medium text-primary-foreground shadow-sm"
                                      : "text-muted-foreground hover:text-foreground"
                                  )}
                                >
                                  {o.label}
                                </button>
                              ))}
                            </div>
                          </div>
                          <div className="min-w-0">
                            <p className="mb-1.5 text-xs font-medium text-muted-foreground">Year</p>
                            <div className="inline-flex rounded-lg border border-border bg-muted/40 p-1">
                              {YEAR_STYLE_OPTIONS.map((o) => (
                                <button
                                  key={o.value}
                                  type="button"
                                  onClick={() =>
                                    savePrefs({
                                      ...prefs,
                                      dateFormat: { ...prefs.dateFormat, year: o.value },
                                    })
                                  }
                                  className={cn(
                                    "rounded-md px-2.5 py-1.5 text-xs transition-colors",
                                    prefs.dateFormat.year === o.value
                                      ? "bg-primary font-medium text-primary-foreground shadow-sm"
                                      : "text-muted-foreground hover:text-foreground"
                                  )}
                                >
                                  {o.label}
                                </button>
                              ))}
                            </div>
                          </div>
                          <div className="min-w-0">
                            <p className="mb-1.5 text-xs font-medium text-muted-foreground">Time</p>
                            <div className="inline-flex rounded-lg border border-border bg-muted/40 p-1">
                              {HOUR_CYCLE_OPTIONS.map((o) => (
                                <button
                                  key={o.value}
                                  type="button"
                                  onClick={() =>
                                    savePrefs({
                                      ...prefs,
                                      dateFormat: { ...prefs.dateFormat, hourCycle: o.value },
                                    })
                                  }
                                  className={cn(
                                    "rounded-md px-2.5 py-1.5 text-xs transition-colors",
                                    prefs.dateFormat.hourCycle === o.value
                                      ? "bg-primary font-medium text-primary-foreground shadow-sm"
                                      : "text-muted-foreground hover:text-foreground"
                                  )}
                                >
                                  {o.label}
                                </button>
                              ))}
                            </div>
                          </div>
                          <div className="min-w-0">
                            <p className="mb-1.5 text-xs font-medium text-muted-foreground">Weekday</p>
                            <div className="inline-flex rounded-lg border border-border bg-muted/40 p-1">
                              {WEEKDAY_OPTIONS.map((o) => (
                                <button
                                  key={o.value}
                                  type="button"
                                  onClick={() =>
                                    savePrefs({
                                      ...prefs,
                                      dateFormat: { ...prefs.dateFormat, weekday: o.value },
                                    })
                                  }
                                  className={cn(
                                    "rounded-md px-2.5 py-1.5 text-xs transition-colors",
                                    prefs.dateFormat.weekday === o.value
                                      ? "bg-primary font-medium text-primary-foreground shadow-sm"
                                      : "text-muted-foreground hover:text-foreground"
                                  )}
                                >
                                  {o.label}
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                        <div className="mt-3 rounded-lg bg-muted/40 px-3 py-2.5 text-sm">
                          <p className="text-xs text-muted-foreground">Preview</p>
                          <p className="mt-0.5 font-medium tabular-nums">{datePreview.date}</p>
                          <p className="text-muted-foreground tabular-nums">{datePreview.dateTime}</p>
                        </div>
                      </div>
                      <div data-settings-id="tx-row-layout" id="settings-tx-row-layout">
                        <Field label="Transaction rows">
                          <SimpleSelect
                            value={prefs.txRowLayout}
                            onValueChange={(v) =>
                              savePrefs({
                                ...prefs,
                                txRowLayout: v === "compact" ? "compact" : "stacked",
                              })
                            }
                            options={TX_LAYOUT_OPTIONS}
                          />
                        </Field>
                      </div>
                      <div data-settings-id="tx-page-size" id="settings-tx-page-size">
                        <Field label="Load transactions at a time">
                          <SimpleSelect
                            value={String(prefs.txPageSize)}
                            onValueChange={(v) =>
                              savePrefs({
                                ...prefs,
                                txPageSize: parseTxPageSize(v),
                              })
                            }
                            options={TX_PAGE_SIZE_SELECT_OPTIONS}
                          />
                        </Field>
                        <p className="mt-2 text-xs text-muted-foreground">
                          Applies to Transactions and category detail lists (including Load more).
                        </p>
                      </div>
                      <div data-settings-id="back-track" id="settings-back-track">
                        <div className="flex items-center justify-between gap-3">
                          <p className="font-medium">Back Track</p>
                          <Switch
                            checked={prefs.backTrackEnabled}
                            onCheckedChange={(v) => savePrefs({ ...prefs, backTrackEnabled: v })}
                          />
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">
                          After opening Transactions from another page (a Sankey node, a category or
                          recurring detail, an account), show a breadcrumb bar with Go back to return
                          to exactly where you were.
                        </p>
                      </div>
                    </div>
                  </SettingsDetails>
                </SettingsBlock>
              </div>
            )}

            {section === "ai" && (
              <div className="space-y-4">
                <SettingsBlock
                  id="ai-connection"
                  focused={isFocused("ai-connection")}
                  className="rounded-xl border border-border"
                >
                  <SettingsDetails id="ai-connection" className="group open:pb-0" forceOpen={isFocused("ai-connection")}>
                    <summary className="cursor-pointer list-none px-4 py-3 marker:content-none [&::-webkit-details-marker]:hidden">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h4 className="text-sm font-semibold">Model Provider Configuration</h4>
                          <p className="mt-1 text-sm text-muted-foreground">
                            Shared OpenAI-compatible backend for category suggestions, Ask / Quorum chat, and AI
                            duplicate matching.
                          </p>
                        </div>
                        <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
                      </div>
                    </summary>
                    <div className="space-y-4 border-t border-border p-4">
                      <div className="grid gap-3 sm:grid-cols-2">
                        <Field label="Provider (active)">
                          <SimpleSelect
                            value={aiProvider}
                            onValueChange={(v) => void onAiProviderChange(v as AiProvider)}
                            options={[
                              { value: "lmstudio", label: "LM Studio" },
                              { value: "openrouter", label: "OpenRouter" },
                              { value: "custom", label: "Custom OpenAI-compat" },
                            ]}
                            className="h-9"
                          />
                        </Field>
                        <Field label="Base URL">
                          <Input
                            className="h-9"
                            value={aiBaseUrl}
                            placeholder="http://127.0.0.1:1234"
                            onChange={(e) => setAiBaseUrl(e.target.value)}
                          />
                        </Field>
                        <Field label={aiProvider === "lmstudio" ? "Token (optional)" : "API key"}>
                          <PasswordInput
                            className="h-9"
                            value={aiApiKey}
                            placeholder={aiProvider === "lmstudio" ? "lmstudio" : "sk-…"}
                            onChange={(e) => setAiApiKey(e.target.value)}
                            autoComplete="off"
                          />
                        </Field>
                        <Field label="Model">
                          <ModelTypeahead
                            value={aiModel}
                            onChange={setAiModel}
                            models={aiModels}
                            cloud={aiProvider === "openrouter"}
                            providerLabel={aiProvider === "openrouter" ? "OpenRouter" : "Models"}
                            placeholder="Test connection to list models…"
                          />
                        </Field>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          disabled={aiTesting || busy}
                          onClick={() => void testAiConnection()}
                        >
                          {aiTesting ? <Loader2 className="size-4 animate-spin" /> : null}
                          Test connection
                        </Button>
                        <Button type="button" disabled={busy || aiTesting} onClick={() => void saveAiConnection()}>
                          {busy ? <Loader2 className="size-4 animate-spin" /> : null}
                          Save connection
                        </Button>
                        {aiConnMsg ? <p className="text-xs text-muted-foreground">{aiConnMsg}</p> : null}
                      </div>
                    </div>
                  </SettingsDetails>
                </SettingsBlock>

                <SettingsBlock
                  id="category-suggest-prompt"
                  focused={isFocused("category-suggest-prompt")}
                  className="rounded-xl border border-border"
                >
                  <SettingsDetails
                    id="category-suggest-prompt"
                    className="group open:pb-0"
                    forceOpen={isFocused("category-suggest-prompt")}
                  >
                    <summary className="cursor-pointer list-none px-4 py-3 marker:content-none [&::-webkit-details-marker]:hidden">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h4 className="text-sm font-semibold">Category suggestion prompt</h4>
                          <p className="mt-1 text-sm text-muted-foreground">
                            Used when Finn suggests a category on a transaction (sparkle / auto-suggest). Payload still
                            includes every category and kinds.
                          </p>
                        </div>
                        <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
                      </div>
                    </summary>
                    <div className="space-y-4 border-t border-border p-4">
                      <Field label="System prompt">
                        <Textarea
                          className="min-h-48 font-mono text-xs"
                          value={categorySuggestDraftBody}
                          onChange={(e) => setCategorySuggestDraftBody(e.target.value)}
                          spellCheck={false}
                        />
                      </Field>
                      <div className="flex flex-wrap gap-2">
                        <Button type="button" disabled={busy} onClick={() => void persistCategorySuggestDraft()}>
                          Save
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          disabled={busy}
                          onClick={() => void resetCategorySuggestPromptDefault()}
                        >
                          Reset to default
                        </Button>
                      </div>
                    </div>
                  </SettingsDetails>
                </SettingsBlock>

                <SettingsBlock
                  id="duplicate-detect-prompt"
                  focused={isFocused("duplicate-detect-prompt")}
                  className="rounded-xl border border-border"
                >
                  <SettingsDetails
                    id="duplicate-detect-prompt"
                    className="group open:pb-0"
                    forceOpen={isFocused("duplicate-detect-prompt")}
                  >
                    <summary className="cursor-pointer list-none px-4 py-3 marker:content-none [&::-webkit-details-marker]:hidden">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h4 className="text-sm font-semibold">Duplicate detection prompt</h4>
                          <p className="mt-1 text-sm text-muted-foreground">
                            Used by AI match in Data quality → Duplicates when confirming possible duplicate groups.
                          </p>
                        </div>
                        <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
                      </div>
                    </summary>
                    <div className="space-y-4 border-t border-border p-4">
                      <Field label="System prompt">
                        <Textarea
                          className="min-h-48 font-mono text-xs"
                          value={duplicateDetectDraftBody}
                          onChange={(e) => setDuplicateDetectDraftBody(e.target.value)}
                          spellCheck={false}
                        />
                      </Field>
                      <div className="flex flex-wrap gap-2">
                        <Button type="button" disabled={busy} onClick={() => void persistDuplicateDetectDraft()}>
                          Save
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          disabled={busy}
                          onClick={() => void resetDuplicateDetectPromptDefault()}
                        >
                          Reset to default
                        </Button>
                      </div>
                    </div>
                  </SettingsDetails>
                </SettingsBlock>
              </div>
            )}

            {section === "budgeting" && (
              <div className="space-y-4">
                <SettingsBlock
                  id="budgeting-enabled"
                  focused={
                    isFocused("budgeting-enabled") || isFocused("rollover-enabled") || isFocused("excluded-color")
                  }
                  className="rounded-xl border border-border"
                >
                  <SettingsDetails
                    id="budgets"
                    className="group open:pb-0"
                    forceOpen={
                      isFocused("budgeting-enabled") ||
                      isFocused("rollover-enabled") ||
                      isFocused("excluded-color")
                    }
                  >
                    <summary className="cursor-pointer list-none px-4 py-3 marker:content-none [&::-webkit-details-marker]:hidden">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h4 className="text-sm font-semibold">Budgets</h4>
                          <p className="mt-1 text-sm text-muted-foreground">
                            Enable budgets, rollover, and excluded category color
                          </p>
                        </div>
                        <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
                      </div>
                    </summary>
                    <div className="space-y-4 border-t border-border p-4">
                      <div
                        data-settings-id="budgeting-enabled"
                        id="settings-budgeting-enabled"
                        className="flex items-center justify-between gap-3"
                      >
                        <p className="font-medium">Enable budgeting</p>
                        <Switch
                          checked={prefs.budgetingEnabled}
                          onCheckedChange={(v) => savePrefs({ ...prefs, budgetingEnabled: v })}
                        />
                      </div>
                      <div
                        data-settings-id="rollover-enabled"
                        id="settings-rollover-enabled"
                        className="flex items-center justify-between gap-3"
                      >
                        <p className="font-medium">Enable rollover</p>
                        <Switch
                          checked={prefs.rolloverEnabled}
                          onCheckedChange={(v) => savePrefs({ ...prefs, rolloverEnabled: v })}
                        />
                      </div>
                      <div
                        data-settings-id="excluded-color"
                        id="settings-excluded-color"
                        className="flex items-center justify-between gap-3"
                      >
                        <p className="min-w-0 font-medium">Excluded category color</p>
                        <div className="flex shrink-0 items-center gap-2">
                          <ExcludedColorPreview color={prefs.excludedCategoryColor} />
                          <FinnColorPicker
                            label="Excluded category color"
                            value={prefs.excludedCategoryColor}
                            fallback={DEFAULT_EXCLUDED_CATEGORY_COLOR}
                            onChange={(color) => savePrefs({ ...prefs, excludedCategoryColor: color })}
                          />
                        </div>
                      </div>
                    </div>
                  </SettingsDetails>
                </SettingsBlock>
              </div>
            )}

            {section === "security" && (
              <div className="space-y-4">
                <SettingsBlock
                  id="auto-lock"
                  focused={isFocused("auto-lock") || isFocused("lock-now")}
                  className="rounded-xl border border-border"
                >
                  <SettingsDetails
                    id="lock"
                    className="group open:pb-0"
                    forceOpen={isFocused("auto-lock") || isFocused("lock-now")}
                  >
                    <summary className="cursor-pointer list-none px-4 py-3 marker:content-none [&::-webkit-details-marker]:hidden">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h4 className="text-sm font-semibold">Lock</h4>
                          <p className="mt-1 text-sm text-muted-foreground">Auto-lock timing and lock now</p>
                        </div>
                        <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
                      </div>
                    </summary>
                    <div className="space-y-4 border-t border-border p-4">
                      <div
                        data-settings-id="auto-lock"
                        id="settings-auto-lock"
                        className="flex items-center justify-between gap-3"
                      >
                        <p className="font-medium">Auto-lock</p>
                        <SimpleSelect
                          value={String(prefs.autoLockMinutes)}
                          onValueChange={async (v) => {
                            const minutes = Number(v);
                            setPrefs((p) => ({ ...p, autoLockMinutes: minutes }));
                            const data = await put({ prefs: { autoLockMinutes: minutes } });
                            if (data) flash("Auto-lock updated.");
                          }}
                          options={[
                            { value: "0", label: "Never" },
                            { value: "5", label: "5 minutes" },
                            { value: "15", label: "15 minutes" },
                            { value: "30", label: "30 minutes" },
                            { value: "60", label: "1 hour" },
                          ]}
                          className="h-9 w-40"
                        />
                      </div>
                      <div
                        data-settings-id="lock-now"
                        id="settings-lock-now"
                        className="flex items-center justify-between gap-3"
                      >
                        <p className="font-medium">Lock now</p>
                        <Button type="button" variant="outline" disabled={busy} onClick={() => void lockNow()}>
                          Lock
                        </Button>
                      </div>
                    </div>
                  </SettingsDetails>
                </SettingsBlock>

                <SettingsBlock id="pin" focused={isFocused("pin")} className="rounded-xl border border-border">
                  <SettingsDetails id="pin" className="group open:pb-0" forceOpen={isFocused("pin")}>
                    <summary className="cursor-pointer list-none px-4 py-3 marker:content-none [&::-webkit-details-marker]:hidden">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h4 className="text-sm font-semibold">Unlock PIN</h4>
                          <p className="mt-1 text-sm text-muted-foreground">
                            {vault.hasPin ? "PIN is set" : "No PIN"}: quick unlock on the lock screen
                          </p>
                        </div>
                        <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
                      </div>
                    </summary>
                    <div className="space-y-3 border-t border-border p-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <p className="font-medium">{vault.hasPin ? "PIN is set" : "No PIN"}</p>
                          <p className="mt-0.5 text-sm text-muted-foreground">
                            {vault.hasPin
                              ? "Quick unlock with a 4-digit PIN on the lock screen."
                              : "Set a 4-digit PIN for the fastest unlock option."}
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            disabled={busy}
                            onClick={() =>
                              setPinForm((f) => ({
                                ...f,
                                open: !f.open,
                                current: "",
                                next: "",
                                confirm: "",
                              }))
                            }
                          >
                            {pinForm.open ? "Cancel" : vault.hasPin ? "Reset PIN" : "Set PIN"}
                          </Button>
                          {vault.hasPin ? (
                            <Button
                              type="button"
                              variant="outline"
                              className="border-bad text-bad hover:bg-bad/10"
                              disabled={busy || !canRemovePin}
                              title={
                                canRemovePin
                                  ? undefined
                                  : "Add a recovery passphrase or passkey with secure unlock before removing your PIN."
                              }
                              onClick={() => void clearPin()}
                            >
                              Remove
                            </Button>
                          ) : null}
                        </div>
                      </div>
                      {pinForm.open ? (
                        <form onSubmit={(e) => void savePin(e)} className="space-y-4 border-t border-border pt-3">
                          {vault.hasPin ? (
                            <Field label="Current PIN">
                              <PinBoxes
                                value={pinForm.current}
                                autoFocus
                                disabled={busy}
                                aria-label="Current PIN"
                                onChange={(pin) => setPinForm((f) => ({ ...f, current: pin }))}
                              />
                            </Field>
                          ) : null}
                          <Field label={vault.hasPin ? "New PIN" : "PIN"}>
                            <PinBoxes
                              value={pinForm.next}
                              autoFocus={!vault.hasPin}
                              disabled={busy}
                              aria-label={vault.hasPin ? "New PIN" : "PIN"}
                              onChange={(pin) => setPinForm((f) => ({ ...f, next: pin }))}
                            />
                          </Field>
                          <Field label="Confirm PIN">
                            <PinBoxes
                              value={pinForm.confirm}
                              disabled={busy}
                              aria-label="Confirm PIN"
                              invalid={
                                pinForm.confirm.length === 4 &&
                                pinForm.next.length === 4 &&
                                pinForm.confirm !== pinForm.next
                              }
                              onChange={(pin) => setPinForm((f) => ({ ...f, confirm: pin }))}
                            />
                          </Field>
                          {pinForm.confirm.length === 4 &&
                          pinForm.next.length === 4 &&
                          pinForm.confirm !== pinForm.next ? (
                            <p className="text-sm text-bad">PINs do not match.</p>
                          ) : null}
                          <Button
                            type="submit"
                            disabled={
                              busy ||
                              pinForm.next.length !== 4 ||
                              pinForm.confirm.length !== 4 ||
                              pinForm.next !== pinForm.confirm ||
                              (vault.hasPin && pinForm.current.length !== 4)
                            }
                          >
                            {busy ? "Saving…" : vault.hasPin ? "Update PIN" : "Save PIN"}
                          </Button>
                        </form>
                      ) : null}
                    </div>
                  </SettingsDetails>
                </SettingsBlock>

                <SettingsBlock
                  id="passphrase"
                  focused={isFocused("passphrase")}
                  className="rounded-xl border border-border"
                >
                  <SettingsDetails id="passphrase" className="group open:pb-0" forceOpen={isFocused("passphrase")}>
                    <summary className="cursor-pointer list-none px-4 py-3 marker:content-none [&::-webkit-details-marker]:hidden">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h4 className="text-sm font-semibold">Recovery passphrase</h4>
                          <p className="mt-1 text-sm text-muted-foreground">
                            {vault.hasPassphrase ? "Passphrase is set" : "No passphrase"}: backup unlock
                          </p>
                        </div>
                        <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
                      </div>
                    </summary>
                    <div className="space-y-3 border-t border-border p-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <p className="font-medium">{vault.hasPassphrase ? "Passphrase is set" : "No passphrase"}</p>
                          <p className="mt-0.5 text-sm text-muted-foreground">
                            {vault.hasPassphrase
                              ? "Used to unlock Finn when a PIN or passkey is unavailable."
                              : "Optional backup unlock. You can add a recovery passphrase anytime."}
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            disabled={busy}
                            onClick={() =>
                              setPassphraseForm((f) => ({
                                ...f,
                                open: !f.open,
                                current: "",
                                next: "",
                                confirm: "",
                              }))
                            }
                          >
                            {passphraseForm.open ? "Cancel" : vault.hasPassphrase ? "Change" : "Set passphrase"}
                          </Button>
                          {vault.hasPassphrase ? (
                            <Button
                              type="button"
                              variant="outline"
                              className="border-bad text-bad hover:bg-bad/10"
                              disabled={busy || !canRemovePassphrase}
                              title={
                                canRemovePassphrase
                                  ? undefined
                                  : "Add a PIN or a passkey with secure unlock before removing your passphrase."
                              }
                              onClick={() => void clearPassphrase()}
                            >
                              Remove
                            </Button>
                          ) : null}
                        </div>
                      </div>
                      {passphraseForm.open ? (
                        <form
                          onSubmit={(e) => void savePassphrase(e)}
                          className="space-y-3 border-t border-border pt-3"
                        >
                          {vault.hasPassphrase ? (
                            <Field label="Current passphrase">
                              <PasswordInput
                                className="h-9 max-w-sm"
                                autoComplete="current-password"
                                value={passphraseForm.current}
                                onChange={(e) => setPassphraseForm((f) => ({ ...f, current: e.target.value }))}
                                required
                              />
                            </Field>
                          ) : null}
                          <Field label={vault.hasPassphrase ? "New passphrase" : "Passphrase"}>
                            <PasswordInput
                              className="h-9 max-w-sm"
                              autoComplete="new-password"
                              value={passphraseForm.next}
                              onChange={(e) => setPassphraseForm((f) => ({ ...f, next: e.target.value }))}
                              required
                              minLength={8}
                            />
                          </Field>
                          <Field label="Confirm">
                            <PasswordInput
                              className="h-9 max-w-sm"
                              autoComplete="new-password"
                              value={passphraseForm.confirm}
                              onChange={(e) => setPassphraseForm((f) => ({ ...f, confirm: e.target.value }))}
                              required
                              minLength={8}
                            />
                          </Field>
                          <Button type="submit" disabled={busy}>
                            {busy ? "Saving…" : vault.hasPassphrase ? "Update passphrase" : "Save passphrase"}
                          </Button>
                        </form>
                      ) : null}
                    </div>
                  </SettingsDetails>
                </SettingsBlock>

                <SettingsBlock id="passkey" focused={isFocused("passkey")} className="rounded-xl border border-border">
                  <SettingsDetails id="passkey" className="group open:pb-0" forceOpen={isFocused("passkey")}>
                    <summary className="cursor-pointer list-none px-4 py-3 marker:content-none [&::-webkit-details-marker]:hidden">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h4 className="text-sm font-semibold">Passkeys</h4>
                          <p className="mt-1 text-sm text-muted-foreground">
                            {vault.passkeys.length
                              ? `${vault.passkeys.length} passkey${vault.passkeys.length === 1 ? "" : "s"}`
                              : "No passkeys"}{" "}
                            : unlock from each device
                          </p>
                        </div>
                        <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
                      </div>
                    </summary>
                    <div className="space-y-3 border-t border-border p-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <p className="font-medium">
                            {vault.passkeys.length
                              ? `${vault.passkeys.length} passkey${vault.passkeys.length === 1 ? "" : "s"}`
                              : "No passkeys"}
                          </p>
                          <p className="mt-0.5 text-sm text-muted-foreground">
                            Add a passkey on each device you unlock from (laptop, phone, etc.).
                          </p>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          disabled={busy || passkeyBusy}
                          onClick={() => void addPasskey()}
                        >
                          {passkeyBusy ? "Waiting…" : "Add passkey"}
                        </Button>
                      </div>

                      {vault.passkeys.length ? (
                        <ul className="divide-y divide-border rounded-lg border border-border">
                          {vault.passkeys.map((pk) => {
                            const removable = canRemovePasskey(pk.id);
                            return (
                              <li
                                key={pk.id}
                                className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:justify-between"
                              >
                                <div className="min-w-0 flex-1 space-y-2">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <Input
                                      className="h-9 max-w-xs"
                                      value={passkeyNameDraft[pk.id] ?? pk.name}
                                      onChange={(e) =>
                                        setPasskeyNameDraft((d) => ({
                                          ...d,
                                          [pk.id]: e.target.value,
                                        }))
                                      }
                                      onBlur={() => void savePasskeyName(pk.id)}
                                      onKeyDown={(e) => {
                                        if (e.key === "Enter") {
                                          e.preventDefault();
                                          void savePasskeyName(pk.id);
                                        }
                                      }}
                                      aria-label="Passkey name"
                                    />
                                    <span
                                      className={cn(
                                        "rounded-full px-2 py-0.5 text-[0.625rem] font-semibold uppercase tracking-wide",
                                        pk.prfEnabled ? "bg-good/15 text-good" : "bg-muted text-muted-foreground"
                                      )}
                                    >
                                      {pk.prfEnabled ? "Unlock" : "No PRF"}
                                    </span>
                                  </div>
                                  {pk.createdAt ? (
                                    <p className="text-xs text-muted-foreground">
                                      Added {formatDateTime(pk.createdAt, dateFormat) || "-"}
                                    </p>
                                  ) : null}
                                </div>
                                <Button
                                  type="button"
                                  variant="outline"
                                  className="border-bad text-bad hover:bg-bad/10"
                                  disabled={busy || !removable}
                                  title={
                                    removable
                                      ? undefined
                                      : "Set a PIN, recovery passphrase, or keep another unlock passkey first."
                                  }
                                  onClick={() =>
                                    void clearPasskey(pk.id, passkeyNameDraft[pk.id] || pk.name || "Passkey")
                                  }
                                >
                                  Remove
                                </Button>
                              </li>
                            );
                          })}
                        </ul>
                      ) : null}
                    </div>
                  </SettingsDetails>
                </SettingsBlock>
              </div>
            )}

            {section === "data" && dataSubview === "quality" && (
              <div className="space-y-4">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="-ml-2 gap-1.5 px-2 text-muted-foreground"
                  onClick={() => setDataSubview(null)}
                >
                  <ArrowLeft className="size-4" />
                  Data & Storage
                </Button>
                <SettingsBlock id="data-quality" focused={isFocused("data-quality")}>
                  <DataQualityPanel />
                </SettingsBlock>
              </div>
            )}

            {section === "data" && dataSubview == null && (
              <div className="space-y-6">
                <div className="space-y-4">
                  <SettingsBlock
                    id="database"
                    focused={isFocused("database")}
                    className="rounded-xl border border-border"
                  >
                    <SettingsDetails id="database" className="group open:pb-0" forceOpen={isFocused("database")}>
                      <summary className="cursor-pointer list-none px-4 py-3 marker:content-none [&::-webkit-details-marker]:hidden">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <h4 className="text-sm font-semibold">Database paths</h4>
                            <p className="mt-1 text-sm text-muted-foreground">
                              Settings database and the active transactions ledger
                            </p>
                          </div>
                          <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
                        </div>
                      </summary>
                      <div className="space-y-3 border-t border-border p-4">
                        <div>
                          <p className="font-medium">Settings database</p>
                          <p className="mt-1 break-all font-mono text-xs text-muted-foreground">
                            {storage.settingsPath || storage.dbPath || "No settings path configured"}
                          </p>
                          {storage.settingsSizeBytes != null ? (
                            <p className="mt-1 text-xs text-muted-foreground">
                              Settings size: {formatBytes(storage.settingsSizeBytes)}
                            </p>
                          ) : null}
                        </div>
                        <div>
                          <p className="font-medium">Active ledger</p>
                          <p className="mt-1 break-all font-mono text-xs text-muted-foreground">
                            {storage.transactionsPath || "No ledger path"}
                            {storage.readOnly ? " (read-only archive)" : " (live)"}
                          </p>
                          <div className="mt-2 text-xs text-muted-foreground">
                            <p>Ledger size: {formatBytes(storage.dbTotalSizeBytes)}</p>
                            {storage.dbWalSizeBytes > 0 ? (
                              <p>
                                Main {formatBytes(storage.dbMainSizeBytes)} + WAL {formatBytes(storage.dbWalSizeBytes)}
                              </p>
                            ) : null}
                          </div>
                        </div>
                        <form
                          className="flex flex-col gap-2 sm:flex-row"
                          onSubmit={async (e) => {
                            e.preventDefault();
                            const next = dbPathInput.trim();
                            if (!next) return;
                            const data = await put({
                              storage: { settingsPath: next, dbPath: next },
                            });
                            if (data) {
                              flash("Settings path updated.");
                            }
                          }}
                        >
                          <Input
                            className="h-9 font-mono text-xs"
                            value={dbPathInput}
                            onChange={(e) => setDbPathInput(e.target.value)}
                            placeholder="/absolute/path/to/settings.db"
                          />
                          <Button type="button" variant="outline" disabled={busy} onClick={() => setDbPickerOpen(true)}>
                            Change…
                          </Button>
                          <Button
                            type="submit"
                            variant="outline"
                            disabled={
                              busy ||
                              !dbPathInput.trim() ||
                              dbPathInput.trim() === (storage.settingsPath || storage.dbPath)
                            }
                          >
                            Use path
                          </Button>
                        </form>
                        {dbPickerOpen ? (
                          <div className="rounded-xl border border-border p-2">
                            <PathPicker
                              onSelect={(dbPath) => {
                                setDbPathInput(dbPath);
                                setDbPickerOpen(false);
                              }}
                              onCancel={() => setDbPickerOpen(false)}
                            />
                          </div>
                        ) : null}
                      </div>
                    </SettingsDetails>
                  </SettingsBlock>

                  <SettingsBlock
                    id="split-db"
                    focused={isFocused("split-db")}
                    className="rounded-xl border border-border"
                  >
                    <SettingsDetails id="split-db" className="group open:pb-0" forceOpen={isFocused("split-db")}>
                      <summary className="cursor-pointer list-none px-4 py-3 marker:content-none [&::-webkit-details-marker]:hidden">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <h4 className="text-sm font-semibold">Split DB</h4>
                            <p className="mt-1 text-sm text-muted-foreground">
                              Move a period of transactions into a named archive ledger
                            </p>
                          </div>
                          <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
                        </div>
                      </summary>
                      <div className="border-t border-border p-4">
                        {storage.readOnly ? (
                          <div className="space-y-2">
                            <p className="text-sm text-muted-foreground">
                              Switch back to the live ledger before splitting.
                            </p>
                            <Button
                              type="button"
                              variant="outline"
                              disabled={busy}
                              onClick={async () => {
                                const res = await fetch("/api/storage", {
                                  method: "POST",
                                  headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({ action: "switch-live" }),
                                });
                                const data = await res.json();
                                if (!res.ok) {
                                  flash(data.error || "Could not switch.", "bad");
                                  return;
                                }
                                if (data.storage) setStorage(data.storage);
                                flash("Back on live ledger.");
                                window.location.reload();
                              }}
                            >
                              Back to live
                            </Button>
                          </div>
                        ) : (
                          <SplitDbPanel
                            disabled={busy}
                            onDone={() => {
                              void load();
                              flash("Transactions moved to the new ledger file.");
                            }}
                          />
                        )}
                      </div>
                    </SettingsDetails>
                  </SettingsBlock>

                  <SettingsBlock
                    id="archives"
                    focused={isFocused("archives")}
                    className="rounded-xl border border-border"
                  >
                    <SettingsDetails id="archives" className="group open:pb-0" forceOpen={isFocused("archives")}>
                      <summary className="cursor-pointer list-none px-4 py-3 marker:content-none [&::-webkit-details-marker]:hidden">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <h4 className="text-sm font-semibold">Archive ledgers</h4>
                            <p className="mt-1 text-sm text-muted-foreground">
                              Open a shelf to browse (read-only), or bring it back into live
                            </p>
                          </div>
                          <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
                        </div>
                      </summary>
                      <div className="border-t border-border p-4">
                        {(storage.archives || []).length === 0 ? (
                          <p className="text-sm text-muted-foreground">No archives yet.</p>
                        ) : (
                          <ul className="divide-y divide-border rounded-lg border border-border">
                            {(storage.archives || []).map((a) => (
                              <li
                                key={a.path}
                                className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between"
                              >
                                <div className="min-w-0">
                                  <p className="truncate font-mono text-xs">{a.name}</p>
                                  <p className="text-xs text-muted-foreground">
                                    {formatBytes(a.sizeBytes)}
                                    {a.isActive ? " · open" : ""}
                                  </p>
                                </div>
                                <div className="flex flex-wrap gap-2">
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={busy || a.isActive}
                                    onClick={async () => {
                                      const res = await fetch("/api/storage", {
                                        method: "POST",
                                        headers: { "Content-Type": "application/json" },
                                        body: JSON.stringify({
                                          action: "switch",
                                          path: a.path,
                                        }),
                                      });
                                      const data = await res.json();
                                      if (!res.ok) {
                                        flash(data.error || "Could not open archive.", "bad");
                                        return;
                                      }
                                      flash("Opened archive ledger.");
                                      window.location.reload();
                                    }}
                                  >
                                    Open
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={busy || storage.readOnly}
                                    onClick={async () => {
                                      if (
                                        !window.confirm(
                                          "Move all transactions from this archive back into the live ledger, then delete the archive file?"
                                        )
                                      ) {
                                        return;
                                      }
                                      const res = await fetch("/api/storage", {
                                        method: "POST",
                                        headers: { "Content-Type": "application/json" },
                                        body: JSON.stringify({
                                          action: "bring-back",
                                          path: a.path,
                                        }),
                                      });
                                      const data = await res.json();
                                      if (!res.ok) {
                                        flash(data.error || "Bring back failed.", "bad");
                                        return;
                                      }
                                      if (data.storage) setStorage(data.storage);
                                      flash(`Brought back ${data.moved || 0} transactions.`);
                                      void load();
                                    }}
                                  >
                                    Bring back
                                  </Button>
                                </div>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </SettingsDetails>
                  </SettingsBlock>

                  <div className="divide-y divide-border rounded-xl border border-border">
                    <SettingsBlock
                      id="export-csv"
                      focused={isFocused("export-csv")}
                      className="flex items-center justify-between gap-3 p-4"
                    >
                      <p className="font-medium">Export all transactions</p>
                      <Button type="button" variant="outline" disabled={busy} onClick={() => put({ exportCsv: true })}>
                        Download
                      </Button>
                    </SettingsBlock>
                    <SettingsBlock
                      id="clear-cache"
                      focused={isFocused("clear-cache")}
                      className="flex items-center justify-between gap-3 p-4"
                    >
                      <p className="font-medium">Clear local cache</p>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={busy}
                        onClick={async () => {
                          const data = await put({ clearCache: true });
                          if (data) flash("Cache marker cleared.");
                        }}
                      >
                        Clear cache
                      </Button>
                    </SettingsBlock>
                  </div>
                </div>

                <div>
                  <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Data quality
                  </h3>
                  <div className="rounded-xl border border-border">
                    <SettingsBlock id="data-quality" focused={isFocused("data-quality")} className="p-0">
                      <button
                        type="button"
                        className="flex w-full items-center justify-between gap-3 p-4 text-left transition-colors hover:bg-muted/50"
                        onClick={() => setDataSubview("quality")}
                      >
                        <div>
                          <p className="font-medium">Duplicates & trash</p>
                          <p className="mt-0.5 text-sm text-muted-foreground">
                            Find duplicates, AI verify, and restore soft-deleted rows
                          </p>
                        </div>
                        <span className="flex shrink-0 items-center gap-2">
                          {duplicatesPending ? (
                            <DuplicateWarningIcon side="top" />
                          ) : null}
                          <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                        </span>
                      </button>
                    </SettingsBlock>
                  </div>
                </div>

                <div>
                  <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-bad">Danger zone</h3>
                  <SettingsBlock
                    id="factory-reset"
                    focused={isFocused("factory-reset")}
                    className="space-y-3 rounded-xl border border-bad/30 p-4"
                  >
                    <div>
                      <p className="font-medium">Factory reset</p>
                      <p className="mt-1 font-mono text-xs text-muted-foreground">
                        {storage.dbPath || "configured database path"}
                      </p>
                    </div>
                    <Input
                      className="h-9 max-w-xs font-mono"
                      value={resetConfirm}
                      onChange={(e) => setResetConfirm(e.target.value)}
                      placeholder="RESET"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      className="border-bad text-bad hover:bg-bad/10"
                      disabled={busy || resetConfirm !== "RESET"}
                      onClick={() => void factoryReset()}
                    >
                      Factory reset
                    </Button>
                  </SettingsBlock>
                </div>
              </div>
            )}

            {section === "import" && (
              <SettingsBlock id="import-copilot" focused={isFocused("import-copilot")}>
                <CopilotImportPanel />
              </SettingsBlock>
            )}

            {section === "banks" && (
              <div className="space-y-4">
                <SettingsBlock
                  id="banks-setup-guides"
                  focused={isFocused("banks-setup-guides")}
                  className="rounded-xl border border-border"
                >
                  <SettingsDetails
                    id="banks-setup-guides"
                    className="group open:pb-0"
                    forceOpen={isFocused("banks-setup-guides")}
                  >
                    <summary className="cursor-pointer list-none px-4 py-3 marker:content-none [&::-webkit-details-marker]:hidden">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h4 className="text-sm font-semibold">Setup guides</h4>
                          <p className="mt-1 text-sm text-muted-foreground">
                            How to connect SimpleFIN Bridge and set up Logo.dev for institution icons.
                          </p>
                        </div>
                        <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
                      </div>
                    </summary>
                    <div className="space-y-6 border-t border-border p-4">
                      <div className="space-y-4">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <h5 className="text-sm font-semibold">SimpleFIN Bridge</h5>
                            <p className="mt-1 text-sm text-muted-foreground">
                              Finn pulls balances and transactions through{" "}
                              <a
                                href="https://beta-bridge.simplefin.org/"
                                target="_blank"
                                rel="noopener noreferrer"
                                className="font-medium text-foreground underline-offset-2 hover:underline"
                              >
                                SimpleFIN Bridge
                              </a>
                              ; your bank passwords stay on Bridge, not in Finn. You connect once by claiming a setup
                              token (first-run setup, or under Connection &amp; sync when not connected). Finn exchanges
                              that one-time token for an access URL and stores it locally.
                            </p>
                          </div>
                          <a
                            href="https://beta-bridge.simplefin.org/"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
                          >
                            Open SimpleFIN Bridge
                            <ExternalLink className="size-3.5 opacity-70" />
                          </a>
                        </div>

                        <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-muted-foreground">
                          <li>
                            Create a Bridge account and add your banks under{" "}
                            <span className="text-foreground">My account → New connection</span>.
                          </li>
                          <li>
                            Under Apps, choose <span className="text-foreground">New app connection</span>, name it{" "}
                            <span className="text-foreground">Finn</span>, and create a setup token. Copy it immediately
                            ; Bridge shows it only once.
                          </li>
                          <li>
                            Or open{" "}
                            <a
                              href="https://bridge.simplefin.org/simplefin/create"
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-medium text-foreground underline-offset-2 hover:underline"
                            >
                              bridge.simplefin.org/simplefin/create
                            </a>{" "}
                            to mint a token after you are signed in.
                          </li>
                          <li>
                            Paste the token under Connection &amp; sync and Claim (or paste an access URL if you already
                            claimed elsewhere). The setup token is single-use; after Claim, Finn keeps the access URL,
                            not the token.
                          </li>
                          <li>
                            Use Sync now (and Auto-sync) to pull accounts. Bridge allows about 24 requests per day;
                            prefer longer sync intervals.
                          </li>
                        </ol>

                        <p className="text-sm text-muted-foreground">
                          Without SimpleFIN, Finn still works for manual accounts, categories, budgets, and Copilot
                          Money import; it just will not auto-pull bank balances or transactions.
                        </p>
                      </div>

                      <div className="space-y-4 border-t border-border pt-6">
                        <div>
                          <h5 className="text-sm font-semibold">Bank logos (Logo.dev)</h5>
                          <p className="mt-1 text-sm text-muted-foreground">
                            Finn can show institution logos on Accounts using{" "}
                            <a
                              href="https://www.logo.dev/"
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-medium text-foreground underline-offset-2 hover:underline"
                            >
                              Logo.dev
                            </a>
                            . Paste a <span className="text-foreground">publishable</span> key (
                            <code className="rounded bg-muted px-1 py-0.5 text-xs">pk_…</code>); not a secret key.
                            Logo.dev’s free plan is enough for personal use; no credit card required.
                          </p>
                        </div>

                        <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-muted-foreground">
                          <li>
                            Create a free account at{" "}
                            <a
                              href="https://www.logo.dev/"
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-medium text-foreground underline-offset-2 hover:underline"
                            >
                              logo.dev
                            </a>
                            .
                          </li>
                          <li>
                            Open{" "}
                            <a
                              href="https://www.logo.dev/dashboard/api-keys"
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-medium text-foreground underline-offset-2 hover:underline"
                            >
                              Dashboard → API keys
                            </a>{" "}
                            and copy the publishable key that starts with{" "}
                            <code className="rounded bg-muted px-1 py-0.5 text-xs">pk_</code>.
                          </li>
                          <li>
                            Paste it under Connection &amp; sync and Save. Finn loads logos from{" "}
                            <code className="rounded bg-muted px-1 py-0.5 text-xs">img.logo.dev</code> by bank domain
                            (or name when no domain is known).
                          </li>
                          <li>
                            Optional: in Logo.dev, turn on domain restrictions and add{" "}
                            <code className="rounded bg-muted px-1 py-0.5 text-xs">localhost</code> (and any host you
                            use) so only your desk can use the key.
                          </li>
                        </ol>

                        <p className="text-sm text-muted-foreground">
                          Without a key, Accounts still works; Finn shows a simple building icon instead of the bank’s
                          logo. Sync, balances, and SimpleFIN are unchanged.
                        </p>
                      </div>
                    </div>
                  </SettingsDetails>
                </SettingsBlock>

                <SettingsBlock
                  id="banks-connection"
                  focused={false}
                  className="rounded-xl border border-border"
                >
                  <SettingsDetails
                    id="banks-connection"
                    className="group open:pb-0"
                    forceOpen={isFocused("simplefin") || isFocused("plaid") || isFocused("auto-sync")}
                  >
                    <summary className="cursor-pointer list-none px-4 py-3 marker:content-none [&::-webkit-details-marker]:hidden">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h4 className="text-sm font-semibold">Connection &amp; sync</h4>
                          <p className="mt-1 text-sm text-muted-foreground">
                            SimpleFIN as the primary feed, with optional Plaid backup.
                          </p>
                        </div>
                        <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
                      </div>
                    </summary>
                    <div className={cn("grid gap-4 border-t border-border p-4", plaid.enabled && "xl:grid-cols-2")}>
                    <SettingsBlock
                      id="simplefin"
                      focused={isFocused("simplefin") || isFocused("auto-sync")}
                      className="flex h-full flex-col gap-3 rounded-xl border border-primary/30 bg-primary/[0.07] p-4"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h5 className="text-sm font-semibold">SimpleFIN</h5>
                            <FeedStatusPill
                              label={
                                (simplefin.lastErrors || []).length
                                  ? "Issues"
                                  : simplefin.connected
                                    ? "Connected"
                                    : "Off"
                              }
                              tone={
                                (simplefin.lastErrors || []).length
                                  ? "bad"
                                  : simplefin.connected
                                    ? "good"
                                    : "muted"
                              }
                            />
                          </div>
                          <p className="mt-1 text-xs text-muted-foreground">Primary bank feed from Bridge.</p>
                        </div>
                        <Button
                          type="button"
                          className="h-8 shrink-0"
                          disabled={busy || !simplefin.connected}
                          onClick={() => void sync()}
                        >
                          Sync now
                        </Button>
                      </div>

                      <div className="rounded-lg border border-primary/20 bg-background/70 px-3 py-2.5">
                        <p className="text-sm">
                          {simplefin.connected
                            ? `Last sync ${formatLastSync(simplefin.lastSync, dateFormat)}`
                            : "Not connected"}
                        </p>
                        {simplefin.connected ? (
                          <p className="mt-1 text-xs text-muted-foreground">
                            Bridge requests (24h): {Number(simplefin.requests24h) || 0}/24
                          </p>
                        ) : null}
                      </div>

                      {(simplefin.lastErrors || []).length > 0 ? (
                        <ul className="space-y-1 rounded-lg border border-bad/30 bg-bad/5 px-3 py-2 text-xs leading-snug break-words text-bad">
                          {(simplefin.lastErrors || []).slice(0, 5).map((e, i) => (
                            <li key={`${e.code || "err"}-${i}`}>{e.msg || e.code || "Bridge error"}</li>
                          ))}
                        </ul>
                      ) : null}

                      {!simplefin.connected && (
                        <>
                          <form onSubmit={claimSimplefin} className="grid gap-3 sm:grid-cols-[1fr_auto]">
                            <Field label="Setup token">
                              <PasswordInput
                                className="h-10"
                                value={setupToken}
                                onChange={(e) => setSetupToken(e.target.value)}
                                placeholder="Base64 setup token"
                                autoComplete="off"
                              />
                            </Field>
                            <div className="flex items-end">
                              <Button type="submit" className="h-10" disabled={busy || !setupToken.trim()}>
                                Claim
                              </Button>
                            </div>
                          </form>
                          <form onSubmit={saveAccessUrl} className="grid gap-3 sm:grid-cols-[1fr_auto]">
                            <Field label="Or access URL">
                              <PasswordInput
                                className="h-10"
                                value={accessUrl}
                                onChange={(e) => setAccessUrl(e.target.value)}
                                placeholder="https://user:pass@…"
                              />
                            </Field>
                            <div className="flex items-end">
                              <Button
                                type="submit"
                                variant="outline"
                                className="h-10"
                                disabled={busy || !accessUrl.trim()}
                              >
                                Save URL
                              </Button>
                            </div>
                          </form>
                        </>
                      )}

                      <SettingsDetails id="simplefin-custom-range" className="group">
                        <summary className="cursor-pointer list-none text-xs font-medium text-muted-foreground marker:content-none hover:text-foreground [&::-webkit-details-marker]:hidden">
                          <span className="inline-flex items-center gap-1">
                            Custom date range
                            <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" />
                          </span>
                        </summary>
                        <div className="mt-2 space-y-2">
                          <p className="text-xs text-muted-foreground">
                            Leave empty for the usual recent window. Long ranges fetch in 44-day chunks.
                          </p>
                          <div className="flex flex-wrap items-center gap-2">
                            <DateRangePeriodPicker
                              from={syncFrom}
                              to={syncTo}
                              maxDay={todayIso()}
                              placeholder="Usual sync window"
                              align="start"
                              disabled={busy || !simplefin.connected}
                              onChange={({ from, to }) => {
                                setSyncFrom(from);
                                setSyncTo(to);
                              }}
                            />
                            <Button
                              type="button"
                              variant="ghost"
                              className="h-8"
                              disabled={busy || (!syncFrom && !syncTo)}
                              onClick={() => {
                                setSyncFrom("");
                                setSyncTo("");
                              }}
                            >
                              Clear
                            </Button>
                          </div>
                        </div>
                      </SettingsDetails>

                      <div
                        id="settings-auto-sync"
                        data-settings-id="auto-sync"
                        className="mt-auto space-y-3 border-t border-primary/20 pt-3"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <h5 className="text-sm font-semibold">Auto-sync</h5>
                            <p className="mt-1 text-xs text-muted-foreground">
                              SimpleFIN schedule while Finn is open, including when locked. Plaid backup, when
                              connected, runs after SimpleFIN and cannot block it.
                            </p>
                          </div>
                          <FeedStatusPill
                            label={simplefin.cron?.armed ? "Armed" : "Not armed"}
                            tone={simplefin.cron?.armed ? "good" : "bad"}
                          />
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <Field label="Frequency">
                            <SimpleSelect
                              value={cronInterval}
                              onValueChange={(v) => void saveCronSchedule({ cronInterval: parseCronInterval(v) })}
                              options={CRON_INTERVAL_OPTIONS.map((o) => ({
                                value: o.value,
                                label: o.label,
                              }))}
                              contentClassName="z-[120]"
                            />
                          </Field>
                          {cronUsesMinuteOfHour(cronInterval) ? (
                            <Field
                              label={
                                cronIntervalMeta(cronInterval).hours >= 24 ? "At minute (00:mm)" : "Minute of hour"
                              }
                            >
                              <SimpleSelect
                                value={String(cronMinute)}
                                onValueChange={(v) => void saveCronSchedule({ cronMinute: Number(v) })}
                                options={CRON_MINUTE_OPTIONS}
                                contentClassName="z-[120] max-h-64"
                              />
                            </Field>
                          ) : null}
                        </div>
                        <div className="grid gap-1 text-sm">
                          <p>
                            <span className="text-muted-foreground">Next · </span>
                            {simplefin.cron?.armed ? (
                              <>
                                {formatCountdown(cronMsLeft)}
                                <span className="text-muted-foreground">
                                  {" "}
                                  ({formatCronTime(simplefin.cron?.nextRunAt, dateFormat)})
                                </span>
                              </>
                            ) : (
                              "Restart Finn"
                            )}
                          </p>
                          <p>
                            <span className="text-muted-foreground">Last run · </span>
                            {simplefin.cron?.lastRunAt ? (
                              <>
                                {formatCronTime(simplefin.cron.lastRunAt, dateFormat)}
                                {simplefin.cron.lastDetail ? (
                                  <span
                                    className={cn(
                                      "ml-1",
                                      simplefin.cron.lastOk === false ? "text-bad" : "text-muted-foreground"
                                    )}
                                  >
                                    : {simplefin.cron.lastDetail}
                                  </span>
                                ) : null}
                              </>
                            ) : (
                              "Not yet"
                            )}
                          </p>
                        </div>
                      </div>
                    </SettingsBlock>

                    {plaid.enabled ? (
                      <SettingsBlock
                        id="plaid"
                        focused={isFocused("plaid")}
                        className="flex h-full flex-col gap-3 rounded-xl border border-[color-mix(in_srgb,var(--neon-cyan)_40%,var(--border))] bg-[color-mix(in_srgb,var(--neon-cyan)_9%,var(--card))] p-4"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <h5 className="text-sm font-semibold">Plaid</h5>
                              <FeedStatusPill label="Backup" tone="muted" />
                              <FeedStatusPill
                                label={
                                  plaid.lastError
                                    ? "Error"
                                    : !plaid.configured
                                      ? "Keys needed"
                                      : (plaid.itemCount || 0) > 0
                                        ? "Connected"
                                        : "Ready"
                                }
                                tone={
                                  plaid.lastError
                                    ? "bad"
                                    : (plaid.itemCount || 0) > 0
                                      ? "good"
                                      : "muted"
                                }
                              />
                            </div>
                            <p className="mt-1 text-xs text-muted-foreground">
                              Gap-fill beside SimpleFIN. Trial allows {Number(plaid.itemLimit) || 10} connections.
                            </p>
                          </div>
                          <Button
                            type="button"
                            className="h-8 shrink-0"
                            disabled={busy || !(plaid.itemCount || 0)}
                            onClick={() => void syncPlaidNow()}
                          >
                            Sync Plaid
                          </Button>
                        </div>

                        <div className="rounded-lg border border-[color-mix(in_srgb,var(--neon-cyan)_28%,var(--border))] bg-background/70 px-3 py-2.5">
                          <p className="text-sm">
                            {plaid.configured
                              ? `${plaid.itemCount || 0} connected · last sync ${formatLastSync(plaid.lastSync || "", dateFormat)}`
                              : "Keys not saved"}
                          </p>
                          <PlaidTrialMeter
                            used={Number(plaid.itemsCreated) || 0}
                            limit={Number(plaid.itemLimit) || 10}
                          />
                        </div>

                        {plaid.lastError ? (
                          <p className="rounded-lg border border-bad/30 bg-bad/5 px-3 py-2 text-xs text-bad">
                            {plaid.lastError}
                          </p>
                        ) : null}

                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            className="h-8"
                            disabled={busy || !plaid.configured}
                            onClick={() => void connectPlaid()}
                          >
                            Connect institution
                          </Button>
                        </div>

                        {(plaid.items || []).length ? (
                          <ul className="divide-y divide-border rounded-lg border border-border">
                            {(plaid.items || []).map((item) => (
                              <li
                                key={item.itemId}
                                className="flex items-center justify-between gap-2 px-3 py-1.5 text-sm"
                              >
                                <span className="min-w-0 truncate">{item.institutionName || item.itemId}</span>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  className="h-7"
                                  disabled={busy}
                                  onClick={() => void connectPlaid(item.itemId)}
                                >
                                  Update
                                </Button>
                              </li>
                            ))}
                          </ul>
                        ) : null}

                        {(plaid.pending || []).length ? (
                          <div className="space-y-3 rounded-lg border border-border p-3">
                            <p className="text-sm font-medium">Map Plaid accounts</p>
                            {(plaid.pending || []).map((row) => (
                              <div key={row.accountId} className="grid gap-1">
                                <p className="text-xs text-muted-foreground">
                                  {row.institutionName}: {row.name}
                                  {row.mask ? ` (${row.mask})` : ""}
                                </p>
                                <SimpleSelect
                                  value={plaidMapDraft[row.accountId] || "new"}
                                  onValueChange={(v) =>
                                    setPlaidMapDraft((prev) => ({ ...prev, [row.accountId]: v }))
                                  }
                                  options={[
                                    { value: "new", label: "Create new Finn account" },
                                    ...plaidAccounts.map((a) => ({
                                      value: String(a.id),
                                      label: a.name,
                                    })),
                                  ]}
                                />
                              </div>
                            ))}
                            <Button type="button" className="h-8" disabled={busy} onClick={() => void savePlaidMaps()}>
                              Save mapping and sync
                            </Button>
                          </div>
                        ) : null}

                        <SettingsDetails
                          id="plaid-api-keys"
                          className="group"
                          forceOpen={isFocused("plaid")}
                        >
                          <summary className="cursor-pointer list-none text-xs font-medium text-muted-foreground marker:content-none hover:text-foreground [&::-webkit-details-marker]:hidden">
                            <span className="inline-flex items-center gap-1">
                              API keys
                              <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" />
                            </span>
                          </summary>
                          <form onSubmit={savePlaidKeys} className="mt-3 grid gap-3">
                            <Field label="Client ID">
                              <Input
                                className="h-10"
                                value={plaidClientId}
                                onChange={(e) => setPlaidClientId(e.target.value)}
                                autoComplete="off"
                              />
                            </Field>
                            <Field label="Secret">
                              <PasswordInput
                                className="h-10"
                                value={plaidSecret}
                                onChange={(e) => setPlaidSecret(e.target.value)}
                                placeholder={plaid.hasSecret ? "Saved secret" : "Plaid secret"}
                                autoComplete="off"
                              />
                            </Field>
                            <Field label="Environment">
                              <SimpleSelect
                                value={plaidEnv}
                                onValueChange={(v) => setPlaidEnv(v === "sandbox" ? "sandbox" : "production")}
                                options={[
                                  { value: "production", label: "Production / Trial" },
                                  { value: "sandbox", label: "Sandbox" },
                                ]}
                              />
                            </Field>
                            <div>
                              <Button type="submit" className="h-8" disabled={busy || !plaidClientId.trim()}>
                                Save keys
                              </Button>
                            </div>
                          </form>
                        </SettingsDetails>
                      </SettingsBlock>
                    ) : null}
                    </div>
                  </SettingsDetails>
                </SettingsBlock>

                <SettingsBlock
                  id="bank-logos"
                  focused={isFocused("bank-logos")}
                  className="space-y-3 rounded-xl border border-border p-4"
                >
                  <div>
                    <h5 className="text-sm font-semibold">Bank logos</h5>
                    <p className="mt-1 text-xs text-muted-foreground">Logo.dev publishable key for institution icons.</p>
                  </div>
                  <form onSubmit={saveLogoDev} className="grid gap-3 sm:grid-cols-[1fr_auto]">
                    <Field label="Logo.dev publishable key">
                      <PasswordInput
                        className="h-10"
                        value={logoDevKey}
                        onChange={(e) => setLogoDevKey(e.target.value)}
                        placeholder="pk_…"
                        autoComplete="off"
                      />
                    </Field>
                    <div className="flex items-end">
                      <Button type="submit" variant="outline" className="h-10" disabled={busy}>
                        Save
                      </Button>
                    </div>
                  </form>
                </SettingsBlock>
              </div>
            )}

            {section === "mcp" && (
              <div className="space-y-4">
                <SettingsBlock
                  id="mcp-connect"
                  focused={isFocused("mcp-connect")}
                  className="rounded-xl border border-border"
                >
                  <SettingsDetails id="mcp-connect" className="group open:pb-0" forceOpen={isFocused("mcp-connect")}>
                    <summary className="cursor-pointer list-none px-4 py-3 marker:content-none [&::-webkit-details-marker]:hidden">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h4 className="text-sm font-semibold">Finn MCP</h4>
                          <p className="mt-1 text-sm text-muted-foreground">
                            {mcpAuth.enabled ? "On" : "Off"}: expose this ledger to{" "}
                            {quorumAvailable ? "Quorum, Cursor, Claude Desktop," : "Cursor, Claude Desktop,"} or any
                            Streamable-HTTP MCP client
                          </p>
                        </div>
                        <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
                      </div>
                    </summary>
                    <div className="space-y-4 border-t border-border p-4">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-medium">Enable Finn MCP</p>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            When off, HTTP clients cannot reach{" "}
                            <code className="rounded bg-muted px-1 py-0.5">/api/mcp</code>. Built-in Ask Finn still
                            works in-process.
                          </p>
                        </div>
                        <Switch
                          checked={mcpAuth.enabled}
                          disabled={mcpTokensBusy}
                          onCheckedChange={(v) => void setMcpEnabledToggle(v)}
                        />
                      </div>

                      <div className={cn("space-y-4", !mcpAuth.enabled && "pointer-events-none opacity-50")}>
                        <div className="rounded-lg border border-border bg-muted/30 px-3 py-2.5">
                          <p className="text-xs font-medium text-muted-foreground">Endpoint URL</p>
                          <div className="mt-1 flex flex-wrap items-center gap-2">
                            <code className="min-w-0 flex-1 break-all font-mono text-sm">{FINN_MCP_URL}</code>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="gap-1.5"
                              onClick={() => void copyMcpUrl()}
                            >
                              <Copy className="size-3.5" />
                              Copy
                            </Button>
                          </div>
                        </div>

                        <p className="text-sm text-muted-foreground">
                          {mcpAuth.requiresBearer
                            ? "Bearer auth is required: use an access token below (or FINN_MCP_TOKEN) in your client."
                            : "No tokens yet; loopback clients can connect without a bearer. Create a token to require auth."}
                          {mcpAuth.envTokenConfigured ? " An environment FINN_MCP_TOKEN is also active." : null}
                        </p>

                        <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-muted-foreground">
                          <li>
                            Keep Finn running at{" "}
                            <code className="rounded bg-muted px-1 py-0.5 text-xs">127.0.0.1:1688</code>. Vault lock
                            only gates the desk UI; MCP can still read the ledger when enabled.
                          </li>
                          <li>
                            Add the URL above as an MCP server in your client
                            {quorumAvailable
                              ? " (Quorum Settings → MCP, Cursor MCP config, Claude Desktop, etc.)"
                              : " (Cursor MCP config, Claude Desktop, etc.)"}
                            . Display name: <strong className="text-foreground">Finn</strong>.
                          </li>
                          <li>
                            Paste a bearer token from Access tokens below into the client’s auth field when tokens are
                            required.
                          </li>
                          {quorumAvailable ? (
                            <li>
                              In Quorum, pick the <strong className="text-foreground">Finn</strong> persona on Home to
                              chat against this ledger.
                            </li>
                          ) : null}
                        </ol>

                        <div>
                          <p className="mb-1.5 text-xs font-medium text-muted-foreground">Tools</p>
                          <ul className="space-y-1 font-mono text-xs text-foreground">
                            <li>finn_ledger_snapshot</li>
                            <li>finn_sql_schema</li>
                            <li>finn_sql</li>
                            <li>finn_list_accounts</li>
                            <li>finn_list_categories</li>
                          </ul>
                        </div>

                        <div className="flex flex-wrap gap-2 border-t border-border pt-3">
                          {quorumAvailable ? (
                            <Button type="button" variant="outline" className="gap-1.5" asChild>
                              <a href={quorumUrl} target="_blank" rel="noreferrer">
                                Open Quorum
                                <ExternalLink className="size-3.5" />
                              </a>
                            </Button>
                          ) : null}
                          <Button type="button" variant="outline" onClick={() => void copyMcpUrl()}>
                            Copy MCP URL
                          </Button>
                        </div>
                      </div>
                    </div>
                  </SettingsDetails>
                </SettingsBlock>

                <SettingsBlock
                  id="mcp-tokens"
                  focused={isFocused("mcp-tokens")}
                  className="rounded-xl border border-border"
                >
                  <SettingsDetails id="mcp-tokens" className="group open:pb-0" forceOpen={isFocused("mcp-tokens")}>
                    <summary className="cursor-pointer list-none px-4 py-3 marker:content-none [&::-webkit-details-marker]:hidden">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h4 className="text-sm font-semibold">Access tokens</h4>
                          <p className="mt-1 text-sm text-muted-foreground">
                            Named per-app bearers with expiry: plaintext shown once on create
                          </p>
                        </div>
                        <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
                      </div>
                    </summary>
                    <div className="space-y-4 border-t border-border p-4">
                      <form className="space-y-3" onSubmit={(e) => void createMcpToken(e)}>
                        <Field label="Name">
                          <Input
                            className="h-9"
                            value={mcpTokenName}
                            onChange={(e) => setMcpTokenName(e.target.value)}
                            placeholder={quorumAvailable ? "Quorum" : "Cursor"}
                            maxLength={80}
                            disabled={mcpTokensBusy}
                          />
                        </Field>
                        <div className="flex flex-wrap items-end gap-3">
                          <div className="min-w-[8rem]">
                            <Field label="Expires">
                              <SimpleSelect
                                value={mcpTokenExpiryKind}
                                onValueChange={(v) =>
                                  setMcpTokenExpiryKind(v === "days" || v === "months" || v === "years" ? v : "never")
                                }
                                options={[
                                  { value: "never", label: "Never" },
                                  { value: "days", label: "Days" },
                                  { value: "months", label: "Months" },
                                  { value: "years", label: "Years" },
                                ]}
                                className="h-9"
                              />
                            </Field>
                          </div>
                          {mcpTokenExpiryKind !== "never" ? (
                            <div className="w-24">
                              <Field label="Amount">
                                <Input
                                  className="h-9"
                                  type="number"
                                  min={1}
                                  max={3650}
                                  value={mcpTokenExpiryAmount}
                                  onChange={(e) => setMcpTokenExpiryAmount(e.target.value)}
                                  disabled={mcpTokensBusy}
                                />
                              </Field>
                            </div>
                          ) : null}
                          <Button type="submit" disabled={mcpTokensBusy || !mcpTokenName.trim()}>
                            {mcpTokensBusy ? "Working…" : "Generate token"}
                          </Button>
                        </div>
                      </form>

                      {mcpCreatedSecret ? (
                        <div className="rounded-lg border border-primary/40 bg-primary/5 px-3 py-3">
                          <p className="text-xs font-medium text-foreground">
                            Copy this token now; it won’t be shown again.
                          </p>
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            <code className="min-w-0 flex-1 break-all font-mono text-xs">{mcpCreatedSecret}</code>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="gap-1.5"
                              onClick={() => void copyMcpSecret(mcpCreatedSecret)}
                            >
                              <Copy className="size-3.5" />
                              Copy
                            </Button>
                            <Button type="button" variant="ghost" size="sm" onClick={() => setMcpCreatedSecret(null)}>
                              Dismiss
                            </Button>
                          </div>
                        </div>
                      ) : null}

                      {mcpAuth.tokens.length ? (
                        <ul className="divide-y divide-border rounded-lg border border-border">
                          {mcpAuth.tokens.map((tok) => (
                            <li
                              key={tok.id}
                              className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between"
                            >
                              <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <p className="font-medium">{tok.name}</p>
                                  <span
                                    className={cn(
                                      "rounded-full px-2 py-0.5 text-[0.625rem] font-semibold uppercase tracking-wide",
                                      tok.status === "active"
                                        ? "bg-good/15 text-good"
                                        : tok.status === "expired"
                                          ? "bg-muted text-muted-foreground"
                                          : "bg-bad/15 text-bad"
                                    )}
                                  >
                                    {tok.status}
                                  </span>
                                </div>
                                <p className="font-mono text-xs text-muted-foreground">{tok.prefix}…</p>
                                <p className="text-xs text-muted-foreground">
                                  Created {formatDateTime(Date.parse(tok.createdAt), dateFormat) || "-"}
                                  {tok.expiresAt
                                    ? ` · expires ${formatDateTime(Date.parse(tok.expiresAt), dateFormat) || "-"}`
                                    : " · never expires"}
                                  {tok.lastUsedAt
                                    ? ` · last used ${formatDateTime(Date.parse(tok.lastUsedAt), dateFormat) || "-"}`
                                    : ""}
                                </p>
                              </div>
                              {tok.status === "active" ? (
                                <Button
                                  type="button"
                                  variant="outline"
                                  className="border-bad text-bad hover:bg-bad/10"
                                  disabled={mcpTokensBusy}
                                  onClick={() => void revokeMcpToken(tok.id, tok.name)}
                                >
                                  Revoke
                                </Button>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-sm text-muted-foreground">
                          No access tokens yet. Generate one per app that should call Finn MCP.
                        </p>
                      )}
                    </div>
                  </SettingsDetails>
                </SettingsBlock>
              </div>
            )}

            {section === "about" && (
              <SettingsBlock
                id="about-finn"
                focused={isFocused("about-finn")}
                className="space-y-4 rounded-xl border border-border p-4"
              >
                <div className="flex items-start gap-3">
                  <FinnLogo variant="icon" className="size-10 shrink-0 rounded-xl" />
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <h3 className="text-lg font-semibold">{PRODUCT_NAME}</h3>
                      <span className="font-mono text-xs text-muted-foreground">v{PRODUCT_VERSION}</span>
                    </div>
                    <p className="text-sm text-muted-foreground">{PRODUCT_BLURB}</p>
                  </div>
                </div>
                <p className="text-sm leading-relaxed text-foreground/90">{PRODUCT_ABOUT}</p>
                <a
                  href={PRODUCT_GITHUB_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm font-medium transition-colors hover:bg-muted"
                >
                  View on GitHub
                  <ExternalLink className="size-3.5 opacity-70" aria-hidden />
                </a>
              </SettingsBlock>
            )}
          </div>
          <FinnVanityComponent className="mb-2" />
        </div>
      </div>
    </div>
  );
}

/** @deprecated Use SettingsScreen; kept as an alias for older imports. */
export const SettingsDialog = SettingsScreen;

import { NextRequest, NextResponse } from "next/server";
import {
  assertSafeDbPath,
  companionTransactionsPath,
  readBootstrap,
  writeBootstrap,
} from "@/lib/bootstrap";
import { storageStatus } from "@/lib/storage-ledger";
import {
  listAiProviderConfigsForUi,
  listProviderModels,
  loadAiConfig,
  loadAskComposerPrefills,
  loadAskSystemPrompt,
  loadAskSystemPrompts,
  loadCategorySuggestSystemPrompt,
  loadDuplicateDetectSystemPrompt,
  saveAiConfig,
  saveAskComposerPrefills,
  saveAskSystemPrompts,
  saveCategorySuggestSystemPrompt,
  saveDuplicateDetectSystemPrompt,
  setActiveAskSystemPrompt,
  type AiProvider,
} from "@/lib/ai";
import { loadAskReasoningEffort, saveAskReasoningEffort } from "@/lib/ask-agent";
import { normalizeReasoningEffort } from "@/lib/ask-types";
import {
  claimSetupToken,
  loadSimplefinAccessUrl,
  saveSimplefinAccessUrl,
  simplefinRequestCount24h,
  syncSimplefin,
} from "@/lib/simplefin";
import {
  getSimplefinCronStatus,
  setSimplefinCronSchedule,
} from "@/lib/simplefin-cron";
import {
  DEFAULT_CRON_INTERVAL,
  DEFAULT_CRON_MINUTE,
  clampCronMinute,
  parseCronInterval,
} from "@/lib/simplefin-cron-prefs";
import { loadLogoDevToken } from "@/lib/bank-logo";
import { plaidStatusPayload } from "@/lib/plaid";
import { getDb, getSetting, reopenDb, setSetting, type Tag } from "@/lib/db";
import { getRequestSession } from "@/lib/session";
import { setBackgroundDek, withRequestDekAsync } from "@/lib/session-sync";
import { getAutoLockMinutes, setAutoLockMinutes, vaultConfigured } from "@/lib/vault";
import {
  parseAskChatProvider,
  parseChatBubbleWidth,
  parseChatProgressStyle,
} from "@/lib/chat-prefs";
import { parseDateFormat, serializeDateFormat } from "@/lib/date-format";
import { parseTxPageSize, TX_PAGE_SIZE_STORE } from "@/lib/tx-page-size";
import { parseTableDensity, type TableDensity } from "@/lib/table-density";

export const runtime = "nodejs";

async function withUnlockedDek<T>(fn: () => Promise<T> | T): Promise<T> {
  const rec = await getRequestSession();
  if (rec?.dek) {
    // Refresh process-lifetime DEK so hourly cron keeps working after HMR / long unlock.
    setBackgroundDek(rec.dek);
    return withRequestDekAsync(rec.dek, async () => await fn());
  }
  return await fn();
}

export type TxRowLayout = "stacked" | "compact";
export type ThemePref = "light" | "auto" | "dark";

function loadPrefs() {
  const raw = getSetting("pref_tx_row_layout", "stacked");
  const txRowLayout: TxRowLayout = raw === "compact" ? "compact" : "stacked";
  const themeRaw = getSetting("pref_theme", "light");
  const theme: ThemePref =
    themeRaw === "dark" || themeRaw === "auto" || themeRaw === "light" ? themeRaw : "light";
  const budgetingEnabled = getSetting("pref_budgeting_enabled", "1") !== "0";
  const rolloverEnabled = getSetting("pref_rollover_enabled", "0") === "1";
  const fontSizeRaw = Number(getSetting("pref_font_size", "1"));
  const fontSize =
    fontSizeRaw === 2 || fontSizeRaw === 3 || fontSizeRaw === 4 || fontSizeRaw === 5
      ? fontSizeRaw
      : 1;
  const tableDensity: TableDensity = parseTableDensity(
    getSetting("pref_table_density", "cozy"),
  );
  const excludedCategoryColor = String(
    getSetting("pref_excluded_category_color", "#06b6d4") || "#06b6d4",
  ).trim();
  const chatBubbleWidth = parseChatBubbleWidth(getSetting("pref_chat_bubble_width", "60"));
  const chatProgressStyle = parseChatProgressStyle(
    getSetting("pref_chat_progress_style", "spinner"),
  );
  const askChatProvider = parseAskChatProvider(getSetting("pref_ask_chat_provider", "builtin"));
  const dateFormat = parseDateFormat(getSetting("pref_date_format", ""));
  const txPageSize = parseTxPageSize(getSetting(TX_PAGE_SIZE_STORE, "200"));
  const backTrackEnabled = getSetting("pref_back_track_enabled", "1") !== "0";
  return {
    txRowLayout,
    theme,
    budgetingEnabled,
    rolloverEnabled,
    fontSize,
    tableDensity,
    excludedCategoryColor,
    chatBubbleWidth,
    chatProgressStyle,
    askChatProvider,
    dateFormat,
    txPageSize,
    backTrackEnabled,
  };
}

function payload() {
  const ai = loadAiConfig();
  const tags = getDb().prepare("SELECT * FROM tags ORDER BY name").all() as Tag[];
  const storage = storageStatus();
  return {
    ai: {
      ...ai,
      apiKey: ai.apiKey || "",
      hasKey: !!ai.apiKey,
      providers: listAiProviderConfigsForUi(),
      systemPrompt: loadAskSystemPrompt(),
      ...(() => {
        const { prompts, activeId } = loadAskSystemPrompts();
        return {
          systemPrompts: prompts,
          systemPromptId: activeId,
        };
      })(),
      composerPrefills: loadAskComposerPrefills(),
      categorySuggestSystemPrompt: loadCategorySuggestSystemPrompt(),
      duplicateDetectSystemPrompt: loadDuplicateDetectSystemPrompt(),
      reasoningEffort: loadAskReasoningEffort(),
    },
    prefs: {
      ...loadPrefs(),
      autoLockMinutes: getAutoLockMinutes(),
    },
    tags,
    simplefin: (() => {
      const cronMinute = clampCronMinute(
        getSetting("simplefin_cron_minute", String(DEFAULT_CRON_MINUTE)),
      );
      const cronInterval = parseCronInterval(
        getSetting("simplefin_cron_interval", DEFAULT_CRON_INTERVAL),
      );
      // Keep in-process scheduler aligned with the saved preference.
      setSimplefinCronSchedule({ minute: cronMinute, interval: cronInterval });
      return {
        connected: !!loadSimplefinAccessUrl(),
        lastSync: getSetting("simplefin_last_sync", ""),
        configPath: vaultConfigured() ? "encrypted in database" : "config/simplefin.json",
        requests24h: simplefinRequestCount24h(),
        cronMinute,
        cronInterval,
        cron: getSimplefinCronStatus(),
        lastErrors: (() => {
          try {
            const raw = JSON.parse(getSetting("simplefin_last_errors", "[]"));
            return Array.isArray(raw) ? raw : [];
          } catch {
            return [];
          }
        })(),
      };
    })(),
    logoDev: {
      publishableKey: loadLogoDevToken(getSetting("logo_dev_publishable_key", "")),
      hasKey: !!loadLogoDevToken(getSetting("logo_dev_publishable_key", "")),
    },
    plaid: plaidStatusPayload(),
    storage,
  };
}

export async function GET(req: NextRequest) {
  const includeModels = req.nextUrl.searchParams.get("include_models") === "1";
  return withUnlockedDek(async () => {
    const base = payload();
    if (!includeModels) {
      return NextResponse.json(base);
    }
    // Soft timeout so Settings still opens if the provider is slow/offline.
    const models = await listProviderModels(loadAiConfig(), { timeoutMs: 4_000 });
    return NextResponse.json({
      ...base,
      ai: { ...base.ai, models },
    });
  });
}

export async function PUT(req: NextRequest) {
  const body = await req.json();
  return withUnlockedDek(async () => {

  if (body.ai) {
    const providers: AiProvider[] = ["lmstudio", "openrouter", "custom"];
    const patch: Parameters<typeof saveAiConfig>[0] = {};
    if (body.ai.provider && providers.includes(body.ai.provider)) patch.provider = body.ai.provider;
    if (body.ai.baseUrl !== undefined) patch.baseUrl = String(body.ai.baseUrl);
    if (body.ai.model !== undefined) patch.model = String(body.ai.model);
    if (body.ai.apiKey !== undefined && body.ai.apiKey !== "••••••••") {
      patch.apiKey = String(body.ai.apiKey);
    }
    saveAiConfig(patch);
    if (body.ai.systemPrompts !== undefined || body.ai.systemPromptId !== undefined) {
      if (body.ai.systemPrompts !== undefined) {
        saveAskSystemPrompts(body.ai.systemPrompts, body.ai.systemPromptId);
      } else if (body.ai.systemPromptId !== undefined) {
        setActiveAskSystemPrompt(String(body.ai.systemPromptId));
      }
    } else if (body.ai.systemPrompt !== undefined) {
      // Legacy: update active prompt body only.
      const { prompts, activeId } = loadAskSystemPrompts();
      const bodyText = String(body.ai.systemPrompt || "").trim();
      saveAskSystemPrompts(
        prompts.map((p) => (p.id === activeId ? { ...p, body: bodyText || p.body } : p)),
        activeId,
      );
    }
    if (body.ai.composerPrefills !== undefined) {
      saveAskComposerPrefills(body.ai.composerPrefills);
    } else if (body.ai.composerPrefill !== undefined) {
      const text = String(body.ai.composerPrefill || "").trim();
      saveAskComposerPrefills(text ? [text] : undefined);
    }
    if (body.ai.categorySuggestSystemPrompt !== undefined) {
      saveCategorySuggestSystemPrompt(String(body.ai.categorySuggestSystemPrompt || ""));
    }
    if (body.ai.duplicateDetectSystemPrompt !== undefined) {
      saveDuplicateDetectSystemPrompt(String(body.ai.duplicateDetectSystemPrompt || ""));
    }
    if (body.ai.reasoningEffort !== undefined) {
      saveAskReasoningEffort(normalizeReasoningEffort(body.ai.reasoningEffort));
    }
  }

  if (body.prefs) {
    if (body.prefs.txRowLayout === "stacked" || body.prefs.txRowLayout === "compact") {
      setSetting("pref_tx_row_layout", body.prefs.txRowLayout);
    }
    if (body.prefs.theme === "light" || body.prefs.theme === "auto" || body.prefs.theme === "dark") {
      setSetting("pref_theme", body.prefs.theme);
    }
    if (typeof body.prefs.budgetingEnabled === "boolean") {
      setSetting("pref_budgeting_enabled", body.prefs.budgetingEnabled ? "1" : "0");
    }
    if (typeof body.prefs.rolloverEnabled === "boolean") {
      setSetting("pref_rollover_enabled", body.prefs.rolloverEnabled ? "1" : "0");
    }
    if (typeof body.prefs.backTrackEnabled === "boolean") {
      setSetting("pref_back_track_enabled", body.prefs.backTrackEnabled ? "1" : "0");
    }
    if (body.prefs.fontSize !== undefined) {
      const n = Number(body.prefs.fontSize);
      const fontSize = n === 2 || n === 3 || n === 4 || n === 5 ? n : 1;
      setSetting("pref_font_size", String(fontSize));
    }
    if (body.prefs.tableDensity !== undefined) {
      setSetting("pref_table_density", parseTableDensity(body.prefs.tableDensity));
    }
    if (body.prefs.excludedCategoryColor !== undefined) {
      const raw = String(body.prefs.excludedCategoryColor || "").trim();
      const hex = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(raw) ? raw.toLowerCase() : "";
      const normalized =
        hex.length === 4
          ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`
          : hex;
      if (normalized) setSetting("pref_excluded_category_color", normalized);
    }
    if (body.prefs.autoLockMinutes !== undefined) {
      setAutoLockMinutes(Number(body.prefs.autoLockMinutes));
    }
    if (body.prefs.chatBubbleWidth !== undefined) {
      setSetting(
        "pref_chat_bubble_width",
        String(parseChatBubbleWidth(body.prefs.chatBubbleWidth)),
      );
    }
    if (body.prefs.chatProgressStyle !== undefined) {
      setSetting(
        "pref_chat_progress_style",
        parseChatProgressStyle(body.prefs.chatProgressStyle),
      );
    }
    if (body.prefs.askChatProvider !== undefined) {
      setSetting(
        "pref_ask_chat_provider",
        parseAskChatProvider(body.prefs.askChatProvider),
      );
    }
    if (body.prefs.dateFormat !== undefined) {
      setSetting("pref_date_format", serializeDateFormat(body.prefs.dateFormat));
    }
    if (body.prefs.txPageSize !== undefined) {
      setSetting(TX_PAGE_SIZE_STORE, String(parseTxPageSize(body.prefs.txPageSize)));
    }
  }

  if (body.clearCache) {
    // Soft local action: re-run schema extras / no-op placeholder for UI parity.
    setSetting("cache_cleared_at", String(Date.now()));
  }

  if (body.storage?.dbPath !== undefined || body.storage?.settingsPath !== undefined) {
    try {
      const current = readBootstrap();
      const settingsPath = assertSafeDbPath(
        String(body.storage.settingsPath || body.storage.dbPath || ""),
      );
      const transactionsPath =
        body.storage.transactionsPath !== undefined
          ? assertSafeDbPath(String(body.storage.transactionsPath || ""))
          : companionTransactionsPath(settingsPath);
      writeBootstrap({
        settingsPath,
        transactionsPath,
        liveTransactionsPath: transactionsPath,
        setupComplete: current.setupComplete,
      });
      reopenDb();
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : String(e) },
        { status: 400 },
      );
    }
  }

  if (body.exportCsv) {
    const rows = getDb()
      .prepare(
        `SELECT t.date, t.title, t.amount, t.account, t.notes,
                c.name AS category
         FROM ledger.transactions t
         LEFT JOIN categories c ON c.id = t.category_id
         ORDER BY t.date DESC, t.id DESC`,
      )
      .all() as {
      date: string;
      title: string;
      amount: number;
      account: string;
      notes: string;
      category: string | null;
    }[];
    const esc = (v: string) => `"${String(v).replace(/"/g, '""')}"`;
    const lines = [
      "date,title,amount,account,category,notes",
      ...rows.map(
        (r) =>
          `${esc(r.date)},${esc(r.title)},${r.amount},${esc(r.account)},${esc(r.category || "")},${esc(r.notes)}`,
      ),
    ];
    return new NextResponse(lines.join("\n"), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="finn-transactions.csv"',
      },
    });
  }

  if (body.logoDev?.publishableKey !== undefined) {
    const key = String(body.logoDev.publishableKey || "").trim();
    if (key && key !== "••••••••") {
      setSetting("logo_dev_publishable_key", key);
    } else if (key === "") {
      setSetting("logo_dev_publishable_key", "");
    }
  }

  if (body.simplefin?.setupToken) {
    try {
      await claimSetupToken(String(body.simplefin.setupToken));
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : String(e) },
        { status: 400 },
      );
    }
  }
  if (body.simplefin?.accessUrl !== undefined) {
    saveSimplefinAccessUrl(String(body.simplefin.accessUrl));
  }

  if (
    body.simplefin?.cronMinute !== undefined ||
    body.simplefin?.cronInterval !== undefined
  ) {
    const cronMinute =
      body.simplefin.cronMinute !== undefined
        ? clampCronMinute(body.simplefin.cronMinute)
        : clampCronMinute(getSetting("simplefin_cron_minute", String(DEFAULT_CRON_MINUTE)));
    const cronInterval =
      body.simplefin.cronInterval !== undefined
        ? parseCronInterval(body.simplefin.cronInterval)
        : parseCronInterval(getSetting("simplefin_cron_interval", DEFAULT_CRON_INTERVAL));
    if (body.simplefin.cronMinute !== undefined) {
      setSetting("simplefin_cron_minute", String(cronMinute));
    }
    if (body.simplefin.cronInterval !== undefined) {
      setSetting("simplefin_cron_interval", cronInterval);
    }
    setSimplefinCronSchedule({ minute: cronMinute, interval: cronInterval });
  }

  if (body.simplefin?.sync) {
    try {
      const startDate =
        body.simplefin.startDate !== undefined
          ? String(body.simplefin.startDate || "").trim()
          : undefined;
      const endDate =
        body.simplefin.endDate !== undefined
          ? String(body.simplefin.endDate || "").trim()
          : undefined;
      const result = await syncSimplefin({
        source: "manual",
        ...(startDate ? { startDate } : {}),
        ...(endDate ? { endDate } : {}),
      });
      return NextResponse.json({ ok: true, sync: result, ...payload() });
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : String(e) },
        { status: 400 },
      );
    }
  }

  return NextResponse.json(payload());
  });
}

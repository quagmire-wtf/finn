import fs from "node:fs";
import path from "node:path";
import {
  bumpSuggestionShown,
  lookupSuggestionCache,
  normalizeSuggestionTitleKey,
  rememberSuggestion,
} from "./category-suggestion-cache";
import { listMappedCreditCardDues } from "./card-liabilities";
import { getDb, getSetting, monthKey, setSetting } from "./db";
import { LEAF_TX_SQL } from "./tx-splits";
import {
  DEFAULT_ASK_COMPOSER_PREFILL,
  DEFAULT_ASK_COMPOSER_PREFILLS,
  DEFAULT_ASK_SYSTEM_PROMPT,
  MAX_ASK_COMPOSER_PREFILLS,
  type AskSystemPrompt,
} from "./ask-prompts";
import { DEFAULT_CATEGORY_SUGGEST_SYSTEM_PROMPT } from "./category-suggest-prompts";
import { DEFAULT_DUPLICATE_DETECT_SYSTEM_PROMPT } from "./duplicate-detect-prompts";

export {
  DEFAULT_ASK_COMPOSER_PREFILL,
  DEFAULT_ASK_COMPOSER_PREFILLS,
  DEFAULT_ASK_SYSTEM_PROMPT,
  MAX_ASK_COMPOSER_PREFILLS,
  type AskSystemPrompt,
} from "./ask-prompts";

export { DEFAULT_CATEGORY_SUGGEST_SYSTEM_PROMPT } from "./category-suggest-prompts";

export { DEFAULT_DUPLICATE_DETECT_SYSTEM_PROMPT } from "./duplicate-detect-prompts";

/** OpenAI-compatible chat backends only (no Anthropic SDK). */
export type AiProvider = "lmstudio" | "openrouter" | "custom";

export const AI_PROVIDERS: AiProvider[] = ["lmstudio", "openrouter", "custom"];

export type AiProviderSlot = {
  baseUrl: string;
  apiKey: string;
  model: string;
};

export type AiConfig = {
  provider: AiProvider;
  /** Root URL without a trailing slash. LM Studio: http://127.0.0.1:1234 */
  baseUrl: string;
  apiKey: string;
  model: string;
  fromFile: boolean;
  configPath: string;
};

const CONFIG_PATH = () =>
  process.env.FINN_AI_CONFIG || path.join(process.cwd(), "config", "ai-config.json");

const DEFAULTS: Record<AiProvider, { baseUrl: string; model: string; apiKey: string }> = {
  lmstudio: { baseUrl: "http://127.0.0.1:1234", model: "", apiKey: "lmstudio" },
  openrouter: {
    baseUrl: "https://openrouter.ai/api/v1",
    model: "openai/gpt-4o-mini",
    apiKey: "",
  },
  custom: { baseUrl: "http://127.0.0.1:1234", model: "", apiKey: "" },
};

const PROVIDERS_KEY = "ai_providers";

function readFileConfig(): Partial<AiConfig> | null {
  try {
    const raw = fs.readFileSync(CONFIG_PATH(), "utf8");
    const j = JSON.parse(raw);
    return j && typeof j === "object" ? j : null;
  } catch {
    return null;
  }
}

function normalizeProvider(raw: string): AiProvider {
  let provider = String(raw || "").toLowerCase();
  if (provider === "anthropic") provider = "openrouter";
  if (!(provider in DEFAULTS)) provider = "lmstudio";
  return provider as AiProvider;
}

function defaultSlot(p: AiProvider): AiProviderSlot {
  const d = DEFAULTS[p];
  return { baseUrl: d.baseUrl, apiKey: d.apiKey, model: d.model };
}

function emptyProviderMap(): Record<AiProvider, AiProviderSlot> {
  return {
    lmstudio: defaultSlot("lmstudio"),
    openrouter: defaultSlot("openrouter"),
    custom: defaultSlot("custom"),
  };
}

function parseProviderMap(raw: string): Record<AiProvider, AiProviderSlot> | null {
  try {
    const j = JSON.parse(raw);
    if (!j || typeof j !== "object") return null;
    const out = emptyProviderMap();
    for (const p of AI_PROVIDERS) {
      const slot = (j as Record<string, unknown>)[p];
      if (!slot || typeof slot !== "object") continue;
      const s = slot as Record<string, unknown>;
      out[p] = {
        baseUrl: String(s.baseUrl ?? out[p].baseUrl)
          .trim()
          .replace(/\/+$/, "") || out[p].baseUrl,
        apiKey: String(s.apiKey ?? out[p].apiKey).trim(),
        model: String(s.model ?? out[p].model).trim(),
      };
    }
    return out;
  } catch {
    return null;
  }
}

function writeProviderMap(map: Record<AiProvider, AiProviderSlot>) {
  setSetting(PROVIDERS_KEY, JSON.stringify(map));
  // Keep legacy flat keys in sync with the active provider for older readers.
  const active = normalizeProvider(getSetting("ai_provider", "lmstudio"));
  const slot = map[active];
  setSetting("ai_base_url", slot.baseUrl);
  setSetting("ai_api_key", slot.apiKey);
  setSetting("ai_model", slot.model);
}

/**
 * All saved provider slots. Migrates legacy single-key settings into the active
 * provider once, then keeps each provider's URL/key/model independently.
 */
export function loadAiProviderMap(): Record<AiProvider, AiProviderSlot> {
  const existing = parseProviderMap(getSetting(PROVIDERS_KEY, ""));
  if (existing) return existing;

  const map = emptyProviderMap();
  const active = normalizeProvider(getSetting("ai_provider", "lmstudio"));
  const legacyUrl = getSetting("ai_base_url", "").trim().replace(/\/+$/, "");
  const legacyKey = getSetting("ai_api_key", "").trim();
  const legacyModel = getSetting("ai_model", "").trim();
  if (legacyUrl || legacyKey || legacyModel) {
    map[active] = {
      baseUrl: legacyUrl || map[active].baseUrl,
      apiKey: legacyKey || map[active].apiKey,
      model: legacyModel || map[active].model,
    };
  }
  // Seed from file config into active slot when present.
  const file = readFileConfig();
  if (file) {
    const fp = file.provider ? normalizeProvider(file.provider) : active;
    map[fp] = {
      baseUrl: String(file.baseUrl || map[fp].baseUrl)
        .trim()
        .replace(/\/+$/, "") || map[fp].baseUrl,
      apiKey: String(file.apiKey || map[fp].apiKey).trim() || map[fp].apiKey,
      model: String(file.model || map[fp].model).trim(),
    };
  }
  writeProviderMap(map);
  return map;
}

export function loadAiConfig(): AiConfig {
  const file = readFileConfig() || {};
  const envProvider = process.env.FINN_AI_PROVIDER;
  const provider = normalizeProvider(
    envProvider || file.provider || getSetting("ai_provider", "lmstudio"),
  );
  const map = loadAiProviderMap();
  const slot = map[provider];
  const baseUrl = String(
    process.env.FINN_AI_BASE_URL || slot.baseUrl || DEFAULTS[provider].baseUrl,
  )
    .trim()
    .replace(/\/+$/, "");
  const apiKey = String(
    process.env.FINN_AI_KEY || slot.apiKey || DEFAULTS[provider].apiKey,
  ).trim();
  const model = String(
    process.env.FINN_AI_MODEL || slot.model || DEFAULTS[provider].model,
  ).trim();
  return {
    provider,
    baseUrl,
    apiKey: apiKey || (provider === "lmstudio" ? "lmstudio" : ""),
    model,
    fromFile: !!readFileConfig(),
    configPath: CONFIG_PATH(),
  };
}

/**
 * Config for a specific provider slot (e.g. the Ask chatbox switched providers without
 * changing Settings). The active provider keeps its env/file overrides.
 */
export function loadAiConfigFor(provider?: string | null): AiConfig {
  const active = loadAiConfig();
  if (!provider) return active;
  const p = normalizeProvider(provider);
  if (p === active.provider) return active;
  const slot = loadAiProviderMap()[p];
  const apiKey = slot.apiKey || DEFAULTS[p].apiKey;
  return {
    provider: p,
    baseUrl: (slot.baseUrl || DEFAULTS[p].baseUrl).trim().replace(/\/+$/, ""),
    apiKey: apiKey || (p === "lmstudio" ? "lmstudio" : ""),
    model: slot.model || DEFAULTS[p].model,
    fromFile: active.fromFile,
    configPath: active.configPath,
  };
}

/**
 * Save active provider and/or fields for a provider slot.
 * Changing `provider` only flips the active flag; URL/key/model writes go to
 * that provider's slot (or the current active one if provider omitted).
 */
export function saveAiConfig(partial: Partial<AiConfig>) {
  const map = loadAiProviderMap();
  if (partial.provider) {
    const next = normalizeProvider(partial.provider);
    setSetting("ai_provider", next);
  }
  const target = normalizeProvider(
    partial.provider || getSetting("ai_provider", "lmstudio"),
  );
  const slot = { ...map[target] };
  if (partial.baseUrl !== undefined) {
    slot.baseUrl = partial.baseUrl.trim().replace(/\/+$/, "") || DEFAULTS[target].baseUrl;
  }
  if (partial.apiKey !== undefined) slot.apiKey = partial.apiKey.trim();
  if (partial.model !== undefined) slot.model = partial.model.trim();
  map[target] = slot;
  writeProviderMap(map);
  return loadAiConfig();
}

/** Per-provider snapshot for Settings / Data quality UI (includes stored keys; vault must be unlocked). */
export function listAiProviderConfigsForUi(): Record<
  AiProvider,
  { baseUrl: string; model: string; apiKey: string; hasKey: boolean }
> {
  const map = loadAiProviderMap();
  const out = {} as Record<
    AiProvider,
    { baseUrl: string; model: string; apiKey: string; hasKey: boolean }
  >;
  for (const p of AI_PROVIDERS) {
    const slot = map[p];
    const apiKey = slot.apiKey || "";
    out[p] = {
      baseUrl: slot.baseUrl,
      model: slot.model,
      apiKey,
      hasKey: !!apiKey,
    };
  }
  return out;
}

export function chatUrl(baseUrl: string) {
  const root = baseUrl.replace(/\/+$/, "");
  if (root.endsWith("/v1")) return `${root}/chat/completions`;
  return `${root}/v1/chat/completions`;
}

function modelsUrl(baseUrl: string) {
  const root = baseUrl.replace(/\/+$/, "");
  if (root.endsWith("/v1")) return `${root}/models`;
  return `${root}/v1/models`;
}

export type AiModelOption = { id: string; label: string; loaded: boolean };

export function askHeaders(cfg: AiConfig) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
  if (cfg.provider === "openrouter") {
    headers["HTTP-Referer"] = "http://127.0.0.1:1688";
    headers["X-Title"] = "Finn";
  }
  return headers;
}

function modelListHeaders(cfg: AiConfig): Record<string, string> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
  if (cfg.provider === "openrouter") {
    headers["HTTP-Referer"] = "http://127.0.0.1:1688";
    headers["X-Title"] = "Finn";
  }
  return headers;
}

function normalizeOpenAiModels(rows: unknown[]): AiModelOption[] {
  const out: AiModelOption[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const m = row as {
      id?: string;
      name?: string;
      display_name?: string;
      owned_by?: string;
    };
    const id = String(m.id || "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const label = String(m.name || m.display_name || m.id || "").trim() || id;
    out.push({ id, label, loaded: true });
  }
  return out;
}

/** Models exposed by the configured OpenAI-compatible provider (LM Studio, OpenRouter, custom). */
export async function listProviderModels(
  cfg = loadAiConfig(),
  opts?: { timeoutMs?: number },
): Promise<AiModelOption[]> {
  if (!cfg.baseUrl) return [];
  const headers = modelListHeaders(cfg);
  const timeoutMs =
    opts?.timeoutMs ?? (cfg.provider === "openrouter" ? 12_000 : 5_000);

  // LM Studio native catalog (includes loaded_instances).
  if (cfg.provider === "lmstudio" || cfg.provider === "custom") {
    try {
      const res = await fetch(`${cfg.baseUrl.replace(/\/+$/, "")}/api/v1/models`, {
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) {
        const data = await res.json();
        const rows = Array.isArray(data?.models) ? data.models : [];
        const mapped = rows
          .filter((m: { type?: string }) => !m.type || m.type === "llm")
          .map(
            (m: {
              key?: string;
              id?: string;
              display_name?: string;
              loaded_instances?: unknown[];
            }) => ({
              id: String(m.key || m.id || ""),
              label: String(m.display_name || m.key || m.id || ""),
              loaded: Array.isArray(m.loaded_instances) && m.loaded_instances.length > 0,
            }),
          )
          .filter((m: { id: string }) => m.id);
        if (mapped.length) return mapped;
      }
    } catch {
      /* fall through to OpenAI-compatible /models */
    }
  }

  try {
    const res = await fetch(modelsUrl(cfg.baseUrl), {
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return [];
    const data = await res.json();
    const rows = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : [];
    return normalizeOpenAiModels(rows);
  } catch {
    return [];
  }
}

/** @deprecated Prefer listProviderModels: kept for existing imports. */
export async function listLmStudioModels(cfg = loadAiConfig()) {
  return listProviderModels(cfg);
}

export type AiConnectionTestResult = {
  ok: boolean;
  message: string;
  latencyMs: number;
  models: AiModelOption[];
  model?: string;
};

/**
 * Probe the provider: list models, then (when a model id is set) send a tiny chat completion.
 * Uses draft overrides from Settings when provided.
 */
export async function testAiConnection(cfg = loadAiConfig()): Promise<AiConnectionTestResult> {
  const started = Date.now();
  if (!cfg.baseUrl.trim()) {
    return {
      ok: false,
      message: "Set a base URL first.",
      latencyMs: 0,
      models: [],
    };
  }
  if (cfg.provider === "openrouter" && !cfg.apiKey.trim()) {
    return {
      ok: false,
      message: "Add an OpenRouter API key before testing.",
      latencyMs: 0,
      models: [],
    };
  }

  let models: AiModelOption[] = [];
  try {
    models = await listProviderModels(cfg);
  } catch (e) {
    return {
      ok: false,
      message: e instanceof Error ? e.message : String(e),
      latencyMs: Date.now() - started,
      models: [],
    };
  }

  if (!cfg.model.trim()) {
    if (!models.length) {
      return {
        ok: false,
        message: `Reached ${cfg.baseUrl}, but no models were returned. Is the provider running and the URL correct?`,
        latencyMs: Date.now() - started,
        models,
      };
    }
    return {
      ok: true,
      message: `Connected: ${models.length} model${models.length === 1 ? "" : "s"} available. Pick one to finish setup.`,
      latencyMs: Date.now() - started,
      models,
    };
  }

  const timeoutMs = 20_000;
  let res: Response;
  try {
    res = await fetch(chatUrl(cfg.baseUrl), {
      method: "POST",
      headers: askHeaders(cfg),
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        model: cfg.model,
        temperature: 0,
        max_tokens: 1,
        messages: [{ role: "user", content: "ping" }],
      }),
    });
  } catch (e) {
    const err = mapFetchError(e, cfg, timeoutMs);
    return {
      ok: false,
      message: err.message,
      latencyMs: Date.now() - started,
      models,
      model: cfg.model,
    };
  }

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    return {
      ok: false,
      message: `Chat probe failed (${res.status})${body ? `: ${body.slice(0, 180)}` : ""}`,
      latencyMs: Date.now() - started,
      models,
      model: cfg.model,
    };
  }

  const latencyMs = Date.now() - started;
  const loadedHint =
    cfg.provider === "lmstudio" && models.some((m) => m.id === cfg.model && m.loaded)
      ? " (loaded)"
      : "";
  return {
    ok: true,
    message: `Connected to ${cfg.provider} · ${cfg.model}${loadedHint} · ${latencyMs}ms`,
    latencyMs,
    models,
    model: cfg.model,
  };
}

/** Compact snapshot of ledger facts the advisor may use (keeps Ask fast). */
export function ledgerContext(months = 6) {
  const db = getDb();
  const cats = db
    .prepare("SELECT name, kind, excluded FROM categories ORDER BY sort, name")
    .all() as { name: string; kind: string; excluded: number }[];
  const start = new Date();
  start.setMonth(start.getMonth() - (months - 1));
  start.setDate(1);
  const startKey = monthKey(start);

  const byMonth = db
    .prepare(
      `SELECT substr(t.date, 1, 7) AS month,
              SUM(CASE WHEN t.amount < 0 THEN -t.amount ELSE 0 END) AS spent,
              SUM(CASE WHEN t.amount > 0 THEN t.amount ELSE 0 END) AS income,
              COUNT(*) AS n
       FROM ledger.transactions t
       LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.date >= ?
         AND COALESCE(c.excluded, 0) = 0
         AND ${LEAF_TX_SQL}
       GROUP BY substr(t.date, 1, 7)
       ORDER BY month`,
    )
    .all(`${startKey}-01`) as { month: string; spent: number; income: number; n: number }[];

  const byCategory = db
    .prepare(
      `SELECT c.name, c.kind, c.excluded,
              SUM(CASE WHEN t.amount < 0 THEN -t.amount ELSE 0 END) AS spent,
              COUNT(*) AS n
       FROM ledger.transactions t
       JOIN categories c ON c.id = t.category_id
       WHERE t.date >= ? AND ${LEAF_TX_SQL}
       GROUP BY c.id
       ORDER BY spent DESC
       LIMIT 25`,
    )
    .all(`${startKey}-01`) as {
    name: string;
    kind: string;
    excluded: number;
    spent: number;
    n: number;
  }[];

  const thisMonth = monthKey();
  const budgets = db
    .prepare(
      `SELECT c.name, b.amount AS threshold,
              COALESCE((
                SELECT SUM(CASE WHEN t.amount < 0 THEN -t.amount ELSE 0 END)
                FROM ledger.transactions t
                WHERE t.category_id = b.category_id AND substr(t.date, 1, 7) = ?
                  AND ${LEAF_TX_SQL}
              ), 0) AS spent
       FROM budgets b
       JOIN categories c ON c.id = b.category_id
       WHERE b.amount > 0 AND COALESCE(c.excluded, 0) = 0
       ORDER BY c.sort, c.name`,
    )
    .all(thisMonth) as { name: string; threshold: number; spent: number }[];

  const recent = db
    .prepare(
      `SELECT t.date, t.title, t.amount,
              COALESCE(c.name, 'Uncategorized') AS category,
              COALESCE(c.excluded, 0) AS excluded
       FROM ledger.transactions t
       LEFT JOIN categories c ON c.id = t.category_id
       WHERE ${LEAF_TX_SQL}
       ORDER BY t.date DESC, t.id DESC
       LIMIT 20`,
    )
    .all() as {
    date: string;
    title: string;
    amount: number;
    category: string;
    excluded: number;
  }[];

  const recurring = db
    .prepare(
      `SELECT t.title, COUNT(*) AS n,
              ROUND(AVG(ABS(t.amount)), 2) AS avg_amount,
              MAX(t.date) AS last_seen
       FROM ledger.transactions t
       WHERE ${LEAF_TX_SQL}
       GROUP BY lower(t.title)
       HAVING n >= 3
       ORDER BY n DESC
       LIMIT 12`,
    )
    .all() as {
    title: string;
    n: number;
    avg_amount: number;
    last_seen: string;
  }[];

  return {
    today: new Date().toISOString().slice(0, 10),
    currency: "USD",
    categories: cats.map((c) => ({
      name: c.name,
      kind: c.kind,
      excluded: !!c.excluded,
    })),
    months: byMonth.map((m) => ({
      month: m.month,
      spent: Math.round(m.spent * 100) / 100,
      income: Math.round(m.income * 100) / 100,
      n: m.n,
    })),
    spending_by_category: byCategory.map((c) => ({
      name: c.name,
      kind: c.kind,
      excluded: !!c.excluded,
      spent: Math.round(c.spent * 100) / 100,
      n: c.n,
    })),
    budgets_this_month: budgets.map((b) => ({
      category: b.name,
      threshold: b.threshold,
      spent: Math.round(b.spent * 100) / 100,
      remaining: Math.round((b.threshold - b.spent) * 100) / 100,
      over: b.spent > b.threshold,
    })),
    likely_recurring: recurring.map((r) => ({
      title: r.title,
      n: r.n,
      avg_amount: r.avg_amount,
      last_seen: r.last_seen,
    })),
    recent_transactions: recent.map((t) => ({
      date: t.date,
      title: t.title,
      amount: Math.round(t.amount * 100) / 100,
      excluded: !!t.excluded,
      category: t.category,
    })),
    card_dues: listMappedCreditCardDues(),
  };
}

function newAskPromptId() {
  return `asp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function parseJsonArray(raw: string): unknown[] | null {
  if (!raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function normalizePrefills(list: unknown[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    const text = String(item ?? "").trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
    if (out.length >= MAX_ASK_COMPOSER_PREFILLS) break;
  }
  return out;
}

function normalizeSystemPrompts(list: unknown[]): AskSystemPrompt[] {
  const out: AskSystemPrompt[] = [];
  const seenIds = new Set<string>();
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const name = String(row.name ?? "").trim() || "Untitled";
    const body = String(row.body ?? "").trim();
    if (!body) continue;
    let id = String(row.id ?? "").trim();
    if (!id || seenIds.has(id)) id = newAskPromptId();
    seenIds.add(id);
    out.push({ id, name, body });
  }
  return out;
}

function defaultSystemPrompts(): AskSystemPrompt[] {
  return [{ id: newAskPromptId(), name: "Default", body: DEFAULT_ASK_SYSTEM_PROMPT }];
}

function migrateComposerPrefills(): string[] {
  const legacy = getSetting("ask_composer_prefill", "").trim();
  if (legacy) return normalizePrefills([legacy]);
  return [...DEFAULT_ASK_COMPOSER_PREFILLS];
}

function migrateSystemPrompts(): { prompts: AskSystemPrompt[]; activeId: string } {
  const legacy = getSetting("ask_system_prompt", "").trim();
  const prompts = defaultSystemPrompts();
  if (legacy && legacy !== DEFAULT_ASK_SYSTEM_PROMPT) {
    prompts[0] = { ...prompts[0]!, body: legacy };
  }
  return { prompts, activeId: prompts[0]!.id };
}

export function loadAskComposerPrefills(): string[] {
  const raw = getSetting("ask_composer_prefills", "");
  const parsed = parseJsonArray(raw);
  if (parsed) {
    const list = normalizePrefills(parsed);
    if (list.length) return list;
  }
  const migrated = migrateComposerPrefills();
  setSetting("ask_composer_prefills", JSON.stringify(migrated));
  return migrated;
}

export function saveAskComposerPrefills(list: unknown): string[] {
  const normalized = normalizePrefills(Array.isArray(list) ? list : []);
  const next = normalized.length ? normalized : [...DEFAULT_ASK_COMPOSER_PREFILLS];
  setSetting("ask_composer_prefills", JSON.stringify(next));
  return next;
}

/** @deprecated Prefer loadAskComposerPrefills: kept for single-string callers. */
export function loadAskComposerPrefill() {
  return loadAskComposerPrefills()[0] || DEFAULT_ASK_COMPOSER_PREFILL;
}

/** @deprecated Prefer saveAskComposerPrefills. */
export function saveAskComposerPrefill(text: string) {
  const next = String(text || "").trim();
  return saveAskComposerPrefills(next ? [next] : DEFAULT_ASK_COMPOSER_PREFILLS)[0]!;
}

export function loadAskSystemPrompts(): {
  prompts: AskSystemPrompt[];
  activeId: string;
} {
  const raw = getSetting("ask_system_prompts", "");
  const parsed = parseJsonArray(raw);
  const prompts = parsed ? normalizeSystemPrompts(parsed) : [];
  if (!prompts.length) {
    const migrated = migrateSystemPrompts();
    setSetting("ask_system_prompts", JSON.stringify(migrated.prompts));
    setSetting("ask_system_prompt_id", migrated.activeId);
    return migrated;
  }

  let activeId = getSetting("ask_system_prompt_id", "").trim();
  if (!activeId || !prompts.some((p) => p.id === activeId)) {
    activeId = prompts[0]!.id;
    setSetting("ask_system_prompt_id", activeId);
  }
  return { prompts, activeId };
}

export function saveAskSystemPrompts(
  list: unknown,
  activeId?: string | null,
): { prompts: AskSystemPrompt[]; activeId: string } {
  let prompts = normalizeSystemPrompts(Array.isArray(list) ? list : []);
  if (!prompts.length) prompts = defaultSystemPrompts();
  let nextActive = String(activeId ?? getSetting("ask_system_prompt_id", "")).trim();
  if (!nextActive || !prompts.some((p) => p.id === nextActive)) {
    nextActive = prompts[0]!.id;
  }
  setSetting("ask_system_prompts", JSON.stringify(prompts));
  setSetting("ask_system_prompt_id", nextActive);
  // Keep legacy single-key in sync for older readers.
  const active = prompts.find((p) => p.id === nextActive) || prompts[0]!;
  setSetting("ask_system_prompt", active.body);
  return { prompts, activeId: nextActive };
}

export function setActiveAskSystemPrompt(id: string): {
  prompts: AskSystemPrompt[];
  activeId: string;
} {
  const { prompts } = loadAskSystemPrompts();
  return saveAskSystemPrompts(prompts, id);
}

/** Active system prompt body used by askAdvisor / streams. */
export function loadAskSystemPrompt() {
  const { prompts, activeId } = loadAskSystemPrompts();
  const active = prompts.find((p) => p.id === activeId) || prompts[0];
  return active?.body || DEFAULT_ASK_SYSTEM_PROMPT;
}

export function saveAskSystemPrompt(prompt: string) {
  const { prompts, activeId } = loadAskSystemPrompts();
  const nextBody = String(prompt || "").trim() || DEFAULT_ASK_SYSTEM_PROMPT;
  const updated = prompts.map((p) => (p.id === activeId ? { ...p, body: nextBody } : p));
  saveAskSystemPrompts(updated, activeId);
  return loadAskSystemPrompt();
}

function migratePromptListBody(listKey: string, activeIdKey: string): string | null {
  const raw = getSetting(listKey, "");
  const parsed = parseJsonArray(raw);
  if (!parsed?.length) return null;
  const activeId = getSetting(activeIdKey, "").trim();
  const rows = parsed.filter((row): row is { id?: unknown; body?: unknown } =>
    Boolean(row && typeof row === "object"),
  );
  const active =
    rows.find((p) => String(p.id || "").trim() === activeId) || rows[0] || null;
  const body = String(active?.body || "").trim();
  return body || null;
}

/** System prompt body used by suggestCategories. */
export function loadCategorySuggestSystemPrompt() {
  const single = getSetting("category_suggest_system_prompt", "").trim();
  if (single) return single;
  const migrated = migratePromptListBody(
    "category_suggest_system_prompts",
    "category_suggest_system_prompt_id",
  );
  if (migrated) {
    setSetting("category_suggest_system_prompt", migrated);
    return migrated;
  }
  return DEFAULT_CATEGORY_SUGGEST_SYSTEM_PROMPT;
}

export function saveCategorySuggestSystemPrompt(prompt: string) {
  const next = String(prompt || "").trim() || DEFAULT_CATEGORY_SUGGEST_SYSTEM_PROMPT;
  setSetting("category_suggest_system_prompt", next);
  return next;
}

/** System prompt body used by AI duplicate matching. */
export function loadDuplicateDetectSystemPrompt() {
  const single = getSetting("duplicate_detect_system_prompt", "").trim();
  if (single) return single;
  const migrated = migratePromptListBody(
    "duplicate_detect_system_prompts",
    "duplicate_detect_system_prompt_id",
  );
  if (migrated) {
    setSetting("duplicate_detect_system_prompt", migrated);
    return migrated;
  }
  return DEFAULT_DUPLICATE_DETECT_SYSTEM_PROMPT;
}

export function saveDuplicateDetectSystemPrompt(prompt: string) {
  const next = String(prompt || "").trim() || DEFAULT_DUPLICATE_DETECT_SYSTEM_PROMPT;
  setSetting("duplicate_detect_system_prompt", next);
  return next;
}

export type { ChatTurn, AskStreamEvent } from "@/lib/ask-types";
import type { ChatTurn, AskStreamEvent } from "@/lib/ask-types";

/** Reasoning models spend this budget on thinking + answer together. */
const ASK_TIMEOUT_MS = 180_000;
const ASK_MAX_TOKENS = 8192;
const SUGGEST_MAX_TOKENS = 4096;

/** Optional knobs some OpenAI-compatible servers honor to skip chain-of-thought. */
function reasoningOffExtras() {
  return {
    reasoning_effort: "none",
    enable_thinking: false,
    chat_template_kwargs: { enable_thinking: false },
  };
}

function turnText(content: ChatTurn["content"]): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((p) => (p && p.type === "text" ? p.text : ""))
    .filter(Boolean)
    .join("\n");
}

function buildAskMessages(question: string, history: ChatTurn[] = []) {
  const facts = ledgerContext(6);
  const system = loadAskSystemPrompt();
  const prior = history
    .filter((m) => {
      if (m.role !== "user" && m.role !== "assistant") return false;
      return !!turnText(m.content).trim();
    })
    .slice(-6)
    .map((m) => {
      const text = turnText(m.content).trim();
      return {
        role: m.role as "user" | "assistant",
        content:
          m.role === "assistant" && text.length > 1200 ? `${text.slice(0, 1200)}…` : text,
      };
    });

  return [
    { role: "system" as const, content: system },
    {
      role: "user" as const,
      content: `Ledger snapshot (JSON):\n${JSON.stringify(facts)}\n\nUse this snapshot for the conversation.`,
    },
    ...prior,
    { role: "user" as const, content: question },
  ];
}

export function mapFetchError(e: unknown, cfg: AiConfig, timeoutMs = ASK_TIMEOUT_MS): Error {
  const name = e instanceof Error ? e.name : "";
  const msg = e instanceof Error ? e.message : String(e);
  if (name === "TimeoutError" || name === "AbortError" || /aborted|timeout/i.test(msg)) {
    return new Error(
      `Request timed out after ${Math.round(timeoutMs / 1000)}s. Check that ${cfg.provider} is running at ${cfg.baseUrl} and the model is loaded.`,
    );
  }
  if (/fetch failed|ECONNREFUSED|ENOTFOUND|network/i.test(msg)) {
    return new Error(
      `Could not reach the model at ${cfg.baseUrl}. Is ${cfg.provider === "lmstudio" ? "LM Studio" : "the AI server"} running?`,
    );
  }
  return e instanceof Error ? e : new Error(msg);
}

export function emptyAnswerAfterThinking(finishReason?: string | null) {
  const truncated = finishReason === "length";
  return truncated
    ? "(No final answer: reasoning used the full token budget. Try a higher limit, or turn off thinking for this model in LM Studio.)"
    : "(No final answer: see thinking. If this keeps happening, raise max tokens or disable reasoning for the model.)";
}

/** Split model output that wraps private thoughts in <think>…</think> (common on local models). */
export function splitThinkTags(raw: string): { thinking: string; content: string } {
  const thinkingParts: string[] = [];
  let content = String(raw || "");
  content = content.replace(/<think>([\s\S]*?)<\/think>/gi, (_m, inner: string) => {
    thinkingParts.push(String(inner || "").trim());
    return "";
  });
  content = content.replace(/<thinking>([\s\S]*?)<\/thinking>/gi, (_m, inner: string) => {
    thinkingParts.push(String(inner || "").trim());
    return "";
  });
  // Unclosed think block at the end (still streaming).
  const open = content.match(/<think>([\s\S]*)$/i) || content.match(/<thinking>([\s\S]*)$/i);
  if (open) {
    thinkingParts.push(String(open[1] || "").trim());
    content = content.slice(0, open.index);
  }
  return {
    thinking: thinkingParts.filter(Boolean).join("\n\n").trim(),
    content: content.trim(),
  };
}

/**
 * Incremental parser for streamed tokens that may include <think> blocks.
 * Emits only newly completed thinking/content slices.
 */
export function createThinkStreamParser() {
  let buf = "";
  let inThink = false;

  return {
    push(chunk: string): { thinking: string; content: string } {
      buf += chunk;
      let thinking = "";
      let content = "";

      while (buf.length) {
        if (!inThink) {
          const start =
            buf.search(/<think>/i) >= 0
              ? buf.search(/<think>/i)
              : buf.search(/<thinking>/i);
          if (start < 0) {
            // Keep a short tail in case a tag is split across chunks.
            if (buf.length > 16) {
              content += buf.slice(0, -16);
              buf = buf.slice(-16);
            }
            break;
          }
          content += buf.slice(0, start);
          const tagMatch = buf.slice(start).match(/^<\/?think(?:ing)?>/i);
          const tagLen = tagMatch ? tagMatch[0].length : 7;
          // Opening tag only.
          if (/^<think(?:ing)?>/i.test(buf.slice(start))) {
            buf = buf.slice(start + tagLen);
            inThink = true;
          } else {
            // Stray close tag: drop it.
            buf = buf.slice(start + tagLen);
          }
        } else {
          const endThink = buf.search(/<\/think>/i);
          const endThinking = buf.search(/<\/thinking>/i);
          const end =
            endThink >= 0 && (endThinking < 0 || endThink < endThinking)
              ? endThink
              : endThinking;
          if (end < 0) {
            if (buf.length > 16) {
              thinking += buf.slice(0, -16);
              buf = buf.slice(-16);
            }
            break;
          }
          thinking += buf.slice(0, end);
          const close = buf.slice(end).match(/^<\/think(?:ing)?>/i);
          buf = buf.slice(end + (close ? close[0].length : 8));
          inThink = false;
        }
      }

      return { thinking, content };
    },
    flush(): { thinking: string; content: string } {
      if (!buf) return { thinking: "", content: "" };
      if (inThink) {
        const thinking = buf;
        buf = "";
        return { thinking, content: "" };
      }
      const content = buf;
      buf = "";
      return { thinking: "", content };
    },
  };
}

export function ensureAskConfig(overrides?: {
  provider?: string;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
}) {
  const cfg = loadAiConfigFor(overrides?.provider);
  const next = {
    ...cfg,
    baseUrl: overrides?.baseUrl?.trim() || cfg.baseUrl,
    apiKey: overrides?.apiKey != null ? String(overrides.apiKey) : cfg.apiKey,
    model: overrides?.model?.trim() || cfg.model,
  };
  if (!next.model) throw new Error("Set an AI model in Settings (or config/ai-config.json).");
  if (!next.apiKey && next.provider === "openrouter") {
    throw new Error("Add an OpenRouter API key in Settings.");
  }
  return next;
}

/**
 * One-shot OpenAI-compatible chat that expects a JSON object in the reply.
 * Used by duplicate verification and similar structured tasks.
 */
export async function completeJsonChat(opts: {
  system: string;
  user: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}): Promise<{ raw: string; parsed: unknown; model: string; provider: string }> {
  const cfg = ensureAskConfig();
  const timeoutMs = opts.timeoutMs ?? 60_000;
  const maxTokens = opts.maxTokens ?? 512;
  const messages = [
    { role: "system" as const, content: opts.system },
    { role: "user" as const, content: opts.user },
  ];
  const baseBody = {
    model: cfg.model,
    temperature: opts.temperature ?? 0,
    max_tokens: maxTokens,
    messages,
  };

  let res: Response;
  try {
    res = await fetch(chatUrl(cfg.baseUrl), {
      method: "POST",
      headers: askHeaders(cfg),
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({ ...baseBody, ...reasoningOffExtras() }),
    });
    if (res.status === 400) {
      res = await fetch(chatUrl(cfg.baseUrl), {
        method: "POST",
        headers: askHeaders(cfg),
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify(baseBody),
      });
    }
  } catch (e) {
    throw mapFetchError(e, cfg, timeoutMs);
  }

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Chat failed (${res.status})${body ? `: ${body.slice(0, 180)}` : ""}`);
  }

  const data = (await res.json()) as {
    choices?: { message?: { content?: string }; finish_reason?: string }[];
  };
  const raw = String(data.choices?.[0]?.message?.content || "");
  if (!raw.trim()) {
    throw new Error(emptyAnswerAfterThinking(data.choices?.[0]?.finish_reason));
  }
  return {
    raw,
    parsed: extractJsonObject(raw),
    model: cfg.model,
    provider: cfg.provider,
  };
}

export type CategorySuggestionInput = {
  id: number;
  date: string;
  title: string;
  amount: number;
  account: string;
  notes?: string;
};

export type CategorySuggestion = {
  transaction_id: number;
  category_id: number;
  category_name: string;
  category_icon: string;
  confidence: number;
  source: "cache" | "history" | "ai";
};

export type SuggestCategoriesDebug = {
  aiCalled: boolean;
  model?: string;
  provider?: string;
  system?: string;
  user?: string;
  /** Structured request payload sent to the model (categories + transactions). */
  request?: unknown;
  /** Raw model text (content or reasoning fallback). */
  responseRaw?: string;
  /** Parsed JSON from the model when available. */
  response?: unknown;
  /** Transactions included in the model request (empty when AI was skipped). */
  transactions?: {
    id: number;
    date: string;
    title: string;
    amount: number;
    account: string;
    notes: string;
    prior_category: { id: number; name: string; times: number } | null;
  }[];
  categoryCount?: number;
  resolved: {
    transaction_id: number;
    via: "cache" | "history" | "ai" | "none";
    title: string;
    notes: string;
  }[];
};

export type SuggestCategoriesResult = {
  suggestions: CategorySuggestion[];
  debug: SuggestCategoriesDebug;
};

const SUGGEST_TIMEOUT_MS = 120_000;

function extractJsonObject(raw: string): unknown {
  const cleaned = splitThinkTags(String(raw || "")).content.trim();
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : cleaned).trim();
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new Error("Model did not return valid JSON.");
  }
}

/** Prior category for a transaction title from the user's own ledger (most frequent match). */
function historyCategoryHints(titles: string[]) {
  const db = getDb();
  const unique = [...new Set(titles.map((p) => normalizeSuggestionTitleKey(p)).filter(Boolean))];
  const hints = new Map<string, { category_id: number; category_name: string; category_icon: string; n: number }>();
  if (!unique.length) return hints;

  const stmt = db.prepare(
    `SELECT c.id AS category_id, c.name AS category_name, c.icon AS category_icon, COUNT(*) AS n
     FROM ledger.transactions t
     JOIN categories c ON c.id = t.category_id
     WHERE lower(trim(t.title)) = ? AND t.category_id IS NOT NULL AND ${LEAF_TX_SQL}
     GROUP BY c.id
     ORDER BY n DESC, c.sort, c.name
     LIMIT 1`,
  );

  for (const title of unique) {
    const row = stmt.get(title) as
      | { category_id: number; category_name: string; category_icon: string; n: number }
      | undefined;
    if (row?.category_id) {
      hints.set(title, {
        category_id: Number(row.category_id),
        category_name: String(row.category_name),
        category_icon: String(row.category_icon || "📦"),
        n: Number(row.n) || 0,
      });
    }
  }
  return hints;
}

/**
 * Suggest a category for each transaction.
 * Order: title cache (AI/user memory) → strong ledger history → batched AI call.
 * When notes are present, skip title-only cache/history so the model can use them.
 */
export async function suggestCategories(
  inputs: CategorySuggestionInput[],
): Promise<SuggestCategoriesResult> {
  const emptyDebug = (resolved: SuggestCategoriesDebug["resolved"] = []): SuggestCategoriesDebug => ({
    aiCalled: false,
    resolved,
  });
  const txs = inputs.filter((t) => Number.isInteger(t.id));
  if (!txs.length) return { suggestions: [], debug: emptyDebug() };

  const db = getDb();
  // Include excluded categories: the picker can assign them; filtering them out
  // here made AI miss buckets like "Electronics and Software".
  const categories = db
    .prepare(
      `SELECT id, name, icon, kind, notes, COALESCE(excluded, 0) AS excluded
       FROM categories
       ORDER BY excluded ASC, sort, name`,
    )
    .all() as {
    id: number;
    name: string;
    icon: string;
    kind: string;
    notes: string;
    excluded: number;
  }[];
  if (!categories.length) return { suggestions: [], debug: emptyDebug() };

  const byId = new Map(categories.map((c) => [c.id, c]));
  const byName = new Map(categories.map((c) => [c.name.toLowerCase(), c]));
  const hints = historyCategoryHints(txs.map((t) => t.title));
  const cache = lookupSuggestionCache(txs.map((t) => t.title));
  const noteText = (t: CategorySuggestionInput) =>
    String(t.notes || "")
      .replace(/\s+/g, " ")
      .trim();
  const hasNotes = (t: CategorySuggestionInput) => Boolean(noteText(t));

  const out: CategorySuggestion[] = [];
  const needAi: CategorySuggestionInput[] = [];
  const cacheShownKeys: string[] = [];
  const viaById = new Map<number, SuggestCategoriesDebug["resolved"][number]["via"]>();

  for (const t of txs) {
    const titleKey = normalizeSuggestionTitleKey(t.title);
    // Notes often name the item/merchant; don't let a title-only cache override them.
    if (!hasNotes(t)) {
      const cached = titleKey ? cache.get(titleKey) : undefined;
      if (cached && byId.has(cached.category_id)) {
        out.push({
          transaction_id: t.id,
          category_id: cached.category_id,
          category_name: cached.category_name,
          category_icon: cached.category_icon,
          confidence: cached.source === "user" ? 1 : cached.confidence,
          source: "cache",
        });
        viaById.set(t.id, "cache");
        cacheShownKeys.push(titleKey);
        continue;
      }

      const hint = hints.get(titleKey);
      // Reuse a prior category when the same title was categorized at least twice.
      if (hint && hint.n >= 2 && byId.has(hint.category_id)) {
        out.push({
          transaction_id: t.id,
          category_id: hint.category_id,
          category_name: hint.category_name,
          category_icon: hint.category_icon,
          confidence: Math.min(0.95, 0.55 + hint.n * 0.05),
          source: "history",
        });
        viaById.set(t.id, "history");
        rememberSuggestion(t.title, hint.category_id, {
          source: "history",
          confidence: Math.min(0.95, 0.55 + hint.n * 0.05),
        });
        continue;
      }
    }
    needAi.push(t);
  }

  if (cacheShownKeys.length) bumpSuggestionShown(cacheShownKeys);

  const buildResolved = (): SuggestCategoriesDebug["resolved"] =>
    txs.map((t) => ({
      transaction_id: t.id,
      via: viaById.get(t.id) || (out.some((s) => s.transaction_id === t.id) ? "history" : "none"),
      title: t.title,
      notes: noteText(t).slice(0, 240),
    }));

  if (!needAi.length) {
    return {
      suggestions: out,
      debug: { aiCalled: false, categoryCount: categories.length, resolved: buildResolved() },
    };
  }

  const applyWeakHistory = () => {
    for (const t of needAi) {
      if (out.some((s) => s.transaction_id === t.id)) continue;
      const hint = hints.get(normalizeSuggestionTitleKey(t.title));
      if (hint && byId.has(hint.category_id)) {
        out.push({
          transaction_id: t.id,
          category_id: hint.category_id,
          category_name: hint.category_name,
          category_icon: hint.category_icon,
          confidence: 0.45,
          source: "history",
        });
        viaById.set(t.id, "history");
        rememberSuggestion(t.title, hint.category_id, {
          source: "history",
          confidence: 0.45,
        });
      }
    }
  };

  let cfg: AiConfig;
  try {
    cfg = ensureAskConfig();
  } catch (e) {
    applyWeakHistory();
    if (out.length) {
      return {
        suggestions: out,
        debug: { aiCalled: false, categoryCount: categories.length, resolved: buildResolved() },
      };
    }
    throw e;
  }

  const aiTransactions = needAi.map((t) => {
    const notes = noteText(t).slice(0, 240);
    const hint = hints.get(normalizeSuggestionTitleKey(t.title));
    // Notes usually describe this purchase; title-only history (e.g. Amazon ×315)
    // otherwise dominates and ignores the item. Omit prior when notes are present.
    const prior =
      !notes && hint
        ? { id: hint.category_id, name: hint.category_name, times: hint.n }
        : null;
    return {
      id: t.id,
      date: t.date,
      title: t.title,
      amount: Math.round(t.amount * 100) / 100,
      account: t.account || "",
      notes,
      prior_category: prior,
    };
  });

  const kinds = [
    ...new Set(
      categories
        .map((c) => String(c.kind || "").trim())
        .filter(Boolean),
    ),
  ].sort((a, b) => a.localeCompare(b));

  const payload = {
    kinds,
    categories: categories.map((c) => {
      const catNotes = String(c.notes || "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 120);
      return {
        id: c.id,
        name: c.name,
        icon: c.icon || "📦",
        kind: c.kind,
        excluded: !!c.excluded,
        ...(catNotes ? { notes: catNotes } : {}),
      };
    }),
    transactions: aiTransactions,
  };

  const system = loadCategorySuggestSystemPrompt();
  const user = `Categorize these transactions. Prefer notes over title when notes are present.\n${JSON.stringify(payload)}`;

  try {
    const messages = [
      { role: "system" as const, content: system },
      { role: "user" as const, content: user },
    ];
    const baseBody = {
      model: cfg.model,
      temperature: 0.1,
      max_tokens: SUGGEST_MAX_TOKENS,
      messages,
    };

    let res: Response;
    try {
      res = await fetch(chatUrl(cfg.baseUrl), {
        method: "POST",
        headers: askHeaders(cfg),
        signal: AbortSignal.timeout(SUGGEST_TIMEOUT_MS),
        // Prefer a direct JSON answer; ignored when the server doesn't support these.
        body: JSON.stringify({ ...baseBody, ...reasoningOffExtras() }),
      });
      // Some OpenAI-compatible servers 400 on unknown reasoning knobs; retry plain.
      if (res.status === 400) {
        res = await fetch(chatUrl(cfg.baseUrl), {
          method: "POST",
          headers: askHeaders(cfg),
          signal: AbortSignal.timeout(SUGGEST_TIMEOUT_MS),
          body: JSON.stringify(baseBody),
        });
      }
    } catch (e) {
      throw mapFetchError(e, cfg, SUGGEST_TIMEOUT_MS);
    }

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Model server answered ${res.status}${body ? `: ${body.slice(0, 200)}` : ""}`);
    }

    const data = await res.json();
    const message = data?.choices?.[0]?.message || {};
    const raw = String(message.content || "");
    const reasoningField = String(message.reasoning_content || message.reasoning || "").trim();
    const responseRaw = (raw || reasoningField).trim();
    // Some servers park the whole completion in reasoning when content is truncated.
    type SuggestPayload = {
      suggestions?: {
        transaction_id?: unknown;
        category_id?: unknown;
        category_name?: unknown;
        confidence?: unknown;
      }[];
    };
    let parsed: SuggestPayload | null = null;
    try {
      parsed = extractJsonObject(responseRaw) as SuggestPayload;
    } catch {
      parsed = null;
    }

    const rows = Array.isArray(parsed?.suggestions) ? parsed.suggestions : [];
    const wanted = new Set(needAi.map((t) => t.id));

    for (const row of rows) {
      const transaction_id = Number(row.transaction_id);
      if (!wanted.has(transaction_id)) continue;

      let cat = byId.get(Number(row.category_id));
      if (!cat && row.category_name) {
        cat = byName.get(String(row.category_name).trim().toLowerCase());
      }
      if (!cat) continue;

      const confidence = Math.max(0, Math.min(1, Number(row.confidence)));
      const conf = Number.isFinite(confidence) ? confidence : 0.5;
      out.push({
        transaction_id,
        category_id: cat.id,
        category_name: cat.name,
        category_icon: cat.icon || "📦",
        confidence: conf,
        source: "ai",
      });
      viaById.set(transaction_id, "ai");
      const input = needAi.find((t) => t.id === transaction_id);
      if (input) {
        rememberSuggestion(input.title, cat.id, { source: "ai", confidence: conf });
      }
      wanted.delete(transaction_id);
    }

    applyWeakHistory();
    return {
      suggestions: out,
      debug: {
        aiCalled: true,
        model: cfg.model,
        provider: cfg.provider,
        system,
        user,
        request: payload,
        responseRaw,
        response: parsed,
        transactions: aiTransactions,
        categoryCount: categories.length,
        resolved: buildResolved(),
      },
    };
  } catch (e) {
    applyWeakHistory();
    if (out.length) {
      return {
        suggestions: out,
        debug: {
          aiCalled: true,
          model: cfg.model,
          provider: cfg.provider,
          system,
          user,
          request: payload,
          transactions: aiTransactions,
          categoryCount: categories.length,
          resolved: buildResolved(),
        },
      };
    }
    throw e;
  }
}

export async function askAdvisor(question: string, history: ChatTurn[] = []) {
  const cfg = ensureAskConfig();
  const messages = buildAskMessages(question, history);

  let res: Response;
  try {
    res = await fetch(chatUrl(cfg.baseUrl), {
      method: "POST",
      headers: askHeaders(cfg),
      signal: AbortSignal.timeout(ASK_TIMEOUT_MS),
      body: JSON.stringify({
        model: cfg.model,
        temperature: 0.3,
        max_tokens: ASK_MAX_TOKENS,
        messages,
      }),
    });
  } catch (e) {
    throw mapFetchError(e, cfg);
  }

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Model server answered ${res.status}${body ? `: ${body.slice(0, 200)}` : ""}`);
  }

  const data = await res.json();
  const choice = data?.choices?.[0];
  const raw = String(choice?.message?.content || "");
  const reasoningField = String(
    choice?.message?.reasoning_content || choice?.message?.reasoning || "",
  ).trim();
  const finishReason = choice?.finish_reason != null ? String(choice.finish_reason) : null;
  const split = splitThinkTags(raw);
  const thinking = [reasoningField, split.thinking].filter(Boolean).join("\n\n").trim();
  const text = split.content.trim();
  if (!text && !thinking) throw new Error("The model returned an empty answer.");
  return {
    reply: text || emptyAnswerAfterThinking(finishReason),
    thinking,
    model: String(data?.model || cfg.model),
    provider: cfg.provider,
  };
}

/** SSE-friendly streaming Ask. Yields thinking/content deltas as they arrive. */
export async function* streamAskAdvisor(
  question: string,
  history: ChatTurn[] = [],
  signal?: AbortSignal,
): AsyncGenerator<AskStreamEvent> {
  const cfg = ensureAskConfig();
  const messages = buildAskMessages(question, history);
  const timeout = AbortSignal.timeout(ASK_TIMEOUT_MS);
  const combined =
    signal != null
      ? AbortSignal.any([signal, timeout])
      : timeout;

  let res: Response;
  try {
    res = await fetch(chatUrl(cfg.baseUrl), {
      method: "POST",
      headers: askHeaders(cfg),
      signal: combined,
      body: JSON.stringify({
        model: cfg.model,
        temperature: 0.3,
        max_tokens: ASK_MAX_TOKENS,
        stream: true,
        messages,
      }),
    });
  } catch (e) {
    throw mapFetchError(e, cfg);
  }

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Model server answered ${res.status}${body ? `: ${body.slice(0, 200)}` : ""}`);
  }
  if (!res.body) throw new Error("Model server returned an empty stream.");

  yield {
    type: "meta",
    provider: cfg.provider,
    model: cfg.model,
    startedAt: Date.now(),
  };

  const parser = createThinkStreamParser();
  let reply = "";
  let thinking = "";
  let model = cfg.model;
  let finishReason: string | null = null;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let sseBuf = "";

  const emitParsed = function* (chunk: string): Generator<AskStreamEvent> {
    const parts = parser.push(chunk);
    if (parts.thinking) {
      thinking += parts.thinking;
      yield { type: "thinking", text: parts.thinking };
    }
    if (parts.content) {
      reply += parts.content;
      yield { type: "content", text: parts.content };
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      sseBuf += decoder.decode(value, { stream: true });
      const lines = sseBuf.split("\n");
      sseBuf = lines.pop() || "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith(":")) continue;
        if (!trimmed.startsWith("data:")) continue;
        const data = trimmed.slice(5).trim();
        if (data === "[DONE]") continue;
        let json: {
          model?: string;
          choices?: {
            finish_reason?: string | null;
            delta?: {
              content?: string | null;
              reasoning_content?: string | null;
              reasoning?: string | null;
            };
          }[];
        };
        try {
          json = JSON.parse(data);
        } catch {
          continue;
        }
        if (json.model) model = String(json.model);
        const choice = json.choices?.[0];
        if (!choice) continue;
        if (choice.finish_reason) finishReason = String(choice.finish_reason);

        const delta = choice.delta;
        if (!delta) continue;

        const reason = String(delta.reasoning_content || delta.reasoning || "");
        if (reason) {
          thinking += reason;
          yield { type: "thinking", text: reason };
        }
        const piece = String(delta.content || "");
        if (piece) {
          yield* emitParsed(piece);
        }
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* ignore */
    }
  }

  const flushed = parser.flush();
  if (flushed.thinking) {
    thinking += flushed.thinking;
    yield { type: "thinking", text: flushed.thinking };
  }
  if (flushed.content) {
    reply += flushed.content;
    yield { type: "content", text: flushed.content };
  }

  reply = reply.trim();
  thinking = thinking.trim();
  if (!reply && !thinking) {
    yield { type: "error", error: "The model returned an empty answer." };
    return;
  }
  yield {
    type: "done",
    reply: reply || emptyAnswerAfterThinking(finishReason),
    thinking,
    provider: cfg.provider,
    model,
  };
}

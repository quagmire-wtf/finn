/** Shared Ask / agent types: safe for client + server imports. */

export type ReasoningEffort = "auto" | "off" | "low" | "medium" | "high" | "xhigh" | "on";

export const REASONING_EFFORTS: ReasoningEffort[] = [
  "auto",
  "off",
  "low",
  "medium",
  "high",
  "xhigh",
  "on",
];

export function normalizeReasoningEffort(raw: unknown): ReasoningEffort {
  const s = String(raw || "")
    .toLowerCase()
    .trim();
  if ((REASONING_EFFORTS as string[]).includes(s)) return s as ReasoningEffort;
  return "auto";
}

export type AskTurnStats = {
  started_at: number;
  first_token_at?: number | null;
  ended_at?: number | null;
  ttft_ms?: number | null;
  duration_ms?: number | null;
  input_tokens?: number | null;
  output_tokens?: number | null;
  tokens_per_second?: number | null;
  /** USD billed by OpenRouter for this turn, summed across tool-loop requests. */
  cost_usd?: number | null;
  provider_model?: string;
};

export type AskToolCallRecord = {
  id: string;
  name: string;
  args?: string;
  ok?: boolean;
  output?: string;
  error?: string;
  at?: number;
};

export type AskAttachmentKind = "image" | "pdf" | "text" | "file";

export type AskAttachmentMeta = {
  id: string;
  name: string;
  mime: string;
  size: number;
  kind: AskAttachmentKind;
  /** Relative path under the attachments root (chatId/filename). */
  relativePath?: string;
};

/** Client → server attachment payload (base64 data URL or raw base64). */
export type AskAttachmentUpload = Omit<AskAttachmentMeta, "kind"> & {
  /** Inferred from mime/name when omitted (see persistAskAttachments). */
  kind?: AskAttachmentKind;
  dataUrl?: string;
  dataBase64?: string;
};

export type AskMessageKind =
  | "normal"
  | "model_switch"
  | "reasoning_switch";

export type AskMessageMeta = {
  provider?: string;
  model?: string;
  reasoningEffort?: ReasoningEffort | string;
  stats?: AskTurnStats;
  tools?: AskToolCallRecord[];
  /** Separate thinking blocks (Quorum-style Thinking #N). */
  reasoning?: string[];
  attachments?: AskAttachmentMeta[];
  at?: number;
  /** Set when the user edits a prompt and regenerates. */
  editedAt?: number;
  kind?: AskMessageKind;
  switchFrom?: string;
  switchTo?: string;
};

export type AskContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export type ChatTurn = {
  role: "user" | "assistant" | "system" | "tool";
  content: string | AskContentPart[];
  tool_call_id?: string;
  name?: string;
  tool_calls?: {
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }[];
};

export type AskStreamEvent =
  | {
      type: "meta";
      provider: string;
      model: string;
      chatId?: string;
      title?: string;
      startedAt: number;
      reasoningEffort?: string;
    }
  | {
      type: "timing";
      phase: "start" | "done";
      startedAt: number;
      firstTokenAt?: number | null;
      endedAt?: number;
      durationMs?: number | null;
      ttftMs?: number | null;
      stats?: AskTurnStats;
    }
  | { type: "progress"; phase: string; label: string; pct?: number }
  | { type: "thinking"; text: string }
  | { type: "reasoning.start" }
  | { type: "reasoning.delta"; text: string }
  | { type: "reasoning.end" }
  | { type: "delta"; text: string }
  | { type: "content"; text: string }
  | { type: "tool.start"; id: string; name: string; at?: number }
  | { type: "tool.args"; id: string; name: string; text: string }
  | {
      type: "tool.result";
      id: string;
      name: string;
      ok: boolean;
      output?: string;
      error?: string;
    }
  | { type: "title"; chatId: string; title: string }
  | {
      type: "done";
      reply: string;
      thinking: string;
      reasoning?: string[];
      provider: string;
      model: string;
      stats?: AskTurnStats;
      tools?: AskToolCallRecord[];
      stopped?: boolean;
    }
  | { type: "error"; error: string };

export function parseAskMessageMeta(raw: string | undefined | null): AskMessageMeta {
  if (!raw) return {};
  const s = String(raw).trim();
  if (!s) return {};
  if (s.startsWith("{")) {
    try {
      const j = JSON.parse(s);
      return j && typeof j === "object" ? (j as AskMessageMeta) : {};
    } catch {
      /* legacy "provider · model" string */
    }
  }
  const parts = s.split("·").map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) return { provider: parts[0], model: parts.slice(1).join(" · ") };
  if (parts.length === 1) return { model: parts[0] };
  return {};
}

export function serializeAskMessageMeta(meta: AskMessageMeta | undefined): string {
  if (!meta || Object.keys(meta).length === 0) return "";
  try {
    return JSON.stringify(meta);
  } catch {
    return "";
  }
}

export function formatAskStatsLine(stats?: AskTurnStats | null): string {
  if (!stats) return "";
  const bits: string[] = [];
  if (stats.duration_ms != null && Number.isFinite(stats.duration_ms)) {
    bits.push(formatDurationMs(stats.duration_ms));
  }
  if (stats.ttft_ms != null && Number.isFinite(stats.ttft_ms)) {
    bits.push(`ttft ${formatDurationMs(stats.ttft_ms)}`);
  }
  if (stats.started_at && stats.ended_at) {
    bits.push(
      `${formatClock(stats.started_at)} → ${formatClock(stats.ended_at)}`,
    );
  } else if (stats.started_at) {
    bits.push(formatClock(stats.started_at));
  }
  const inn = stats.input_tokens;
  const out = stats.output_tokens;
  if (inn != null || out != null) {
    bits.push(`in ${inn ?? "-"} / out ${out ?? "-"}`);
  }
  if (stats.tokens_per_second != null && Number.isFinite(stats.tokens_per_second)) {
    bits.push(`${stats.tokens_per_second.toFixed(1)} tok/s`);
  }
  if (stats.cost_usd != null && Number.isFinite(stats.cost_usd)) {
    bits.push(formatUsdCost(stats.cost_usd));
  }
  return bits.join(" · ");
}

export function formatUsdCost(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return "$0";
  const digits = usd >= 1 ? 2 : usd >= 0.01 ? 4 : 6;
  return `$${usd.toFixed(digits)}`;
}

/** Sum of per-turn OpenRouter costs across a chat; `rounds` counts turns that reported a cost. */
export function sumAskChatCost(metas: (string | undefined | null)[]): {
  total: number;
  rounds: number;
} {
  let total = 0;
  let rounds = 0;
  for (const raw of metas) {
    const cost = parseAskMessageMeta(raw).stats?.cost_usd;
    if (cost == null || !Number.isFinite(cost)) continue;
    total += cost;
    rounds += 1;
  }
  return { total, rounds };
}

function formatDurationMs(ms: number) {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)}s`;
  const m = Math.floor(s / 60);
  const rem = Math.round(s % 60);
  return `${m}m ${rem}s`;
}

function formatClock(ts: number) {
  try {
    return new Date(ts).toLocaleTimeString(undefined, {
      hour: "numeric",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return "";
  }
}

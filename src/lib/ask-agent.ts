import {
  askHeaders,
  chatUrl,
  createThinkStreamParser,
  emptyAnswerAfterThinking,
  ensureAskConfig,
  loadAskSystemPrompt,
  mapFetchError,
  type AiConfig,
} from "@/lib/ai";
import {
  extractPdfRoughText,
  readAskAttachmentBuffer,
} from "@/lib/ask-attachments";
import { getSetting, setSetting } from "@/lib/db";
import { callFinnMcpTool, FINN_MCP_TOOLS } from "@/lib/finn-mcp";
import {
  normalizeReasoningEffort,
  type AskAttachmentUpload,
  type AskContentPart,
  type AskStreamEvent,
  type AskToolCallRecord,
  type AskTurnStats,
  type ChatTurn,
  type ReasoningEffort,
} from "@/lib/ask-types";

/** Keep vision payloads modest; large data URLs blow JSON.stringify stacks. */
const MAX_IMAGE_DATA_URL = 3_500_000;

const ASK_TIMEOUT_MS = 180_000;
const ASK_MAX_TOKENS = 8192;
const MAX_TOOL_ROUNDS = 12;

export type StreamAskAgentOpts = {
  question: string;
  history?: ChatTurn[];
  signal?: AbortSignal;
  reasoningEffort?: ReasoningEffort | string;
  provider?: string;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  attachments?: AskAttachmentUpload[];
  chatId?: string;
  title?: string;
};

function openaiTools() {
  return FINN_MCP_TOOLS.map((t) => ({
    type: "function" as const,
    function: {
      name: t.name,
      description: t.description,
      parameters: t.inputSchema || { type: "object", properties: {} },
    },
  }));
}

function loadStoredReasoning(): ReasoningEffort {
  return normalizeReasoningEffort(getSetting("ai_reasoning", "auto"));
}

export function saveAskReasoningEffort(effort: ReasoningEffort | string) {
  const next = normalizeReasoningEffort(effort);
  setSetting("ai_reasoning", next);
  return next;
}

export function loadAskReasoningEffort(): ReasoningEffort {
  try {
    return loadStoredReasoning();
  } catch {
    return "auto";
  }
}

/** Map Finn reasoning pref → OpenAI-compat body extras. */
function reasoningBodyExtras(
  cfg: AiConfig,
  pref: ReasoningEffort,
): Record<string, unknown> {
  if (pref === "auto") return {};
  if (pref === "off") {
    return {
      reasoning_effort: "none",
      enable_thinking: false,
      chat_template_kwargs: { enable_thinking: false },
      reasoning: { effort: "none", enabled: false },
    };
  }
  if (cfg.provider === "openrouter") {
    if (pref === "on") return { reasoning: { enabled: true } };
    const effort =
      pref === "xhigh" ? "high" : pref === "low" ? "low" : pref === "medium" ? "medium" : "high";
    return { reasoning: { effort } };
  }
  // LM Studio / custom: native-style string when supported.
  if (pref === "on") return { reasoning: "on" };
  return { reasoning: pref, reasoning_effort: pref === "xhigh" ? "high" : pref };
}

function attachmentKind(mime: string, name: string): AskAttachmentUpload["kind"] {
  const m = (mime || "").toLowerCase();
  const n = (name || "").toLowerCase();
  if (m.startsWith("image/") || /\.(png|jpe?g|gif|webp|bmp)$/i.test(n)) return "image";
  if (m === "application/pdf" || n.endsWith(".pdf")) return "pdf";
  if (
    m.startsWith("text/") ||
    /\.(txt|md|csv|json|log)$/i.test(n) ||
    m === "application/json"
  ) {
    return "text";
  }
  return "file";
}

function decodeAttachmentData(att: AskAttachmentUpload): Buffer | null {
  const raw = att.dataUrl || att.dataBase64 || "";
  if (!raw) return null;
  const m = String(raw).match(/^data:[^;]+;base64,(.+)$/i);
  const b64 = m ? m[1] : String(raw).replace(/^base64,/i, "");
  try {
    return Buffer.from(b64, "base64");
  } catch {
    return null;
  }
}

function loadAttachmentBuffer(att: AskAttachmentUpload): Buffer | null {
  if (att.relativePath) {
    const fromDisk = readAskAttachmentBuffer(att.relativePath);
    if (fromDisk?.length) return fromDisk;
  }
  return decodeAttachmentData(att);
}

function buildUserContent(
  question: string,
  attachments: AskAttachmentUpload[] | undefined,
): string | AskContentPart[] {
  const atts = attachments || [];
  if (!atts.length) return question;

  const parts: AskContentPart[] = [];
  const textBlocks: string[] = [question];

  for (const att of atts) {
    const kind = att.kind || attachmentKind(att.mime, att.name);
    const buf = loadAttachmentBuffer(att);

    if (kind === "image") {
      let url = "";
      if (att.dataUrl?.startsWith("data:") && att.dataUrl.length <= MAX_IMAGE_DATA_URL) {
        url = att.dataUrl;
      } else if (buf?.length && buf.length <= MAX_IMAGE_DATA_URL * 0.75) {
        const b64 = buf.toString("base64");
        const mime = att.mime || "image/png";
        if (b64.length <= MAX_IMAGE_DATA_URL) {
          url = `data:${mime};base64,${b64}`;
        }
      }
      if (url) {
        parts.push({ type: "image_url", image_url: { url } });
      } else {
        textBlocks.push(
          `[Attached image: ${att.name}; too large to inline; use ledger tools if the user describes it.]`,
        );
      }
      continue;
    }

    if (kind === "text") {
      const text = buf ? buf.toString("utf8").slice(0, 200_000) : "";
      if (text) {
        textBlocks.push(`--- Attached file: ${att.name} ---\n${text}\n--- End of ${att.name} ---`);
      } else {
        textBlocks.push(`[Attached file: ${att.name} (${att.mime || "text"})]`);
      }
      continue;
    }

    if (kind === "pdf") {
      // Never put PDF bytes / data URLs into the completion JSON; that triggers
      // "Maximum call stack size exceeded" on large base64 payloads.
      const extracted = buf ? extractPdfRoughText(buf) : "";
      if (extracted) {
        textBlocks.push(
          `--- Attached PDF: ${att.name} (extracted text) ---\n${extracted}\n--- End of ${att.name} ---`,
        );
      } else {
        textBlocks.push(
          `[Attached PDF: ${att.name} (${att.size || buf?.length || 0} bytes). Text could not be extracted. Ask clarifying details or search the ledger with tools for likely matches.]`,
        );
      }
      continue;
    }

    textBlocks.push(`[Attached file: ${att.name} (${att.mime || "file"})]`);
  }

  const text = textBlocks.filter(Boolean).join("\n\n");
  if (!parts.length) return text;
  return [{ type: "text", text }, ...parts];
}

function trimHistory(history: ChatTurn[]): ChatTurn[] {
  return history
    .filter((m) => m && (m.role === "user" || m.role === "assistant" || m.role === "tool"))
    .slice(-24)
    .map((m) => {
      if (m.role === "assistant" && typeof m.content === "string" && m.content.length > 4000) {
        return { ...m, content: `${m.content.slice(0, 4000)}…` };
      }
      return m;
    });
}

function toolResultText(result: unknown): string {
  try {
    const s = JSON.stringify(result);
    return s.length > 24_000 ? `${s.slice(0, 24_000)}…` : s;
  } catch {
    return String(result);
  }
}

type ToolCallAcc = {
  id: string;
  name: string;
  arguments: string;
};

type CompletionUsage = {
  prompt_tokens?: number;
  completion_tokens?: number;
  /** OpenRouter: credits (USD) charged for this request. */
  cost?: number | null;
  is_byok?: boolean;
  cost_details?: { upstream_inference_cost?: number | null } | null;
};

function isOpenRouter(cfg: AiConfig) {
  return cfg.provider === "openrouter" || /openrouter\.ai/i.test(cfg.baseUrl || "");
}

/** BYOK requests bill the upstream provider separately from OpenRouter's fee. */
function usageCostUsd(usage?: CompletionUsage): number | null {
  if (!usage || usage.cost == null) return null;
  const cost = Number(usage.cost);
  if (!Number.isFinite(cost)) return null;
  const upstream = usage.is_byok ? Number(usage.cost_details?.upstream_inference_cost ?? 0) : 0;
  return cost + (Number.isFinite(upstream) ? upstream : 0);
}

async function* streamOneCompletion(
  cfg: AiConfig,
  messages: ChatTurn[],
  extras: Record<string, unknown>,
  signal: AbortSignal,
): AsyncGenerator<
  | { kind: "reasoning"; text: string }
  | { kind: "content"; text: string }
  | {
      kind: "tool_calls";
      calls: ToolCallAcc[];
      finishReason: string | null;
      usage?: CompletionUsage;
      model?: string;
    }
  | {
      kind: "end";
      finishReason: string | null;
      usage?: CompletionUsage;
      model?: string;
    }
> {
  const body: Record<string, unknown> = {
    model: cfg.model,
    temperature: 0.3,
    max_tokens: ASK_MAX_TOKENS,
    stream: true,
    messages,
    tools: openaiTools(),
    tool_choice: "auto",
    ...extras,
  };

  let res: Response;
  try {
    res = await fetch(chatUrl(cfg.baseUrl), {
      method: "POST",
      headers: askHeaders(cfg),
      signal,
      body: JSON.stringify(body),
    });
  } catch (e) {
    // Retry once without reasoning extras if the server rejects unknown fields.
    if (Object.keys(extras).length) {
      try {
        res = await fetch(chatUrl(cfg.baseUrl), {
          method: "POST",
          headers: askHeaders(cfg),
          signal,
          body: JSON.stringify({
            model: cfg.model,
            temperature: 0.3,
            max_tokens: ASK_MAX_TOKENS,
            stream: true,
            messages,
            tools: openaiTools(),
            tool_choice: "auto",
          }),
        });
      } catch (e2) {
        throw mapFetchError(e2, cfg);
      }
    } else {
      throw mapFetchError(e, cfg);
    }
  }

  if (!res.ok) {
    const errBody = await res.text().catch(() => "");
    // Some servers reject tools or reasoning; retry stripped.
    if (res.status === 400 && (extras.reasoning || extras.reasoning_effort || true)) {
      const retry = await fetch(chatUrl(cfg.baseUrl), {
        method: "POST",
        headers: askHeaders(cfg),
        signal,
        body: JSON.stringify({
          model: cfg.model,
          temperature: 0.3,
          max_tokens: ASK_MAX_TOKENS,
          stream: true,
          messages,
        }),
      });
      if (!retry.ok) {
        const b2 = await retry.text().catch(() => "");
        throw new Error(
          `Model server answered ${retry.status}${b2 ? `: ${b2.slice(0, 200)}` : ""}`,
        );
      }
      res = retry;
    } else {
      throw new Error(
        `Model server answered ${res.status}${errBody ? `: ${errBody.slice(0, 200)}` : ""}`,
      );
    }
  }
  if (!res.body) throw new Error("Model server returned an empty stream.");

  const parser = createThinkStreamParser();
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let sseBuf = "";
  let finishReason: string | null = null;
  let usage: CompletionUsage | undefined;
  let modelOut: string | undefined;
  const toolAcc = new Map<number, ToolCallAcc>();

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
          usage?: CompletionUsage;
          choices?: {
            finish_reason?: string | null;
            delta?: {
              content?: string | null;
              reasoning_content?: string | null;
              reasoning?: string | null;
              tool_calls?: {
                index?: number;
                id?: string;
                function?: { name?: string; arguments?: string };
              }[];
            };
          }[];
        };
        try {
          json = JSON.parse(data);
        } catch {
          continue;
        }
        if (json.model) modelOut = String(json.model);
        if (json.usage) usage = json.usage;
        const choice = json.choices?.[0];
        if (!choice) continue;
        if (choice.finish_reason) finishReason = String(choice.finish_reason);
        const delta = choice.delta;
        if (!delta) continue;

        const reason = String(delta.reasoning_content || delta.reasoning || "");
        if (reason) yield { kind: "reasoning", text: reason };

        const piece = String(delta.content || "");
        if (piece) {
          const parts = parser.push(piece);
          if (parts.thinking) yield { kind: "reasoning", text: parts.thinking };
          if (parts.content) yield { kind: "content", text: parts.content };
        }

        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const idx = typeof tc.index === "number" ? tc.index : 0;
            const cur = toolAcc.get(idx) || { id: "", name: "", arguments: "" };
            if (tc.id) cur.id = String(tc.id);
            if (tc.function?.name) cur.name = String(tc.function.name);
            if (tc.function?.arguments) cur.arguments += String(tc.function.arguments);
            toolAcc.set(idx, cur);
          }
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
  if (flushed.thinking) yield { kind: "reasoning", text: flushed.thinking };
  if (flushed.content) yield { kind: "content", text: flushed.content };

  const calls = [...toolAcc.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, c]) => ({
      id: c.id || `call_${Math.random().toString(36).slice(2, 10)}`,
      name: c.name,
      arguments: c.arguments || "{}",
    }))
    .filter((c) => c.name);

  if (calls.length || finishReason === "tool_calls") {
    yield { kind: "tool_calls", calls, finishReason, usage, model: modelOut };
  } else {
    yield { kind: "end", finishReason, usage, model: modelOut };
  }
}

export async function* streamAskAgent(
  opts: StreamAskAgentOpts,
): AsyncGenerator<AskStreamEvent> {
  const cfg = ensureAskConfig({
    provider: opts.provider,
    baseUrl: opts.baseUrl,
    apiKey: opts.apiKey,
    model: opts.model,
  });
  const effort = normalizeReasoningEffort(
    opts.reasoningEffort ?? loadAskReasoningEffort(),
  );
  const startedAt = Date.now();
  let firstTokenAt: number | null = null;
  let inputTokens: number | null = null;
  let outputTokens: number | null = null;
  let costUsd: number | null = null;
  const trackCost = isOpenRouter(cfg);
  const addCost = (usage?: CompletionUsage) => {
    if (!trackCost) return;
    const c = usageCostUsd(usage);
    if (c != null) costUsd = (costUsd || 0) + c;
  };
  let model = cfg.model;
  const reasoningBlocks: string[] = [];
  let reasonBuf = "";
  let inReasoning = false;
  let reply = "";
  const tools: AskToolCallRecord[] = [];
  const extras = reasoningBodyExtras(cfg, effort);

  const timeout = AbortSignal.timeout(ASK_TIMEOUT_MS);
  const combined =
    opts.signal != null ? AbortSignal.any([opts.signal, timeout]) : timeout;

  const noteFirst = () => {
    if (firstTokenAt == null) firstTokenAt = Date.now();
  };

  const endReasoning = function* (): Generator<AskStreamEvent> {
    if (!inReasoning) return;
    const block = reasonBuf.trim();
    if (block) reasoningBlocks.push(block);
    reasonBuf = "";
    inReasoning = false;
    yield { type: "reasoning.end" };
  };

  yield {
    type: "meta",
    provider: cfg.provider,
    model: cfg.model,
    chatId: opts.chatId,
    title: opts.title,
    startedAt,
    reasoningEffort: effort,
  };
  yield { type: "timing", phase: "start", startedAt };
  yield { type: "progress", phase: "start", label: "Starting…", pct: 2 };

  const system = loadAskSystemPrompt();
  const messages: ChatTurn[] = [
    { role: "system", content: system },
    ...trimHistory(opts.history || []),
    { role: "user", content: buildUserContent(opts.question, opts.attachments) },
  ];

  try {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      if (combined.aborted) break;
      yield {
        type: "progress",
        phase: "model",
        label: round === 0 ? "Calling model…" : "Continuing with tool results…",
        pct: Math.min(10 + round * 8, 85),
      };

      let roundContent = "";
      let sawTools = false;
      let finishReason: string | null = null;

      for await (const ev of streamOneCompletion(cfg, messages, extras, combined)) {
        if (ev.kind === "reasoning") {
          noteFirst();
          if (!inReasoning) {
            inReasoning = true;
            reasonBuf = "";
            yield { type: "reasoning.start" };
          }
          reasonBuf += ev.text;
          // Emit once: ask-streams + ChatSessionProvider both append on
          // reasoning.delta OR thinking (and delta OR content). Dual yield
          // doubled every token in the live thinking/reply stream.
          yield { type: "reasoning.delta", text: ev.text };
          continue;
        }
        if (ev.kind === "content") {
          noteFirst();
          yield* endReasoning();
          roundContent += ev.text;
          reply += ev.text;
          yield { type: "delta", text: ev.text };
          yield { type: "progress", phase: "write", label: "Writing…", pct: 70 };
          continue;
        }
        if (ev.kind === "tool_calls") {
          yield* endReasoning();
          sawTools = true;
          finishReason = ev.finishReason;
          if (ev.model) model = ev.model;
          if (ev.usage?.prompt_tokens != null) inputTokens = Number(ev.usage.prompt_tokens);
          if (ev.usage?.completion_tokens != null) {
            outputTokens = (outputTokens || 0) + Number(ev.usage.completion_tokens);
          }
          addCost(ev.usage);

          const assistantToolMsg: ChatTurn = {
            role: "assistant",
            content: roundContent || "",
            tool_calls: ev.calls.map((c) => ({
              id: c.id,
              type: "function" as const,
              function: { name: c.name, arguments: c.arguments },
            })),
          };
          messages.push(assistantToolMsg);

          for (const call of ev.calls) {
            const at = Date.now();
            yield { type: "tool.start", id: call.id, name: call.name, at };
            yield { type: "tool.args", id: call.id, name: call.name, text: call.arguments };
            yield {
              type: "progress",
              phase: "tools",
              label: `Calling ${call.name}…`,
              pct: 55,
            };

            let ok = true;
            let output = "";
            let error = "";
            try {
              let args: Record<string, unknown> = {};
              try {
                args = JSON.parse(call.arguments || "{}") as Record<string, unknown>;
              } catch {
                args = {};
              }
              const result = callFinnMcpTool(call.name, args);
              output = toolResultText(result);
            } catch (e) {
              ok = false;
              error = e instanceof Error ? e.message : String(e);
              output = JSON.stringify({ error });
            }

            tools.push({
              id: call.id,
              name: call.name,
              args: call.arguments,
              ok,
              output: ok ? output : undefined,
              error: ok ? undefined : error,
              at,
            });
            yield {
              type: "tool.result",
              id: call.id,
              name: call.name,
              ok,
              output: ok ? output : undefined,
              error: ok ? undefined : error,
            };
            messages.push({
              role: "tool",
              tool_call_id: call.id,
              name: call.name,
              content: output,
            });
          }
          break;
        }
        if (ev.kind === "end") {
          yield* endReasoning();
          finishReason = ev.finishReason;
          if (ev.model) model = ev.model;
          if (ev.usage?.prompt_tokens != null) inputTokens = Number(ev.usage.prompt_tokens);
          if (ev.usage?.completion_tokens != null) {
            outputTokens = (outputTokens || 0) + Number(ev.usage.completion_tokens);
          }
          addCost(ev.usage);
        }
      }

      if (!sawTools) {
        const endedAt = Date.now();
        yield* endReasoning();
        reply = reply.trim();
        const thinking = reasoningBlocks.join("\n\n").trim();
        if (!reply && !thinking && !tools.length) {
          yield { type: "error", error: "The model returned an empty answer." };
          return;
        }
        const stats = buildStats({
          startedAt,
          firstTokenAt,
          endedAt,
          inputTokens,
          outputTokens,
          costUsd,
          model,
        });
        yield {
          type: "timing",
          phase: "done",
          startedAt,
          firstTokenAt,
          endedAt,
          durationMs: stats.duration_ms,
          ttftMs: stats.ttft_ms,
          stats,
        };
        yield { type: "progress", phase: "done", label: "Done", pct: 100 };
        yield {
          type: "done",
          reply: reply || emptyAnswerAfterThinking(finishReason),
          thinking,
          reasoning: reasoningBlocks,
          provider: cfg.provider,
          model,
          stats,
          tools,
        };
        return;
      }
      // else: loop for next round with tool results
    }

    const endedAt = Date.now();
    yield* endReasoning();
    const thinking = reasoningBlocks.join("\n\n").trim();
    const stats = buildStats({
      startedAt,
      firstTokenAt,
      endedAt,
      inputTokens,
      outputTokens,
      costUsd,
      model,
    });
    yield {
      type: "timing",
      phase: "done",
      startedAt,
      firstTokenAt,
      endedAt,
      durationMs: stats.duration_ms,
      ttftMs: stats.ttft_ms,
      stats,
    };
    yield {
      type: "done",
      reply:
        reply.trim() ||
        "(Stopped after too many tool rounds; try a narrower question.)",
      thinking,
      reasoning: reasoningBlocks,
      provider: cfg.provider,
      model,
      stats,
      tools,
    };
  } catch (e) {
    if (opts.signal?.aborted || combined.aborted) {
      const endedAt = Date.now();
      yield* endReasoning();
      const thinking = reasoningBlocks.join("\n\n").trim();
      const stats = buildStats({
        startedAt,
        firstTokenAt,
        endedAt,
        inputTokens,
        outputTokens,
        costUsd,
        model,
      });
      yield {
        type: "done",
        reply: reply.trim() || "(Stopped)",
        thinking,
        reasoning: reasoningBlocks,
        provider: cfg.provider,
        model,
        stats,
        tools,
        stopped: true,
      };
      return;
    }
    yield {
      type: "error",
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

function buildStats(opts: {
  startedAt: number;
  firstTokenAt: number | null;
  endedAt: number;
  inputTokens: number | null;
  outputTokens: number | null;
  costUsd?: number | null;
  model: string;
}): AskTurnStats {
  const ttft =
    opts.firstTokenAt != null ? Math.max(0, opts.firstTokenAt - opts.startedAt) : null;
  const duration = Math.max(0, opts.endedAt - opts.startedAt);
  const genMs =
    opts.firstTokenAt != null ? Math.max(1, opts.endedAt - opts.firstTokenAt) : duration || 1;
  let tps: number | null = null;
  if (opts.outputTokens != null && opts.outputTokens > 0) {
    tps = (opts.outputTokens * 1000) / genMs;
  }
  return {
    started_at: opts.startedAt,
    first_token_at: opts.firstTokenAt,
    ended_at: opts.endedAt,
    ttft_ms: ttft,
    duration_ms: duration,
    input_tokens: opts.inputTokens,
    output_tokens: opts.outputTokens,
    tokens_per_second: tps,
    ...(opts.costUsd != null ? { cost_usd: opts.costUsd } : {}),
    provider_model: opts.model,
  };
}

import { streamAskAgent } from "@/lib/ask-agent";
import { persistAskAttachments, stripAttachmentPayloads } from "@/lib/ask-attachments";
import { refineAskChatTitle } from "@/lib/ask-title";
import {
  parseAskMessageMeta,
  serializeAskMessageMeta,
  type AskAttachmentUpload,
  type AskMessageMeta,
  type AskStreamEvent,
  type AskToolCallRecord,
  type AskTurnStats,
  type ChatTurn,
  type ReasoningEffort,
} from "@/lib/ask-types";
import {
  createChat,
  renameChat,
  replaceMessages,
  titleFromQuestion,
  type ChatMessage,
} from "@/lib/chats";

export type AskChatMsg = {
  id: string;
  role: "user" | "assistant";
  content: string;
  thinking?: string;
  meta?: string;
  live?: boolean;
  stopped?: boolean;
};

export type AskJobStatus = "running" | "done" | "error" | "stopped";

type Listener = (event: AskStreamEvent | { type: "replay_end" }) => void;

export type AskJob = {
  id: string;
  status: AskJobStatus;
  events: AskStreamEvent[];
  reply: string;
  thinking: string;
  reasoningBlocks: string[];
  tools: AskToolCallRecord[];
  stats?: AskTurnStats;
  provider?: string;
  model?: string;
  error?: string;
  title?: string;
  phaseLabel?: string;
  messages: AskChatMsg[];
  assistantId: string;
  chatId?: string;
  createdAt: number;
  abort: AbortController;
  listeners: Set<Listener>;
};

const globalForAsk = globalThis as unknown as {
  __finnAskJobs?: Map<string, AskJob>;
};

function jobs() {
  if (!globalForAsk.__finnAskJobs) {
    globalForAsk.__finnAskJobs = new Map();
  }
  return globalForAsk.__finnAskJobs;
}

function persistJobMessages(job: AskJob) {
  if (!job.chatId) return;
  try {
    const rows: ChatMessage[] = job.messages.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      thinking: m.thinking,
      meta: m.meta,
      stopped: m.stopped,
    }));
    replaceMessages(job.chatId, rows);
  } catch {
    /* ignore persistence failures mid-stream */
  }
}

function uid() {
  return `ask_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function assistantMeta(job: AskJob): string {
  const prev = parseAskMessageMeta(
    job.messages.find((m) => m.id === job.assistantId)?.meta,
  );
  const next: AskMessageMeta = {
    ...prev,
    provider: job.provider || prev.provider,
    model: job.model || prev.model,
    stats: job.stats || prev.stats,
    tools: job.tools.length ? job.tools : prev.tools,
    reasoning: job.reasoningBlocks.length ? job.reasoningBlocks : prev.reasoning,
    at: prev.at || job.createdAt,
  };
  return serializeAskMessageMeta(next);
}

function publish(job: AskJob, event: AskStreamEvent | { type: "replay_end" }) {
  if (event.type !== "replay_end") {
    job.events.push(event);
    if (event.type === "meta") {
      job.provider = event.provider;
      job.model = event.model;
      if (event.title) job.title = event.title;
    } else if (event.type === "title") {
      job.title = event.title;
      if (job.chatId) {
        try {
          renameChat(job.chatId, event.title);
        } catch {
          /* ignore */
        }
      }
    } else if (event.type === "progress") {
      job.phaseLabel = event.label;
    } else if (event.type === "thinking" || event.type === "reasoning.delta") {
      const text = event.type === "thinking" ? event.text : event.text;
      job.thinking += text;
    } else if (event.type === "reasoning.end") {
      const block = job.thinking.trim();
      // reasoningBlocks are authoritative from done; keep thinking concat for live UI
      if (block && !job.reasoningBlocks.length) {
        /* filled on done */
      }
    } else if (event.type === "content" || event.type === "delta") {
      job.reply += event.text;
    } else if (event.type === "tool.start") {
      job.tools.push({ id: event.id, name: event.name, at: event.at });
    } else if (event.type === "tool.args") {
      job.tools = job.tools.map((t) =>
        t.id === event.id ? { ...t, args: event.text } : t,
      );
    } else if (event.type === "tool.result") {
      job.tools = job.tools.map((t) =>
        t.id === event.id
          ? {
              ...t,
              ok: event.ok,
              output: event.output,
              error: event.error,
            }
          : t,
      );
    } else if (event.type === "done") {
      job.reply = event.reply;
      job.thinking = event.thinking;
      job.reasoningBlocks = event.reasoning || [];
      job.provider = event.provider;
      job.model = event.model;
      job.stats = event.stats;
      if (event.tools?.length) job.tools = event.tools;
      job.status = event.stopped ? "stopped" : "done";
      job.phaseLabel = event.stopped ? "Stopped" : "Done";
    } else if (event.type === "error") {
      job.error = event.error;
      job.status = "error";
      job.phaseLabel = "Error";
    }

    job.messages = job.messages.map((m) =>
      m.id === job.assistantId
        ? {
            ...m,
            content: job.reply,
            thinking: job.thinking || undefined,
            meta: assistantMeta(job) || m.meta,
            live: job.status === "running",
            stopped: job.status === "stopped" || undefined,
          }
        : m,
    );

    if (
      event.type === "done" ||
      event.type === "error" ||
      event.type === "tool.result" ||
      ((event.type === "content" || event.type === "delta") &&
        job.reply.length % 400 < 40)
    ) {
      persistJobMessages(job);
    }
  }
  for (const listener of job.listeners) {
    try {
      listener(event);
    } catch {
      /* ignore */
    }
  }
}

function pruneOldJobs() {
  const cutoff = Date.now() - 30 * 60_000;
  for (const [id, job] of jobs()) {
    if (job.status !== "running" && job.createdAt < cutoff) jobs().delete(id);
  }
}

export function getAskJob(id: string) {
  return jobs().get(id) || null;
}

export function getRunningAskJob() {
  for (const job of jobs().values()) {
    if (job.status === "running") return job;
  }
  return null;
}

export function listAskJobs() {
  return [...jobs().values()].map((j) => ({
    id: j.id,
    status: j.status,
    createdAt: j.createdAt,
    provider: j.provider,
    model: j.model,
    chatId: j.chatId,
    title: j.title,
    phaseLabel: j.phaseLabel,
    assistantId: j.assistantId,
  }));
}

/** Refine sidebar title; never reuse the job abort signal (Stop aborts it). */
async function refineJobTitle(job: AskJob, assistantText?: string) {
  if (!job.chatId) return null;
  const raw = String(assistantText ?? job.reply ?? "").trim();
  const usable = raw && raw !== "(Stopped)" ? raw : undefined;
  try {
    const nextTitle = await refineAskChatTitle({
      chatId: job.chatId,
      assistantText: usable,
      model: job.model,
    });
    if (nextTitle) {
      publish(job, { type: "title", chatId: job.chatId, title: nextTitle });
    }
    return nextTitle;
  } catch {
    return null;
  }
}

export async function stopAskJob(id: string) {
  const job = jobs().get(id);
  if (!job) return false;
  if (job.status === "running") {
    job.status = "stopped";
    job.abort.abort();
    const reply = job.reply.trim() || "(Stopped)";
    job.reply = reply;
    job.messages = job.messages.map((m) =>
      m.id === job.assistantId
        ? {
            ...m,
            content: reply,
            thinking: job.thinking || undefined,
            meta: assistantMeta(job) || m.meta,
            live: false,
            stopped: true,
          }
        : m,
    );
    persistJobMessages(job);

    // Title before done so SSE clients still receive it (stream closes on done).
    await refineJobTitle(job, reply);

    const doneEvent: AskStreamEvent = {
      type: "done",
      reply,
      thinking: job.thinking,
      reasoning: job.reasoningBlocks,
      provider: job.provider || "unknown",
      model: job.model || "",
      stats: job.stats,
      tools: job.tools,
      stopped: true,
    };
    publish(job, doneEvent);
  }
  return true;
}

export function startAskJob(opts: {
  question: string;
  history: ChatTurn[];
  messages: AskChatMsg[];
  assistantId: string;
  chatId?: string;
  reasoningEffort?: ReasoningEffort | string;
  provider?: string;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  attachments?: AskAttachmentUpload[];
}) {
  pruneOldJobs();
  const running = getRunningAskJob();
  if (running) {
    const err = new Error("A chat response is already running. Stop it before starting another.");
    (err as Error & { status: number }).status = 409;
    throw err;
  }

  let chatId = opts.chatId;
  if (!chatId) {
    const chat = createChat(titleFromQuestion(opts.question));
    chatId = chat.id;
  }

  // Prefer the latest user turn (edit/regenerate and multi-turn sends).
  const userMsg = [...opts.messages].reverse().find((m) => m.role === "user");
  let attachmentsMeta = undefined as AskMessageMeta["attachments"];
  let agentAttachments: AskAttachmentUpload[] = [];
  if (opts.attachments?.length && userMsg) {
    try {
      const needsPersist = opts.attachments.some(
        (a) => (a.dataUrl || a.dataBase64) && !a.relativePath,
      );
      attachmentsMeta = needsPersist
        ? persistAskAttachments(chatId, userMsg.id, opts.attachments)
        : opts.attachments.map((a) => ({
            id: a.id,
            name: a.name,
            mime: a.mime,
            size: a.size,
            kind: a.kind || "file",
            relativePath: a.relativePath,
          }));
      agentAttachments = attachmentsMeta.map((m, i) => ({
        ...m,
        // Prefer disk; keep small inline payloads only when already present and tiny
        dataUrl:
          m.kind === "image" &&
          opts.attachments![i]?.dataUrl &&
          (opts.attachments![i]!.dataUrl?.length || 0) < 500_000
            ? opts.attachments![i]!.dataUrl
            : undefined,
        dataBase64: undefined,
      }));
      const prev = parseAskMessageMeta(userMsg.meta);
      userMsg.meta = serializeAskMessageMeta({
        ...prev,
        attachments: attachmentsMeta,
        at: prev.at || Date.now(),
      });
    } catch (e) {
      throw e instanceof Error ? e : new Error(String(e));
    }
  } else if (opts.attachments?.length) {
    agentAttachments = stripAttachmentPayloads(opts.attachments);
  }

  const id = uid();
  const abort = new AbortController();
  const title = titleFromQuestion(opts.question);
  const job: AskJob = {
    id,
    status: "running",
    events: [],
    reply: "",
    thinking: "",
    reasoningBlocks: [],
    tools: [],
    messages: opts.messages.map((m) =>
      m.id === userMsg?.id && userMsg ? { ...userMsg } : m,
    ),
    assistantId: opts.assistantId,
    chatId,
    title,
    phaseLabel: "Starting…",
    createdAt: Date.now(),
    abort,
    listeners: new Set(),
  };
  jobs().set(id, job);
  persistJobMessages(job);

  void (async () => {
    const publishDoneWithTitle = async (
      doneEvent: Extract<AskStreamEvent, { type: "done" }>,
    ) => {
      // Persist final reply first so title refine sees the full turn.
      job.reply = doneEvent.reply;
      job.thinking = doneEvent.thinking;
      job.reasoningBlocks = doneEvent.reasoning || job.reasoningBlocks;
      job.provider = doneEvent.provider;
      job.model = doneEvent.model;
      job.stats = doneEvent.stats;
      if (doneEvent.tools?.length) job.tools = doneEvent.tools;
      job.messages = job.messages.map((m) =>
        m.id === job.assistantId
          ? {
              ...m,
              content: job.reply,
              thinking: job.thinking || undefined,
              meta: assistantMeta(job) || m.meta,
              live: false,
              stopped: doneEvent.stopped || undefined,
            }
          : m,
      );
      persistJobMessages(job);

      // Quorum-style: refine sidebar title (including manual Stop), emit title, then done.
      await refineJobTitle(job, doneEvent.reply);
      publish(job, doneEvent);
    };

    try {
      for await (const event of streamAskAgent({
        question: opts.question,
        history: opts.history,
        signal: abort.signal,
        reasoningEffort: opts.reasoningEffort,
        provider: opts.provider,
        baseUrl: opts.baseUrl,
        apiKey: opts.apiKey,
        model: opts.model,
        attachments: agentAttachments,
        chatId,
        title,
      })) {
        if (job.status === "stopped") break;
        if (event.type === "done") {
          await publishDoneWithTitle(event);
          break;
        }
        publish(job, event);
        if (event.type === "error") break;
      }
      if (job.status === "running") {
        if (!job.reply && !job.thinking && !job.tools.length) {
          publish(job, { type: "error", error: "The model returned an empty answer." });
        } else if (!job.events.some((e) => e.type === "done")) {
          await publishDoneWithTitle({
            type: "done",
            reply:
              job.reply.trim() ||
              "(No final answer: see thinking. If this keeps happening, raise max tokens or disable reasoning for the model.)",
            thinking: job.thinking.trim(),
            reasoning: job.reasoningBlocks,
            provider: job.provider || "unknown",
            model: job.model || "",
            stats: job.stats,
            tools: job.tools,
          });
        }
      }
    } catch (e) {
      if (job.status === "stopped" || abort.signal.aborted) {
        job.status = "stopped";
        persistJobMessages(job);
        return;
      }
      publish(job, {
        type: "error",
        error: e instanceof Error ? e.message : String(e),
      });
    }
  })();

  return job;
}

/** Subscribe to a job; replays buffered events then live updates. */
export function subscribeAskJob(id: string, listener: Listener) {
  const job = jobs().get(id);
  if (!job) return () => {};
  job.listeners.add(listener);
  for (const event of job.events) listener(event);
  listener({ type: "replay_end" });
  return () => {
    job.listeners.delete(listener);
  };
}

/**
 * Live-only subscription (no replay). Use with an SSE snapshot that already
 * restored reply/thinking/tools; replaying deltas would double content.
 */
export function subscribeAskJobLive(id: string, listener: Listener) {
  const job = jobs().get(id);
  if (!job) return () => {};
  job.listeners.add(listener);
  listener({ type: "replay_end" });
  return () => {
    job.listeners.delete(listener);
  };
}

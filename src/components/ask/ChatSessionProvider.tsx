"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Loader2, Square, MessageSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { AskChatMsg } from "@/lib/ask-streams";
import type {
  AskAttachmentUpload,
  AskStreamEvent,
  AskToolCallRecord,
  AskTurnStats,
  ChatTurn,
  ReasoningEffort,
} from "@/lib/ask-types";
import { cn } from "@/lib/utils";

export type LiveAskState = {
  streamId: string | null;
  chatId: string | null;
  title: string;
  phaseLabel: string;
  status: "idle" | "running" | "done" | "error" | "stopped";
  startedAt: number | null;
  messages: AskChatMsg[];
  assistantId: string | null;
  reply: string;
  thinking: string;
  tools: AskToolCallRecord[];
  stats?: AskTurnStats;
  error?: string;
  provider?: string;
  model?: string;
};

type SendOpts = {
  question: string;
  chatId?: string;
  history?: ChatTurn[];
  messages?: AskChatMsg[];
  assistantId?: string;
  userId?: string;
  reasoningEffort?: ReasoningEffort | string;
  provider?: string;
  model?: string;
  baseUrl?: string;
  apiKey?: string;
  attachments?: AskAttachmentUpload[];
};

type ChatSessionContextValue = {
  live: LiveAskState;
  elapsedMs: number;
  isRunning: boolean;
  send: (opts: SendOpts) => Promise<{ streamId: string; chatId?: string }>;
  stop: () => Promise<void>;
  attachToStream: (streamId: string) => void;
  clearLive: () => void;
  onLiveEvent: (listener: (ev: AskStreamEvent | { type: string }) => void) => () => void;
};

const ChatSessionContext = createContext<ChatSessionContextValue | null>(null);

const IDLE: LiveAskState = {
  streamId: null,
  chatId: null,
  title: "",
  phaseLabel: "",
  status: "idle",
  startedAt: null,
  messages: [],
  assistantId: null,
  reply: "",
  thinking: "",
  tools: [],
};

function formatElapsed(ms: number) {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}m ${rem}s`;
}

function attachmentToBlob(att: {
  dataUrl?: string;
  dataBase64?: string;
  mime?: string;
}): Blob {
  const mime = att.mime || "application/octet-stream";
  const raw = att.dataUrl || "";
  if (raw.startsWith("data:")) {
    const m = raw.match(/^data:([^;]+);base64,(.+)$/i);
    if (m) {
      const bin = atob(m[2]);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new Blob([bytes], { type: m[1] || mime });
    }
  }
  if (att.dataBase64) {
    const bin = atob(att.dataBase64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  }
  return new Blob([], { type: mime });
}

export function ChatSessionProvider({ children }: { children: ReactNode }) {
  const [live, setLive] = useState<LiveAskState>(IDLE);
  const [elapsedMs, setElapsedMs] = useState(0);
  const esRef = useRef<AbortController | null>(null);
  const listenersRef = useRef(new Set<(ev: AskStreamEvent | { type: string }) => void>());
  const liveRef = useRef(live);
  liveRef.current = live;

  const emitLocal = useCallback((ev: AskStreamEvent | { type: string }) => {
    for (const l of listenersRef.current) {
      try {
        l(ev);
      } catch {
        /* ignore */
      }
    }
  }, []);

  const onLiveEvent = useCallback(
    (listener: (ev: AskStreamEvent | { type: string }) => void) => {
      listenersRef.current.add(listener);
      return () => {
        listenersRef.current.delete(listener);
      };
    },
    [],
  );

  const clearLive = useCallback(() => {
    esRef.current?.abort();
    esRef.current = null;
    setLive(IDLE);
    setElapsedMs(0);
  }, []);

  const applyStreamEvent = useCallback(
    (ev: AskStreamEvent | { type: string; [k: string]: unknown }) => {
      emitLocal(ev as AskStreamEvent);
      setLive((prev) => {
        if (ev.type === "snapshot") {
          const s = ev as {
            status?: string;
            messages?: AskChatMsg[];
            assistantId?: string;
            chatId?: string;
            title?: string;
            phaseLabel?: string;
            reply?: string;
            thinking?: string;
            provider?: string;
            model?: string;
            error?: string;
            stats?: AskTurnStats;
            tools?: AskToolCallRecord[];
            createdAt?: number;
          };
          return {
            ...prev,
            status: (s.status as LiveAskState["status"]) || prev.status,
            messages: s.messages || prev.messages,
            assistantId: s.assistantId || prev.assistantId,
            chatId: s.chatId || prev.chatId,
            title: s.title || prev.title,
            phaseLabel: s.phaseLabel || prev.phaseLabel,
            reply: s.reply ?? prev.reply,
            thinking: s.thinking ?? prev.thinking,
            provider: s.provider || prev.provider,
            model: s.model || prev.model,
            error: s.error,
            stats: s.stats || prev.stats,
            tools: s.tools || prev.tools,
            startedAt: s.createdAt || prev.startedAt || Date.now(),
          };
        }
        if (ev.type === "meta") {
          const m = ev as Extract<AskStreamEvent, { type: "meta" }>;
          return {
            ...prev,
            provider: m.provider,
            model: m.model,
            chatId: m.chatId || prev.chatId,
            title: m.title || prev.title,
            startedAt: m.startedAt || prev.startedAt || Date.now(),
            status: "running",
          };
        }
        if (ev.type === "title") {
          const t = ev as Extract<AskStreamEvent, { type: "title" }>;
          return { ...prev, title: t.title, chatId: t.chatId || prev.chatId };
        }
        if (ev.type === "progress") {
          const p = ev as Extract<AskStreamEvent, { type: "progress" }>;
          return { ...prev, phaseLabel: p.label };
        }
        if (ev.type === "thinking" || ev.type === "reasoning.delta") {
          const text = (ev as { text: string }).text;
          const thinking = prev.thinking + text;
          return {
            ...prev,
            thinking,
            messages: prev.assistantId
              ? prev.messages.map((m) =>
                  m.id === prev.assistantId
                    ? { ...m, thinking, content: prev.reply, live: true }
                    : m,
                )
              : prev.messages,
          };
        }
        if (ev.type === "content" || ev.type === "delta") {
          const text = (ev as { text: string }).text;
          const reply = prev.reply + text;
          return {
            ...prev,
            reply,
            messages: prev.assistantId
              ? prev.messages.map((m) =>
                  m.id === prev.assistantId
                    ? { ...m, content: reply, thinking: prev.thinking || m.thinking, live: true }
                    : m,
                )
              : prev.messages,
          };
        }
        if (ev.type === "tool.start") {
          const t = ev as Extract<AskStreamEvent, { type: "tool.start" }>;
          return {
            ...prev,
            tools: [...prev.tools, { id: t.id, name: t.name, at: t.at }],
          };
        }
        if (ev.type === "tool.args") {
          const t = ev as Extract<AskStreamEvent, { type: "tool.args" }>;
          return {
            ...prev,
            tools: prev.tools.map((x) =>
              x.id === t.id ? { ...x, args: t.text } : x,
            ),
          };
        }
        if (ev.type === "tool.result") {
          const t = ev as Extract<AskStreamEvent, { type: "tool.result" }>;
          return {
            ...prev,
            tools: prev.tools.map((x) =>
              x.id === t.id
                ? { ...x, ok: t.ok, output: t.output, error: t.error }
                : x,
            ),
          };
        }
        if (ev.type === "done") {
          const d = ev as Extract<AskStreamEvent, { type: "done" }>;
          return {
            ...prev,
            status: d.stopped ? "stopped" : "done",
            reply: d.reply,
            thinking: d.thinking,
            provider: d.provider,
            model: d.model,
            stats: d.stats,
            tools: d.tools || prev.tools,
            phaseLabel: d.stopped ? "Stopped" : "Done",
            messages: prev.messages.map((m) =>
              m.id === prev.assistantId
                ? {
                    ...m,
                    content: d.reply,
                    thinking: d.thinking || undefined,
                    live: false,
                    stopped: d.stopped || undefined,
                  }
                : m,
            ),
          };
        }
        if (ev.type === "error") {
          const e = ev as Extract<AskStreamEvent, { type: "error" }>;
          return {
            ...prev,
            status: "error",
            error: e.error,
            phaseLabel: "Error",
          };
        }
        return prev;
      });
    },
    [emitLocal],
  );

  const attachToStream = useCallback(
    (streamId: string) => {
      esRef.current?.abort();
      const ac = new AbortController();
      esRef.current = ac;
      setLive((prev) => ({
        ...prev,
        streamId,
        status: "running",
        startedAt: prev.startedAt || Date.now(),
        reply: "",
        thinking: "",
        tools: [],
        error: undefined,
      }));

      void (async () => {
        try {
          const res = await fetch(`/api/ask/stream/${encodeURIComponent(streamId)}`, {
            signal: ac.signal,
            headers: { Accept: "text/event-stream" },
          });
          if (!res.ok || !res.body) {
            setLive((p) => ({
              ...p,
              status: "error",
              error: `Stream failed (${res.status})`,
            }));
            return;
          }
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buf = "";
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buf += decoder.decode(value, { stream: true });
            const chunks = buf.split("\n\n");
            buf = chunks.pop() || "";
            for (const chunk of chunks) {
              const lines = chunk.split("\n");
              for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed.startsWith("data:")) continue;
                const data = trimmed.slice(5).trim();
                if (data === "[DONE]") continue;
                try {
                  const json = JSON.parse(data) as AskStreamEvent | { type: string };
                  applyStreamEvent(json);
                } catch {
                  /* ignore */
                }
              }
            }
          }
        } catch (e) {
          if (ac.signal.aborted) return;
          setLive((p) => ({
            ...p,
            status: "error",
            error: e instanceof Error ? e.message : String(e),
          }));
        }
      })();
    },
    [applyStreamEvent],
  );

  const stop = useCallback(async () => {
    const id = liveRef.current.streamId;
    if (!id) return;
    try {
      await fetch(`/api/ask/stream/${encodeURIComponent(id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "stop" }),
      });
    } catch {
      /* ignore */
    }
  }, []);

  const send = useCallback(
    async (opts: SendOpts) => {
      if (liveRef.current.status === "running") {
        throw new Error("A chat response is already running.");
      }
      const assistantId = opts.assistantId || `a_${Date.now()}`;
      const userId = opts.userId || `u_${Date.now()}`;
      const question = opts.question.trim() || "(Attachment)";
      let messages = opts.messages ? [...opts.messages] : [];
      if (!messages.some((m) => m.role === "user" && m.content === question)) {
        messages = [
          ...messages,
          { id: userId, role: "user", content: question },
        ];
      }
      if (!messages.some((m) => m.id === assistantId)) {
        messages = [
          ...messages,
          { id: assistantId, role: "assistant", content: "", thinking: "", live: true },
        ];
      }

      let chatId = opts.chatId || null;
      const title = question.slice(0, 60) || "New chat";

      setLive({
        ...IDLE,
        status: "running",
        chatId,
        title,
        phaseLabel: "Starting…",
        startedAt: Date.now(),
        messages,
        assistantId,
        reply: "",
        thinking: "",
        tools: [],
      });

      // Persist bulky files via multipart first (never JSON.stringify large base64).
      let uploadedAttachments = (opts.attachments || []).map((a) => ({
        id: a.id,
        name: a.name,
        mime: a.mime,
        size: a.size,
        kind: a.kind,
        relativePath: a.relativePath,
      }));
      const needUpload = (opts.attachments || []).filter(
        (a) => (a.dataUrl || a.dataBase64) && !a.relativePath,
      );
      if (needUpload.length) {
        setLive((p) => ({ ...p, phaseLabel: "Uploading attachments…" }));
        for (const att of needUpload) {
          const form = new FormData();
          if (chatId) form.set("chatId", chatId);
          form.set("messageId", userId);
          form.set("title", question);
          const blob = attachmentToBlob(att);
          form.set("file", blob, att.name || "upload.bin");
          const up = await fetch("/api/ask/upload", { method: "POST", body: form });
          const upData = await up.json().catch(() => ({}));
          if (!up.ok) {
            const err = upData.error || `Upload failed (${up.status})`;
            setLive((p) => ({
              ...p,
              status: "error",
              error: err,
              phaseLabel: "Error",
            }));
            throw new Error(err);
          }
          if (upData.chatId && !chatId) {
            chatId = String(upData.chatId);
            setLive((p) => ({ ...p, chatId }));
          }
          const saved = Array.isArray(upData.attachments) ? upData.attachments[0] : null;
          if (saved) {
            uploadedAttachments = uploadedAttachments.map((a) =>
              a.id === att.id
                ? {
                    id: saved.id || a.id,
                    name: saved.name || a.name,
                    mime: saved.mime || a.mime,
                    size: saved.size || a.size,
                    kind: saved.kind || a.kind,
                    relativePath: saved.relativePath,
                  }
                : a,
            );
          }
        }
      }

      setLive((p) => ({ ...p, phaseLabel: "Starting…", chatId }));

      const res = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stream: true,
          question,
          history: opts.history || [],
          messages,
          assistantId,
          userId,
          chatId: chatId || undefined,
          reasoningEffort: opts.reasoningEffort,
          provider: opts.provider,
          model: opts.model,
          baseUrl: opts.baseUrl,
          apiKey: opts.apiKey,
          // Metadata only; bytes already on disk
          attachments: uploadedAttachments,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLive((p) => ({
          ...p,
          status: "error",
          error: data.error || `Request failed (${res.status})`,
          phaseLabel: "Error",
        }));
        throw new Error(data.error || `Request failed (${res.status})`);
      }
      const streamId = String(data.streamId || "");
      const resolvedChatId = (data.chatId as string | undefined) || chatId || undefined;
      setLive((p) => ({
        ...p,
        streamId,
        chatId: resolvedChatId || p.chatId,
        title: data.title || p.title,
        messages: data.messages || p.messages,
        assistantId: data.assistantId || assistantId,
      }));
      if (streamId) attachToStream(streamId);
      return { streamId, chatId: resolvedChatId };
    },
    [attachToStream],
  );

  // Reattach to a running job on mount.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/ask");
        const data = await res.json();
        if (cancelled) return;
        const running = data?.running;
        if (running?.id && running.status === "running") {
          setLive((p) => ({
            ...p,
            streamId: running.id,
            chatId: running.chatId || null,
            title: running.title || "Ask Finn",
            phaseLabel: running.phaseLabel || "Running…",
            status: "running",
            startedAt: running.createdAt || Date.now(),
          }));
          attachToStream(running.id);
        }
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attachToStream]);

  // Elapsed clock while running.
  useEffect(() => {
    if (live.status !== "running" || !live.startedAt) {
      setElapsedMs(0);
      return;
    }
    const tick = () => setElapsedMs(Date.now() - (live.startedAt || Date.now()));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [live.status, live.startedAt]);

  // Clear terminal states after a short delay when not on ask page? Keep until new chat.
  // Leave done/stopped/error until clearLive or new send.

  const value = useMemo<ChatSessionContextValue>(
    () => ({
      live,
      elapsedMs,
      isRunning: live.status === "running",
      send,
      stop,
      attachToStream,
      clearLive,
      onLiveEvent,
    }),
    [live, elapsedMs, send, stop, attachToStream, clearLive, onLiveEvent],
  );

  return (
    <ChatSessionContext.Provider value={value}>
      <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
        {children}
        <ChatStatusBar />
      </div>
    </ChatSessionContext.Provider>
  );
}

export function useChatSession() {
  const ctx = useContext(ChatSessionContext);
  if (!ctx) {
    throw new Error("useChatSession must be used within ChatSessionProvider");
  }
  return ctx;
}

/** Optional hook when provider may be absent (shouldn't happen in layout). */
export function useChatSessionOptional() {
  return useContext(ChatSessionContext);
}

function ChatStatusBar() {
  const ctx = useContext(ChatSessionContext);
  const pathname = usePathname();
  const onAsk = pathname === "/ask" || pathname.startsWith("/ask/");
  const visible = Boolean(ctx?.isRunning && !onAsk);

  useEffect(() => {
    if (!visible) return;
    document.body.style.paddingBottom = "52px";
    return () => {
      document.body.style.paddingBottom = "";
    };
  }, [visible]);

  if (!ctx || !visible) return null;
  const { live, elapsedMs, stop } = ctx;
  const href = live.chatId ? `/ask?chat=${encodeURIComponent(live.chatId)}` : "/ask";

  return (
    <div
      className={cn(
        "fixed inset-x-0 bottom-0 z-50 border-t border-border bg-card/95 backdrop-blur supports-[backdrop-filter]:bg-card/90",
        "px-3 py-2 shadow-[0_-4px_24px_rgba(0,0,0,0.08)]",
      )}
      role="status"
      aria-live="polite"
    >
      <div className="mx-auto flex max-w-6xl items-center gap-3">
        <Loader2 className="size-4 shrink-0 animate-spin text-primary" />
        <Link
          href={href}
          className="min-w-0 flex-1 truncate text-sm font-medium text-foreground hover:underline"
        >
          <span className="inline-flex items-center gap-1.5">
            <MessageSquare className="size-3.5 opacity-70" />
            {live.title || "Ask Finn"}
          </span>
          <span className="ml-2 text-xs font-normal text-muted-foreground">
            {live.phaseLabel || "Running…"}
            {elapsedMs > 0 ? ` · ${formatElapsed(elapsedMs)}` : ""}
          </span>
        </Link>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="gap-1.5"
          onClick={() => void stop()}
        >
          <Square className="size-3 fill-current" />
          Stop
        </Button>
        <Button type="button" size="sm" asChild>
          <Link href={href}>Open chat</Link>
        </Button>
      </div>
    </div>
  );
}

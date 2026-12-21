"use client";

import Link from "next/link";
import { FormEvent, useEffect, useRef, useState } from "react";
import { MessageSquare, SendHorizontal, Square } from "lucide-react";
import { useChatSession } from "@/components/ask/ChatSessionProvider";
import { Panel } from "@/components/desk";
import { useQuorumPresence } from "@/components/QuorumPresence";
import { useTheme } from "@/components/ThemeProvider";
import { Button } from "@/components/ui/button";
import { isAiSetupComplete } from "@/lib/ai-setup";
import type { ProjectionModel } from "@/lib/projections-model";
import { cn } from "@/lib/utils";

function displayAskContent(content: string) {
  const marker = "\n\n";
  if (content.startsWith("On the Finn Projections page (")) {
    const idx = content.indexOf(marker);
    if (idx >= 0) return content.slice(idx + marker.length);
  }
  return content;
}

const PROJECTION_ASK_PREFILLS = [
  "What will my cash flow look like over the next 12 months, starting this month?",
  "Which categories drive most of the projected spending?",
  "How does the current what-if change my ending balance?",
  "Can the planned one-offs fit without draining cash?",
  "Where is this forecast most sensitive: income, spend, or one-offs?",
];

type AiProvider = "lmstudio" | "openrouter" | "custom";

type PanelMsg = {
  id: string;
  role: "user" | "assistant";
  content: string;
};

export function ProjectionAskFinn({
  model,
  smoothOutliers,
  includeExcluded,
  whatIfLabel,
}: {
  model: ProjectionModel;
  smoothOutliers: boolean;
  includeExcluded: boolean;
  whatIfLabel: string;
}) {
  const { askChatProvider } = useTheme();
  const { available, finnUrl } = useQuorumPresence();
  const preferQuorum = askChatProvider === "quorum" && available;
  const { live, isRunning, send, stop } = useChatSession();

  const [draft, setDraft] = useState("");
  const [chatId, setChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<PanelMsg[]>([]);
  const [provider, setProvider] = useState<AiProvider>("lmstudio");
  const [aiModel, setAiModel] = useState("");
  const [reasoning, setReasoning] = useState("auto");
  const [aiReady, setAiReady] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  const transcriptRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/settings", { cache: "no-store" })
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        const ai = data?.ai || {};
        const nextProvider: AiProvider =
          ai.provider === "lmstudio" || ai.provider === "openrouter" || ai.provider === "custom"
            ? ai.provider
            : "lmstudio";
        setProvider(nextProvider);
        setAiModel(String(ai.model || "").trim());
        if (ai.reasoningEffort) setReasoning(String(ai.reasoningEffort));
        setAiReady(isAiSetupComplete(ai));
      })
      .catch(() => {
        if (!cancelled) setAiReady(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!chatId || live.chatId !== chatId) return;
    if (!live.messages?.length) return;
    setMessages(
      live.messages
        .filter((m) => m.role === "user" || m.role === "assistant")
        .map((m) => ({
          id: m.id,
          role: m.role as "user" | "assistant",
          content: displayAskContent(
            m.role === "assistant" && m.live ? live.reply || m.content : m.content,
          ),
        })),
    );
  }, [chatId, live.chatId, live.messages, live.reply]);

  useEffect(() => {
    const el = transcriptRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages, isRunning]);

  const contextLine = [
    `Forecast model: ${model}`,
    `Smooth outliers: ${smoothOutliers ? "on" : "off"}`,
    `Include excluded categories: ${includeExcluded ? "yes" : "no"}`,
    `What-if: ${whatIfLabel}`,
  ].join("; ");

  const askText = (question: string) =>
    `On the Finn Projections page (${contextLine}). Call finn_projections with model=${model}, include_excluded=${includeExcluded}, smooth_outliers=${smoothOutliers} before answering.\n\n${question}`;

  const openQuorum = (question: string) => {
    const url = new URL(finnUrl);
    url.searchParams.set("prompt", askText(question));
    url.searchParams.set("send", "1");
    window.open(url.toString(), "_blank", "noopener,noreferrer");
  };

  const sendBuiltin = async (question: string) => {
    if (isRunning) return;
    setError("");
    const text = askText(question);
    try {
      let activeChatId = chatId;
      if (!activeChatId) {
        const created = await fetch("/api/chats", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: question.replace(/\s+/g, " ").slice(0, 60) || "Projections" }),
        }).then((r) => r.json());
        if (!created?.id) throw new Error("Could not start chat.");
        activeChatId = String(created.id);
        setChatId(activeChatId);
      }
      const history = messages
        .filter((m) => m.content.trim())
        .map((m) => ({ role: m.role, content: m.content }));
      setMessages((prev) => [
        ...prev,
        { id: `u_${Date.now()}`, role: "user", content: question },
        { id: `a_${Date.now()}`, role: "assistant", content: "" },
      ]);
      await send({
        question: text,
        chatId: activeChatId,
        history,
        reasoningEffort: reasoning,
        provider,
        model: aiModel || undefined,
      });
    } catch (e) {
      setError(String((e as Error).message || e) || "Could not ask Finn.");
    }
  };

  const submit = (raw: string) => {
    const question = raw.trim();
    if (!question) return;
    setDraft("");
    if (preferQuorum) {
      openQuorum(question);
      return;
    }
    void sendBuiltin(question);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    submit(draft);
  };

  const builtinBlocked = !preferQuorum && aiReady === false;
  const canSend = !!draft.trim() && !builtinBlocked && (preferQuorum || !isRunning);
  const askLabel = preferQuorum ? "Ask Quorum/Finn" : "Ask Finn";

  return (
    <Panel className="mt-4 overflow-hidden p-0 xl:mt-5">
      <div className="flex flex-col gap-1 border-b border-border/80 bg-accent px-5 py-4 text-accent-foreground sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
            <MessageSquare className="size-4 text-muted-foreground" aria-hidden />
            {askLabel}
          </h2>
        </div>
        {chatId && !preferQuorum ? (
          <Link
            href={`/ask?chat=${encodeURIComponent(chatId)}`}
            className="text-xs font-medium text-primary hover:underline"
          >
            Open full chat
          </Link>
        ) : null}
      </div>

      <div className="flex flex-col gap-3 px-5 py-5 sm:px-6">
        {!preferQuorum && messages.length > 0 ? (
          <div
            ref={transcriptRef}
            className="max-h-72 space-y-2 overflow-y-auto rounded-lg border border-border/70 bg-muted/30 px-3 py-3"
          >
            {messages.map((m) => (
              <div
                key={m.id}
                className={cn(
                  "max-w-[92%] rounded-lg px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap",
                  m.role === "user"
                    ? "ml-auto bg-primary text-primary-foreground"
                    : "bg-card text-foreground ring-1 ring-border/70",
                )}
              >
                {m.content || (m.role === "assistant" && isRunning ? live.phaseLabel || "Thinking…" : "")}
              </div>
            ))}
          </div>
        ) : null}

        <div className="flex flex-wrap gap-1.5">
          {PROJECTION_ASK_PREFILLS.map((q) => (
            <button
              key={q}
              type="button"
              disabled={builtinBlocked || (!preferQuorum && isRunning)}
              onClick={() => submit(q)}
              className="rounded-full border border-border bg-background px-2.5 py-1 text-left text-[0.6875rem] text-foreground transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-50"
            >
              {q}
            </button>
          ))}
        </div>

        <form onSubmit={onSubmit} className="flex items-end gap-2">
          <label className="sr-only" htmlFor="projection-ask-input">
            {askLabel} about projections
          </label>
          <textarea
            id="projection-ask-input"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit(draft);
              }
            }}
            rows={2}
            placeholder={`${askLabel} about this forecast…`}
            disabled={builtinBlocked}
            className="min-h-[2.75rem] min-w-0 flex-1 resize-none rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
          />
          {!preferQuorum && isRunning ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 gap-1.5"
              onClick={() => void stop()}
            >
              <Square className="size-3 fill-current" />
              Stop
            </Button>
          ) : (
            <Button type="submit" size="sm" className="h-9 gap-1.5" disabled={!canSend}>
              <SendHorizontal className="size-3.5" />
              Ask
            </Button>
          )}
        </form>

        {builtinBlocked ? (
          <p className="text-xs text-muted-foreground">
            Set up an AI provider in{" "}
            <Link href="/settings?section=ai" className="font-medium text-primary hover:underline">
              Settings
            </Link>{" "}
            before using Ask Finn.
          </p>
        ) : null}
        {error ? <p className="text-xs text-bad">{error}</p> : null}
      </div>
    </Panel>
  );
}

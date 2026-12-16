"use client";

import { useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  Loader2,
  Pencil,
  Wrench,
} from "lucide-react";
import { SafeMarkdown } from "@/components/SafeMarkdown";
import {
  formatAskStatsLine,
  parseAskMessageMeta,
  type AskToolCallRecord,
} from "@/lib/ask-types";
import { parseAskTxToolOutput } from "@/lib/ask-tx-results";
import { cn } from "@/lib/utils";
import { AskIconBtn } from "./AskIconBtn";
import { LightboxableImage } from "./AskImageLightbox";
import { AskTxResults } from "./AskTxResults";
import { copyText, messageToMarkdown, type CopyableMsg } from "./ask-copy";

export function AskTranscript({
  messages,
  liveAssistantId,
  liveReply,
  liveThinking,
  liveTools,
  liveReasoningBlocks,
  isRunning,
  phaseLabel,
  expandThinking,
  onEditUser,
  className,
}: {
  messages: CopyableMsg[];
  liveAssistantId?: string | null;
  liveReply?: string;
  liveThinking?: string;
  liveTools?: AskToolCallRecord[];
  liveReasoningBlocks?: string[];
  isRunning?: boolean;
  phaseLabel?: string;
  /** When true, all thinking blocks start expanded. */
  expandThinking?: boolean;
  /** Edit a user prompt and regenerate from that turn. */
  onEditUser?: (messageId: string, content: string) => Promise<void> | void;
  className?: string;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const onScroll = () => {
      const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
      stickRef.current = dist < 48;
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el || !stickRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [messages, liveReply, liveThinking, liveTools, isRunning]);

  const rendered = messages.map((m) => {
    if (isRunning && m.id === liveAssistantId) {
      return {
        ...m,
        content: liveReply ?? m.content,
        thinking: liveThinking || m.thinking,
        live: true as const,
        tools: liveTools,
        reasoningBlocks: liveReasoningBlocks,
      };
    }
    return { ...m, live: false as const };
  });

  return (
    <div className={cn("flex min-h-0 flex-1 flex-col", className)}>
      <div ref={scrollerRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <div className="mx-auto flex w-full max-w-[var(--ask-bubble-width,60%)] min-w-[280px] flex-col gap-4">
          {rendered.length === 0 ? (
            <div className="py-16 text-center text-sm text-muted-foreground">
              Ask about spend, budgets, accounts, or anything in your ledger.
            </div>
          ) : null}
          {rendered.map((m) => (
            <MessageBubble
              key={m.id}
              message={m}
              expandPreferred={!!expandThinking}
              tools={"tools" in m ? m.tools : undefined}
              reasoningBlocks={
                "reasoningBlocks" in m ? m.reasoningBlocks : undefined
              }
              canEdit={!!onEditUser && !isRunning && m.role === "user"}
              onEditUser={onEditUser}
            />
          ))}
          {isRunning ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" />
              {phaseLabel || "Working…"}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function MessageBubble({
  message,
  expandPreferred,
  tools: liveTools,
  reasoningBlocks: liveBlocks,
  canEdit,
  onEditUser,
}: {
  message: CopyableMsg & { live?: boolean };
  expandPreferred: boolean;
  tools?: AskToolCallRecord[];
  reasoningBlocks?: string[];
  canEdit?: boolean;
  onEditUser?: (messageId: string, content: string) => Promise<void> | void;
}) {
  const meta = parseAskMessageMeta(message.meta);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!editing) setDraft(message.content);
  }, [message.content, editing]);

  useEffect(() => {
    if (!editing) return;
    const ta = taRef.current;
    if (!ta) return;
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }, [editing]);

  if (meta.kind === "model_switch" || meta.kind === "reasoning_switch") {
    return (
      <div className="flex justify-center">
        <div className="rounded-full border border-border bg-muted/40 px-3 py-1 text-[0.7rem] text-muted-foreground">
          {message.content}
        </div>
      </div>
    );
  }

  const isUser = message.role === "user";
  const blocks =
    liveBlocks?.length
      ? liveBlocks
      : meta.reasoning?.length
        ? meta.reasoning
        : message.thinking
          ? [message.thinking]
          : [];
  const tools = liveTools?.length ? liveTools : meta.tools || [];
  const at = meta.at;
  const timeLabel = at
    ? new Date(at).toLocaleTimeString(undefined, {
        hour: "numeric",
        minute: "2-digit",
      })
    : "";
  const timeFull = at ? new Date(at).toLocaleString() : "";
  const edited = !!meta.editedAt;

  const beginEdit = () => {
    if (!canEdit || !onEditUser) return;
    setEditError(null);
    setDraft(message.content);
    setEditing(true);
  };

  const cancelEdit = () => {
    setEditing(false);
    setDraft(message.content);
    setEditError(null);
    setSaving(false);
  };

  const saveEdit = async () => {
    if (!onEditUser) return;
    const next = draft.trim();
    if (!next) {
      setEditError("Prompt cannot be empty.");
      return;
    }
    setSaving(true);
    setEditError(null);
    try {
      await onEditUser(message.id, next);
      setEditing(false);
    } catch (e) {
      setEditError(e instanceof Error ? e.message : String(e));
      setSaving(false);
      taRef.current?.focus();
    }
  };

  return (
    <div
      className={cn(
        "group/msg flex flex-col gap-1.5",
        isUser ? "items-end" : "items-start",
      )}
    >
      <div className="flex items-baseline gap-2 px-0.5 text-[0.7rem] text-muted-foreground">
        <span className="font-medium text-foreground/80">
          {isUser ? "You" : "Finn"}
        </span>
        {timeLabel ? (
          <time dateTime={at ? new Date(at).toISOString() : undefined} title={timeFull}>
            {timeLabel}
          </time>
        ) : null}
        {isUser && edited ? (
          <span className="text-[0.65rem] font-medium tracking-wide lowercase opacity-65">
            edited
          </span>
        ) : null}
      </div>

      {!isUser
        ? blocks.map((b, i) => (
            <ThinkingBlock
              key={`${message.id}-r-${i}`}
              index={i}
              text={b}
              openPreferred={expandPreferred}
              live={!!message.live && i === blocks.length - 1}
            />
          ))
        : null}

      {!isUser
        ? tools.map((t) => <ToolLine key={t.id} tool={t} />)
        : null}

      {!isUser
        ? tools.map((t) => {
            if (!t.ok || !t.output) return null;
            const parsed = parseAskTxToolOutput(t.output);
            if (!parsed?.rows.length) return null;
            return (
              <AskTxResults
                key={`tx-${t.id}`}
                result={parsed}
                toolArgs={t.args}
              />
            );
          })
        : null}

      {(message.content || message.live || editing) && (
        <div
          className={cn(
            "relative max-w-full rounded-2xl text-[0.9375rem] leading-relaxed",
            isUser
              ? "min-w-[min(12rem,100%)] border border-ask-user-border bg-ask-user text-ask-user-foreground"
              : "border border-ask-assistant-border bg-ask-assistant text-ask-assistant-foreground shadow-sm",
            editing
              ? "w-full min-w-[min(22rem,100%)] px-3.5 py-2.5"
              : "px-3.5 py-2.5",
            isUser && !editing ? "pb-9" : null,
            message.live && !message.content && !editing ? "hidden" : null,
          )}
        >
          {isUser && editing ? (
            <div className="flex flex-col gap-2">
              <textarea
                ref={taRef}
                value={draft}
                disabled={saving}
                rows={Math.min(12, Math.max(3, draft.split("\n").length + 1))}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    cancelEdit();
                  }
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    void saveEdit();
                  }
                }}
                className="w-full resize-y rounded-lg border border-ask-user-border bg-background px-2.5 py-2 text-sm leading-relaxed text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-60"
              />
              {meta.attachments?.length ? (
                <AttachmentChips attachments={meta.attachments} onUser />
              ) : null}
              {editError ? (
                <p className="text-xs text-destructive">{editError}</p>
              ) : null}
              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={cancelEdit}
                  className="inline-flex h-7 cursor-pointer items-center rounded-md border border-ask-user-border bg-transparent px-2.5 text-xs font-medium text-ask-user-foreground hover:bg-background/60 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void saveEdit()}
                  className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground shadow-sm hover:opacity-90 disabled:opacity-50"
                >
                  {saving ? <Loader2 className="size-3 animate-spin" /> : null}
                  Save & regenerate
                </button>
              </div>
            </div>
          ) : (
            <>
              {isUser ? (
                <div className="whitespace-pre-wrap">{message.content}</div>
              ) : (
                <SafeMarkdown text={message.content} live={!!message.live} />
              )}
              {meta.attachments?.length ? (
                <AttachmentChips attachments={meta.attachments} onUser={isUser} />
              ) : null}
              {isUser && canEdit && onEditUser ? (
                <div className="absolute right-2 bottom-2">
                  <AskIconBtn
                    className="size-7 rounded-md border-ask-user-border bg-background/90 text-foreground hover:bg-background"
                    title="Edit & regenerate"
                    aria-label="Edit prompt and regenerate"
                    onClick={beginEdit}
                  >
                    <Pencil className="size-3.5" />
                  </AskIconBtn>
                </div>
              ) : null}
            </>
          )}
        </div>
      )}

      {!isUser && (message.content || meta.stats) && !message.live ? (
        <MsgFooter message={message} statsLine={formatAskStatsLine(meta.stats)} />
      ) : null}
    </div>
  );
}

function AttachmentChips({
  attachments,
  onUser,
}: {
  attachments: NonNullable<ReturnType<typeof parseAskMessageMeta>["attachments"]>;
  onUser?: boolean;
}) {
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {attachments.map((a) =>
        a.kind === "image" && a.relativePath ? (
          <LightboxableImage
            key={a.id}
            src={`/api/ask/attachments/${a.relativePath}`}
            alt={a.name || "Attachment"}
            className="max-h-40 rounded-lg border border-border/60"
          />
        ) : (
          <span
            key={a.id}
            className={cn(
              "rounded-md border px-2 py-0.5 text-xs",
              onUser
                ? "border-ask-user-border bg-background/50"
                : "border-border/60 bg-muted/40",
            )}
          >
            {a.name}
          </span>
        ),
      )}
    </div>
  );
}

function ThinkingBlock({
  index,
  text,
  openPreferred,
  live,
}: {
  index: number;
  text: string;
  openPreferred: boolean;
  live?: boolean;
}) {
  const [open, setOpen] = useState(openPreferred);
  useEffect(() => {
    setOpen(openPreferred);
  }, [openPreferred]);

  const chars = text.length;
  return (
    <details
      className="w-full max-w-full rounded-xl border border-border/70 bg-muted/30 text-sm open:bg-muted/40"
      open={open}
      onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}
    >
      <summary className="cursor-pointer select-none px-3 py-2 text-xs text-muted-foreground">
        Thinking #{index + 1}
        {chars ? ` · ${chars} chars` : ""}
        {live ? " · streaming" : ""}{" "}
        <span className="opacity-70">
          ({open ? "click to collapse" : "click to expand"})
        </span>
      </summary>
      <div className="border-t border-border/50 px-3 py-2">
        <pre className="whitespace-pre-wrap font-mono text-[0.75rem] leading-relaxed text-muted-foreground">
          {text}
        </pre>
      </div>
    </details>
  );
}

function ToolLine({ tool }: { tool: AskToolCallRecord }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="w-full rounded-lg border border-border/60 bg-muted/20 text-xs">
      <button
        type="button"
        className="flex w-full cursor-pointer items-center gap-2 px-2.5 py-1.5 text-left text-muted-foreground hover:bg-muted/40"
        onClick={() => setOpen((v) => !v)}
      >
        <Wrench className="size-3.5 shrink-0" />
        <span className="font-medium text-foreground/80">{tool.name}</span>
        {tool.ok === false ? (
          <span className="text-destructive">failed</span>
        ) : tool.ok === true ? (
          <span className="text-emerald-600">ok</span>
        ) : (
          <Loader2 className="size-3 animate-spin" />
        )}
      </button>
      {open ? (
        <div className="space-y-2 border-t border-border/50 px-2.5 py-2 font-mono text-[0.7rem]">
          {tool.args ? (
            <div>
              <div className="mb-0.5 text-muted-foreground">args</div>
              <pre className="max-h-40 overflow-auto whitespace-pre-wrap">{tool.args}</pre>
            </div>
          ) : null}
          {tool.error ? (
            <div className="text-destructive">{tool.error}</div>
          ) : tool.output ? (
            <div>
              <div className="mb-0.5 text-muted-foreground">result</div>
              <pre className="max-h-48 overflow-auto whitespace-pre-wrap">
                {tool.output.slice(0, 8000)}
              </pre>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function MsgFooter({
  message,
  statsLine,
}: {
  message: CopyableMsg;
  statsLine: string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex max-w-full items-center gap-2 px-0.5">
      <AskIconBtn
        className="size-7 rounded-md"
        title="Copy message"
        onClick={async () => {
          const ok = await copyText(messageToMarkdown(message));
          if (ok) {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1200);
          }
        }}
      >
        {copied ? (
          <Check className="size-3.5 text-emerald-600" />
        ) : (
          <Copy className="size-3.5" />
        )}
      </AskIconBtn>
      {statsLine ? (
        <span className="truncate font-mono text-[0.68rem] text-muted-foreground">
          {statsLine}
        </span>
      ) : null}
    </div>
  );
}

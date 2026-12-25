"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Check, ChevronsDownUp, ChevronsUpDown, Copy } from "lucide-react";
import { Shell } from "@/components/Shell";
import type { ModelTypeaheadOption } from "@/components/ModelTypeahead";
import {
  formatUsdCost,
  parseAskMessageMeta,
  serializeAskMessageMeta,
  sumAskChatCost,
  type AskAttachmentUpload,
  type ChatTurn,
  type ReasoningEffort,
} from "@/lib/ask-types";
import { AskComposer } from "./AskComposer";
import { AskIconBtn } from "./AskIconBtn";
import type { AskSidebarChat } from "./AskSidebar";
import { useAskSidebarHost } from "./AskSidebarHost";
import { AskTranscript } from "./AskTranscript";
import { useChatSession } from "./ChatSessionProvider";
import { chatToMarkdown, copyText, type CopyableMsg } from "./ask-copy";

const THINKING_PREF_KEY = "finn.ask.thinkingExpand";

type AiProvider = "lmstudio" | "openrouter" | "custom";

/** Prefer a loaded local model; keep saved id when it is loaded or when cloud. */
function pickActiveModel(
  saved: string,
  models: ModelTypeaheadOption[],
  provider: AiProvider,
): string {
  if (provider === "openrouter") return saved;
  const loaded = models.filter((m) => m.loaded);
  if (!loaded.length) return saved;
  if (saved && loaded.some((m) => m.id === saved)) return saved;
  return loaded[0]!.id;
}

export function AskChatPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { live, isRunning, send, stop, clearLive, onLiveEvent } = useChatSession();
  const { registerChats, showChatsPanel } = useAskSidebarHost();

  const [chats, setChats] = useState<AskSidebarChat[]>([]);
  const [query, setQuery] = useState("");
  const [chatId, setChatId] = useState<string | null>(searchParams.get("chat"));
  const [messages, setMessages] = useState<CopyableMsg[]>([]);
  const [title, setTitle] = useState("Ask Finn");
  const [provider, setProvider] = useState<AiProvider>("lmstudio");
  const [model, setModel] = useState("");
  const [models, setModels] = useState<ModelTypeaheadOption[]>([]);
  const [reasoning, setReasoning] = useState<ReasoningEffort>("auto");
  const [copiedAll, setCopiedAll] = useState(false);
  const [expandThinking, setExpandThinking] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    try {
      setExpandThinking(localStorage.getItem(THINKING_PREF_KEY) === "1");
    } catch {
      /* ignore */
    }
  }, []);

  const setExpandThinkingPreferred = useCallback((next: boolean) => {
    setExpandThinking(next);
    try {
      localStorage.setItem(THINKING_PREF_KEY, next ? "1" : "0");
    } catch {
      /* ignore */
    }
  }, []);

  const lastAssistantRef = useRef<{
    provider?: string;
    model?: string;
    reasoning?: string;
  }>({});

  const refreshChats = useCallback(async (q = query) => {
    try {
      const res = await fetch(`/api/chats?q=${encodeURIComponent(q)}`);
      const data = await res.json();
      setChats(
        (data.chats || []).map(
          (c: {
            id: string;
            title: string;
            updatedAt: number;
            preview?: string;
            messageCount?: number;
          }) => ({
            id: c.id,
            title: c.title,
            updatedAt: c.updatedAt,
            preview: c.preview,
            messageCount: c.messageCount,
          }),
        ),
      );
    } catch {
      /* ignore */
    }
  }, [query]);

  /** Last model per provider, so switching providers in the composer restores each one's pick. */
  const providerModelsRef = useRef<Partial<Record<AiProvider, string>>>({});
  const modelsReqRef = useRef(0);

  const applyProviderModels = useCallback(
    async (nextProvider: AiProvider, savedModel: string) => {
      const req = ++modelsReqRef.current;
      try {
        const res = await fetch("/api/ai", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "models", provider: nextProvider }),
        });
        const data = await res.json().catch(() => ({}));
        if (req !== modelsReqRef.current) return;
        const nextModels: ModelTypeaheadOption[] = Array.isArray(data.models)
          ? data.models.map((m: { id: string; label?: string; loaded?: boolean }) => ({
              id: m.id,
              label: m.label || m.id,
              loaded: !!m.loaded,
            }))
          : [];
        setModels(nextModels);
        // Prefer a currently loaded local model over a stale Settings pick
        // (e.g. Bonsai saved but another model is loaded in LM Studio).
        const picked = pickActiveModel(savedModel, nextModels, nextProvider);
        providerModelsRef.current[nextProvider] = picked;
        setModel(picked);
      } catch {
        if (req !== modelsReqRef.current) return;
        setModel(savedModel);
      }
    },
    [],
  );

  const switchProvider = useCallback(
    (next: AiProvider) => {
      if (model) providerModelsRef.current[provider] = model;
      const saved = providerModelsRef.current[next] || "";
      setProvider(next);
      if (next !== provider) {
        setModels([]);
        setModel(saved);
      }
      void applyProviderModels(next, saved);
    },
    [applyProviderModels, model, provider],
  );

  const loadSettings = useCallback(async () => {
    try {
      const res = await fetch("/api/settings");
      const data = await res.json();
      const ai = data.ai || {};
      const nextProvider: AiProvider =
        ai.provider === "lmstudio" || ai.provider === "openrouter" || ai.provider === "custom"
          ? ai.provider
          : "lmstudio";
      setProvider(nextProvider);
      if (ai.reasoningEffort) setReasoning(ai.reasoningEffort as ReasoningEffort);

      const saved = String(ai.model || "").trim();
      const slots = (ai.providers || {}) as Partial<Record<AiProvider, { model?: string }>>;
      for (const p of ["lmstudio", "openrouter", "custom"] as AiProvider[]) {
        const slotModel = String(slots[p]?.model || "").trim();
        if (slotModel) providerModelsRef.current[p] = slotModel;
      }
      providerModelsRef.current[nextProvider] = saved;
      // Seed from settings, then refresh from the live provider catalog.
      const seedModels: ModelTypeaheadOption[] = Array.isArray(ai.models)
        ? ai.models.map((m: { id: string; label?: string; loaded?: boolean }) => ({
            id: m.id,
            label: m.label || m.id,
            loaded: m.loaded,
          }))
        : [];
      setModels(seedModels);
      setModel(pickActiveModel(saved, seedModels, nextProvider));
      await applyProviderModels(nextProvider, saved);
    } catch {
      /* ignore */
    }
  }, [applyProviderModels]);

  const openChat = useCallback(async (id: string | null) => {
    setLoadError(null);
    if (!id) {
      setChatId(null);
      setMessages([]);
      setTitle("Ask Finn");
      lastAssistantRef.current = {};
      router.replace("/ask");
      return;
    }
    try {
      const res = await fetch(`/api/chats/${encodeURIComponent(id)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Chat not found");
      setChatId(id);
      setTitle(data.title || "Ask Finn");
      const msgs = (data.messages || []) as CopyableMsg[];
      setMessages(msgs);
      const lastAsst = [...msgs].reverse().find((m) => m.role === "assistant");
      if (lastAsst?.meta) {
        try {
          const meta = JSON.parse(lastAsst.meta);
          lastAssistantRef.current = {
            provider: meta.provider,
            model: meta.model,
            reasoning: meta.reasoningEffort,
          };
        } catch {
          lastAssistantRef.current = {};
        }
      } else {
        lastAssistantRef.current = {};
      }
      router.replace(`/ask?chat=${encodeURIComponent(id)}`);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    }
  }, [router]);

  useEffect(() => {
    void loadSettings();
    void refreshChats("");
  }, [loadSettings, refreshChats]);

  useEffect(() => {
    const id = searchParams.get("chat");
    if (id && id !== chatId) void openChat(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Sync live job messages into transcript when this chat is active.
  useEffect(() => {
    if (!isRunning) return;
    if (live.chatId && live.chatId !== chatId) {
      // Background run for another chat; don't overwrite.
      return;
    }
    if (live.messages?.length) {
      setMessages(live.messages as CopyableMsg[]);
      if (live.chatId && !chatId) {
        setChatId(live.chatId);
        router.replace(`/ask?chat=${encodeURIComponent(live.chatId)}`);
      }
      if (live.title) setTitle(live.title);
    }
  }, [isRunning, live.messages, live.chatId, live.title, chatId, router]);

  useEffect(() => {
    return onLiveEvent((ev) => {
      if (ev.type === "done" || ev.type === "error") {
        void refreshChats();
        if (live.chatId && live.chatId === chatId) {
          void openChat(live.chatId);
        }
      }
      if (ev.type === "title") {
        const t = ev as { chatId?: string; title: string };
        const titleText = String(t.title || "").trim();
        if (!titleText) return;
        if (!t.chatId || t.chatId === chatId || t.chatId === live.chatId) {
          setTitle(titleText);
        }
        if (t.chatId) {
          setChats((prev) =>
            prev.map((c) =>
              c.id === t.chatId ? { ...c, title: titleText, updatedAt: Date.now() } : c,
            ),
          );
        }
        void refreshChats();
      }
    });
  }, [onLiveEvent, refreshChats, openChat, live.chatId, chatId]);

  // Debounced search
  useEffect(() => {
    const t = window.setTimeout(() => void refreshChats(query), 200);
    return () => window.clearTimeout(t);
  }, [query, refreshChats]);

  const historyForApi = useMemo((): ChatTurn[] => {
    return messages
      .filter((m) => m.role === "user" || m.role === "assistant")
      .filter((m) => {
        try {
          const meta = m.meta ? JSON.parse(m.meta) : {};
          return meta.kind !== "model_switch" && meta.kind !== "reasoning_switch";
        } catch {
          return true;
        }
      })
      .map((m) => ({ role: m.role, content: m.content }));
  }, [messages]);

  const appendSwitchNotices = useCallback(
    (base: CopyableMsg[]) => {
      const notices: CopyableMsg[] = [];
      const prev = lastAssistantRef.current;
      const provModel = `${provider} · ${model}`;
      const prevPM =
        prev.provider && prev.model ? `${prev.provider} · ${prev.model}` : "";
      if (prevPM && (prev.provider !== provider || prev.model !== model)) {
        notices.push({
          id: `sw_model_${Date.now()}`,
          role: "assistant",
          content: `Model ${prevPM} → ${provModel} switched`,
          meta: serializeAskMessageMeta({
            kind: "model_switch",
            switchFrom: prevPM,
            switchTo: provModel,
            at: Date.now(),
          }),
        });
      }
      if (prev.reasoning && prev.reasoning !== reasoning) {
        notices.push({
          id: `sw_reason_${Date.now() + 1}`,
          role: "assistant",
          content: `Reasoning ${prev.reasoning} → ${reasoning}`,
          meta: serializeAskMessageMeta({
            kind: "reasoning_switch",
            switchFrom: prev.reasoning,
            switchTo: reasoning,
            reasoningEffort: reasoning,
            at: Date.now(),
          }),
        });
      }
      return [...base, ...notices];
    },
    [provider, model, reasoning],
  );

  const onSend = async (opts: { text: string; attachments: AskAttachmentUpload[] }) => {
    if (isRunning) return;
    const userId = `u_${Date.now()}`;
    const assistantId = `a_${Date.now()}`;
    const question = opts.text.trim() || "(Attachment)";
    const titleGuess = question.replace(/\s+/g, " ").slice(0, 60) || "New chat";

    // Create (or reuse) the chat up front so it appears in the sidebar immediately.
    let activeChatId = chatId;
    if (!activeChatId) {
      try {
        const created = await fetch("/api/chats", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: titleGuess }),
        }).then((r) => r.json());
        if (created?.id) {
          activeChatId = String(created.id);
          setChatId(activeChatId);
          setTitle(String(created.title || titleGuess));
          router.replace(`/ask?chat=${encodeURIComponent(activeChatId)}`);
          setChats((prev) => {
            if (prev.some((c) => c.id === activeChatId)) return prev;
            return [
              {
                id: activeChatId!,
                title: String(created.title || titleGuess),
                updatedAt: Date.now(),
                preview: question,
                messageCount: 0,
              },
              ...prev,
            ];
          });
          showChatsPanel();
        }
      } catch {
        /* server startAskJob will still create one */
      }
    } else {
      // Bump existing row to the top while the run starts.
      setChats((prev) => {
        const rest = prev.filter((c) => c.id !== activeChatId);
        const cur = prev.find((c) => c.id === activeChatId);
        return [
          {
            id: activeChatId!,
            title: cur?.title || title || titleGuess,
            updatedAt: Date.now(),
            preview: question,
            messageCount: (cur?.messageCount || 0) + 1,
          },
          ...rest,
        ];
      });
      showChatsPanel();
    }

    let nextMsgs = appendSwitchNotices(messages);
    const userMeta = opts.attachments.length
      ? serializeAskMessageMeta({
          attachments: opts.attachments.map((a) => {
            const { dataUrl, dataBase64, kind, ...rest } = a;
            void dataUrl;
            void dataBase64;
            return { ...rest, kind: kind ?? "file" };
          }),
          at: Date.now(),
        })
      : serializeAskMessageMeta({ at: Date.now() });

    nextMsgs = [
      ...nextMsgs,
      { id: userId, role: "user", content: question, meta: userMeta },
      { id: assistantId, role: "assistant", content: "", thinking: "", live: true } as CopyableMsg,
    ];
    setMessages(nextMsgs);

    try {
      const result = await send({
        question,
        chatId: activeChatId || undefined,
        history: historyForApi,
        messages: nextMsgs as never,
        assistantId,
        userId,
        reasoningEffort: reasoning,
        provider,
        model,
        attachments: opts.attachments,
      });
      if (result.chatId) {
        setChatId(result.chatId);
        router.replace(`/ask?chat=${encodeURIComponent(result.chatId)}`);
        setChats((prev) => {
          if (prev.some((c) => c.id === result.chatId)) {
            return prev.map((c) =>
              c.id === result.chatId
                ? { ...c, updatedAt: Date.now(), preview: question }
                : c,
            );
          }
          return [
            {
              id: result.chatId!,
              title: titleGuess,
              updatedAt: Date.now(),
              preview: question,
              messageCount: 2,
            },
            ...prev,
          ];
        });
      }
      lastAssistantRef.current = {
        provider,
        model,
        reasoning,
      };
      void fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ai: { reasoningEffort: reasoning } }),
      }).catch(() => {});
      void refreshChats();
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? {
                ...m,
                content: e instanceof Error ? e.message : String(e),
                live: false,
              }
            : m,
        ),
      );
    }
  };

  const onEditUser = useCallback(
    async (messageId: string, content: string) => {
      const nextText = content.trim();
      if (!nextText) throw new Error("Prompt cannot be empty.");
      if (!chatId) throw new Error("Cannot edit this message.");

      if (isRunning) {
        await stop();
      }

      const idx = messages.findIndex((m) => m.id === messageId && m.role === "user");
      if (idx < 0) throw new Error("Message not found.");

      const original = messages[idx]!;
      const prevMeta = parseAskMessageMeta(original.meta);
      const userMeta = serializeAskMessageMeta({
        ...prevMeta,
        editedAt: Date.now(),
        at: prevMeta.at || Date.now(),
      });
      const editedUser: CopyableMsg = {
        ...original,
        content: nextText,
        meta: userMeta,
      };
      const kept = [...messages.slice(0, idx), editedUser];
      const history: ChatTurn[] = kept
        .slice(0, -1)
        .filter((m) => m.role === "user" || m.role === "assistant")
        .filter((m) => {
          try {
            const meta = m.meta ? JSON.parse(m.meta) : {};
            return meta.kind !== "model_switch" && meta.kind !== "reasoning_switch";
          } catch {
            return true;
          }
        })
        .map((m) => ({ role: m.role, content: m.content }));

      const assistantId = `a_${Date.now()}`;
      let nextMsgs = appendSwitchNotices(kept);
      nextMsgs = [
        ...nextMsgs,
        { id: assistantId, role: "assistant", content: "", thinking: "" },
      ];
      setMessages(nextMsgs);

      try {
        await fetch(`/api/chats/${encodeURIComponent(chatId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ editMessageId: messageId, content: nextText }),
        });
      } catch {
        /* startAskJob replaceMessages still rewrites the thread */
      }

      const attachments = (prevMeta.attachments || []).map((a) => ({
        id: a.id,
        name: a.name,
        mime: a.mime,
        size: a.size,
        kind: a.kind,
        relativePath: a.relativePath,
      }));

      try {
        await send({
          question: nextText,
          chatId,
          history,
          messages: nextMsgs as never,
          assistantId,
          userId: messageId,
          reasoningEffort: reasoning,
          provider,
          model,
          attachments,
        });
        lastAssistantRef.current = { provider, model, reasoning };
        void refreshChats();
      } catch (e) {
        setLoadError(e instanceof Error ? e.message : String(e));
        throw e;
      }
    },
    [
      chatId,
      isRunning,
      stop,
      messages,
      appendSwitchNotices,
      send,
      reasoning,
      provider,
      model,
      refreshChats,
    ],
  );

  const onNew = useCallback(() => {
    clearLive();
    void openChat(null);
  }, [clearLive, openChat]);

  const onDelete = useCallback(
    async (id: string) => {
      if (live.chatId === id && isRunning) return;
      await fetch(`/api/chats/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ delete: true }),
      });
      if (chatId === id) void openChat(null);
      void refreshChats();
    },
    [live.chatId, isRunning, chatId, openChat, refreshChats],
  );

  const onSelectChat = useCallback(
    (id: string) => {
      void openChat(id);
    },
    [openChat],
  );

  // Drive the Shell sidebar chat list (slides over main nav).
  useEffect(() => {
    registerChats({
      chats,
      activeId: chatId,
      liveChatId: isRunning ? live.chatId : null,
      query,
      onQueryChange: setQuery,
      onSelect: onSelectChat,
      onNew,
      onDelete: (id) => void onDelete(id),
    });
    return () => registerChats(null);
  }, [
    registerChats,
    chats,
    chatId,
    isRunning,
    live.chatId,
    query,
    onSelectChat,
    onNew,
    onDelete,
  ]);

  // Landing on Ask: slide main nav → chat list after the dual-pane mounts.
  useEffect(() => {
    const id = window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => showChatsPanel());
    });
    return () => window.cancelAnimationFrame(id);
  }, [showChatsPanel]);

  const displayMessages =
    isRunning && live.chatId === chatId && live.messages.length
      ? (live.messages as CopyableMsg[])
      : messages;

  const hasThinking = useMemo(() => {
    const liveThink =
      isRunning && live.chatId === chatId ? (live.thinking || "").trim() : "";
    if (liveThink) return true;
    return displayMessages.some((m) => {
      if (m.role !== "assistant") return false;
      const meta = parseAskMessageMeta(m.meta);
      return !!(meta.reasoning?.length || m.thinking);
    });
  }, [displayMessages, isRunning, live.chatId, live.thinking, chatId]);

  const chatCost = useMemo(
    () =>
      sumAskChatCost(
        displayMessages.filter((m) => m.role === "assistant").map((m) => m.meta),
      ),
    [displayMessages],
  );

  return (
    <Shell
      title={title || "Ask Finn"}
      layout="fill"
      actions={
        <div className="flex items-center gap-2">
          {chatCost.rounds >= 2 ? (
            <span
              className="font-mono text-xs tabular-nums text-muted-foreground"
              title={`Total OpenRouter cost across ${chatCost.rounds} rounds`}
            >
              {formatUsdCost(chatCost.total)}
            </span>
          ) : null}
          <AskIconBtn
            title={expandThinking ? "Collapse all thinking" : "Expand all thinking"}
            aria-pressed={expandThinking}
            disabled={!hasThinking}
            onClick={() => setExpandThinkingPreferred(!expandThinking)}
          >
            {expandThinking ? (
              <ChevronsDownUp className="size-[1.05rem]" />
            ) : (
              <ChevronsUpDown className="size-[1.05rem]" />
            )}
          </AskIconBtn>
          <AskIconBtn
            title="Copy chat as Markdown"
            disabled={!displayMessages.length}
            onClick={async () => {
              const ok = await copyText(
                chatToMarkdown(displayMessages, title || "Ask Finn"),
              );
              if (ok) {
                setCopiedAll(true);
                window.setTimeout(() => setCopiedAll(false), 1200);
              }
            }}
          >
            {copiedAll ? (
              <Check className="size-[1.05rem] text-emerald-600" />
            ) : (
              <Copy className="size-[1.05rem]" />
            )}
          </AskIconBtn>
        </div>
      }
    >
      <div className="flex min-h-0 w-full flex-1 flex-col">
        {loadError ? (
          <div className="border-b border-destructive/30 bg-destructive/10 px-4 py-2 text-xs text-destructive">
            {loadError}
          </div>
        ) : null}
        <AskTranscript
          messages={displayMessages}
          liveAssistantId={
            isRunning && live.chatId === chatId ? live.assistantId : null
          }
          liveReply={isRunning && live.chatId === chatId ? live.reply : undefined}
          liveThinking={
            isRunning && live.chatId === chatId ? live.thinking : undefined
          }
          liveTools={isRunning && live.chatId === chatId ? live.tools : undefined}
          isRunning={isRunning && (!live.chatId || live.chatId === chatId)}
          phaseLabel={live.phaseLabel}
          expandThinking={expandThinking}
          onEditUser={onEditUser}
        />
        <AskComposer
          isRunning={isRunning}
          disabled={isRunning && live.chatId != null && live.chatId !== chatId}
          onSend={onSend}
          onStop={() => void stop()}
          provider={provider}
          onProviderChange={switchProvider}
          model={model}
          onModelChange={setModel}
          models={models}
          reasoning={reasoning}
          onReasoningChange={setReasoning}
          modelCaps={{ vision: true, pdf: true, maxImages: 4 }}
        />
        {isRunning && live.chatId && live.chatId !== chatId ? (
          <div className="border-t border-border bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
            Response running in another chat; stop from the status bar or open that chat.
          </div>
        ) : null}
      </div>
    </Shell>
  );
}

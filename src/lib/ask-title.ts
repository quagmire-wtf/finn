/**
 * Quorum-style chat title refine: after each assistant turn, ask the model for
 * a short topic-label sidebar title (≤8 words) and rename the chat.
 */
import {
  askHeaders,
  chatUrl,
  ensureAskConfig,
  mapFetchError,
} from "@/lib/ai";
import { getChat, listMessages, renameChat } from "@/lib/chats";

const GENERIC_TITLES = new Set(["chat", "conversation", "untitled", "new chat", "finn", "ask finn"]);

export function isGenericChatTitle(title: string) {
  const t = String(title || "")
    .trim()
    .toLowerCase();
  return !t || GENERIC_TITLES.has(t);
}

/** True when the sidebar title still looks like a raw ask, not a topic label. */
export function titleNeedsRefine(title: string) {
  const t = String(title || "").trim();
  if (isGenericChatTitle(t)) return true;
  if (t.length > 40) return true;
  if (/[…]$/.test(t) || t.endsWith("...")) return true;
  if (/\?$/.test(t)) return true;
  if (
    /^(please|can you|could you|would you|what|how|why|when|where|tell me|help|i need|i want|check)\b/i.test(
      t,
    )
  ) {
    return true;
  }
  if (/^(let'?s|ok|okay|thanks|hi|hello)\b/i.test(t)) return true;
  return false;
}

function snippetForTitle(text: string, max: number) {
  const t = String(text || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!t) return "";
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function conversationForTitle(
  messages: { role: string; content: string }[],
  assistantText?: string,
) {
  const rows: string[] = [];
  const msgs = messages.filter((m) => m.role === "user" || m.role === "assistant");
  for (const m of msgs.slice(-8)) {
    const bit = snippetForTitle(m.content, m.role === "user" ? 360 : 520);
    if (!bit) continue;
    rows.push(`${m.role === "user" ? "User" : "Assistant"}: ${bit}`);
  }
  const latest = snippetForTitle(assistantText || "", 700);
  if (latest) {
    const last = rows[rows.length - 1] || "";
    if (!last.includes(latest.slice(0, 48))) rows.push(`Assistant: ${latest}`);
  }
  return rows.join("\n").slice(0, 3500);
}

export function cleanProposedTitle(raw: string): string | null {
  let t =
    String(raw || "")
      .split("\n")
      .map((l) => l.trim())
      .find(Boolean) || "";
  t = t
    .replace(/^["'`]+|["'`]+$/g, "")
    .replace(/^(title|chat|topic)\s*[:\-–]\s*/i, "")
    .replace(/\s+/g, " ")
    .replace(/[?!.]+$/g, "")
    .trim();
  if (!t || /^chat$/i.test(t)) return null;
  if (/\?$/.test(t)) return null;
  const words = t.split(/\s+/).filter(Boolean);
  if (words.length > 8) t = words.slice(0, 8).join(" ");
  if (t.length > 72) t = t.slice(0, 72).trim();
  if (words.length < 1) return null;
  if (t === t.toUpperCase() && t.length > 4) {
    t = t.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
  }
  return t;
}

/**
 * Rename chat to a short topic label based on the latest conversation.
 * Returns the new title when it changed (or the cleaned proposal when unchanged).
 */
export async function refineAskChatTitle(opts: {
  chatId: string;
  assistantText?: string;
  model?: string;
  signal?: AbortSignal;
}): Promise<string | null> {
  const chat = getChat(opts.chatId);
  if (!chat || chat.deleted) return null;

  const messages = listMessages(opts.chatId);
  const cfg = ensureAskConfig(opts.model ? { model: opts.model } : undefined);
  const timeout = AbortSignal.timeout(12_000);
  const combined =
    opts.signal != null ? AbortSignal.any([opts.signal, timeout]) : timeout;

  let res: Response;
  try {
    res = await fetch(chatUrl(cfg.baseUrl), {
      method: "POST",
      headers: askHeaders(cfg),
      signal: combined,
      body: JSON.stringify({
        model: opts.model || cfg.model,
        temperature: 0.2,
        max_tokens: 48,
        reasoning_effort: "none",
        enable_thinking: false,
        chat_template_kwargs: { enable_thinking: false },
        messages: [
          {
            role: "system",
            content: [
              "You name sidebar chat threads for Finn, a household finance ledger desk.",
              "Return ONLY a chat title of at most 8 words (fewer is fine).",
              "Topic-label style: nouns over questions (e.g. 'Amazon Receipt Match' not 'Can you find this Amazon charge?').",
              "No quotes, no trailing punctuation, no prefixes like Title/Chat/Topic.",
              "Do not invent details that are not in the conversation.",
              "Never return the raw user question verbatim; rewrite it as a short topic label.",
            ].join(" "),
          },
          {
            role: "user",
            content: [
              `Current title: ${chat.title || "Chat"}`,
              "",
              conversationForTitle(messages, opts.assistantText) || "(no messages)",
              "",
              "Return an ≤8 word sidebar title now:",
            ].join("\n"),
          },
        ],
      }),
    });
  } catch (e) {
    // Soft-fail: keep the seed title.
    if (opts.signal?.aborted) return null;
    try {
      mapFetchError(e, cfg, 12_000);
    } catch {
      /* ignore */
    }
    return null;
  }

  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  const raw = String(data?.choices?.[0]?.message?.content || "").trim();
  const proposed = cleanProposedTitle(raw);
  if (!proposed) return null;
  if (titleNeedsRefine(proposed) && titleNeedsRefine(chat.title)) return null;

  const current = String(getChat(opts.chatId)?.title || "").trim();
  if (proposed.toLowerCase() === current.toLowerCase()) return proposed;
  renameChat(opts.chatId, proposed);
  return proposed;
}

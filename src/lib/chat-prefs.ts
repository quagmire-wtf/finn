/** Ask chat appearance prefs: safe for client + server imports. */

export const CHAT_BUBBLE_WIDTH_MIN = 40;
export const CHAT_BUBBLE_WIDTH_MAX = 100;
export const CHAT_BUBBLE_WIDTH_STEP = 5;
export const CHAT_BUBBLE_WIDTH_DEFAULT = 60;

export const CHAT_PREFS_EVENT = "finn:chat-prefs";

export function parseChatBubbleWidth(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return CHAT_BUBBLE_WIDTH_DEFAULT;
  const clamped = Math.min(CHAT_BUBBLE_WIDTH_MAX, Math.max(CHAT_BUBBLE_WIDTH_MIN, n));
  return Math.round(clamped / CHAT_BUBBLE_WIDTH_STEP) * CHAT_BUBBLE_WIDTH_STEP;
}

export const CHAT_PROGRESS_STYLES = [
  { id: "spinner", label: "Spinner", hint: "Spinning ring" },
  { id: "arc", label: "Arc", hint: "Ring fill" },
  { id: "rail", label: "Rail", hint: "Sweeping bar" },
  { id: "equalizer", label: "Equalizer", hint: "Bouncing bars" },
] as const;

export type ChatProgressStyle = (typeof CHAT_PROGRESS_STYLES)[number]["id"];

export function parseChatProgressStyle(raw: unknown): ChatProgressStyle {
  const id = String(raw || "").trim();
  return CHAT_PROGRESS_STYLES.some((s) => s.id === id)
    ? (id as ChatProgressStyle)
    : "spinner";
}

/** Sidebar Ask link: built-in `/ask` vs Quorum → Finn (when Quorum is up). */
export type AskChatProvider = "builtin" | "quorum";

export function parseAskChatProvider(raw: unknown): AskChatProvider {
  return String(raw || "").trim().toLowerCase() === "quorum" ? "quorum" : "builtin";
}

/** Sets root CSS var so Ask bubbles pick up width without remounting. */
export function applyChatBubbleWidth(raw: unknown) {
  if (typeof document === "undefined") return;
  const w = parseChatBubbleWidth(raw);
  document.documentElement.style.setProperty("--ask-bubble-width", `${w}%`);
}

export function applyChatProgressStyle(raw: unknown) {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.chatProgress = parseChatProgressStyle(raw);
}

export function publishChatPrefs(next: {
  chatBubbleWidth?: unknown;
  chatProgressStyle?: unknown;
  askChatProvider?: unknown;
}) {
  if (typeof document === "undefined") return;
  if (next.chatBubbleWidth !== undefined) applyChatBubbleWidth(next.chatBubbleWidth);
  if (next.chatProgressStyle !== undefined) applyChatProgressStyle(next.chatProgressStyle);
  window.dispatchEvent(
    new CustomEvent(CHAT_PREFS_EVENT, {
      detail: {
        chatBubbleWidth: parseChatBubbleWidth(next.chatBubbleWidth),
        chatProgressStyle: parseChatProgressStyle(next.chatProgressStyle),
        askChatProvider: parseAskChatProvider(next.askChatProvider),
      },
    }),
  );
}

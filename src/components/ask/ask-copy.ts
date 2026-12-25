import {
  formatAskStatsLine,
  formatUsdCost,
  parseAskMessageMeta,
  sumAskChatCost,
  type AskMessageMeta,
} from "@/lib/ask-types";

export type CopyableMsg = {
  id: string;
  role: "user" | "assistant";
  content: string;
  thinking?: string;
  meta?: string;
  stopped?: boolean;
};

function fence(lang: string, body: string) {
  const ticks = "`".repeat(Math.max(3, longestBacktickRun(body) + 1));
  return `${ticks}${lang}\n${body.replace(/\s+$/, "")}\n${ticks}`;
}

function longestBacktickRun(s: string) {
  let max = 0;
  let cur = 0;
  for (const ch of s) {
    if (ch === "`") {
      cur += 1;
      max = Math.max(max, cur);
    } else cur = 0;
  }
  return max;
}

function stamp(meta: AskMessageMeta) {
  if (!meta.at) return "";
  try {
    return new Date(meta.at).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export function messageToMarkdown(m: CopyableMsg): string {
  const meta = parseAskMessageMeta(m.meta);
  if (meta.kind === "model_switch" || meta.kind === "reasoning_switch") {
    return `*${m.content}*`;
  }
  const when = stamp(meta);
  if (m.role === "user") {
    const head = when ? `You (${when}):` : "You:";
    return `${fence(head, m.content)}\n`;
  }
  const parts: string[] = [];
  const head = when ? `Finn (${when}):` : "Finn:";
  const blocks = meta.reasoning?.length
    ? meta.reasoning
    : m.thinking
      ? [m.thinking]
      : [];
  blocks.forEach((b, i) => {
    parts.push(fence(blocks.length > 1 ? `Thinking ${i + 1}` : "Thinking", b));
  });
  if (meta.tools?.length) {
    for (const t of meta.tools) {
      const body = [
        `name: ${t.name}`,
        t.args ? `args:\n${t.args}` : "",
        t.ok === false ? `error: ${t.error || "failed"}` : t.output ? `result:\n${t.output}` : "",
      ]
        .filter(Boolean)
        .join("\n\n");
      parts.push(fence(`Tool ${t.name}`, body));
    }
  }
  if (m.content.trim()) parts.push(fence(head, m.content));
  const stats = formatAskStatsLine(meta.stats);
  if (stats) parts.push(fence("Stats", stats));
  if (m.stopped) parts.push("_(Stopped)_");
  return parts.join("\n\n") + "\n";
}

export function chatToMarkdown(
  messages: CopyableMsg[],
  title = "Ask Finn",
): string {
  const turns = messages.filter((m) => m.role === "user" || m.role === "assistant");
  const body = turns.map(messageToMarkdown).join("\n");
  const cost = sumAskChatCost(turns.filter((m) => m.role === "assistant").map((m) => m.meta));
  const costLine =
    cost.rounds >= 2 ? `Total cost: ${formatUsdCost(cost.total)} (${cost.rounds} rounds)\n\n` : "";
  return `# ${title}\n\n${costLine}${body}`.trim() + "\n";
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

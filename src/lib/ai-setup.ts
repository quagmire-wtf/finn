/** Client-side AI connection readiness for Ask Finn chrome. */

export const AI_SETUP_CHANGED_EVENT = "finn-ai-setup-changed";

export type AiSetupSnapshot = {
  provider?: string;
  model?: string;
  hasKey?: boolean;
  apiKey?: string;
};

/** True when Ask Finn has a usable model (and OpenRouter has a key). */
export function isAiSetupComplete(ai: AiSetupSnapshot | null | undefined): boolean {
  if (!ai) return false;
  const model = String(ai.model || "").trim();
  if (!model) return false;
  const provider = String(ai.provider || "").toLowerCase();
  if (provider === "openrouter") {
    const key = String(ai.apiKey || "").trim();
    if (!ai.hasKey && (!key || key === "••••••••")) return false;
  }
  return true;
}

export function publishAiSetupChanged() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(AI_SETUP_CHANGED_EVENT));
}

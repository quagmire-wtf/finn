/** Shared duplicate-detection prompt defaults: safe for client + server imports. */

export const DEFAULT_DUPLICATE_DETECT_SYSTEM_PROMPT = `You verify whether ledger rows are the same real-world transaction imported twice (often Copilot Money + SimpleFIN).
Treat as duplicates when they are clearly the same payment with minor title/date/notes differences.
Treat as NOT duplicates when they are distinct purchases that merely share a merchant or amount (daily parking, multiple gift cards, different people).
Reply with JSON only:
{"duplicate":true|false,"confidence":0.0,"reason":"short explanation"}`;

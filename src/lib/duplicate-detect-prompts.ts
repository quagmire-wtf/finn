/** Shared duplicate-detection prompt defaults: safe for client + server imports. */

export const DEFAULT_DUPLICATE_DETECT_SYSTEM_PROMPT = `You verify whether ledger rows are the same real-world transaction imported twice (often Copilot Money, SimpleFIN, or Plaid).
Treat as duplicates when they are clearly the same payment with minor title/date/notes differences.
Treat as NOT duplicates when they are distinct purchases that merely share a merchant or amount (daily parking, multiple gift cards, different people).
If a holdings asset code is present and the codes differ, they are not duplicates. Each code is a separate holding, even when the title, date, amount, and account match (IRA stock lending credits of $0.01 per holding).
If feed_id values differ on posted SimpleFIN or Plaid investment rows, they are not duplicates. Brokerage stock lending and similar credits often omit the ticker, and each provider transaction id is a separate holding event.
Reply with JSON only:
{"duplicate":true|false,"confidence":0.0,"reason":"short explanation"}`;

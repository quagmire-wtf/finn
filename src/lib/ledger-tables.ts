/**
 * Ledger tables live in the attached `ledger` schema when settings.db is main.
 * Use these qualifiers in SQL that runs on getDb() (settings + ATTACH).
 */
export const LEDGER = "ledger";

export const LT = {
  transactions: `${LEDGER}.transactions`,
  transaction_tags: `${LEDGER}.transaction_tags`,
  duplicate_findings: `${LEDGER}.duplicate_findings`,
} as const;

export type LedgerTable = keyof typeof LT;

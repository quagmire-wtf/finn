/** How many ledger rows to fetch per page (Transactions, category detail, …). */

export const TX_PAGE_SIZE_OPTIONS = [50, 100, 200, 500] as const;

export type TxPageSize = (typeof TX_PAGE_SIZE_OPTIONS)[number];

export const DEFAULT_TX_PAGE_SIZE: TxPageSize = 200;

export const TX_PAGE_SIZE_STORE = "pref_tx_page_size";

export function parseTxPageSize(raw: unknown): TxPageSize {
  const n = typeof raw === "number" ? raw : Number(String(raw ?? "").trim());
  if ((TX_PAGE_SIZE_OPTIONS as readonly number[]).includes(n)) {
    return n as TxPageSize;
  }
  return DEFAULT_TX_PAGE_SIZE;
}

export const TX_PAGE_SIZE_SELECT_OPTIONS = TX_PAGE_SIZE_OPTIONS.map((n) => ({
  value: String(n),
  label: String(n),
}));

export const ACCOUNT_TYPES = [
  "credit_card",
  "depository",
  "investment",
  "loan",
  "real_estate",
  "other",
  "manual",
] as const;

export type AccountType = (typeof ACCOUNT_TYPES)[number];

/** Connected / classified types: excludes the Manual assets bucket. */
export const CONNECTED_ACCOUNT_TYPES = ACCOUNT_TYPES.filter((t) => t !== "manual");

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  credit_card: "Credit card",
  depository: "Depository",
  investment: "Investment",
  loan: "Loan",
  real_estate: "Real estate",
  other: "Other",
  manual: "Manual",
};

export function isManualAccount(a: {
  account_type?: string | null;
  external_id?: string | null;
}) {
  // Connected SimpleFIN rows must never count as Manual, even if account_type
  // was left as "manual" after a bad alias merge.
  if (a.external_id != null && String(a.external_id).trim() !== "") return false;
  return (a.account_type || "") === "manual";
}

export function isAccountType(v: unknown): v is AccountType {
  return typeof v === "string" && (ACCOUNT_TYPES as readonly string[]).includes(v);
}

/** Larger magnitude on top: assets desc, liabilities (CC/loan) asc so biggest debt leads. */
export function compareAccountsByBalance(
  a: { balance: number | null; name: string },
  b: { balance: number | null; name: string },
  type?: AccountType | string | null,
) {
  const av = a.balance;
  const bv = b.balance;
  if (av == null && bv == null) return a.name.localeCompare(b.name);
  if (av == null) return 1;
  if (bv == null) return -1;
  // Mixed groups (e.g. by connection): biggest absolute amount first.
  if (!type) {
    const aa = Math.abs(av);
    const bb = Math.abs(bv);
    if (aa !== bb) return bb - aa;
    return a.name.localeCompare(b.name);
  }
  const liability = type === "credit_card" || type === "loan";
  if (av !== bv) return liability ? av - bv : bv - av;
  return a.name.localeCompare(b.name);
}

/** Best-effort classify from bank/account display name. */
export function inferAccountType(name: string): AccountType {
  const n = name.toLowerCase();
  if (
    /\b(visa|mastercard|amex|discover|credit\s*card|card|rewards|barclay|citi\s*card)\b/.test(n) ||
    /\bcc\b/.test(n)
  ) {
    return "credit_card";
  }
  if (
    /\b(401k|403b|ira|roth|brokerage|investment|invest|hsa|529|wealthfront|robinhood|fidelity|vanguard|schwab|treasury|stock|etf)\b/.test(
      n,
    )
  ) {
    return "investment";
  }
  if (/\b(mortgage|loan|auto\s*finance|student\s*loan|heloc)\b/.test(n)) {
    return "loan";
  }
  if (/\b(real\s*estate|property|home\s*value|zillow)\b/.test(n)) {
    return "real_estate";
  }
  if (/\b(checking|savings|cash|money\s*market|deposit|bank)\b/.test(n)) {
    return "depository";
  }
  return "other";
}

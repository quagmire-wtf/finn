/** Holdings asset codes on feed transactions (SimpleFIN memo / extra). */

const EXTRA_KEYS = [
  "symbol",
  "ticker",
  "asset",
  "asset_code",
  "asset-code",
  "security",
  "holding",
  "cusip",
];

const TICKER_RE = /^[A-Z]{1,5}(?:[./-][A-Z0-9]{1,4})?$/;

export function normalizeAssetCode(raw: unknown): string {
  return String(raw || "")
    .trim()
    .toUpperCase();
}

function extraAssetCode(extra: unknown): string {
  if (!extra || typeof extra !== "object" || Array.isArray(extra)) return "";
  const obj = extra as Record<string, unknown>;
  for (const key of EXTRA_KEYS) {
    const code = normalizeAssetCode(obj[key]);
    if (code) return code;
  }
  return "";
}

function tokensOf(text: string): string[] {
  return String(text || "")
    .toUpperCase()
    .split(/[^A-Z0-9./-]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

function matchHoldingSymbol(text: string, holdingSymbols: Iterable<string>): string {
  const symbols = [...holdingSymbols]
    .map(normalizeAssetCode)
    .filter((s) => s && s !== "USD" && !s.startsWith("CUR:"));
  if (!symbols.length) return "";
  const hay = ` ${tokensOf(text).join(" ")} `;
  let best = "";
  for (const symbol of symbols) {
    if (hay.includes(` ${symbol} `) && symbol.length > best.length) best = symbol;
  }
  return best;
}

/**
 * Prefer a structured extra symbol, then a holdings ticker found in memo/title,
 * then a ticker-shaped memo when no holdings list is available.
 */
export function extractTxAssetCode(input: {
  memo?: string | null;
  extra?: unknown;
  description?: string | null;
  payee?: string | null;
  holdingSymbols?: Iterable<string>;
}): string {
  const fromExtra = extraAssetCode(input.extra);
  if (fromExtra) return fromExtra;

  const holdings = input.holdingSymbols ?? [];
  const memo = String(input.memo || "").trim();
  const title = `${input.payee || ""} ${input.description || ""}`.trim();

  const fromMemoHolding = matchHoldingSymbol(memo, holdings);
  if (fromMemoHolding) return fromMemoHolding;
  const fromTitleHolding = matchHoldingSymbol(title, holdings);
  if (fromTitleHolding) return fromTitleHolding;

  const memoCode = normalizeAssetCode(memo);
  if (memoCode && TICKER_RE.test(memoCode)) return memoCode;
  return "";
}

export function assetCodesConflict(a: string | null | undefined, b: string | null | undefined) {
  const left = normalizeAssetCode(a);
  const right = normalizeAssetCode(b);
  return Boolean(left && right && left !== right);
}

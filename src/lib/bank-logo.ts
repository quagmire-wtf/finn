/** Known institution → domain when SimpleFIN org_url is missing. */
const DOMAIN_BY_NAME: Record<string, string> = {
  "chase bank": "chase.com",
  chase: "chase.com",
  "ally bank": "ally.com",
  ally: "ally.com",
  "capital one": "capitalone.com",
  citibank: "citi.com",
  citi: "citi.com",
  "fidelity investments": "fidelity.com",
  fidelity: "fidelity.com",
  robinhood: "robinhood.com",
  "rocket mortgage": "rocketmortgage.com",
  discover: "discover.com",
  amex: "americanexpress.com",
  "american express": "americanexpress.com",
  schwab: "schwab.com",
  "charles schwab": "schwab.com",
  vanguard: "vanguard.com",
  "wells fargo": "wellsfargo.com",
  "bank of america": "bankofamerica.com",
  "us bank": "usbank.com",
  pnc: "pnc.com",
  sofi: "sofi.com",
  wealthfront: "wealthfront.com",
  betterment: "betterment.com",
};

export function domainFromUrl(url: string | null | undefined): string {
  const raw = String(url || "").trim();
  if (!raw) return "";
  try {
    const host = new URL(raw.includes("://") ? raw : `https://${raw}`).hostname.toLowerCase();
    return host.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function domainForBank(name: string, domain?: string | null): string {
  const fromCol = domainFromUrl(domain || "") || String(domain || "").trim().toLowerCase();
  if (fromCol && !fromCol.includes(" ")) return fromCol.replace(/^www\./, "");
  const key = String(name || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
  if (DOMAIN_BY_NAME[key]) return DOMAIN_BY_NAME[key];
  for (const [k, d] of Object.entries(DOMAIN_BY_NAME)) {
    if (key.includes(k)) return d;
  }
  return "";
}

export function logoDevUrl(opts: {
  token: string;
  name: string;
  domain?: string | null;
  size?: number;
}): string | null {
  const token = opts.token.trim();
  if (!token) return null;
  const size = opts.size ?? 64;
  const domain = domainForBank(opts.name, opts.domain);
  const path = domain
    ? encodeURIComponent(domain)
    : `name/${encodeURIComponent(opts.name.trim() || "Bank")}`;
  const params = new URLSearchParams({
    token,
    size: String(size),
    format: "png",
  });
  return `https://img.logo.dev/${path}?${params}`;
}

/** Logo.dev ticker lookup for stocks / ETFs / funds with a symbol. */
export function logoDevTickerUrl(opts: {
  token: string;
  symbol: string;
  size?: number;
}): string | null {
  const token = opts.token.trim();
  const symbol = String(opts.symbol || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "");
  if (!token || !symbol) return null;
  // Skip obvious cash / currency markers that aren't equity tickers.
  if (/^(USD|CUR:|CASH|\$)/i.test(symbol)) return null;
  const size = opts.size ?? 64;
  const params = new URLSearchParams({
    token,
    size: String(size),
    format: "png",
  });
  return `https://img.logo.dev/ticker/${encodeURIComponent(symbol)}?${params}`;
}

export function loadLogoDevToken(settingValue?: string | null) {
  return (
    String(settingValue || "").trim() ||
    process.env.LOGO_DEV_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_LOGO_DEV_PUBLISHABLE_KEY ||
    ""
  ).trim();
}

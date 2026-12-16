/**
 * Multi-value OR match helpers for rules.
 * Single values stay plain strings (backward compatible).
 * Two or more values are stored as a JSON string array.
 */

export function parseMatchList(raw: string | null | undefined): string[] {
  const s = String(raw ?? "").trim();
  if (!s) return [];
  if (s.startsWith("[")) {
    try {
      const parsed = JSON.parse(s) as unknown;
      if (Array.isArray(parsed)) {
        const out: string[] = [];
        const seen = new Set<string>();
        for (const item of parsed) {
          const v = String(item ?? "").trim();
          if (!v) continue;
          const key = v.toLowerCase();
          if (seen.has(key)) continue;
          seen.add(key);
          out.push(v);
        }
        return out;
      }
    } catch {
      // Fall through: treat as a literal title that happens to start with "[".
    }
  }
  return [s];
}

export function serializeMatchList(values: Iterable<string>): string {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of values) {
    const v = String(item ?? "").trim();
    if (!v) continue;
    const key = v.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(v);
  }
  if (out.length === 0) return "";
  if (out.length === 1) return out[0];
  return JSON.stringify(out);
}

/** Coerce API/form input (string | string[]) into the stored TEXT form. */
export function coerceMatchField(raw: unknown): string {
  if (Array.isArray(raw)) return serializeMatchList(raw.map((v) => String(v ?? "")));
  return serializeMatchList(parseMatchList(String(raw ?? "")));
}

/** Title match: any needle is a case-insensitive substring of the title. */
export function titleMatchesAny(title: string, titleContainsStored: string): boolean {
  const needles = parseMatchList(titleContainsStored);
  if (!needles.length) return true;
  const hay = title.toLowerCase();
  return needles.some((n) => hay.includes(n.toLowerCase()));
}

/** Account match: any selected account equals the transaction account (exact, trimmed). */
export function accountMatchesAny(account: string, accountStored: string): boolean {
  const allowed = parseMatchList(accountStored);
  if (!allowed.length) return true;
  const got = account.trim();
  return allowed.some((a) => a.trim() === got);
}

/** Human-readable OR join for lists / summaries. */
export function formatOrList(values: string[]): string {
  if (!values.length) return "";
  if (values.length === 1) return values[0];
  return values.join(" OR ");
}

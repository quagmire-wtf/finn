import { getDb } from "@/lib/db";

export type SuggestionCacheSource = "ai" | "user" | "history";

export type SuggestionCacheHit = {
  title_key: string;
  category_id: number;
  category_name: string;
  category_icon: string;
  source: SuggestionCacheSource;
  confidence: number;
  shown_count: number;
  accepted_count: number;
};

/** Normalize titles so "Starbucks  #123" and "starbucks #123" share a cache key. */
export function normalizeSuggestionTitleKey(title: string | null | undefined): string {
  return String(title || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function lookupSuggestionCache(
  titles: string[],
): Map<string, SuggestionCacheHit> {
  const db = getDb();
  const out = new Map<string, SuggestionCacheHit>();
  const keys = [
    ...new Set(titles.map((t) => normalizeSuggestionTitleKey(t)).filter(Boolean)),
  ];
  if (!keys.length) return out;

  const stmt = db.prepare(
    `SELECT s.title_key, s.category_id, s.source, s.confidence,
            s.shown_count, s.accepted_count,
            c.name AS category_name, c.icon AS category_icon
     FROM category_suggestion_cache s
     JOIN categories c ON c.id = s.category_id
     WHERE s.title_key = ? AND COALESCE(c.excluded, 0) = 0`,
  );

  for (const key of keys) {
    const row = stmt.get(key) as
      | {
          title_key: string;
          category_id: number;
          source: string;
          confidence: number;
          shown_count: number;
          accepted_count: number;
          category_name: string;
          category_icon: string;
        }
      | undefined;
    if (!row?.category_id) continue;
    const source: SuggestionCacheSource =
      row.source === "user" || row.source === "history" ? row.source : "ai";
    out.set(key, {
      title_key: key,
      category_id: Number(row.category_id),
      category_name: String(row.category_name),
      category_icon: String(row.category_icon || "📦"),
      source,
      confidence: Number(row.confidence) || 0.5,
      shown_count: Number(row.shown_count) || 0,
      accepted_count: Number(row.accepted_count) || 0,
    });
  }
  return out;
}

export function bumpSuggestionShown(titleKeys: string[]) {
  const db = getDb();
  const keys = [...new Set(titleKeys.map(normalizeSuggestionTitleKey).filter(Boolean))];
  if (!keys.length) return;
  const upd = db.prepare(
    `UPDATE category_suggestion_cache
     SET shown_count = shown_count + 1, updated_at = ?
     WHERE title_key = ?`,
  );
  const now = Date.now();
  for (const key of keys) upd.run(now, key);
}

/**
 * Store / refresh an AI or history suggestion.
 * Does not override a stronger user-confirmed mapping unless `force`.
 */
export function rememberSuggestion(
  title: string,
  categoryId: number,
  opts: {
    source: SuggestionCacheSource;
    confidence?: number;
    force?: boolean;
  },
) {
  const key = normalizeSuggestionTitleKey(title);
  if (!key || !Number.isInteger(categoryId) || categoryId <= 0) return;

  const db = getDb();
  const cat = db
    .prepare("SELECT id FROM categories WHERE id = ? AND COALESCE(excluded, 0) = 0")
    .get(categoryId) as { id: number } | undefined;
  if (!cat) return;

  const existing = db
    .prepare("SELECT source, accepted_count FROM category_suggestion_cache WHERE title_key = ?")
    .get(key) as { source: string; accepted_count: number } | undefined;

  // User picks win until the user picks again (force via rememberUserCategoryPick).
  if (
    existing?.source === "user" &&
    (existing.accepted_count || 0) > 0 &&
    opts.source !== "user" &&
    !opts.force
  ) {
    return;
  }

  const confidence = Math.max(0, Math.min(1, Number(opts.confidence) || 0.5));
  const now = Date.now();
  db.prepare(
    `INSERT INTO category_suggestion_cache
      (title_key, category_id, source, confidence, shown_count, accepted_count, updated_at)
     VALUES (?, ?, ?, ?, 0, 0, ?)
     ON CONFLICT(title_key) DO UPDATE SET
       category_id = excluded.category_id,
       source = excluded.source,
       confidence = excluded.confidence,
       updated_at = excluded.updated_at`,
  ).run(key, categoryId, opts.source, confidence, now);
}

/** Record that the user assigned this category to a transaction with this title. */
export function rememberUserCategoryPick(title: string, categoryId: number | null) {
  const key = normalizeSuggestionTitleKey(title);
  if (!key) return;

  const db = getDb();
  if (categoryId == null || !Number.isInteger(categoryId) || categoryId <= 0) {
    db.prepare("DELETE FROM category_suggestion_cache WHERE title_key = ?").run(key);
    return;
  }

  const cat = db
    .prepare("SELECT id FROM categories WHERE id = ? AND COALESCE(excluded, 0) = 0")
    .get(categoryId) as { id: number } | undefined;
  if (!cat) return;

  const now = Date.now();
  db.prepare(
    `INSERT INTO category_suggestion_cache
      (title_key, category_id, source, confidence, shown_count, accepted_count, updated_at)
     VALUES (?, ?, 'user', 1, 0, 1, ?)
     ON CONFLICT(title_key) DO UPDATE SET
       category_id = excluded.category_id,
       source = 'user',
       confidence = 1,
       accepted_count = category_suggestion_cache.accepted_count + 1,
       updated_at = excluded.updated_at`,
  ).run(key, categoryId, now);
}

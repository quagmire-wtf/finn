/**
 * Lightweight module-level stale-while-revalidate (SWR) cache for client pages.
 * Keeps recent GET JSON responses warm across route transitions and period
 * toggles, deduplicates concurrent requests for the same key, and supports
 * prefix invalidation after mutations.
 */

type CacheEntry = {
  data: unknown;
  at: number;
};

const MAX_ENTRIES = 120;
const store = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<unknown>>();

function trimStore() {
  if (store.size <= MAX_ENTRIES) return;
  const oldest = store.keys().next().value;
  if (oldest !== undefined) store.delete(oldest);
}

/** Read cached payload if present (optionally bounded by maxAgeMs). */
export function getCached<T>(key: string, maxAgeMs?: number): T | undefined {
  const entry = store.get(key);
  if (!entry) return undefined;
  if (maxAgeMs != null && Date.now() - entry.at > maxAgeMs) return undefined;
  return entry.data as T;
}

/** Store a payload under key and refresh its LRU recency. */
export function setCached<T>(key: string, data: T): T {
  store.delete(key);
  store.set(key, { data, at: Date.now() });
  trimStore();
  return data;
}

/** Clear entries matching an exact key or prefix (omit to clear all). */
export function invalidateCache(prefix?: string) {
  if (!prefix) {
    store.clear();
    inFlight.clear();
    return;
  }
  for (const k of [...store.keys()]) {
    if (k === prefix || k.startsWith(prefix)) store.delete(k);
  }
  for (const k of [...inFlight.keys()]) {
    if (k === prefix || k.startsWith(prefix)) inFlight.delete(k);
  }
}

/**
 * Fetch JSON and populate the SWR cache.
 * - Deduplicates concurrent non-aborted calls sharing the same key.
 * - Respects AbortSignal per caller without cancelling shared prefetches
 *   unless no other caller is awaiting it.
 */
export async function fetchJsonCached<T>(
  key: string,
  url: string,
  opts?: { signal?: AbortSignal; force?: boolean; ttlMs?: number },
): Promise<T> {
  const ttlMs = opts?.ttlMs ?? 0;
  if (!opts?.force && ttlMs > 0) {
    const fresh = getCached<T>(key, ttlMs);
    if (fresh !== undefined) return fresh;
  }

  // If a caller provides an AbortSignal, run a dedicated abortable fetch so
  // cancelling a superseded filter/period never aborts another listener.
  if (opts?.signal) {
    const res = await fetch(url, { signal: opts.signal });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(
        (data && typeof data === "object" && "error" in data && String(data.error)) ||
          `Request failed (${res.status})`,
      );
    }
    return setCached(key, data as T);
  }

  const existing = inFlight.get(key);
  if (existing) return existing as Promise<T>;

  const p = fetch(url)
    .then(async (res) => {
      const data = await res.json();
      if (!res.ok) {
        throw new Error(
          (data && typeof data === "object" && "error" in data && String(data.error)) ||
            `Request failed (${res.status})`,
        );
      }
      return setCached(key, data as T);
    })
    .finally(() => {
      inFlight.delete(key);
    });

  inFlight.set(key, p);
  return p;
}

/** Fire-and-forget warm-up into the cache (ignores errors). */
export function prefetchJsonCached(key: string, url: string, ttlMs = 30_000) {
  if (getCached(key, ttlMs) !== undefined) return;
  if (inFlight.has(key)) return;
  void fetchJsonCached(key, url, { ttlMs }).catch(() => {});
}

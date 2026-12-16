/**
 * Request-scoped DEK for sync helpers (e.g. SimpleFIN) within a single handler.
 * API routes that require unlock should call setRequestDek(session.dek) first.
 *
 * Background DEK survives UI lock so hourly SimpleFIN sync can still decrypt the
 * vaulted access URL while the process is running. Cleared only on process exit
 * (or explicit clearBackgroundDek).
 */
const globalAls = globalThis as unknown as {
  __finnRequestDek?: Buffer | null;
  __finnBackgroundDek?: Buffer | null;
  __finnCronSecret?: string;
};

export function setRequestDek(dek: Buffer | null) {
  globalAls.__finnRequestDek = dek;
}

export function getRequestDek() {
  return globalAls.__finnRequestDek || null;
}

/** Keep a process-lifetime DEK for background jobs after the user unlocks once. */
export function setBackgroundDek(dek: Buffer | null) {
  globalAls.__finnBackgroundDek = dek ? Buffer.from(dek) : null;
}

export function getBackgroundDek() {
  return globalAls.__finnBackgroundDek || null;
}

export function clearBackgroundDek() {
  globalAls.__finnBackgroundDek = null;
}

/** Prefer request DEK, then background DEK (for locked-UI cron). */
export function getUnlockDek() {
  return getRequestDek() || getBackgroundDek();
}

/** Process-local shared secret for instrumentation → internal cron API. */
export function getCronSecret() {
  if (!globalAls.__finnCronSecret) {
    globalAls.__finnCronSecret = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
  }
  return globalAls.__finnCronSecret;
}

export function withRequestDek<T>(dek: Buffer, fn: () => T): T {
  const prev = getRequestDek();
  setRequestDek(dek);
  try {
    return fn();
  } finally {
    setRequestDek(prev);
  }
}

export async function withRequestDekAsync<T>(dek: Buffer, fn: () => Promise<T>): Promise<T> {
  const prev = getRequestDek();
  setRequestDek(dek);
  try {
    return await fn();
  } finally {
    setRequestDek(prev);
  }
}

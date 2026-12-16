/** Product identity: Quorum's Finn agent, grown into this local ledger desk. */
export const PRODUCT_NAME = "Finn";
export const PRODUCT_VERSION = "1.0.0";
export const PRODUCT_BLURB = "Personal finance desk: ledger, budgets, and AI advisor.";
export const PRODUCT_GITHUB_URL = "https://github.com/quagmire-wtf/finn.git";
export const PRODUCT_LICENSE = "MIT";
export const PRODUCT_LICENSE_URL = `${PRODUCT_GITHUB_URL}/blob/main/LICENSE`;
export const PRODUCT_ABOUT =
  "Finn is a local-first personal finance desk: accounts, transactions, budgets, rules, and Ask Finn, all on your machine. Open source contributions and bug reports welcome.";

const PREFIX = "finn";

/** Stable localStorage / sessionStorage key. */
export function storageKey(suffix: string) {
  return `${PREFIX}.${suffix}`;
}

export function readStorage(store: Storage, suffix: string): string | null {
  try {
    return store.getItem(storageKey(suffix));
  } catch {
    return null;
  }
}

export function writeStorage(store: Storage, suffix: string, value: string) {
  try {
    store.setItem(storageKey(suffix), value);
  } catch {
    /* ignore */
  }
}

export function removeStorage(store: Storage, suffix: string) {
  try {
    store.removeItem(storageKey(suffix));
  } catch {
    /* ignore */
  }
}

export const ACCOUNTS_CHANGED_EVENT = "finn-accounts-changed";

export function dispatchAccountsChanged() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(ACCOUNTS_CHANGED_EVENT));
}

import { readStorage, removeStorage, writeStorage } from "@/lib/brand";

/**
 * Back Track: when a contextual link lands on a destination page (Transactions), remember the
 * exact origin URL + scroll so "Go back to …" returns there. Browser history isn't reliable
 * for this because destination pages push filter changes onto it.
 */

/** Pages that show the Back Track bar when entered from elsewhere in Finn. */
const DESTINATIONS = ["/transactions"];

const STORE_SUFFIX = "backTrack";
export const BACK_TRACK_EVENT = "finn-back-track";
/** A hint/skip only applies to the navigation that follows it right away. */
const HINT_TTL_MS = 5000;
/** Content (charts, lists) loads async; keep retrying the scroll restore this long. */
const RESTORE_WINDOW_MS = 2500;

const PAGE_LABELS: [prefix: string, label: string][] = [
  ["/dashboard", "Dashboard"],
  ["/categories", "Categories"],
  ["/transactions", "Transactions"],
  ["/accounts", "Accounts"],
  ["/investments", "Investments"],
  ["/projections", "Projections"],
  ["/rules", "Rules"],
  ["/recurrings", "Recurrings"],
  ["/ask", "Ask Finn"],
  ["/settings", "Settings"],
];

export type BackTrackOrigin = {
  /** Path + query to return to. */
  href: string;
  /** Page name, e.g. "Categories". */
  label: string;
  /** What was open on that page, e.g. a category name. */
  context: string | null;
  scrollTop: number;
  at: number;
};

type Hint = { context: string | null; href: string | null; at: number };

let hint: Hint | null = null;
let skipAt = 0;
let lastScrollTop = 0;
let pendingRestore: { path: string; scrollTop: number } | null = null;

export function pathOf(href: string) {
  return href.split(/[?#]/)[0] || "/";
}

function matchesPrefix(path: string, prefix: string) {
  return path === prefix || path.startsWith(`${prefix}/`);
}

export function isBackTrackDestination(path: string) {
  return DESTINATIONS.some((d) => matchesPrefix(path, d));
}

export function backTrackPageLabel(path: string) {
  return PAGE_LABELS.find(([prefix]) => matchesPrefix(path, prefix))?.[1] || "previous page";
}

/**
 * Call right before following a link into a destination page.
 * `context` enriches the breadcrumb; `returnHref` overrides the URL to return to
 * (for pages that don't keep their open panel in the address bar).
 */
export function noteBackTrack(opts: { context?: string | null; returnHref?: string | null } = {}) {
  hint = {
    context: String(opts.context || "").trim() || null,
    href: String(opts.returnHref || "").trim() || null,
    at: Date.now(),
  };
}

/** Plain navigation (e.g. the sidebar "Transactions" item) shouldn't create a back-track. */
export function skipNextBackTrack() {
  skipAt = Date.now();
}

export function readBackTrack(): BackTrackOrigin | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = readStorage(window.sessionStorage, STORE_SUFFIX);
    if (!raw) return null;
    const j = JSON.parse(raw) as Partial<BackTrackOrigin>;
    if (!j || typeof j.href !== "string" || !j.href.startsWith("/")) return null;
    return {
      href: j.href,
      label: String(j.label || backTrackPageLabel(pathOf(j.href))),
      context: j.context ? String(j.context) : null,
      scrollTop: Math.max(0, Number(j.scrollTop) || 0),
      at: Number(j.at) || 0,
    };
  } catch {
    return null;
  }
}

function writeBackTrack(next: BackTrackOrigin | null) {
  if (typeof window === "undefined") return;
  if (next) writeStorage(window.sessionStorage, STORE_SUFFIX, JSON.stringify(next));
  else removeStorage(window.sessionStorage, STORE_SUFFIX);
  window.dispatchEvent(new CustomEvent(BACK_TRACK_EVENT));
}

export function clearBackTrack() {
  writeBackTrack(null);
}

export function subscribeBackTrack(listener: () => void) {
  window.addEventListener(BACK_TRACK_EVENT, listener);
  return () => window.removeEventListener(BACK_TRACK_EVENT, listener);
}

/** The page's main scroll container (Shell marks it). */
function scrollRoot(): HTMLElement | null {
  if (typeof document === "undefined") return null;
  return document.querySelector<HTMLElement>("[data-finn-scroll-root]");
}

/** Capture-phase scroll listener target: tracks the current page's scroll offset. */
export function noteScroll(target: EventTarget | null) {
  const root = scrollRoot();
  if (root && target === root) lastScrollTop = root.scrollTop;
}

/**
 * Route changed from `prev` (null on first load / reload) to `next` (path + query).
 * Same-page query changes are ignored so filter edits keep the back-track.
 */
export function handleBackTrackRoute(prev: string | null, next: string) {
  const now = Date.now();
  const freshHint = hint && now - hint.at < HINT_TTL_MS ? hint : null;
  const skip = now - skipAt < HINT_TTL_MS;
  const originScroll = lastScrollTop;
  hint = null;
  skipAt = 0;
  lastScrollTop = scrollRoot()?.scrollTop ?? 0;

  // Reload: keep whatever sessionStorage already holds.
  if (prev == null) return;
  const prevPath = pathOf(prev);
  const nextPath = pathOf(next);
  if (prevPath === nextPath) return;

  if (isBackTrackDestination(nextPath)) {
    if (isBackTrackDestination(prevPath)) return;
    if (skip) {
      writeBackTrack(null);
      return;
    }
    writeBackTrack({
      href: freshHint?.href || prev,
      label: backTrackPageLabel(prevPath),
      context: freshHint?.context || null,
      scrollTop: originScroll,
      at: now,
    });
    return;
  }
  if (isBackTrackDestination(prevPath)) writeBackTrack(null);
}

/** Navigate to the stored origin; scroll is restored once that page renders. */
export function goBackTrack(push: (href: string) => void) {
  const origin = readBackTrack();
  if (!origin) return;
  pendingRestore = { path: pathOf(origin.href), scrollTop: origin.scrollTop };
  push(origin.href);
}

/** Call after each route change; restores scroll when we just returned via Go back. */
export function restoreBackTrackScroll(path: string) {
  const pending = pendingRestore;
  if (!pending || pending.path !== path) return;
  pendingRestore = null;
  if (pending.scrollTop <= 0) return;
  const started = Date.now();
  const tick = () => {
    const root = scrollRoot();
    if (root) {
      const max = root.scrollHeight - root.clientHeight;
      if (max >= pending.scrollTop || Date.now() - started > RESTORE_WINDOW_MS) {
        root.scrollTop = Math.min(pending.scrollTop, Math.max(0, max));
        lastScrollTop = root.scrollTop;
        return;
      }
    }
    if (Date.now() - started <= RESTORE_WINDOW_MS) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

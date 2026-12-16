/** Persisted transaction filter popover size (per browser / user). */

export const TX_FILTER_PANEL_SIZE_KEY = "finn.txFilterPanelSize";

export const FILTER_PANEL_WIDTH_DEFAULT = 300;
export const FILTER_PANEL_HEIGHT_DEFAULT = 420;
export const FILTER_PANEL_WIDTH_MIN = 240;
export const FILTER_PANEL_WIDTH_MAX = 640;
export const FILTER_PANEL_HEIGHT_MIN = 200;
export const FILTER_PANEL_HEIGHT_MAX = 720;
/** Custom date range needs room for the dual-month calendar. */
export const FILTER_PANEL_CALENDAR_WIDTH_MIN = 520;

export type TxFilterPanelSize = {
  width: number;
  height: number;
};

export function clampFilterPanelWidth(raw: unknown, min = FILTER_PANEL_WIDTH_MIN) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return Math.max(min, FILTER_PANEL_WIDTH_DEFAULT);
  return Math.min(FILTER_PANEL_WIDTH_MAX, Math.max(min, Math.round(n)));
}

export function clampFilterPanelHeight(raw: unknown) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return FILTER_PANEL_HEIGHT_DEFAULT;
  return Math.min(FILTER_PANEL_HEIGHT_MAX, Math.max(FILTER_PANEL_HEIGHT_MIN, Math.round(n)));
}

export function clampFilterPanelSize(
  raw: Partial<TxFilterPanelSize> | null | undefined,
  minWidth = FILTER_PANEL_WIDTH_MIN,
): TxFilterPanelSize {
  return {
    width: clampFilterPanelWidth(raw?.width, minWidth),
    height: clampFilterPanelHeight(raw?.height),
  };
}

export function readFilterPanelSize(): TxFilterPanelSize {
  if (typeof window === "undefined") {
    return { width: FILTER_PANEL_WIDTH_DEFAULT, height: FILTER_PANEL_HEIGHT_DEFAULT };
  }
  try {
    const raw = window.localStorage.getItem(TX_FILTER_PANEL_SIZE_KEY);
    if (!raw) {
      return { width: FILTER_PANEL_WIDTH_DEFAULT, height: FILTER_PANEL_HEIGHT_DEFAULT };
    }
    const parsed = JSON.parse(raw) as Partial<TxFilterPanelSize>;
    return clampFilterPanelSize(parsed);
  } catch {
    return { width: FILTER_PANEL_WIDTH_DEFAULT, height: FILTER_PANEL_HEIGHT_DEFAULT };
  }
}

export function writeFilterPanelSize(size: TxFilterPanelSize) {
  if (typeof window === "undefined") return;
  const next = clampFilterPanelSize(size);
  try {
    window.localStorage.setItem(TX_FILTER_PANEL_SIZE_KEY, JSON.stringify(next));
  } catch {
    /* ignore quota / private mode */
  }
  return next;
}

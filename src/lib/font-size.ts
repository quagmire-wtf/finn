/** Five UI text-size stops. Stop 1 = current Finn baseline (16px / 1rem). */
export const FONT_SIZE_STOPS = [
  { stop: 1, rem: 1, px: 16, label: "Smallest" },
  { stop: 2, rem: 1.125, px: 18, label: "Small" },
  { stop: 3, rem: 1.25, px: 20, label: "Medium" },
  { stop: 4, rem: 1.375, px: 22, label: "Large" },
  { stop: 5, rem: 1.5, px: 24, label: "Largest" },
] as const;

export type FontSizeStop = (typeof FONT_SIZE_STOPS)[number]["stop"];

export function parseFontSizeStop(raw: unknown): FontSizeStop {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (n === 2 || n === 3 || n === 4 || n === 5) return n;
  return 1;
}

export function fontSizeMeta(stop: FontSizeStop) {
  return FONT_SIZE_STOPS[stop - 1];
}

/** Sets the document rem root so rem-based text utilities scale. */
export function applyFontSizeStop(stop: FontSizeStop) {
  if (typeof document === "undefined") return;
  const meta = fontSizeMeta(stop);
  const root = document.documentElement;
  root.dataset.fontSize = String(stop);
  root.style.fontSize = `${meta.px}px`;
}

/** Default soft blue used when no color is chosen. */
export const DEFAULT_TAG_COLOR = "#e8f0fe";

/** 32 soft tag backgrounds suitable for pill chips. */
export const TAG_PALETTE = [
  "#e8f0fe",
  "#d3e3fd",
  "#c2e7ff",
  "#bfe1f6",
  "#d2e3fc",
  "#cbf0f8",
  "#aecbfa",
  "#78d9ec",
  "#ceead6",
  "#e6f4ea",
  "#c4eed0",
  "#a8dab5",
  "#ecfccb",
  "#d9f99d",
  "#fef7e0",
  "#feefc3",
  "#fde68a",
  "#fdd663",
  "#ffedd5",
  "#fdba74",
  "#fce8e6",
  "#f9dedc",
  "#f28b82",
  "#f6e0eb",
  "#fdcfe8",
  "#f9a8d4",
  "#eaddff",
  "#d7aefb",
  "#e0e7ff",
  "#c7d2fe",
  "#e8eaed",
  "#dadce0",
] as const;

const HEX_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/** Normalize `#abc` → `#aabbcc`; returns null if invalid. */
export function normalizeTagColor(raw: string | null | undefined): string | null {
  const s = String(raw || "").trim();
  if (!HEX_RE.test(s)) return null;
  if (s.length === 4) {
    const r = s[1];
    const g = s[2];
    const b = s[3];
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return s.toLowerCase();
}

export function isValidTagColor(raw: string | null | undefined): boolean {
  return normalizeTagColor(raw) !== null;
}

function luminance(hex: string): number {
  const n = normalizeTagColor(hex) || DEFAULT_TAG_COLOR;
  const r = parseInt(n.slice(1, 3), 16) / 255;
  const g = parseInt(n.slice(3, 5), 16) / 255;
  const b = parseInt(n.slice(5, 7), 16) / 255;
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** Mix `accentAmount` of accent into base (sRGB, matching CSS color-mix). */
export function mixSrgb(accent: string, base: string, accentAmount: number): string {
  const a = normalizeTagColor(accent) || DEFAULT_TAG_COLOR;
  const b = normalizeTagColor(base) || DEFAULT_TAG_COLOR;
  const t = Math.min(1, Math.max(0, accentAmount));
  const mix = (from: number, to: number) => Math.round(from * t + to * (1 - t));
  const ar = parseInt(a.slice(1, 3), 16);
  const ag = parseInt(a.slice(3, 5), 16);
  const ab = parseInt(a.slice(5, 7), 16);
  const br = parseInt(b.slice(1, 3), 16);
  const bg = parseInt(b.slice(3, 5), 16);
  const bb = parseInt(b.slice(5, 7), 16);
  return `#${[mix(ar, br), mix(ag, bg), mix(ab, bb)]
    .map((c) => c.toString(16).padStart(2, "0"))
    .join("")}`;
}

/** Dark text on light pills, light text on dark custom colors. */
export function tagContrastText(bg: string | null | undefined): string {
  return luminance(bg || DEFAULT_TAG_COLOR) > 0.55 ? "#1e3a5f" : "#ffffff";
}

const ACCOUNT_CARD_LIGHT = "#ffffff";
const ACCOUNT_CARD_DARK = "#0c1421";
const ACCOUNT_BORDER_LIGHT = "#e2e8f0";
const ACCOUNT_BORDER_DARK = "#243044";

export type AccountCardSurfaceStyle = {
  background: string;
  borderColor: string;
  color: string;
  mutedColor: string;
};

/**
 * Tinted account-card surface + ink that stays readable on the mixed background.
 * Uses a lower luminance cutoff than solid tag pills; 38% washes stay mid-light,
 * so white ink was firing too early on pinks/greys.
 */
export function accountCardSurfaceStyle(
  accent: string | null | undefined,
  dark = false,
): AccountCardSurfaceStyle {
  const color = normalizeTagColor(accent) || DEFAULT_TAG_COLOR;
  const card = dark ? ACCOUNT_CARD_DARK : ACCOUNT_CARD_LIGHT;
  const borderBase = dark ? ACCOUNT_BORDER_DARK : ACCOUNT_BORDER_LIGHT;
  const background = mixSrgb(color, card, 0.38);
  const borderColor = mixSrgb(color, borderBase, 0.48);
  const lum = luminance(background);
  const onLight = lum > 0.4;
  const ink = onLight ? "#1e3a5f" : "#ffffff";
  return {
    background,
    borderColor,
    color: ink,
    mutedColor: onLight ? "rgba(30, 58, 95, 0.68)" : "rgba(255, 255, 255, 0.72)",
  };
}

import { normalizeTagColor, tagContrastText } from "@/lib/tag-colors";

/** Default cyan: readable on light and dark desks. */
export const DEFAULT_EXCLUDED_CATEGORY_COLOR = "#06b6d4";

export const EXCLUDED_CATEGORY_CSS_VAR = "--excluded-category";
export const EXCLUDED_CATEGORY_FG_VAR = "--excluded-category-fg";
export const EXCLUDED_CATEGORY_TEXT_VAR = "--excluded-category-text";
export const EXCLUDED_CATEGORY_SOFT_BG_VAR = "--excluded-category-soft-bg";

export function normalizeExcludedCategoryColor(raw: string | null | undefined): string {
  return normalizeTagColor(raw) || DEFAULT_EXCLUDED_CATEGORY_COLOR;
}

function hexLuminance(hex: string): number {
  const n = normalizeExcludedCategoryColor(hex);
  const r = parseInt(n.slice(1, 3), 16) / 255;
  const g = parseInt(n.slice(3, 5), 16) / 255;
  const b = parseInt(n.slice(5, 7), 16) / 255;
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function mixHex(hex: string, toward: "#000000" | "#ffffff", t: number): string {
  const n = normalizeExcludedCategoryColor(hex);
  const towardCh = toward === "#ffffff" ? 255 : 0;
  const r = parseInt(n.slice(1, 3), 16);
  const g = parseInt(n.slice(3, 5), 16);
  const b = parseInt(n.slice(5, 7), 16);
  const m = (c: number) => Math.round(c + (towardCh - c) * t);
  return `#${[m(r), m(g), m(b)].map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Accent adjusted so it stays readable as text on both light and dark card surfaces.
 * Very light picks are darkened; very dark picks are lightened.
 */
export function excludedCategoryTextColor(accent: string): string {
  const base = normalizeExcludedCategoryColor(accent);
  const lum = hexLuminance(base);
  if (lum > 0.62) return mixHex(base, "#000000", 0.45);
  if (lum < 0.22) return mixHex(base, "#ffffff", 0.42);
  return base;
}

/** Soft wash behind badges / section chrome. */
export function excludedCategorySoftBg(accent: string): string {
  const base = normalizeExcludedCategoryColor(accent);
  const r = parseInt(base.slice(1, 3), 16);
  const g = parseInt(base.slice(3, 5), 16);
  const b = parseInt(base.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, 0.18)`;
}

export type ExcludedCategoryColors = {
  accent: string;
  /** Text on solid accent (badges). */
  onAccent: string;
  /** Text on desk/card surfaces. */
  text: string;
  softBg: string;
};

export function resolveExcludedCategoryColors(
  raw: string | null | undefined,
): ExcludedCategoryColors {
  const accent = normalizeExcludedCategoryColor(raw);
  return {
    accent,
    onAccent: tagContrastText(accent),
    text: excludedCategoryTextColor(accent),
    softBg: excludedCategorySoftBg(accent),
  };
}

/** Apply excluded-category accent + contrast vars on `:root`. */
export function applyExcludedCategoryColor(raw: string | null | undefined) {
  if (typeof document === "undefined") return;
  const colors = resolveExcludedCategoryColors(raw);
  const root = document.documentElement.style;
  root.setProperty(EXCLUDED_CATEGORY_CSS_VAR, colors.accent);
  root.setProperty(EXCLUDED_CATEGORY_FG_VAR, colors.onAccent);
  root.setProperty(EXCLUDED_CATEGORY_TEXT_VAR, colors.text);
  root.setProperty(EXCLUDED_CATEGORY_SOFT_BG_VAR, colors.softBg);
}

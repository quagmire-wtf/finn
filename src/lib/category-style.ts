/** Soft pastel pills matching Copilot’s category chips (light). */
const PALETTE = [
  { bg: "#efe7ff", fg: "#6d28d9" }, // violet
  { bg: "#fce7f3", fg: "#be185d" }, // pink
  { bg: "#ffedd5", fg: "#c2410c" }, // orange
  { bg: "#fef3c7", fg: "#a16207" }, // amber
  { bg: "#dcfce7", fg: "#15803d" }, // green
  { bg: "#cffafe", fg: "#0e7490" }, // cyan
  { bg: "#dbeafe", fg: "#1d4ed8" }, // blue
  { bg: "#fee2e2", fg: "#b91c1c" }, // red
  { bg: "#e0e7ff", fg: "#4338ca" }, // indigo
  { bg: "#f3e8ff", fg: "#7e22ce" }, // purple
  { bg: "#ecfccb", fg: "#4d7c0f" }, // lime
  { bg: "#f1f5f9", fg: "#475569" }, // slate
];

/** Translucent neon chips for Copilot midnight dark. */
const PALETTE_DARK = [
  { bg: "rgba(167, 139, 250, 0.18)", fg: "#c4b5fd" }, // violet
  { bg: "rgba(244, 114, 182, 0.18)", fg: "#f9a8d4" }, // pink
  { bg: "rgba(251, 146, 60, 0.18)", fg: "#fdba74" }, // orange
  { bg: "rgba(255, 191, 26, 0.18)", fg: "#fde68a" }, // amber
  { bg: "rgba(57, 255, 138, 0.16)", fg: "#6ee7b7" }, // green
  { bg: "rgba(34, 211, 238, 0.16)", fg: "#67e8f9" }, // cyan
  { bg: "rgba(91, 160, 255, 0.18)", fg: "#93c5fd" }, // blue
  { bg: "rgba(255, 77, 109, 0.18)", fg: "#fda4af" }, // red
  { bg: "rgba(129, 140, 248, 0.18)", fg: "#a5b4fc" }, // indigo
  { bg: "rgba(232, 121, 249, 0.18)", fg: "#e879f9" }, // purple
  { bg: "rgba(163, 230, 53, 0.16)", fg: "#bef264" }, // lime
  { bg: "rgba(148, 163, 184, 0.16)", fg: "#cbd5e1" }, // slate
];

function hash(name: string) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return h;
}

function isDarkMode() {
  if (typeof document === "undefined") return false;
  return document.documentElement.classList.contains("dark");
}

export function categoryStyle(name: string | null | undefined) {
  if (!name) {
    return isDarkMode()
      ? { bg: "rgba(148, 163, 184, 0.14)", fg: "#94a3b8" }
      : { bg: "#f3f4f6", fg: "#6b7280" };
  }
  const palette = isDarkMode() ? PALETTE_DARK : PALETTE;
  return palette[hash(name) % palette.length];
}

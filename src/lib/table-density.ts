/** Table row density: Compact / Cozy / Comfortable. Safe for client + server. */

export const TABLE_DENSITY_OPTIONS = [
  {
    value: "compact",
    label: "Compact",
    hint: "Tighter rows, more on screen",
    pyRem: 0.375,
    /** Virtualizer estimates for transaction list (layout × density). */
    txRowPx: { compact: 36, stacked: 48 },
  },
  {
    value: "cozy",
    label: "Cozy",
    hint: "Default spacing",
    pyRem: 0.625,
    txRowPx: { compact: 44, stacked: 58 },
  },
  {
    value: "comfortable",
    label: "Comfortable",
    hint: "Roomier rows, easier scanning",
    pyRem: 0.875,
    txRowPx: { compact: 52, stacked: 70 },
  },
] as const;

export type TableDensity = (typeof TABLE_DENSITY_OPTIONS)[number]["value"];

export const DEFAULT_TABLE_DENSITY: TableDensity = "cozy";

export function parseTableDensity(raw: unknown): TableDensity {
  const v = String(raw || "").trim();
  return TABLE_DENSITY_OPTIONS.some((o) => o.value === v)
    ? (v as TableDensity)
    : DEFAULT_TABLE_DENSITY;
}

export function tableDensityMeta(density: TableDensity) {
  return (
    TABLE_DENSITY_OPTIONS.find((o) => o.value === density) ??
    TABLE_DENSITY_OPTIONS.find((o) => o.value === DEFAULT_TABLE_DENSITY)!
  );
}

/** Sets root data attr + CSS var so `.finn-table-row` picks up padding. */
export function applyTableDensity(raw: unknown) {
  if (typeof document === "undefined") return;
  const density = parseTableDensity(raw);
  const meta = tableDensityMeta(density);
  const root = document.documentElement;
  root.dataset.tableDensity = density;
  root.style.setProperty("--finn-table-row-py", `${meta.pyRem}rem`);
}

export function txRowEstimatePx(
  density: TableDensity,
  layout: "stacked" | "compact",
): number {
  return tableDensityMeta(density).txRowPx[layout];
}

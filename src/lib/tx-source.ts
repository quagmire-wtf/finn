export type TxFeedSource = "simplefin" | "plaid" | "copilot";

/** Infer feed/import source from a transaction external_id, including split children. */
export function txFeedSource(externalId: string | null | undefined): TxFeedSource | null {
  const raw = String(externalId || "").trim();
  if (!raw) return null;
  const id = raw.split("#")[0] || raw;
  if (id.startsWith("sf:")) return "simplefin";
  if (id.startsWith("plaid:")) return "plaid";
  if (id.startsWith("copilot:")) return "copilot";
  return null;
}

export function txFeedSourceLabel(source: TxFeedSource): string {
  if (source === "simplefin") return "SimpleFIN";
  if (source === "plaid") return "Plaid";
  return "Copilot CSV";
}

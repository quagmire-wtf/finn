/**
 * Hidden Plaid kill switch. Default on when unset.
 * Disable with FINN_PLAID=0 (also false / off). No Settings UI.
 */
export function plaidEnabled(): boolean {
  const raw = String(process.env.FINN_PLAID ?? "")
    .trim()
    .toLowerCase();
  if (raw === "0" || raw === "false" || raw === "off" || raw === "no") return false;
  return true;
}

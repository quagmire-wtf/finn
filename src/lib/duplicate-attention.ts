/** Client events for duplicate findings that still need review. */

export const DUPLICATES_CHANGED_EVENT = "finn-duplicates-changed";

export function publishDuplicatesChanged() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(DUPLICATES_CHANGED_EVENT));
}

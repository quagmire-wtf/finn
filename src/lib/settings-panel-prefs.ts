/** Persisted Settings collapsible open state. Default is collapsed. */

import { readStorage, storageKey, writeStorage } from "@/lib/brand";

export const SETTINGS_PANEL_OPEN_SUFFIX = "settingsPanelOpen";
export const SETTINGS_PANEL_OPEN_KEY = storageKey(SETTINGS_PANEL_OPEN_SUFFIX);

type PanelOpenMap = Record<string, boolean>;

function parsePanelOpenMap(raw: string | null): PanelOpenMap {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const next: PanelOpenMap = {};
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof id === "string" && id && value === true) next[id] = true;
    }
    return next;
  } catch {
    return {};
  }
}

function readPanelOpenMap(): PanelOpenMap {
  if (typeof window === "undefined") return {};
  return parsePanelOpenMap(readStorage(window.localStorage, SETTINGS_PANEL_OPEN_SUFFIX));
}

/** True only when the user last left this panel open. Missing keys are collapsed. */
export function readSettingsPanelOpen(id: string): boolean {
  const key = id.trim();
  if (!key) return false;
  return readPanelOpenMap()[key] === true;
}

export function writeSettingsPanelOpen(id: string, open: boolean) {
  if (typeof window === "undefined") return;
  const key = id.trim();
  if (!key) return;
  const next = readPanelOpenMap();
  if (open) next[key] = true;
  else delete next[key];
  writeStorage(window.localStorage, SETTINGS_PANEL_OPEN_SUFFIX, JSON.stringify(next));
}

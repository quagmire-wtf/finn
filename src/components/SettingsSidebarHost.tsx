"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";

export type SettingsSidebarPanel = "main" | "settings";

type SettingsSidebarHostValue = {
  /** Mount node in the Shell dual-pane for the settings nav. */
  slotEl: HTMLElement | null;
  setSlotEl: (el: HTMLElement | null) => void;
  /** True while SettingsScreen is mounted on /settings. */
  active: boolean;
  registerActive: (on: boolean) => void;
  panel: SettingsSidebarPanel;
  showSettingsPanel: () => void;
  showMainPanel: () => void;
};

const SettingsSidebarHostContext = createContext<SettingsSidebarHostValue | null>(null);

export function SettingsSidebarHostProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const onSettings = pathname === "/settings" || pathname.startsWith("/settings/");
  const [slotEl, setSlotElState] = useState<HTMLElement | null>(null);
  const [active, setActive] = useState(false);
  const [panel, setPanel] = useState<SettingsSidebarPanel>("main");

  useEffect(() => {
    if (!onSettings) {
      setActive(false);
      setPanel("main");
      setSlotElState(null);
    }
  }, [onSettings]);

  const setSlotEl = useCallback((el: HTMLElement | null) => {
    setSlotElState((prev) => (prev === el ? prev : el));
  }, []);

  const registerActive = useCallback((on: boolean) => {
    setActive(on);
  }, []);

  const showSettingsPanel = useCallback(() => setPanel("settings"), []);
  const showMainPanel = useCallback(() => setPanel("main"), []);

  const value = useMemo<SettingsSidebarHostValue>(
    () => ({
      slotEl: onSettings ? slotEl : null,
      setSlotEl,
      active: onSettings && active,
      registerActive,
      panel: onSettings && active ? panel : "main",
      showSettingsPanel,
      showMainPanel,
    }),
    [
      onSettings,
      slotEl,
      setSlotEl,
      active,
      registerActive,
      panel,
      showSettingsPanel,
      showMainPanel,
    ],
  );

  return (
    <SettingsSidebarHostContext.Provider value={value}>
      {children}
    </SettingsSidebarHostContext.Provider>
  );
}

export function useSettingsSidebarHost() {
  const ctx = useContext(SettingsSidebarHostContext);
  if (!ctx) {
    throw new Error("useSettingsSidebarHost must be used within SettingsSidebarHostProvider");
  }
  return ctx;
}

export function useSettingsSidebarHostOptional() {
  return useContext(SettingsSidebarHostContext);
}

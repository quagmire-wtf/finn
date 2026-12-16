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
import type { AskSidebarChat } from "./AskSidebar";

export type AskSidebarPanel = "main" | "chats";

export type AskChatsSidebarState = {
  chats: AskSidebarChat[];
  activeId?: string | null;
  liveChatId?: string | null;
  query: string;
  onQueryChange: (q: string) => void;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
};

type AskSidebarHostValue = {
  chats: AskChatsSidebarState | null;
  registerChats: (state: AskChatsSidebarState | null) => void;
  panel: AskSidebarPanel;
  setPanel: (panel: AskSidebarPanel) => void;
  showChatsPanel: () => void;
  showMainPanel: () => void;
};

const AskSidebarHostContext = createContext<AskSidebarHostValue | null>(null);

export function AskSidebarHostProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const onAsk = pathname === "/ask" || pathname.startsWith("/ask/");
  const [chats, setChats] = useState<AskChatsSidebarState | null>(null);
  /** Start on main so the first open can slide into chats. */
  const [panel, setPanel] = useState<AskSidebarPanel>("main");

  useEffect(() => {
    if (!onAsk) {
      setChats(null);
      setPanel("main");
    }
  }, [onAsk]);

  const registerChats = useCallback((state: AskChatsSidebarState | null) => {
    setChats(state);
  }, []);

  const showChatsPanel = useCallback(() => setPanel("chats"), []);
  const showMainPanel = useCallback(() => setPanel("main"), []);

  const value = useMemo<AskSidebarHostValue>(
    () => ({
      chats: onAsk ? chats : null,
      registerChats,
      panel: onAsk && chats ? panel : "main",
      setPanel,
      showChatsPanel,
      showMainPanel,
    }),
    [onAsk, chats, registerChats, panel, showChatsPanel, showMainPanel],
  );

  return (
    <AskSidebarHostContext.Provider value={value}>
      {children}
    </AskSidebarHostContext.Provider>
  );
}

export function useAskSidebarHost() {
  const ctx = useContext(AskSidebarHostContext);
  if (!ctx) {
    throw new Error("useAskSidebarHost must be used within AskSidebarHostProvider");
  }
  return ctx;
}

export function useAskSidebarHostOptional() {
  return useContext(AskSidebarHostContext);
}

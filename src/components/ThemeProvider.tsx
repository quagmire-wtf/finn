"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
  applyExcludedCategoryColor,
  DEFAULT_EXCLUDED_CATEGORY_COLOR,
  normalizeExcludedCategoryColor,
} from "@/lib/excluded-category-color";
import {
  applyChatBubbleWidth,
  applyChatProgressStyle,
  CHAT_BUBBLE_WIDTH_DEFAULT,
  parseAskChatProvider,
  parseChatBubbleWidth,
  parseChatProgressStyle,
  type AskChatProvider,
} from "@/lib/chat-prefs";
import {
  DEFAULT_DATE_FORMAT,
  parseDateFormat,
  type DateFormat,
} from "@/lib/date-format";
import {
  applyFontSizeStop,
  parseFontSizeStop,
  type FontSizeStop,
} from "@/lib/font-size";
import {
  applyTableDensity,
  DEFAULT_TABLE_DENSITY,
  parseTableDensity,
  type TableDensity,
} from "@/lib/table-density";
import {
  DEFAULT_TX_PAGE_SIZE,
  parseTxPageSize,
  type TxPageSize,
} from "@/lib/tx-page-size";

export type ThemePref = "light" | "auto" | "dark";
export type TxRowLayoutPref = "stacked" | "compact";

type Ctx = {
  theme: ThemePref;
  setTheme: (t: ThemePref) => void;
  fontSize: FontSizeStop;
  setFontSize: (s: FontSizeStop) => void;
  tableDensity: TableDensity;
  setTableDensity: (d: TableDensity) => void;
  excludedCategoryColor: string;
  setExcludedCategoryColor: (color: string) => void;
  dateFormat: DateFormat;
  setDateFormat: (fmt: DateFormat) => void;
  txPageSize: TxPageSize;
  setTxPageSize: (n: TxPageSize) => void;
  txRowLayout: TxRowLayoutPref;
  setTxRowLayout: (l: TxRowLayoutPref) => void;
  askChatProvider: AskChatProvider;
  setAskChatProvider: (p: AskChatProvider) => void;
  backTrackEnabled: boolean;
  setBackTrackEnabled: (on: boolean) => void;
  refreshTheme: () => Promise<void>;
};

const ThemeContext = createContext<Ctx>({
  theme: "light",
  setTheme: () => {},
  fontSize: 1,
  setFontSize: () => {},
  tableDensity: DEFAULT_TABLE_DENSITY,
  setTableDensity: () => {},
  excludedCategoryColor: DEFAULT_EXCLUDED_CATEGORY_COLOR,
  setExcludedCategoryColor: () => {},
  dateFormat: DEFAULT_DATE_FORMAT,
  setDateFormat: () => {},
  txPageSize: DEFAULT_TX_PAGE_SIZE,
  setTxPageSize: () => {},
  txRowLayout: "stacked",
  setTxRowLayout: () => {},
  askChatProvider: "builtin",
  setAskChatProvider: () => {},
  backTrackEnabled: true,
  setBackTrackEnabled: () => {},
  refreshTheme: async () => {},
});

function resolveDark(theme: ThemePref) {
  if (theme === "dark") return true;
  if (theme === "light") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function applyTheme(theme: ThemePref) {
  document.documentElement.classList.toggle("dark", resolveDark(theme));
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<ThemePref>("light");
  const [fontSize, setFontSizeState] = useState<FontSizeStop>(1);
  const [tableDensity, setTableDensityState] = useState<TableDensity>(DEFAULT_TABLE_DENSITY);
  const [excludedCategoryColor, setExcludedCategoryColorState] = useState(
    DEFAULT_EXCLUDED_CATEGORY_COLOR,
  );
  const [dateFormat, setDateFormatState] = useState<DateFormat>(DEFAULT_DATE_FORMAT);
  const [txPageSize, setTxPageSizeState] = useState<TxPageSize>(DEFAULT_TX_PAGE_SIZE);
  const [txRowLayout, setTxRowLayoutState] = useState<TxRowLayoutPref>("stacked");
  const [askChatProvider, setAskChatProviderState] =
    useState<AskChatProvider>("builtin");
  const [backTrackEnabled, setBackTrackEnabledState] = useState(true);

  const refreshTheme = useCallback(async () => {
    try {
      const data = await fetch("/api/settings").then((r) => r.json());
      const t = data.prefs?.theme;
      const next: ThemePref = t === "dark" || t === "auto" || t === "light" ? t : "light";
      const nextSize = parseFontSizeStop(data.prefs?.fontSize);
      const nextDensity = parseTableDensity(data.prefs?.tableDensity);
      const nextExcluded = normalizeExcludedCategoryColor(data.prefs?.excludedCategoryColor);
      const nextBubble = parseChatBubbleWidth(data.prefs?.chatBubbleWidth);
      const nextProgress = parseChatProgressStyle(data.prefs?.chatProgressStyle);
      const nextAskChat = parseAskChatProvider(data.prefs?.askChatProvider);
      const nextDateFormat = parseDateFormat(data.prefs?.dateFormat);
      const nextTxPageSize = parseTxPageSize(data.prefs?.txPageSize);
      const nextTxRowLayout: TxRowLayoutPref =
        data.prefs?.txRowLayout === "compact" ? "compact" : "stacked";
      setThemeState(next);
      setFontSizeState(nextSize);
      setTableDensityState(nextDensity);
      setExcludedCategoryColorState(nextExcluded);
      setDateFormatState(nextDateFormat);
      setTxPageSizeState(nextTxPageSize);
      setTxRowLayoutState(nextTxRowLayout);
      setAskChatProviderState(nextAskChat);
      setBackTrackEnabledState(data.prefs?.backTrackEnabled !== false);
      applyTheme(next);
      applyFontSizeStop(nextSize);
      applyTableDensity(nextDensity);
      applyExcludedCategoryColor(nextExcluded);
      applyChatBubbleWidth(nextBubble);
      applyChatProgressStyle(nextProgress);
    } catch {
      applyTheme("light");
      applyFontSizeStop(1);
      applyTableDensity(DEFAULT_TABLE_DENSITY);
      applyExcludedCategoryColor(DEFAULT_EXCLUDED_CATEGORY_COLOR);
      applyChatBubbleWidth(CHAT_BUBBLE_WIDTH_DEFAULT);
      applyChatProgressStyle("spinner");
      setDateFormatState(DEFAULT_DATE_FORMAT);
      setTableDensityState(DEFAULT_TABLE_DENSITY);
      setTxPageSizeState(DEFAULT_TX_PAGE_SIZE);
      setTxRowLayoutState("stacked");
      setAskChatProviderState("builtin");
    }
  }, []);

  const setTheme = useCallback((t: ThemePref) => {
    setThemeState(t);
    applyTheme(t);
  }, []);

  const setFontSize = useCallback((s: FontSizeStop) => {
    const next = parseFontSizeStop(s);
    setFontSizeState(next);
    applyFontSizeStop(next);
  }, []);

  const setTableDensity = useCallback((d: TableDensity) => {
    const next = parseTableDensity(d);
    setTableDensityState(next);
    applyTableDensity(next);
  }, []);

  const setExcludedCategoryColor = useCallback((color: string) => {
    const next = normalizeExcludedCategoryColor(color);
    setExcludedCategoryColorState(next);
    applyExcludedCategoryColor(next);
  }, []);

  const setDateFormat = useCallback((fmt: DateFormat) => {
    setDateFormatState(parseDateFormat(fmt));
  }, []);

  const setTxPageSize = useCallback((n: TxPageSize) => {
    setTxPageSizeState(parseTxPageSize(n));
  }, []);

  const setTxRowLayout = useCallback((l: TxRowLayoutPref) => {
    setTxRowLayoutState(l === "compact" ? "compact" : "stacked");
  }, []);

  const setAskChatProvider = useCallback((p: AskChatProvider) => {
    setAskChatProviderState(parseAskChatProvider(p));
  }, []);

  const setBackTrackEnabled = useCallback((on: boolean) => {
    setBackTrackEnabledState(on);
  }, []);

  useEffect(() => {
    refreshTheme();
  }, [refreshTheme]);

  useEffect(() => {
    if (theme !== "auto") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyTheme("auto");
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [theme]);

  return (
    <ThemeContext.Provider
      value={{
        theme,
        setTheme,
        fontSize,
        setFontSize,
        tableDensity,
        setTableDensity,
        excludedCategoryColor,
        setExcludedCategoryColor,
        dateFormat,
        setDateFormat,
        txPageSize,
        setTxPageSize,
        txRowLayout,
        setTxRowLayout,
        askChatProvider,
        setAskChatProvider,
        backTrackEnabled,
        setBackTrackEnabled,
        refreshTheme,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}

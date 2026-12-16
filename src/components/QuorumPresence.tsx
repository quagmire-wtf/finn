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

const QUORUM_FINN_URL = "http://127.0.0.1:8989/?persona=finn";
const QUORUM_URL = "http://127.0.0.1:8989";
const POLL_MS = 8_000;

export type QuorumPresence = {
  /** True only when local Quorum answered and identified as Quorum. */
  available: boolean;
  /** True until the first probe finishes. */
  loading: boolean;
  url: string;
  finnUrl: string;
  refresh: () => void;
};

const QuorumPresenceContext = createContext<QuorumPresence>({
  available: false,
  loading: true,
  url: QUORUM_URL,
  finnUrl: QUORUM_FINN_URL,
  refresh: () => {},
});

export function useQuorumPresence() {
  return useContext(QuorumPresenceContext);
}

export function QuorumPresenceProvider({ children }: { children: ReactNode }) {
  const [available, setAvailable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);

  const refresh = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const probe = async () => {
      try {
        const res = await fetch("/api/quorum/health", { cache: "no-store" });
        const data = (await res.json().catch(() => ({}))) as {
          up?: boolean;
          name?: string;
        };
        const up =
          Boolean(data.up) && String(data.name || "").toLowerCase() === "quorum";
        if (!cancelled) setAvailable(up);
      } catch {
        if (!cancelled) setAvailable(false);
      } finally {
        if (!cancelled) {
          setLoading(false);
          timer = setTimeout(() => {
            void probe();
          }, POLL_MS);
        }
      }
    };

    void probe();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [tick]);

  const value = useMemo(
    () => ({
      available,
      loading,
      url: QUORUM_URL,
      finnUrl: QUORUM_FINN_URL,
      refresh,
    }),
    [available, loading, refresh],
  );

  return (
    <QuorumPresenceContext.Provider value={value}>{children}</QuorumPresenceContext.Provider>
  );
}

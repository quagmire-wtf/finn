"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

function sameDocumentNav(targetUrl: URL, currentUrl: URL) {
  return (
    targetUrl.origin === currentUrl.origin &&
    targetUrl.pathname === currentUrl.pathname &&
    targetUrl.search === currentUrl.search
  );
}

export function RouteProgress() {
  const pathname = usePathname();
  const search = useSearchParams();
  const routeKey = useMemo(() => `${pathname}?${search.toString()}`, [pathname, search]);
  const [visible, setVisible] = useState(false);
  const [progress, setProgress] = useState(0);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const hideRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const failsafeRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Sync flag so fast route updates still complete even before React commits visible. */
  const activeRef = useRef(false);
  const prevRouteKeyRef = useRef(routeKey);

  const clearTimers = useCallback(() => {
    if (tickRef.current) {
      clearInterval(tickRef.current);
      tickRef.current = null;
    }
    if (hideRef.current) {
      clearTimeout(hideRef.current);
      hideRef.current = null;
    }
    if (failsafeRef.current) {
      clearTimeout(failsafeRef.current);
      failsafeRef.current = null;
    }
  }, []);

  const finish = useCallback(() => {
    if (!activeRef.current) return;
    activeRef.current = false;
    if (tickRef.current) {
      clearInterval(tickRef.current);
      tickRef.current = null;
    }
    if (failsafeRef.current) {
      clearTimeout(failsafeRef.current);
      failsafeRef.current = null;
    }
    setVisible(true);
    setProgress(100);
    if (hideRef.current) clearTimeout(hideRef.current);
    // Wait past the width transition so 100% paints before hide.
    hideRef.current = setTimeout(() => {
      setVisible(false);
      setProgress(0);
      hideRef.current = null;
    }, 280);
  }, []);

  const begin = useCallback(() => {
    if (activeRef.current) return;
    activeRef.current = true;
    if (hideRef.current) {
      clearTimeout(hideRef.current);
      hideRef.current = null;
    }
    if (failsafeRef.current) {
      clearTimeout(failsafeRef.current);
      failsafeRef.current = null;
    }
    setVisible(true);
    setProgress(8);
    if (tickRef.current) clearInterval(tickRef.current);
    tickRef.current = setInterval(() => {
      setProgress((p) => {
        if (p >= 88) return p;
        if (p < 45) return p + 8;
        if (p < 70) return p + 4;
        return p + 2;
      });
    }, 120);
    // Cancelled / non-URL navigations should not leave the bar stuck.
    failsafeRef.current = setTimeout(() => finish(), 10_000);
  }, [finish]);

  useEffect(() => {
    const onClick = (evt: MouseEvent) => {
      if (evt.defaultPrevented) return;
      if (evt.button !== 0) return;
      if (evt.metaKey || evt.ctrlKey || evt.shiftKey || evt.altKey) return;
      const el = evt.target as HTMLElement | null;
      const anchor = el?.closest("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      if (anchor.target === "_blank" || anchor.hasAttribute("download")) return;
      const href = anchor.getAttribute("href");
      if (!href || href.startsWith("#")) return;
      try {
        const targetUrl = new URL(href, window.location.href);
        const currentUrl = new URL(window.location.href);
        if (targetUrl.origin !== currentUrl.origin) return;
        if (sameDocumentNav(targetUrl, currentUrl)) return;
        begin();
      } catch {
        /* ignore malformed href */
      }
    };

    const onPopState = () => {
      begin();
      // URL is already updated on popstate; finish after hooks settle.
      window.setTimeout(() => finish(), 100);
    };

    window.addEventListener("click", onClick, true);
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("popstate", onPopState);
      clearTimers();
      activeRef.current = false;
    };
  }, [begin, clearTimers, finish]);

  // Complete when the App Router URL actually updates.
  useEffect(() => {
    if (prevRouteKeyRef.current === routeKey) return;
    prevRouteKeyRef.current = routeKey;
    finish();
  }, [routeKey, finish]);

  return (
    <div
      aria-hidden
      className="pointer-events-none fixed top-0 left-0 z-[9999] h-[3px] bg-primary transition-[width,opacity] duration-200 ease-out"
      style={{
        width: `${progress}%`,
        opacity: visible ? 1 : 0,
      }}
    />
  );
}

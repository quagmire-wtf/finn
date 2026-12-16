"use client";

import { useEffect, useState } from "react";
import { Monitor } from "lucide-react";
import { PRODUCT_NAME } from "@/lib/brand";

/** Below these, the desk chrome (sidebar, dense tables) is not designed to fit. */
const MIN_WIDTH = 1024;
const MIN_HEIGHT = 640;

/**
 * In-flow notice when the viewport is too small for Finn’s desktop desk.
 * Sits at the top of the document so it can be scrolled away.
 * Shown on every route (setup, lock, and main app).
 */
export function DesktopViewportNotice() {
  const [tooSmall, setTooSmall] = useState(false);

  useEffect(() => {
    const check = () => {
      setTooSmall(window.innerWidth < MIN_WIDTH || window.innerHeight < MIN_HEIGHT);
    };
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);

  if (!tooSmall) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-start gap-3 border-b border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-950 dark:text-amber-100"
    >
      <Monitor className="mt-0.5 size-4 shrink-0 opacity-90" aria-hidden />
      <div className="min-w-0 space-y-0.5">
        <p className="font-semibold tracking-tight">Desktop Recommended</p>
        <p className="leading-snug text-amber-950/85 dark:text-amber-100/85">
          {PRODUCT_NAME} is built for desktop. Mobile viewports and small resolutions may render Finn unusable.<br/>Widen or enlarge this window for the intended experience.
        </p>
      </div>
    </div>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ChevronRight, X } from "lucide-react";
import { useTheme } from "@/components/ThemeProvider";
import {
  backTrackPageLabel,
  clearBackTrack,
  goBackTrack,
  handleBackTrackRoute,
  isBackTrackDestination,
  noteScroll,
  readBackTrack,
  restoreBackTrackScroll,
  subscribeBackTrack,
  type BackTrackOrigin,
} from "@/lib/back-track";

/** Mount once in the root layout (inside Suspense: uses search params). */
export function BackTrackTracker() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { backTrackEnabled } = useTheme();
  const prevRef = useRef<string | null>(null);
  const qs = searchParams.toString();
  const href = qs ? `${pathname}?${qs}` : pathname;

  useEffect(() => {
    const onScroll = (e: Event) => noteScroll(e.target);
    document.addEventListener("scroll", onScroll, true);
    return () => document.removeEventListener("scroll", onScroll, true);
  }, []);

  useEffect(() => {
    if (!backTrackEnabled) clearBackTrack();
  }, [backTrackEnabled]);

  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = href;
    if (!backTrackEnabled) return;
    handleBackTrackRoute(prev, href);
    restoreBackTrackScroll(pathname);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- route changes only
  }, [href]);

  return null;
}

/** Persistent breadcrumb bar on destination pages (rendered by Shell under the header). */
export function BackTrackBar() {
  const pathname = usePathname();
  const router = useRouter();
  const { backTrackEnabled } = useTheme();
  const [origin, setOrigin] = useState<BackTrackOrigin | null>(null);

  useEffect(() => {
    const sync = () => setOrigin(readBackTrack());
    sync();
    return subscribeBackTrack(sync);
  }, []);

  if (!backTrackEnabled || !origin || !isBackTrackDestination(pathname)) return null;

  const crumbs = [origin.label, origin.context, backTrackPageLabel(pathname)].filter(
    (c): c is string => Boolean(c),
  );

  return (
    <div
      className="flex shrink-0 items-center gap-3 border-b border-border bg-muted/40 px-4 py-1.5 text-[0.8125rem] md:px-5"
      role="navigation"
      aria-label="Back Track"
    >
      <button
        type="button"
        onClick={() => goBackTrack((href) => router.push(href, { scroll: false }))}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 font-medium text-primary transition-colors hover:bg-primary/10"
      >
        <ArrowLeft className="size-3.5" aria-hidden />
        Go back to {origin.context || origin.label}
      </button>
      <ol className="flex min-w-0 items-center gap-1 text-muted-foreground" aria-label="Breadcrumbs">
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          return (
            <li key={`${i}-${c}`} className="flex min-w-0 items-center gap-1">
              {i > 0 ? <ChevronRight className="size-3 shrink-0 opacity-60" aria-hidden /> : null}
              <span
                className={last ? "truncate font-medium text-foreground" : "truncate"}
                aria-current={last ? "page" : undefined}
              >
                {c}
              </span>
            </li>
          );
        })}
      </ol>
      <button
        type="button"
        onClick={clearBackTrack}
        className="ml-auto shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        aria-label="Hide Back Track bar"
        title="Hide"
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}

"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import DOMPurify from "dompurify";
import { marked } from "marked";
import { cn } from "@/lib/utils";

marked.setOptions({ gfm: true, breaks: false });

/**
 * Quorum-style assistant markdown: GFM via marked, sanitized with DOMPurify.
 * Tables are wrapped for horizontal scroll; external links open in a new tab.
 */
export function SafeMarkdown({
  text,
  className,
  live = false,
}: {
  text: string;
  className?: string;
  /** Streaming caret styling hook (matches Quorum `.live`). */
  live?: boolean;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setReady(true);
  }, []);

  const html = useMemo(() => {
    const raw = String(text || "");
    if (!ready || !raw.trim()) return "";
    try {
      const parsed = marked.parse(raw, { async: false }) as string;
      return DOMPurify.sanitize(parsed, {
        USE_PROFILES: { html: true },
        ADD_ATTR: ["target", "rel"],
      });
    } catch {
      return "";
    }
  }, [text, ready]);

  useEffect(() => {
    const el = rootRef.current;
    if (!el || !html) return;
    wrapMarkdownTables(el);
    enhanceExternalLinks(el);
  }, [html]);

  // SSR + first paint: plain text (avoids hydration mismatch / DOMPurify window needs).
  if (!ready || (!html && text.trim())) {
    return (
      <div className={cn("finn-md text-foreground", live && "live", className)}>
        {text.trim() ? <p className="whitespace-pre-wrap">{text}</p> : null}
      </div>
    );
  }

  if (!html) {
    return <div className={cn("finn-md text-foreground", live && "live", className)} />;
  }

  return (
    <div
      ref={rootRef}
      className={cn("finn-md text-foreground", live && "live", className)}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

function wrapMarkdownTables(root: HTMLElement) {
  for (const table of root.querySelectorAll("table")) {
    if (table.parentElement?.classList.contains("md-table-wrap")) continue;
    const wrap = document.createElement("div");
    wrap.className = "md-table-wrap";
    table.replaceWith(wrap);
    wrap.appendChild(table);
  }
}

function enhanceExternalLinks(root: HTMLElement) {
  for (const a of root.querySelectorAll("a[href]")) {
    const href = a.getAttribute("href") || "";
    if (/^https?:\/\//i.test(href)) {
      a.setAttribute("target", "_blank");
      a.setAttribute("rel", "noopener noreferrer");
      a.classList.add("md-ext-link");
    }
  }
}

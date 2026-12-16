"use client";

import { useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Quorum-style attachment image: thumbnail that opens a full-viewport lightbox.
 */
export function LightboxableImage({
  src,
  alt = "Attachment",
  className,
}: {
  src: string;
  alt?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const url = String(src || "").trim();
  if (!url) return null;

  return (
    <>
      <button
        type="button"
        className={cn(
          "finn-lightboxable group relative block cursor-zoom-in overflow-hidden rounded-lg border-0 bg-transparent p-0",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        )}
        onClick={() => setOpen(true)}
        aria-label={`View ${alt} full size`}
        title="View full size"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={url}
          alt={alt}
          className={cn(
            "block transition-[transform,filter] duration-150 group-hover:brightness-105 group-active:scale-[0.98]",
            className,
          )}
        />
      </button>
      {open ? (
        <AskImageLightbox src={url} alt={alt} onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
}

/** Full-viewport image preview (Quorum image-lightbox port). */
export function AskImageLightbox({
  src,
  alt = "Attachment",
  onClose,
}: {
  src: string;
  alt?: string;
  onClose: () => void;
}) {
  const labelId = useId();
  const [mounted, setMounted] = useState(false);
  const [phase, setPhase] = useState<"open" | "closing">("open");

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    const prev = document.activeElement;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        beginClose();
      }
    };
    document.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
      if (prev instanceof HTMLElement) {
        try {
          prev.focus({ preventScroll: true });
        } catch {
          /* ignore */
        }
      }
    };
  }, []);

  useEffect(() => {
    if (phase !== "closing") return;
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      onClose();
      return;
    }
    const t = window.setTimeout(() => onClose(), 180);
    return () => window.clearTimeout(t);
  }, [phase, onClose]);

  const beginClose = () => setPhase("closing");

  if (!mounted) return null;

  return createPortal(
    <div
      className={cn(
        "finn-image-lightbox",
        phase === "open" && "is-open",
        phase === "closing" && "is-closing",
      )}
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelId}
    >
      <button
        type="button"
        className="finn-image-lightbox-backdrop"
        aria-label="Close image"
        onClick={beginClose}
      />
      <button
        type="button"
        className="finn-image-lightbox-close"
        aria-label="Close image"
        autoFocus
        onClick={beginClose}
      >
        <X className="size-[1.05rem]" />
      </button>
      <div className="finn-image-lightbox-stage">
        <span id={labelId} className="sr-only">
          {alt}
        </span>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="finn-image-lightbox-img" src={src} alt={alt} />
      </div>
    </div>,
    document.body,
  );
}

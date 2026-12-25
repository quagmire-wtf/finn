"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { readSettingsPanelOpen, writeSettingsPanelOpen } from "@/lib/settings-panel-prefs";

/** Collapsible Settings panel: collapsed by default, remembers open state. */
export function SettingsDetails({
  id,
  className,
  forceOpen = false,
  children,
}: {
  id: string;
  className?: string;
  forceOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const readyRef = useRef(false);

  useEffect(() => {
    readyRef.current = false;
    const next = forceOpen || readSettingsPanelOpen(id);
    setOpen(next);
    if (forceOpen) writeSettingsPanelOpen(id, true);
    readyRef.current = true;
  }, [forceOpen, id]);

  return (
    <details
      className={className}
      open={open}
      onToggle={(e) => {
        e.stopPropagation();
        if (!readyRef.current) return;
        const next = e.currentTarget.open;
        setOpen(next);
        writeSettingsPanelOpen(id, next);
      }}
    >
      {children}
    </details>
  );
}

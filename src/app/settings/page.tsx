"use client";

import { Suspense } from "react";
import { SettingsScreen } from "@/components/SettingsDialog";
import { Shell } from "@/components/Shell";

export default function SettingsPage() {
  return (
    <Suspense
      fallback={
        <Shell title="Settings" layout="fill">
          <div className="flex h-full min-h-0 flex-1 items-center justify-center text-sm text-muted-foreground">
            Loading settings…
          </div>
        </Shell>
      }
    >
      <Shell title="Settings" layout="fill">
        <SettingsScreen />
      </Shell>
    </Suspense>
  );
}

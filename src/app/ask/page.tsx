"use client";

import { Suspense } from "react";
import { AskChatPage } from "@/components/ask/AskChatPage";

export default function AskPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-[50vh] items-center justify-center text-sm text-muted-foreground">
          Loading Ask Finn…
        </div>
      }
    >
      <AskChatPage />
    </Suspense>
  );
}

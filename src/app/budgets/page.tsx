"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { ShimmerText } from "@/components/desk";

/** Budgets live on the Categories page (set-once soft limits). */
export default function BudgetsRedirectPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/categories");
  }, [router]);
  return (
    <ShimmerText as="p" className="p-8 text-sm">
      Budgets moved to Categories…
    </ShimmerText>
  );
}

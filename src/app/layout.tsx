import type { Metadata } from "next";
import { Suspense } from "react";
import { ChatSessionProvider } from "@/components/ask/ChatSessionProvider";
import { AskSidebarHostProvider } from "@/components/ask/AskSidebarHost";
import { BackTrackTracker } from "@/components/BackTrack";
import { SettingsSidebarHostProvider } from "@/components/SettingsSidebarHost";
import { DesktopViewportNotice } from "@/components/DesktopViewportNotice";
import { DuplicateAttentionProvider } from "@/components/DuplicateAttention";
import { DuplicateScanBanner } from "@/components/DuplicateScanBanner";
import { LedgerReadOnlyBanner } from "@/components/LedgerReadOnlyBanner";
import { QuorumPresenceProvider } from "@/components/QuorumPresence";
import { RouteProgress } from "@/components/RouteProgress";
import { SessionGuard } from "@/components/SessionGuard";
import { ThemeProvider } from "@/components/ThemeProvider";
import { ToastHost } from "@/components/ToastHost";
import { TooltipProvider } from "@/components/ui/tooltip";
import "./globals.css";

export const metadata: Metadata = {
  title: "Finn",
  description: "Personal finance desk: ledger, budgets, and AI advisor.",
  icons: {
    icon: [{ url: "/brand/finn-icon.svg", type: "image/svg+xml" }],
    apple: "/brand/finn-icon.svg",
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-font-size="1" data-table-density="cozy" suppressHydrationWarning>
      <body>
        <ThemeProvider>
          <QuorumPresenceProvider>
            <TooltipProvider>
              <Suspense fallback={null}>
                <RouteProgress />
              </Suspense>
              <Suspense fallback={null}>
                <BackTrackTracker />
              </Suspense>
              {/* Notice + desk share one viewport so chrome (e.g. Ask composer) stays on-screen. */}
              <div className="flex h-svh flex-col overflow-hidden">
                <DesktopViewportNotice />
                <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                  <DuplicateScanBanner />
                  <SessionGuard>
                    <AskSidebarHostProvider>
                      <SettingsSidebarHostProvider>
                        <DuplicateAttentionProvider>
                          <ChatSessionProvider>
                            <LedgerReadOnlyBanner />
                            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                              {children}
                            </div>
                          </ChatSessionProvider>
                        </DuplicateAttentionProvider>
                      </SettingsSidebarHostProvider>
                    </AskSidebarHostProvider>
                  </SessionGuard>
                </div>
              </div>
              <ToastHost />
            </TooltipProvider>
          </QuorumPresenceProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}

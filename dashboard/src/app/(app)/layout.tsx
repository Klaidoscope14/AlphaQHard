import { Suspense } from "react";
import AlertBar from "@/components/AlertBar";
import HoldDialog from "@/components/HoldDialog";
import { MeProvider } from "@/components/Me";
import SwitchModelDialog from "@/components/SwitchModelDialog";
import Sidebar, { DemoBanner } from "@/components/shell/Sidebar";
import { MOCK } from "@/lib/backend";
import { archivo, plex } from "@/lib/fonts";

/** Everything behind sign-in. The public pages have their own layout in (site). */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={`app ${archivo.variable} ${plex.variable} flex min-h-dvh flex-col font-sans lg:flex-row`}>
      <a href="#content" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-full focus:bg-primary focus:px-4 focus:py-3 focus:text-primary-foreground">
        Skip to content
      </a>
      <MeProvider>
        <Suspense fallback={<div className="h-14 shrink-0 ink-zone border-b border-border bg-surface lg:h-dvh lg:w-60 lg:border-r lg:border-b-0" />}>
          <Sidebar sample={MOCK} />
        </Suspense>
        <div className="flex min-w-0 flex-1 flex-col">
          <DemoBanner />
          <div className="mx-auto w-full max-w-7xl px-4 pt-4 sm:px-6">
            <Suspense fallback={null}><AlertBar /></Suspense>
          </div>
          <div id="content" tabIndex={-1} className="outline-none">
            {children}
          </div>
        </div>
        <HoldDialog />
        <SwitchModelDialog />
      </MeProvider>
    </div>
  );
}

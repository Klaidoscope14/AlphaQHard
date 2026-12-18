import { Suspense } from "react";
import { Geist, Geist_Mono } from "next/font/google";
import AlertBar from "@/components/AlertBar";
import HoldDialog from "@/components/HoldDialog";
import { MeProvider } from "@/components/Me";
import SwitchModelDialog from "@/components/SwitchModelDialog";
import Sidebar, { DemoBanner } from "@/components/shell/Sidebar";
import { MOCK } from "@/lib/backend";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

/** Everything behind sign-in. The public pages have their own layout in (site). */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={`${geistSans.variable} ${geistMono.variable} flex min-h-dvh flex-col font-sans lg:flex-row`}>
      <MeProvider>
        <Suspense fallback={<div className="h-14 shrink-0 border-b border-border bg-surface lg:h-dvh lg:w-60 lg:border-r lg:border-b-0" />}>
          <Sidebar sample={MOCK} />
        </Suspense>
        <div className="flex min-w-0 flex-1 flex-col">
          <DemoBanner />
          <div className="mx-auto w-full max-w-7xl px-4 pt-4 sm:px-6">
            <Suspense fallback={null}><AlertBar /></Suspense>
          </div>
          {children}
        </div>
        <HoldDialog />
        <SwitchModelDialog />
      </MeProvider>
    </div>
  );
}

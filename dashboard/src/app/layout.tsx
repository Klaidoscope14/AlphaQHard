import type { Metadata } from "next";
import { Suspense } from "react";
import { Geist, Geist_Mono } from "next/font/google";
import AlertBar from "@/components/AlertBar";
import HoldDialog from "@/components/HoldDialog";
import { MeProvider } from "@/components/Me";
import SwitchModelDialog from "@/components/SwitchModelDialog";
import Sidebar, { DemoBanner } from "@/components/shell/Sidebar";
import { MOCK } from "@/lib/backend";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "AlphaQHard · AI cost control",
  description: "Live AI spend, budgets and controls for your apps",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col lg:flex-row">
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
      </body>
    </html>
  );
}

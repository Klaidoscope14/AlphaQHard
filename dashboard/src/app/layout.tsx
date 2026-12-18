import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Link from "next/link";
import AlertBar from "@/components/AlertBar";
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
  title: "AI Cost Control",
  description: "Live AI spend, budgets and controls for your apps",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <nav className="border-b border-zinc-200 dark:border-zinc-800">
          <div className="mx-auto flex w-full max-w-6xl items-center gap-6 px-6 py-3 text-sm">
            <span className="font-semibold">AI Cost Control</span>
            <Link href="/" className="text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white">
              Observe
            </Link>
            <Link href="/control" className="text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white">
              Control
            </Link>
            <Link href="/optimise" className="text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white">
              Optimise
            </Link>
            <Link href="/connect" className="ml-auto rounded border border-zinc-300 px-2 py-0.5 text-zinc-700 hover:text-zinc-950 dark:border-zinc-700 dark:text-zinc-300 dark:hover:text-white">
              Connect AWS
            </Link>
          </div>
        </nav>
        <AlertBar />
        {children}
      </body>
    </html>
  );
}

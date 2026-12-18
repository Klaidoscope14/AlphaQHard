import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import AlertBar from "@/components/AlertBar";
import { MeProvider } from "@/components/Me";
import Nav from "@/components/Nav";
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
        <MeProvider>
          <Nav />
          <AlertBar />
          {children}
        </MeProvider>
      </body>
    </html>
  );
}

import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "AlphaQHard: know what your AI agents cost", template: "%s · AlphaQHard" },
  description: "Live cost, budgets and controls for AI agents. A gateway in your own AWS account counts every call and holds new ones at your limit.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="antialiased" suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}

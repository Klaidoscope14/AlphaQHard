"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Bell, CircleCheck, LayoutDashboard, List, LogOut, Settings, ShieldCheck, Sparkles, PlugZap, type LucideIcon } from "lucide-react";
import { useMe } from "@/components/Me";

const NAV: { href: string; label: string; icon: LucideIcon }[] = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/control", label: "Control", icon: ShieldCheck },
  { href: "/requests", label: "Requests", icon: List },
  { href: "/alerts", label: "Alerts", icon: Bell },
  { href: "/optimise", label: "Optimise", icon: Sparkles },
  { href: "/settings", label: "Settings", icon: Settings },
];

/** Demo visitors see made-up data and can't change anything; say so on every page. */
export function DemoBanner() {
  const me = useMe();
  if (!me?.demo) return null;
  return (
    <div className="border-b border-border bg-primary-subtle text-sm text-primary">
      <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2 sm:px-6">
        <span>Demo: a made-up shop with sample data. Look at anything; nothing can be changed.</span>
        {/* A plain link: leaving clears a cookie on the server. */}
        <a href="/demo/exit" className="inline-flex min-h-10 items-center font-medium underline underline-offset-4">
          Leave the demo
        </a>
      </div>
    </div>
  );
}

/** Who is signed in, whether they may change things, and sign-out. */
function Account({ compact = false }: { compact?: boolean }) {
  const me = useMe();
  if (!me) return null;
  const viewOnly = !me.admin && !me.demo;
  if (compact) {
    return me.canSignOut ? (
      // A plain link: signing out leaves the app.
      <a href="/auth/logout" aria-label={`Sign out ${me.user}`} className="flex size-10 items-center justify-center rounded-md text-muted hover:bg-surface-muted hover:text-foreground">
        <LogOut aria-hidden className="size-4" />
      </a>
    ) : null;
  }
  return (
    <div className="flex items-center gap-2 border-t border-border px-3 pt-3 text-sm">
      <div className="min-w-0 flex-1">
        <p className="truncate" title={me.user}>
          {me.user}
        </p>
        {viewOnly && <p className="text-xs text-muted">View only: ask an admin to change things</p>}
      </div>
      {me.canSignOut && (
        <a href="/auth/logout" className="inline-flex min-h-10 items-center gap-1 rounded-md px-2 text-muted hover:bg-surface-muted hover:text-foreground">
          <LogOut aria-hidden className="size-4" /> Sign out
        </a>
      )}
    </div>
  );
}

function Logo() {
  return (
    <span className="flex items-center gap-2 px-2 font-semibold tracking-tight">
      <span aria-hidden className="flex size-7 items-center justify-center rounded-md bg-primary text-sm font-bold text-primary-foreground">
        Q
      </span>
      AlphaQHard
    </span>
  );
}

type Conn = { account_id: string; region: string; status: string } | null;

function useConnection() {
  const [conn, setConn] = useState<Conn>(null);
  useEffect(() => {
    let stop = false;
    const load = () =>
      fetch("/api/connect/status", { cache: "no-store" })
        .then((r) => r.json())
        .then((b) => !stop && setConn(b.connection ?? null))
        .catch(() => {});
    const first = setTimeout(load, 0);
    const id = setInterval(load, 30_000);
    return () => {
      stop = true;
      clearTimeout(first);
      clearInterval(id);
    };
  }, []);
  return conn?.status === "connected" ? conn : null;
}

function useAlertCount() {
  const [n, setN] = useState(0);
  useEffect(() => {
    let stop = false;
    const load = () =>
      fetch("/api/alerts", { cache: "no-store" })
        .then((r) => r.json())
        .then((b) => {
          // Count what is recent and not dismissed; older history stays on the Alerts page.
          const since = Date.now() - 24 * 3600_000;
          const list = (b.alerts ?? []) as { dismissed: boolean; ts_ms: number }[];
          if (!stop) setN(list.filter((a) => !a.dismissed && a.ts_ms >= since).length);
        })
        .catch(() => {});
    const first = setTimeout(load, 0);
    const id = setInterval(load, 10_000);
    return () => {
      stop = true;
      clearTimeout(first);
      clearInterval(id);
    };
  }, []);
  return n;
}

export default function Sidebar({ sample = false }: { sample?: boolean }) {
  const path = usePathname();
  const conn = useConnection();
  const alertCount = useAlertCount();
  const badge = (href: string) =>
    href === "/alerts" && alertCount > 0 ? (
      <span className="ml-auto rounded-full bg-surface-muted px-1.5 text-xs font-medium tabular-nums text-foreground">
        {alertCount}
        <span className="sr-only"> new in the last 24 hours</span>
      </span>
    ) : null;
  const active = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  // The public welcome page shows the name only.
  if (path === "/welcome") {
    return (
      <header className="border-b border-border bg-surface px-4 py-3 lg:hidden">
        <Logo />
      </header>
    );
  }
  const item = (on: boolean) =>
    `relative flex min-h-10 items-center gap-3 rounded-md px-3 text-sm transition-colors duration-150 ${
      on ? "bg-primary-subtle font-medium text-primary" : "text-muted hover:bg-surface-muted hover:text-foreground"
    }`;

  return (
    <>
      {/* Desktop: fixed left rail */}
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col gap-1 border-r border-border bg-surface px-3 py-4 lg:flex">
        <div className="mb-5">
          <Logo />
        </div>
        <nav aria-label="Main" className="flex flex-col gap-1">
          {NAV.map(({ href, label, icon: Icon }) => (
            <Link key={href} href={href} className={item(active(href))} aria-current={active(href) ? "page" : undefined}>
              <Icon aria-hidden className="size-4" />
              {label}
              {badge(href)}
            </Link>
          ))}
        </nav>
        <div className="mt-auto flex flex-col gap-2">
          {conn ? (
            <Link
              href="/connect"
              className={`${item(active("/connect"))} flex-col !items-start gap-0.5 py-2`}
              aria-current={active("/connect") ? "page" : undefined}
            >
              <span className="flex items-center gap-2 font-medium text-foreground">
                <CircleCheck aria-hidden className="size-4 text-success" /> AWS connected
              </span>
              <span className="font-mono text-xs">
                {conn.account_id} · {conn.region}
              </span>
            </Link>
          ) : (
            <Link
              href="/connect"
              className={`${item(active("/connect"))} border border-border`}
              aria-current={active("/connect") ? "page" : undefined}
            >
              <PlugZap aria-hidden className="size-4" />
              Connect AWS
            </Link>
          )}
          {sample && <p className="px-3 text-xs text-muted">Showing sample data</p>}
          <Account />
        </div>
      </aside>

      {/* Phone and tablet: top bar with scrollable tabs */}
      <header className="sticky top-0 z-30 border-b border-border bg-surface/95 backdrop-blur lg:hidden">
        <div className="flex h-14 items-center justify-between px-4">
          <Logo />
          <span className="flex items-center">
          <Link href="/connect" className="flex min-h-10 items-center gap-2 rounded-md px-3 text-sm text-muted hover:text-foreground">
            {conn ? <CircleCheck aria-hidden className="size-4 text-success" /> : <PlugZap aria-hidden className="size-4" />}
            {conn ? "Connected" : "Connect"}
          </Link>
          <Account compact />
          </span>
        </div>
        <nav aria-label="Main" className="relative flex gap-1 overflow-x-auto px-2 pb-2">
          {NAV.map(({ href, label, icon: Icon }) => (
            <Link key={href} href={href} className={`${item(active(href))} shrink-0`} aria-current={active(href) ? "page" : undefined}>
              <Icon aria-hidden className="size-4" />
              {label}
              {badge(href)}
            </Link>
          ))}
        </nav>
      </header>
    </>
  );
}

"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useMe } from "@/components/Me";

const PAGES = [
  ["/", "Observe"],
  ["/control", "Control"],
  ["/optimise", "Optimise"],
  ["/connect", "Connect"],
  ["/settings", "Settings"],
] as const;

export default function Nav() {
  const path = usePathname();
  const me = useMe();
  const isPublic = path === "/welcome";
  return (
    <header className="sticky top-0 z-10 border-b border-line bg-paper">
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-6 py-3 text-sm">
        <Link href="/" className="flex items-center gap-2 text-base tracking-tight">
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden className="fill-current">
            <path d="M0 10h4v6H0zM6 5h4v11H6zM12 0h4v16h-4z" />
          </svg>
          AI Cost Control
        </Link>
        <nav className="flex flex-wrap gap-x-5">
          {!isPublic && PAGES.map(([href, name]) => (
            <Link
              key={href}
              href={href}
              aria-current={path === href ? "page" : undefined}
              className={path === href ? "border-b border-ink" : "border-b border-transparent text-muted hover:text-ink"}
            >
              {name}
            </Link>
          ))}
        </nav>
        {me && (
          <div className="ml-auto flex items-center gap-3 text-muted">
            <span className="max-w-48 truncate">{me.user}</span>
            {!me.admin && !me.demo && <span className="mono bg-wash px-1.5 py-0.5">view only</span>}
            {/* A plain link: signing out leaves the app. */}
            {me.canSignOut && (
              <a href="/auth/logout" className="underline hover:text-ink">
                Sign out
              </a>
            )}
          </div>
        )}
      </div>
      {me?.demo && (
        <div className="bg-lavender text-sm text-lavender-ink">
          <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-6 py-2">
            <span>Demo: a made-up shop with sample data. Look at anything; nothing can be changed.</span>
            {/* A plain link: leaving clears a cookie on the server. */}
            <a href="/demo/exit" className="underline">
              Leave the demo
            </a>
          </div>
        </div>
      )}
    </header>
  );
}

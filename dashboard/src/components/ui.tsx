// Shared building blocks for the panels added on master, drawn in this
// dashboard's design system (docs/ui-ux/design-system.md): sentence-case
// headings, rounded cards, semantic colour tokens, status in words.

import type { ReactNode } from "react";

export type Tone = "mint" | "amber" | "red" | "lavender" | "plain";

const toneStyle: Record<Tone, string> = {
  mint: "bg-success-subtle text-success",
  amber: "bg-warning-subtle text-warning",
  red: "bg-critical-subtle text-critical",
  lavender: "bg-primary-subtle text-primary",
  plain: "bg-surface-muted text-foreground",
};

/** Small status label. Always says the status in words, never colour alone. */
export function Tag({ tone = "plain", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`inline-block shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${toneStyle[tone]}`}>{children}</span>;
}

/** Names a part of a page. */
export function Label({ children }: { children: ReactNode }) {
  return <span className="font-medium">{children}</span>;
}

export function Page({ title, intro, narrow, children }: { title: string; intro?: ReactNode; narrow?: boolean; children: ReactNode }) {
  return (
    <main className={`mx-auto w-full px-4 py-6 sm:px-6 ${narrow ? "max-w-4xl" : "max-w-7xl"}`}>
      <header className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {intro && <div className="mt-1 max-w-3xl text-sm text-muted">{intro}</div>}
      </header>
      {children}
    </main>
  );
}

/** One part of a page: heading, optional explanation, content. */
export function Section({ label, intro, aside, children }: { label: string; intro?: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-8 min-w-0">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-medium">{label}</h2>
          {intro && <p className="mt-1 max-w-3xl text-sm text-muted">{intro}</p>}
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-border bg-surface p-5">
      <div className="text-sm text-muted">{label}</div>
      <div className="mt-2 truncate text-2xl font-semibold tracking-tight tabular-nums sm:text-3xl">{value}</div>
      {sub && <div className="mt-1 text-xs leading-relaxed text-muted">{sub}</div>}
    </div>
  );
}

/** How full a budget is. */
export function Meter({ pct, warnAt }: { pct: number; warnAt: number }) {
  const color = pct >= 100 ? "bg-critical-solid" : pct >= warnAt ? "bg-warning-solid" : "bg-success-solid";
  return (
    <div
      className="relative h-2 rounded-full bg-surface-muted"
      role="meter"
      aria-valuenow={Math.round(pct)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label="Budget used"
    >
      <div className={`h-2 rounded-full ${color}`} style={{ width: `${Math.min(pct, 100)}%` }} />
      <div className="absolute top-0 h-2 w-px bg-foreground" style={{ left: `${warnAt}%` }} title={`Warning at ${warnAt}%`} />
    </div>
  );
}

export function Notice({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <div className={`rounded-lg p-3 text-sm ${toneStyle[tone]}`}>{children}</div>;
}

export function ErrorText({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="text-sm text-critical">
      {children}
    </p>
  );
}

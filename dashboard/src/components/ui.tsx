// The dashboard's shared building blocks. New pages should need nothing else.

import type { ReactNode } from "react";

export type Tone = "mint" | "amber" | "red" | "lavender" | "plain";

const toneStyle: Record<Tone, string> = {
  mint: "bg-mint text-mint-ink",
  amber: "bg-amber text-amber-ink",
  red: "bg-red text-red-ink",
  lavender: "bg-lavender text-lavender-ink",
  plain: "bg-wash text-ink",
};

/** Small monospace status label. */
export function Tag({ tone = "plain", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`mono inline-block shrink-0 px-1.5 py-0.5 ${toneStyle[tone]}`}>{children}</span>;
}

/** Black label that names a part of a page. */
export function Label({ children }: { children: ReactNode }) {
  return (
    <span className="mono inline-flex items-center gap-2 bg-ink px-2 py-1 text-paper">
      <span aria-hidden>∷</span>
      {children}
    </span>
  );
}

export function Page({ title, intro, narrow, children }: { title: string; intro?: ReactNode; narrow?: boolean; children: ReactNode }) {
  return (
    <main className={`mx-auto w-full px-6 py-10 ${narrow ? "max-w-4xl" : "max-w-6xl"}`}>
      <header className="mb-8 max-w-3xl bg-paper">
        <h1 className="text-4xl leading-tight tracking-[-0.03em] sm:text-5xl">{title}</h1>
        {intro && <div className="mt-3 text-muted">{intro}</div>}
      </header>
      {children}
    </main>
  );
}

/** One part of a page: black label, optional explanation, content. */
export function Section({ label, intro, aside, children }: { label: string; intro?: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-10">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2>
            <Label>{label}</Label>
          </h2>
          {intro && <p className="mt-2 max-w-3xl bg-paper text-sm text-muted">{intro}</p>}
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="card">
      <div className="mono text-muted">{label}</div>
      <div className="mt-2 text-2xl tracking-[-0.03em] sm:text-3xl tabular-nums">{value}</div>
      {sub && <div className="mt-1 text-xs text-muted">{sub}</div>}
    </div>
  );
}

/** How full a budget is. */
export function Meter({ pct, warnAt }: { pct: number; warnAt: number }) {
  const color = pct >= 100 ? "bg-red-strong" : pct >= warnAt ? "bg-amber-strong" : "bg-mint-strong";
  return (
    <div className="relative h-2 bg-wash" role="meter" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label="Budget used">
      <div className={`h-2 ${color}`} style={{ width: `${Math.min(pct, 100)}%` }} />
      <div className="absolute top-0 h-2 w-px bg-ink" style={{ left: `${warnAt}%` }} title={`Warning at ${warnAt}%`} />
    </div>
  );
}

export function Notice({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <div className={`p-3 text-sm ${toneStyle[tone]}`}>{children}</div>;
}

export function ErrorText({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="text-sm text-red-ink">
      {children}
    </p>
  );
}

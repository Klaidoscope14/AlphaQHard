"use client";

// The tables behind the numbers on Overview: closed until someone wants them,
// and then one at a time.

import { ChevronDown } from "lucide-react";
import { type ReactNode, useState } from "react";

export default function Details({ intro, tabs }: { intro: string; tabs: { name: string; show: () => ReactNode }[] }) {
  const [open, setOpen] = useState(false);
  const [on, setOn] = useState(0);
  return (
    <section className="mt-6 panel">
      <div>
        <button
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          className="flex min-h-14 w-full items-center justify-between gap-4 px-5 py-3 text-left hover:bg-surface-muted"
        >
          <span className="flex flex-wrap items-baseline gap-x-3">
            <span role="heading" aria-level={2} className="text-xl font-medium tracking-tight">
              Details
            </span>
            <span className="text-sm text-muted">{intro}</span>
          </span>
          <ChevronDown aria-hidden className={`size-5 shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`} />
        </button>
      </div>
      {open && (
        <div className="border-t border-border p-5">
          <div className="mb-5 flex flex-wrap gap-1" role="group" aria-label="Show">
            {tabs.map((t, i) => (
              <button
                key={t.name}
                onClick={() => setOn(i)}
                aria-pressed={i === on}
                className={`min-h-10 rounded-full px-4 text-sm ${i === on ? "bg-surface-muted font-medium" : "text-muted hover:text-foreground"}`}
              >
                {t.name}
              </button>
            ))}
          </div>
          {tabs[on].show()}
        </div>
      )}
    </section>
  );
}

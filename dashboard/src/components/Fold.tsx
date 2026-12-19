"use client";

// A part of a page that sums itself up in one line and opens on a click. It is
// open from the start only when something in it needs the owner.

import { ChevronDown } from "lucide-react";
import { type ReactNode, useState } from "react";

export default function Fold({ title, now, urgent = false, children }: { title: string; now: ReactNode; urgent?: boolean; children: ReactNode }) {
  // Until someone opens or closes it, it follows `urgent`.
  const [chosen, setChosen] = useState<boolean | null>(null);
  const open = chosen ?? urgent;
  return (
    <section className="border-t border-border first:border-t-0">
      <button
        onClick={() => setChosen(!open)}
        aria-expanded={open}
        className="flex min-h-16 w-full items-center justify-between gap-4 px-5 py-3 text-left hover:bg-surface-muted"
      >
        <span className="grid gap-x-6 gap-y-0.5 sm:grid-cols-[15rem_1fr] sm:items-baseline">
          <span role="heading" aria-level={2} className="font-medium">
            {title}
          </span>
          <span className={`text-sm ${urgent ? "text-critical" : "text-muted"}`}>{now}</span>
        </span>
        <ChevronDown aria-hidden className={`size-5 shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && <div className="px-5 pt-1 pb-6">{children}</div>}
    </section>
  );
}

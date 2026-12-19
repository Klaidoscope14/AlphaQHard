"use client";

// A part of a page that sums itself up in one line and opens on a click. It is
// open from the start only when something in it needs the owner, or when a link
// (an alert's, say) leads to its `id`.

import { ChevronDown } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

export default function Fold({ id, title, now, urgent = false, children }: { id?: string; title: string; now: ReactNode; urgent?: boolean; children: ReactNode }) {
  // Until someone opens or closes it, it follows `urgent`.
  const [chosen, setChosen] = useState<boolean | null>(null);
  const open = chosen ?? urgent;
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!id) return;
    const look = () => {
      if (window.location.hash !== `#${id}`) return;
      setChosen(true);
      ref.current?.scrollIntoView({ block: "start" });
    };
    // Twice: what is above may still be loading and push this part down.
    const timers = [setTimeout(look, 0), setTimeout(() => window.location.hash === `#${id}` && ref.current?.scrollIntoView({ block: "start" }), 900)];
    window.addEventListener("hashchange", look);
    return () => {
      timers.forEach(clearTimeout);
      window.removeEventListener("hashchange", look);
    };
  }, [id]);
  return (
    <section ref={ref} id={id} className="scroll-mt-24 border-t border-border first:border-t-0">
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

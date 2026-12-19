"use client";

// Page numbers under a long list. Draws nothing while everything fits on one page.

import { ChevronLeft, ChevronRight } from "lucide-react";
import { pageNumbers } from "@/lib/pages";

export default function Pager({ page, size, total, onPage, what }: { page: number; size: number; total: number; onPage: (page: number) => void; what: string }) {
  const pages = Math.ceil(total / size);
  if (pages <= 1) return null;
  const step = "inline-flex size-10 items-center justify-center rounded-md hover:bg-surface-muted disabled:opacity-40 disabled:hover:bg-transparent";
  return (
    <nav aria-label={`Pages of ${what}`} className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3 text-sm">
      <p className="text-muted tabular-nums" aria-live="polite">
        {((page - 1) * size + 1).toLocaleString("en-US")} to {Math.min(page * size, total).toLocaleString("en-US")} of {total.toLocaleString("en-US")} {what}
      </p>
      <div className="flex items-center gap-1 tabular-nums">
        <button className={step} disabled={page === 1} onClick={() => onPage(page - 1)} aria-label="Previous page">
          <ChevronLeft aria-hidden className="size-4" />
        </button>
        {pageNumbers(page, pages).map((n, i) =>
          n === null ? (
            <span key={`gap-${i}`} aria-hidden className="px-1 text-muted">
              …
            </span>
          ) : (
            <button
              key={n}
              onClick={() => onPage(n)}
              aria-current={n === page ? "page" : undefined}
              aria-label={`Page ${n}`}
              className={`h-10 min-w-10 rounded-md px-2 ${n === page ? "bg-primary-subtle font-medium" : "text-muted hover:bg-surface-muted hover:text-foreground"}`}
            >
              {n}
            </button>
          ),
        )}
        <button className={step} disabled={page === pages} onClick={() => onPage(page + 1)} aria-label="Next page">
          <ChevronRight aria-hidden className="size-4" />
        </button>
      </div>
    </nav>
  );
}

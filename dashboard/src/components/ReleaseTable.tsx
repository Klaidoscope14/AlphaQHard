"use client";

// Every release of an app side by side: what one call costs over the release's
// whole life, against the release before it, and how far to trust that.

import Link from "next/link";
import { Tag, type Tone, Unavailable } from "@/components/ui";
import { count, money } from "@/lib/format";
import { usePoll } from "@/lib/poll";

export type Confidence = { level: "early" | "low" | "good"; why: string };
export type Release = {
  version: string;
  first_ms: number;
  last_ms: number;
  calls: number;
  usd_per_call: number;
  input_tokens: number;
  output_tokens: number;
  live: boolean;
  against: {
    previous: string;
    previous_usd_per_call: number;
    verdict: "learning" | "dearer" | "cheaper" | "same";
    change_pct: number | null;
    low_pct: number | null;
    high_pct: number | null;
    confidence: Confidence;
  } | null;
};

const SURE: Record<Confidence["level"], [string, Tone]> = {
  early: ["Too early to say", "plain"],
  low: ["Not sure yet", "amber"],
  good: ["Well measured", "mint"],
};

/** How sure we are, always with the reason. */
export function Sure({ c }: { c: Confidence }) {
  const [label, tone] = SURE[c.level];
  return (
    <p className="mt-2 text-xs text-muted">
      <Tag tone={tone}>{label}</Tag> {c.why}
    </p>
  );
}

const date = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
function age(ms: number): string {
  const h = ms / 3_600_000;
  return h < 1 ? "under an hour" : h < 48 ? `${Math.round(h)} ${Math.round(h) === 1 ? "hour" : "hours"}` : `${Math.round(h / 24)} days`;
}
const size = (v: number) => count(Math.round(v));

function Against({ r }: { r: Release }) {
  const a = r.against;
  if (!a) return <p className="text-muted">The first version we have seen, so there is nothing to compare it with.</p>;
  if (a.verdict === "learning" || a.change_pct === null)
    return (
      <>
        <p>Not compared with {a.previous} yet</p>
        <Sure c={a.confidence} />
      </>
    );
  const pct = `${Math.abs(a.change_pct).toFixed(0)}%`;
  return (
    <>
      <p>
        {a.verdict === "same" ? (
          <>About the same as {a.previous}</>
        ) : (
          <>
            <b className={a.verdict === "dearer" ? "text-warning" : "text-success"}>
              {pct} {a.verdict === "dearer" ? "more" : "less"}
            </b>{" "}
            than {a.previous} ({money(a.previous_usd_per_call)})
          </>
        )}
      </p>
      <p className="mt-0.5 text-xs text-muted">
        {a.verdict === "same"
          ? "Any difference is too small or too uncertain to call"
          : `Most likely between ${Math.min(Math.abs(a.low_pct!), Math.abs(a.high_pct!)).toFixed(0)}% and ${Math.max(Math.abs(a.low_pct!), Math.abs(a.high_pct!)).toFixed(0)}% ${a.verdict === "dearer" ? "more" : "less"}`}
      </p>
      <Sure c={a.confidence} />
    </>
  );
}

export function useReleases(app: string) {
  const [data, , failed] = usePoll<{ history?: Record<string, Release[]> }>("/api/releases", 30_000);
  return { releases: data ? (data.history?.[app] ?? []) : null, failed };
}

export default function ReleaseTable({ app, releases, failed }: { app: string; releases: Release[] | null; failed: boolean }) {
  if (!releases) return failed ? <Unavailable what="The releases" /> : <div className="h-24 animate-pulse rounded-md bg-surface-muted" aria-busy="true" />;
  if (releases.length === 0) return <p className="text-sm text-muted">This fills in within a few minutes of the app&apos;s first calls.</p>;
  return (
    <ul className="divide-y divide-border text-sm">
      {releases.map((r) => (
        <li key={r.version} className="grid gap-x-6 gap-y-3 py-4 first:pt-0 sm:grid-cols-[minmax(8rem,1fr)_minmax(8rem,1fr)_2fr]">
          <div>
            <p className="flex flex-wrap items-center gap-2">
              <Link
                href={`/requests?app=${encodeURIComponent(app)}&version=${encodeURIComponent(r.version)}&window=24h`}
                className="text-base font-medium break-all text-primary"
              >
                {r.version}
              </Link>
              {r.live && <Tag tone="lavender">In use now</Tag>}
            </p>
            <p className="mt-1 text-xs text-muted">
              Since {date(r.first_ms)}, used for {age(r.last_ms - r.first_ms)}
            </p>
          </div>
          <div className="tabular-nums">
            <p className="text-base">{money(r.usd_per_call)} a call</p>
            <p className="mt-1 text-xs text-muted">
              Average of {count(r.calls)} {r.calls === 1 ? "call" : "calls"}, {size(r.input_tokens)} tokens in and {size(r.output_tokens)} out
            </p>
          </div>
          <div>
            <Against r={r} />
          </div>
        </li>
      ))}
    </ul>
  );
}

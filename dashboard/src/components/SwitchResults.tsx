"use client";

// What each model switch really did to the cost per call, next to what we said
// it would do.

import { useEffect, useState } from "react";
import { Section, Tag, type Tone } from "@/components/ui";
import { ago, usePoll } from "@/lib/poll";
import { type SwitchResult, confirmed, totalSaved } from "@/lib/savings";
import { usd } from "@/lib/types";

type Switched = {
  id: string;
  app: string;
  from: string;
  to: string;
  at_ms: number;
  until_ms: number; // 0: still on
  predicted: { saving_pct: number; low_pct: number; high_pct: number } | null; // from a cost test
};

const short = (m: string) => m.split("/").pop() ?? m;
const less = (pct: number) => (pct >= 0 ? `${pct.toFixed(0)}% less` : `${(-pct).toFixed(0)}% more`);
const signed = (v: number) => (v < 0 ? `−${usd(-v)}` : usd(v));

function verdict(s: Switched, r?: SwitchResult): [string, Tone] {
  if (!r || r.saving_pct === null) return [s.until_ms ? "No calls to compare" : "Waiting for calls", "plain"];
  if (!confirmed(r)) return [s.until_ms ? "Too few calls to say" : "Too few calls yet", "plain"];
  if ((r.saving_low_pct ?? 0) > 0) return [`Confirmed: saved ${usd(r.saved_usd)}`, "mint"];
  if ((r.saving_high_pct ?? 0) < 0) return [`Confirmed: cost ${usd(-r.saved_usd)} more`, "red"];
  return ["No clear difference", "plain"];
}

function Result({ s, r }: { s: Switched; r?: SwitchResult }) {
  const [label, tone] = verdict(s, r);
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="break-all">
          {s.app}: {short(s.from)} → {short(s.to)}
        </span>
        <Tag tone={tone}>{label}</Tag>
      </div>
      <p className="mt-1 text-muted">
        {s.predicted ? `A cost test said ${less(s.predicted.saving_pct)} per call. ` : "It was not tested first. "}
        {r && r.saving_pct !== null && (
          <>
            So far: {less(r.saving_pct)} per call
            {confirmed(r) && `, likely between ${less(r.saving_low_pct ?? 0)} and ${less(r.saving_high_pct ?? 0)}`} ({r.calls_after} calls since the
            switch at {usd(r.avg_after_usd)}, {r.calls_before} before at {usd(r.avg_before_usd)}).
            {r.unmeasured > 0 && ` ${r.unmeasured} calls could not be measured.`}
          </>
        )}{" "}
        {s.until_ms ? `Ended ${ago(s.until_ms)}.` : `On since ${ago(s.at_ms)}.`}
      </p>
    </li>
  );
}

export default function SwitchResults() {
  const [data] = usePoll<{ switches: Switched[] }>("/api/switches", 30_000);
  const [results, setResults] = useState<Record<string, SwitchResult>>({});
  useEffect(() => {
    let stop = false;
    for (const s of data?.switches ?? []) {
      const q = new URLSearchParams({ app: s.app, from: s.from, to: s.to, at_ms: String(s.at_ms), until_ms: String(s.until_ms) });
      fetch(`/api/switches/result?${q}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((r) => !stop && r && setResults((old) => ({ ...old, [s.id]: r })))
        .catch(() => {});
    }
    return () => {
      stop = true;
    };
  }, [data]);
  const switches = [...(data?.switches ?? [])].reverse();
  if (switches.length === 0) return null;
  const done = switches.map((s) => results[s.id]).filter(Boolean);
  return (
    <Section
      label="Savings from your switches"
      intro="Cost per call in the week before each switch, against every call since. If your users' questions changed at the same time, part of the difference is theirs."
      aside={done.some(confirmed) ? <span className="text-2xl tracking-tight tabular-nums">{signed(totalSaved(done))} in total</span> : undefined}
    >
      <ul className="card divide-y divide-line text-sm">
        {switches.map((s) => (
          <Result key={s.id} s={s} r={results[s.id]} />
        ))}
      </ul>
    </Section>
  );
}

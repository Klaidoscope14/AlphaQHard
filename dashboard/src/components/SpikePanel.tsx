"use client";

// Spike detector status per app: probability that spending changed, the
// expected range (shaded band) and the last hour of spend per minute.

import { useEffect, useState } from "react";
import StatusBadge from "@/components/StatusBadge";
import { EXPLAIN_EVENT } from "@/components/WhyPanel";
import { money as usd } from "@/lib/format";

type Assessment = {
  status: "learning" | "normal" | "spike";
  change_probability: number;
  run_length: number;
  current_usd_per_min: number;
  recent_usd_per_min?: number;
  expected_low_usd_per_min: number;
  expected_high_usd_per_min: number;
  ratio: number;
};
type AppDetection = {
  status: string;
  checked_ms: number;
  assessment: Assessment;
  settings: { wait_minutes: number };
  minutes: number[];
  usd_per_min: number[];
};

function Chart({ d }: { d: AppDetection }) {
  const w = 300;
  const h = 70;
  const max = Math.max(...d.usd_per_min, d.assessment.expected_high_usd_per_min, 1e-12);
  const y = (v: number) => h - (v / max) * (h - 2);
  const bar = w / Math.max(d.usd_per_min.length, 1);
  const low = y(d.assessment.expected_low_usd_per_min);
  const high = y(d.assessment.expected_high_usd_per_min);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="h-16 w-full" role="img" aria-label="Spend per minute with expected range">
      <rect x={0} y={high} width={w} height={Math.max(low - high, 1)} className="fill-chart-band" />
      {d.usd_per_min.map((v, i) => (
        <rect
          key={i}
          x={i * bar + 0.5}
          y={y(v)}
          width={Math.max(bar - 1, 0.5)}
          height={h - y(v)}
          className={v > d.assessment.expected_high_usd_per_min ? "fill-critical-solid" : "fill-chart-1"}
          rx={1}
        />
      ))}
    </svg>
  );
}

export default function SpikePanel() {
  const [apps, setApps] = useState<Record<string, AppDetection>>({});

  useEffect(() => {
    let stop = false;
    async function load() {
      try {
        const res = await fetch("/api/ai/anomaly?tenant=dev", { cache: "no-store" });
        const body = await res.json();
        if (!stop && res.ok) setApps(body.apps ?? {});
      } catch {
        /* best-effort */
      }
    }
    load();
    const id = setInterval(load, 10_000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, []);

  const entries = Object.entries(apps);
  if (entries.length === 0) return null;
  return (
    <section aria-labelledby="pattern-h" className="mt-6 rounded-xl border border-border bg-surface p-5">
      <h2 id="pattern-h" className="font-medium">Spend pattern per app</h2>
      <p className="mb-3 text-sm text-muted">
        Is each app spending at its usual rate? Shaded band: the usual range. Bars above it are the spike. This is separate from budgets: an app can
        be on hold with a normal pattern.
      </p>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {entries.map(([app, d]) => {
          const a = d.assessment;
          const status = a.status === "spike" ? "spike" : a.status === "learning" ? "learning" : "normal";
          return (
            <div key={app} className="rounded-lg border border-border p-3">
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="truncate font-medium">{app}</span>
                <StatusBadge
                  status={status}
                  label={status === "spike" ? `Spike · ${a.ratio.toFixed(1)}× usual` : status === "learning" ? "Learning" : "Usual rate"}
                />
              </div>
              <Chart d={d} />
              <p className="mt-1 text-xs text-muted tabular-nums">
                Last {d.settings.wait_minutes} min: {usd(a.recent_usd_per_min ?? a.current_usd_per_min)}/min. Usual: {usd(a.expected_low_usd_per_min)} to{" "}
                {usd(a.expected_high_usd_per_min)}/min. {(a.change_probability * 100).toFixed(0)}% sure the rate changed.
              </p>
              {status === "spike" && (
                <button
                  onClick={() => {
                    document.getElementById("why")?.scrollIntoView({ behavior: "smooth", block: "start" });
                    window.dispatchEvent(new CustomEvent(EXPLAIN_EVENT));
                  }}
                  className="mt-2 min-h-9 rounded-md border border-border-input px-3 text-xs font-medium hover:bg-surface-muted"
                >
                  Why did it change?
                </button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

"use client";

// Spike detector status per app: probability that spending changed, the
// expected range (shaded band) and the last hour of spend per minute.

import { useEffect, useState } from "react";
import { usd } from "@/lib/types";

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
      <rect x={0} y={high} width={w} height={Math.max(low - high, 1)} className="fill-emerald-500/20" />
      {d.usd_per_min.map((v, i) => (
        <rect
          key={i}
          x={i * bar + 0.5}
          y={y(v)}
          width={Math.max(bar - 1, 0.5)}
          height={h - y(v)}
          className={v > d.assessment.expected_high_usd_per_min ? "fill-red-500" : "fill-blue-600"}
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
    <section className="mt-6 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
      <h2 className="font-medium">Spike detector</h2>
      <p className="mb-3 text-xs text-zinc-500">
        Bayesian change-point detection on spend per minute. Shaded band: expected range. Red bars: above it.
      </p>
      <div className="grid gap-4 md:grid-cols-2">
        {entries.map(([app, d]) => {
          const a = d.assessment;
          return (
            <div key={app} className="rounded-md border border-zinc-100 p-3 dark:border-zinc-900">
              <div className="flex items-center justify-between text-sm">
                <span className="font-medium break-all">{app}</span>
                <span
                  className={`rounded px-2 py-0.5 text-xs font-medium ${
                    a.status === "spike"
                      ? "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300"
                      : a.status === "learning"
                        ? "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
                        : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                  }`}
                >
                  {a.status === "spike" ? "Spike" : a.status === "learning" ? "Learning normal pattern" : "Normal"}
                </span>
              </div>
              <Chart d={d} />
              <p className="mt-1 text-xs text-zinc-500 tabular-nums">
                {(a.change_probability * 100).toFixed(0)}% probability spending changed in the last 30 min · last{" "}
                {d.settings.wait_minutes} min {usd(a.recent_usd_per_min ?? a.current_usd_per_min)}/min vs expected {usd(a.expected_low_usd_per_min)}–{usd(a.expected_high_usd_per_min)} ·
                alerts after {d.settings.wait_minutes} min
              </p>
            </div>
          );
        })}
      </div>
    </section>
  );
}

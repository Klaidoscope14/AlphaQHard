"use client";

// "Why did cost change?": the AI's checked summary on top, the calculated
// breakdown (with likely ranges) underneath. Works even if the AI is down.

import { useState } from "react";
import { postJSON, usd } from "@/lib/types";

type Segment = {
  label: string;
  baseline_usd_per_min: number;
  current_usd_per_min: number;
  change_usd_per_min: number;
  share_of_change_pct: number;
  share_low_pct: number;
  share_high_pct: number;
  baseline_requests_per_min: number;
  current_requests_per_min: number;
  baseline_usd_per_request: number;
  current_usd_per_request: number;
};

type Explanation = {
  current_minutes: number;
  baseline_minutes: number;
  ai_summary: string | null;
  ai_checked: boolean;
  ai_note: string | null;
  calculated_summary: string;
  tool_calls: string[];
  breakdown: {
    baseline_usd_per_min: number;
    current_usd_per_min: number;
    change_pct: number | null;
    within_normal_variation: boolean;
    segments: Segment[];
  };
};

const WINDOWS = [
  { label: "Last 15 min vs 15 min before", current: 15, baseline: 15 },
  { label: "Last hour vs hour before", current: 60, baseline: 60 },
  { label: "Last 6 hours vs 6 before", current: 360, baseline: 360 },
];

export default function WhyPanel() {
  const [w, setW] = useState(1);
  const [data, setData] = useState<Explanation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function ask() {
    setBusy(true);
    setError(null);
    try {
      const win = WINDOWS[w];
      setData(await postJSON("/api/ai/explain", { tenant: "dev", current_minutes: win.current, baseline_minutes: win.baseline }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "could not explain");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-6 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="font-medium">Why did cost change?</h2>
        <select
          value={w}
          onChange={(e) => setW(Number(e.target.value))}
          className="rounded border border-zinc-300 bg-transparent px-2 py-1 text-sm dark:border-zinc-700"
        >
          {WINDOWS.map((x, i) => (
            <option key={x.label} value={i}>
              {x.label}
            </option>
          ))}
        </select>
        <button
          onClick={ask}
          disabled={busy}
          className="rounded bg-blue-600 px-3 py-1 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
        >
          {busy ? "Investigating…" : "Explain"}
        </button>
        {error && <span className="text-sm text-red-600">{error}</span>}
      </div>

      {data && (
        <div className="mt-4 space-y-4 text-sm">
          {data.ai_summary ? (
            <div className="rounded-md bg-blue-50 p-3 dark:bg-blue-950">
              <div className="mb-1 text-xs font-medium uppercase tracking-wide text-blue-700 dark:text-blue-300">
                AI summary · every number checked against the data
              </div>
              <p className="whitespace-pre-line">{data.ai_summary}</p>
              <p className="mt-2 text-xs text-zinc-500">Looked at: {data.tool_calls.join(", ") || "—"}</p>
            </div>
          ) : (
            <p className="text-xs text-zinc-500">{data.ai_note}</p>
          )}

          <div>
            <div className="mb-1 text-xs font-medium uppercase tracking-wide text-zinc-500">Calculated</div>
            <p>{data.calculated_summary}</p>
          </div>

          {data.breakdown.segments.length > 0 && (
            <table className="w-full tabular-nums">
              <thead className="text-left text-zinc-500">
                <tr>
                  <th className="pb-2 font-normal">App / version</th>
                  <th className="pb-2 text-right font-normal">Before $/min</th>
                  <th className="pb-2 text-right font-normal">Now $/min</th>
                  <th className="pb-2 text-right font-normal">Share of change (likely range)</th>
                  <th className="pb-2 text-right font-normal">Requests/min</th>
                </tr>
              </thead>
              <tbody>
                {data.breakdown.segments.map((s) => (
                  <tr key={s.label} className="border-t border-zinc-100 dark:border-zinc-900">
                    <td className="py-1.5">{s.label}</td>
                    <td className="py-1.5 text-right">{usd(s.baseline_usd_per_min)}</td>
                    <td className="py-1.5 text-right">{usd(s.current_usd_per_min)}</td>
                    <td className="py-1.5 text-right">
                      {s.share_of_change_pct.toFixed(1)}% ({s.share_low_pct.toFixed(1)}–{s.share_high_pct.toFixed(1)}%)
                    </td>
                    <td className="py-1.5 text-right">
                      {s.baseline_requests_per_min.toFixed(2)} → {s.current_requests_per_min.toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </section>
  );
}

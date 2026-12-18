"use client";

// "Why did cost change?": the AI's checked summary on top, the calculated
// breakdown (with likely ranges) underneath. Works even if the AI is down.

import { useState } from "react";
import { Section } from "@/components/ui";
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
      setData(await postJSON("/api/ai/explain", { current_minutes: win.current, baseline_minutes: win.baseline }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "could not explain");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section label="Why did cost change?" intro="An AI agent looks into it. Every number it gives is checked against your data.">
    <div className="card">
      <div className="flex flex-wrap items-center gap-3">
        <select
          value={w}
          onChange={(e) => setW(Number(e.target.value))}
          className="field"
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
          className="btn btn-main"
        >
          {busy ? "Investigating…" : "Explain"}
        </button>
        {error && <span className="text-sm text-red-ink">{error}</span>}
      </div>

      {data && (
        <div className="mt-4 space-y-4 text-sm">
          {data.ai_summary ? (
            <div className="bg-lavender p-4 text-lavender-ink">
              <div className="mono mb-2">
                AI summary · every number checked against the data
              </div>
              <p className="whitespace-pre-line">{data.ai_summary}</p>
              <p className="mt-2 text-xs">Looked at: {data.tool_calls.join(", ") || "—"}</p>
            </div>
          ) : (
            <p className="text-xs text-muted">{data.ai_note}</p>
          )}

          <div>
            <div className="mono mb-1 text-muted">Calculated</div>
            <p>{data.calculated_summary}</p>
          </div>

          {data.breakdown.segments.length > 0 && (
            <table className="table">
              <thead>
                <tr>
                  <th>App / version</th>
                  <th className="!text-right">Before $/min</th>
                  <th className="!text-right">Now $/min</th>
                  <th className="!text-right">Share of change (likely range)</th>
                  <th className="!text-right">Requests/min</th>
                </tr>
              </thead>
              <tbody>
                {data.breakdown.segments.map((s) => (
                  <tr key={s.label}>
                    <td>{s.label}</td>
                    <td className="!text-right">{usd(s.baseline_usd_per_min)}</td>
                    <td className="!text-right">{usd(s.current_usd_per_min)}</td>
                    <td className="!text-right">
                      {s.share_of_change_pct.toFixed(1)}% ({s.share_low_pct.toFixed(1)}–{s.share_high_pct.toFixed(1)}%)
                    </td>
                    <td className="!text-right">
                      {s.baseline_requests_per_min.toFixed(2)} → {s.current_requests_per_min.toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
    </Section>
  );
}

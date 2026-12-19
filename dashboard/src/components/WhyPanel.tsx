"use client";

// "Why did cost change?": the AI's checked summary on top, the calculated
// breakdown (with likely ranges) underneath. Works even if the AI is down.

import { SLOW_MS, read } from "@/lib/live";
import { useCallback, useEffect, useState, useRef } from "react";
import { CircleCheck } from "lucide-react";
import { postJSON } from "@/lib/types";

export const EXPLAIN_EVENT = "aq:explain";
const AUTO_KEY = "aq-auto-explained";

// Plain names for the agent's data lookups.
const TOOL_NAMES: Record<string, string> = {
  get_cost_breakdown: "cost by app and version",
  get_version_history: "release history",
  get_token_stats: "tokens per request",
};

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
  // When the explanation was asked for: its windows end here.
  const [askedAt, setAskedAt] = useState(0);
  const resultRef = useRef<HTMLDivElement>(null);
  const focusNext = useRef(false);
  const latest = useRef(0);

  const ask = useCallback(async (wi?: number, focus = false) => {
    const mine = ++latest.current;
    setBusy(true);
    setError(null);
    focusNext.current = focus;
    const win = WINDOWS[wi ?? w];
    const at = Date.now();
    const explain = (use_ai: boolean): Promise<Explanation> =>
      postJSON("/api/ai/explain", { current_minutes: win.current, baseline_minutes: win.baseline, use_ai });
    let words = false;
    const show = (x: Explanation) => {
      if (mine !== latest.current) return; // asked again meanwhile
      setAskedAt(at);
      setData(x);
    };
    // The numbers take half a second, the AI's words much longer: show each when it is ready.
    const numbers = explain(false).then(
      (x) => {
        if (!words) show({ ...x, ai_note: null });
        return x;
      },
      () => null,
    );
    try {
      const x = await explain(true);
      words = true;
      show(x);
    } catch (e) {
      const x = await numbers;
      if (x) show({ ...x, ai_note: "The AI's explanation is not available right now. The numbers below are complete." });
      else if (mine === latest.current) setError(e instanceof Error ? e.message : "could not explain");
    } finally {
      if (mine === latest.current) setBusy(false);
    }
  }, [w]);

  // A spike should come with its explanation: answer once per browser session
  // while a spike is active, and whenever an alert's "See why" asks.
  useEffect(() => {
    const onAsk = () => ask(1, true);
    window.addEventListener(EXPLAIN_EVENT, onAsk);
    const t = setTimeout(async () => {
      try {
        const a = await read("/api/ai/anomaly", SLOW_MS).then((r) => r.json());
        const spiking = Object.values((a.apps ?? {}) as Record<string, { assessment?: { status?: string } }>).some(
          (x) => x.assessment?.status === "spike",
        );
        if (spiking && !sessionStorage.getItem(AUTO_KEY)) {
          sessionStorage.setItem(AUTO_KEY, "1");
          ask(1);
        }
      } catch {
        /* best-effort */
      }
      if (window.location.hash === "#why") ask(1, true);
    }, 0);
    return () => {
      clearTimeout(t);
      window.removeEventListener(EXPLAIN_EVENT, onAsk);
    };
  }, [ask]);

  useEffect(() => {
    if (!data || !focusNext.current) return;
    focusNext.current = false;
    resultRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
    resultRef.current?.focus({ preventScroll: true });
  }, [data]);

  // Requests for one row of the table, in exactly the window it was measured in.
  function evidence(label: string, which: "now" | "before") {
    const [app, ...rest] = label.split(" ");
    const cur = (data?.current_minutes ?? 60) * 60_000;
    const base = (data?.baseline_minutes ?? 60) * 60_000;
    const to = which === "now" ? askedAt : askedAt - cur;
    const from = which === "now" ? askedAt - cur : askedAt - cur - base;
    const q = new URLSearchParams({ app, from: String(from), to: String(to) });
    if (rest.length) q.set("version", rest.join(" "));
    return `/requests?${q}`;
  }

  return (
    <section id="why" aria-labelledby="why-h" className="mt-6 scroll-mt-24 panel p-5">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="why-h" className="font-medium">Why did cost change?</h2>
        <select
          value={w}
          onChange={(e) => setW(Number(e.target.value))}
          aria-label="Compare" className="h-10 rounded-md border border-border-input bg-transparent px-2 text-sm"
        >
          {WINDOWS.map((x, i) => (
            <option key={x.label} value={i}>
              {x.label}
            </option>
          ))}
        </select>
        <button
          onClick={() => ask()}
          disabled={busy}
          className="min-h-10 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
        >
          {busy ? "Investigating…" : "Explain"}
        </button>
        {error && <span className="text-sm text-critical">{error}</span>}
      </div>

      {data && (
        <div ref={resultRef} tabIndex={-1} aria-label="Explanation" className="mt-4 space-y-4 text-sm outline-none">
          {data.ai_summary ? (
            <div className="rounded-lg bg-info-subtle p-4">
              <p className="whitespace-pre-line text-base leading-relaxed">{data.ai_summary}</p>
              <p className="mt-2 flex flex-wrap items-center gap-1 text-xs text-muted">
                {data.ai_checked && <CircleCheck aria-hidden className="size-3.5 text-success" />}
                {data.ai_checked ? "Every number above was checked against your data." : "Numbers not yet checked; use the table below."} Based on:{" "}
                {data.tool_calls.map((t) => TOOL_NAMES[t] ?? t.replaceAll("_", " ")).join(", ") || "—"}. Each row below opens its calls in the exact
                window compared.
              </p>
            </div>
          ) : (
            <p className="text-xs text-muted" role="status">
              {data.ai_note ?? (busy ? "The AI is writing its explanation…" : null)}
            </p>
          )}

          <div>
            <h3 className="mb-1 text-sm font-medium">Calculated from your data</h3>
            <p>{data.calculated_summary}</p>
          </div>

          {data.breakdown.segments.length > 0 && (
            <div className="relative overflow-x-auto"><table className="w-full min-w-[560px] tabular-nums">
              <thead className="text-left text-muted">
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
                  <tr key={s.label} className="border-t border-border">
                    <td className="py-1.5">
                      <a href={evidence(s.label, "now")} className="text-primary hover:underline">
                        {s.label}
                      </a>
                      <a
                        href={evidence(s.label, "before")}
                        className="ml-2 text-xs text-muted underline underline-offset-2 hover:text-foreground"
                        aria-label={`${s.label}: calls in the earlier window`}
                      >
                        before
                      </a>
                    </td>
                    <td className="py-1.5 text-right">${s.baseline_usd_per_min.toFixed(4)}</td>
                    <td className="py-1.5 text-right">${s.current_usd_per_min.toFixed(4)}</td>
                    <td className="py-1.5 text-right">
                      {s.share_of_change_pct.toFixed(1)}% ({s.share_low_pct.toFixed(1)}–{s.share_high_pct.toFixed(1)}%)
                    </td>
                    <td className="py-1.5 text-right">
                      {s.baseline_requests_per_min.toFixed(2)} → {s.current_requests_per_min.toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </div>
      )}
    </section>
  );
}

"use client";

import { useEffect, useState } from "react";
import SpikePanel from "@/components/SpikePanel";
import WhyPanel from "@/components/WhyPanel";

type Totals = {
  cost_usd: number;
  requests: number;
  input_tokens: number;
  output_tokens: number;
  unpriced_requests: number;
};
type Labelled = Totals & { label: string };
type Point = { minute_ms: number; cost_usd: number; requests: number };
type Recent = {
  ts_ms: number;
  app: string;
  version: string;
  end_user: string | null;
  model: string;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number | null;
  costed: boolean;
  priced: boolean;
  latency_ms: number;
  status: number;
};
type Summary = {
  tenant: string;
  generated_ms: number;
  today: Totals;
  last_hour: Totals;
  per_minute: Point[];
  by_model: Labelled[];
  by_version: Labelled[];
  recent: Recent[];
};

type Forecast = {
  month_spent_usd: number;
  daily_rate_usd: number;
  lookback_hours: number;
  days_left: number;
  month_end_usd: number;
  method: string;
};

const REFRESH_MS = 3000;

// AI costs per request are tiny, so show more decimals for small amounts.
function usd(v: number): string {
  if (v === 0) return "$0.00";
  if (v < 0.01) return `$${v.toFixed(6)}`;
  return `$${v.toFixed(2)}`;
}
const num = (v: number) => v.toLocaleString("en-IN");
const time = (ms: number) =>
  new Date(ms).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
      <div className="text-sm text-zinc-500">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
      {sub && <div className="mt-1 text-xs text-zinc-500">{sub}</div>}
    </div>
  );
}

function MinuteChart({ points }: { points: Point[] }) {
  const max = Math.max(...points.map((p) => p.cost_usd), 0);
  const w = 600;
  const h = 140;
  const bar = w / Math.max(points.length, 1);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="h-36 w-full" role="img" aria-label="Cost per minute, last hour">
      {points.map((p, i) => {
        const bh = max > 0 ? (p.cost_usd / max) * (h - 4) : 0;
        return (
          <rect
            key={p.minute_ms}
            x={i * bar + 1}
            y={h - bh}
            width={Math.max(bar - 2, 1)}
            height={bh}
            className="fill-blue-600"
          >
            <title>{`${time(p.minute_ms)}: ${usd(p.cost_usd)}, ${p.requests} requests`}</title>
          </rect>
        );
      })}
      <line x1={0} y1={h - 0.5} x2={w} y2={h - 0.5} className="stroke-zinc-300 dark:stroke-zinc-700" />
    </svg>
  );
}

function Breakdown({ title, rows }: { title: string; rows: Labelled[] }) {
  return (
    <section className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
      <h2 className="mb-3 font-medium">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-sm text-zinc-500">No requests yet today.</p>
      ) : (
        <table className="w-full text-sm">
          <thead className="text-left text-zinc-500">
            <tr>
              <th className="pb-2 font-normal">Name</th>
              <th className="pb-2 text-right font-normal">Requests</th>
              <th className="pb-2 text-right font-normal">Tokens in / out</th>
              <th className="pb-2 text-right font-normal">Cost</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {rows.map((r) => (
              <tr key={r.label} className="border-t border-zinc-100 dark:border-zinc-900">
                <td className="py-1.5 pr-2 break-all">{r.label}</td>
                <td className="py-1.5 text-right">{num(r.requests)}</td>
                <td className="py-1.5 text-right">
                  {num(r.input_tokens)} / {num(r.output_tokens)}
                </td>
                <td className="py-1.5 text-right">
                  {usd(r.cost_usd)}
                  {r.unpriced_requests > 0 && (
                    <span className="ml-1 text-amber-600" title="Some requests used a model with no known price">
                      *
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export default function ObservePage() {
  const [data, setData] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [forecast, setForecast] = useState<Forecast | null>(null);

  useEffect(() => {
    let stop = false;
    async function load() {
      try {
        const res = await fetch("/api/costs?tenant=dev", { cache: "no-store" });
        const body = await res.json();
        if (stop) return;
        if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
        setData(body);
        setError(null);
        const f = await fetch("/api/costs/forecast?tenant=dev", { cache: "no-store" }).then((r) => r.json());
        if (!stop && f.total) setForecast(f.total);
      } catch (e) {
        if (!stop) setError(e instanceof Error ? e.message : "could not load costs");
      }
    }
    load();
    const id = setInterval(load, REFRESH_MS);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, []);

  return (
    <main className="mx-auto w-full max-w-6xl px-6 py-8">
      <header className="mb-6 flex items-baseline justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Observe</h1>
          <p className="text-sm text-zinc-500">AI spend, live. Refreshes every {REFRESH_MS / 1000} s.</p>
        </div>
        <div className="text-right text-xs text-zinc-500">
          {error ? (
            <span className="text-red-600">Not updating: {error}</span>
          ) : data ? (
            <>Updated {time(data.generated_ms)}</>
          ) : (
            "Loading..."
          )}
        </div>
      </header>

      {data && (
        <>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
            <Stat label="Spend today" value={usd(data.today.cost_usd)} />
            <Stat label="Requests today" value={num(data.today.requests)} />
            <Stat
              label="Spend last hour"
              value={usd(data.last_hour.cost_usd)}
              sub={`${num(data.last_hour.requests)} requests`}
            />
            <Stat
              label="Tokens today"
              value={num(data.today.input_tokens + data.today.output_tokens)}
              sub={`${num(data.today.input_tokens)} in / ${num(data.today.output_tokens)} out`}
            />
            <Stat
              label="Month-end forecast"
              value={forecast ? usd(forecast.month_end_usd) : "…"}
              sub={
                forecast
                  ? `estimate: ${usd(forecast.month_spent_usd)} so far + ${usd(forecast.daily_rate_usd)}/day × ${forecast.days_left.toFixed(1)} days`
                  : undefined
              }
            />
          </div>

          <section className="mt-6 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
            <h2 className="mb-2 font-medium">Cost per minute, last hour</h2>
            <MinuteChart points={data.per_minute} />
          </section>

          <SpikePanel />
          <WhyPanel />

          <div className="mt-6 grid gap-4 md:grid-cols-2">
            <Breakdown title="By model (today)" rows={data.by_model} />
            <Breakdown title="By app and version (today)" rows={data.by_version} />
          </div>

          <section className="mt-6 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
            <h2 className="mb-3 font-medium">Latest requests</h2>
            {data.recent.length === 0 ? (
              <p className="text-sm text-zinc-500">
                No requests yet. Point an AI app at the proxy (http://127.0.0.1:8080/v1).
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-zinc-500">
                    <tr>
                      <th className="pb-2 font-normal">Time</th>
                      <th className="pb-2 font-normal">App / version</th>
                      <th className="pb-2 font-normal">User</th>
                      <th className="pb-2 font-normal">Model</th>
                      <th className="pb-2 text-right font-normal">Tokens in / out</th>
                      <th className="pb-2 text-right font-normal">Latency</th>
                      <th className="pb-2 text-right font-normal">Cost</th>
                    </tr>
                  </thead>
                  <tbody className="tabular-nums">
                    {data.recent.map((r) => (
                      <tr key={`${r.ts_ms}-${r.app}-${r.input_tokens}-${r.output_tokens}`} className="border-t border-zinc-100 dark:border-zinc-900">
                        <td className="py-1.5 pr-2">{time(r.ts_ms)}</td>
                        <td className="py-1.5 pr-2">
                          {r.app} <span className="text-zinc-500">{r.version}</span>
                        </td>
                        <td className="py-1.5 pr-2">{r.end_user ?? "—"}</td>
                        <td className="py-1.5 pr-2 break-all">{r.model}</td>
                        <td className="py-1.5 text-right">
                          {num(r.input_tokens)} / {num(r.output_tokens)}
                        </td>
                        <td className="py-1.5 text-right">{(r.latency_ms / 1000).toFixed(2)} s</td>
                        <td className="py-1.5 text-right">
                          {r.status >= 400 ? (
                            <span className="text-red-600">error {r.status}</span>
                          ) : !r.costed ? (
                            <span className="text-zinc-500">pricing…</span>
                          ) : !r.priced || r.cost_usd === null ? (
                            <span className="text-amber-600" title="No price known for this model">no price</span>
                          ) : (
                            usd(r.cost_usd)
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </main>
  );
}

"use client";

import { useEffect, useState } from "react";
import SpikePanel from "@/components/SpikePanel";
import WhyPanel from "@/components/WhyPanel";
import { Page, Section, Stat } from "@/components/ui";
import { usd } from "@/lib/types";

type Totals = {
  cost_usd: number;
  requests: number;
  input_tokens: number;
  output_tokens: number;
  unpriced_requests: number;
  unmeasured_requests: number;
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
  usage_missing: boolean;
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

const num = (v: number) => v.toLocaleString("en-IN");
const time = (ms: number) =>
  new Date(ms).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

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
            className="fill-mint-strong"
          >
            <title>{`${time(p.minute_ms)}: ${usd(p.cost_usd)}, ${p.requests} requests`}</title>
          </rect>
        );
      })}
      <line x1={0} y1={h - 0.5} x2={w} y2={h - 0.5} className="stroke-line" />
    </svg>
  );
}

function Breakdown({ title, rows }: { title: string; rows: Labelled[] }) {
  return (
    <section className="card">
      <h3 className="mb-3 text-lg tracking-tight">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-sm text-muted">No requests yet today.</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th className="!text-right">Requests</th>
              <th className="!text-right">Tokens in / out</th>
              <th className="!text-right">Cost</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label}>
                <td className="break-all">{r.label}</td>
                <td className="!text-right">{num(r.requests)}</td>
                <td className="!text-right">
                  {num(r.input_tokens)} / {num(r.output_tokens)}
                </td>
                <td className="!text-right">
                  {usd(r.cost_usd)}
                  {r.unpriced_requests + r.unmeasured_requests > 0 && (
                    <span
                      className="ml-1 text-amber-ink"
                      title={`Not included: ${r.unpriced_requests} calls on a model with no known price, ${r.unmeasured_requests} the provider gave no token counts for`}
                    >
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
        const res = await fetch("/api/costs", { cache: "no-store" });
        const body = await res.json();
        if (stop) return;
        if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
        setData(body);
        setError(null);
        const f = await fetch("/api/costs/forecast", { cache: "no-store" }).then((r) => r.json());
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
    <Page
      title="See what your AI costs, as it happens"
      intro={
        error ? (
          <span className="text-red-ink">Not updating: {error}</span>
        ) : data ? (
          <>Updated {time(data.generated_ms)}, every {REFRESH_MS / 1000} seconds.</>
        ) : (
          "Loading…"
        )
      }
    >
      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Stat
              label="Spend today"
              value={usd(data.today.cost_usd)}
              sub={data.today.unmeasured_requests > 0 ? `plus ${num(data.today.unmeasured_requests)} calls that could not be measured` : undefined}
            />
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

          <Section label="Cost per minute, last hour">
            <div className="card">
              <MinuteChart points={data.per_minute} />
            </div>
          </Section>

          <SpikePanel />
          <WhyPanel />

          <Section label="Where today's money went">
            <div className="grid gap-3 lg:grid-cols-2">
              <Breakdown title="By app and version" rows={data.by_version} />
              <Breakdown title="By model" rows={data.by_model} />
            </div>
          </Section>

          <Section label="Latest requests">
            <div className="card">
            {data.recent.length === 0 ? (
              <p className="text-sm text-muted">
                No requests yet. Connect an app on the Connect page to see its costs here.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>App / version</th>
                      <th>User</th>
                      <th>Model</th>
                      <th className="!text-right">Tokens in / out</th>
                      <th className="!text-right">Latency</th>
                      <th className="!text-right">Cost</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recent.map((r) => (
                      <tr key={`${r.ts_ms}-${r.app}-${r.input_tokens}-${r.output_tokens}`}>
                        <td>{time(r.ts_ms)}</td>
                        <td>
                          {r.app} <span className="text-muted">{r.version}</span>
                        </td>
                        <td>{r.end_user ?? "—"}</td>
                        <td className="break-all">{r.model}</td>
                        <td className="!text-right">
                          {num(r.input_tokens)} / {num(r.output_tokens)}
                        </td>
                        <td className="!text-right">{(r.latency_ms / 1000).toFixed(2)} s</td>
                        <td className="!text-right">
                          {r.usage_missing ? (
                            <span className="text-amber-ink" title="The provider never said how many tokens this call used, so its cost is unknown">
                              not measured
                            </span>
                          ) : r.status >= 400 && !r.cost_usd ? (
                            <span className="text-red-ink">error {r.status}</span>
                          ) : !r.costed ? (
                            <span className="text-muted">pricing…</span>
                          ) : !r.priced || r.cost_usd === null ? (
                            <span className="text-amber-ink" title="No price known for this model">no price</span>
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
            </div>
          </Section>
        </>
      )}
    </Page>
  );
}

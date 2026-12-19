"use client";

import { SLOW_MS, every, read } from "@/lib/live";
import { useEffect, useState } from "react";
import SpikePanel from "@/components/SpikePanel";
import WhyPanel, { EXPLAIN_EVENT } from "@/components/WhyPanel";
import AppsStrip from "@/components/AppsStrip";
import Checklist from "@/components/Checklist";
import Conversations from "@/components/Conversations";
import Details from "@/components/Details";
import { clock, count, modelName, money, spikeText } from "@/lib/format";
import Link from "next/link";
import { ChevronDown, Download } from "lucide-react";
import { downloadCsv } from "@/lib/csv";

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
  finish_reason?: string | null;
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

const usd = money;
const num = count;
const time = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

type SpikeMark = { app: string; startMs: number; ratio: number | null };

function Stat({ label, value, sub, onClick, open }: { label: string; value: string; sub?: string; onClick?: () => void; open?: boolean }) {
  if (onClick) {
    return (
      <button
        onClick={onClick}
        aria-expanded={open}
        className="stat text-left hover:bg-surface-muted"
      >
        <div className="flex items-center justify-between text-sm text-muted">
          {label}
          <ChevronDown aria-hidden className={`size-4 transition-transform ${open ? "rotate-180" : ""}`} />
        </div>
        <div className="figure mt-2 truncate">{value}</div>
        {sub && <div className="mt-1 text-xs leading-relaxed text-muted">{sub}</div>}
      </button>
    );
  }
  return (
    <div className="stat">
      <div className="text-sm text-muted">{label}</div>
      <div className="figure mt-2 truncate">{value}</div>
      {sub && <div className="mt-1 text-xs leading-relaxed text-muted">{sub}</div>}
    </div>
  );
}

function MinuteChart({ points, spike }: { points: Point[]; spike: SpikeMark | null }) {
  const max = Math.max(...points.map((p) => p.cost_usd), 0);
  const w = 600;
  const h = 180;
  const bar = w / Math.max(points.length, 1);
  return (
    <div className="relative">
    <div className="pointer-events-none absolute top-0 left-0 flex h-48 w-11 flex-col justify-between text-right text-xs text-muted tabular-nums">
      <span>{usd(max)}</span>
      <span>{usd(max / 2)}</span>
      <span>$0</span>
    </div>
    <svg
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      className="ml-12 h-48 w-[calc(100%-3rem)]"
      role="img"
      aria-label={`Cost per minute, last hour. Highest ${usd(max)} per minute.${spike ? ` Spike in ${spike.app} from ${clock(spike.startMs)}.` : ""}`}
    >
      {[0, 0.5].map((f) => (
        <line key={f} x1={0} x2={w} y1={f * (h - 4) + 4} y2={f * (h - 4) + 4} className="stroke-border" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
      ))}
      {spike &&
        (() => {
          const i = points.findIndex((p) => p.minute_ms >= spike.startMs);
          if (i < 0) return null;
          return <rect x={i * bar} y={0} width={w - i * bar} height={h} className="fill-critical-subtle" />;
        })()}
      {points.map((p, i) => {
        const bh = max > 0 ? (p.cost_usd / max) * (h - 4) : 0;
        return (
          <rect
            key={p.minute_ms}
            x={i * bar + 1}
            y={h - bh}
            width={Math.max(bar - 2, 1)}
            height={bh}
            rx={2}
            className="fill-chart-1 transition-opacity hover:opacity-70"
          >
            <title>{`${time(p.minute_ms)}: ${usd(p.cost_usd)}, ${p.requests} requests`}</title>
          </rect>
        );
      })}
      <line x1={0} y1={h - 0.5} x2={w} y2={h - 0.5} className="stroke-border" vectorEffect="non-scaling-stroke" />
    </svg>
    <div className="mt-1 ml-12 flex justify-between text-xs text-muted tabular-nums">
      {points.length > 0 &&
        [0, 15, 30, 45].map((m) => <span key={m}>{clock(points[Math.min(m, points.length - 1)].minute_ms)}</span>)}
      <span>now</span>
    </div>
    {spike && (
      <p className="mt-2 ml-12 flex items-center gap-2 text-sm">
        <span aria-hidden className="inline-block size-3 rounded-sm bg-critical-subtle ring-1 ring-critical/40" />
        <span>
          Since {clock(spike.startMs)}, <b>{spike.app}</b> {spikeText(spike.ratio)}.
        </span>
      </p>
    )}
    </div>
  );
}

function Breakdown({ what, rows }: { what: string; rows: Labelled[] }) {
  return (
    <>
      {rows.length === 0 ? (
        <p className="text-sm text-muted">No requests yet today.</p>
      ) : (
        <div className="relative overflow-x-auto">
        <table className="w-full min-w-[340px] text-sm">
          <thead className="text-left text-muted">
            <tr>
              <th className="pb-2 font-normal">{what}</th>
              <th className="pb-2 text-right font-normal">Requests</th>
              <th className="pb-2 text-right font-normal">Tokens in / out</th>
              <th className="pb-2 text-right font-normal">Cost</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {rows.map((r) => (
              <tr key={r.label} className="border-t border-border">
                <td className="py-2 pr-2 break-all" title={r.label}>
                  {modelName(r.label)}
                </td>
                <td className="py-1.5 text-right">{num(r.requests)}</td>
                <td className="py-1.5 text-right">
                  {num(r.input_tokens)} / {num(r.output_tokens)}
                </td>
                <td className="py-1.5 text-right">
                  {usd(r.cost_usd)}
                  {r.unpriced_requests + r.unmeasured_requests > 0 && (
                    <span
                      className="ml-1 text-warning"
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
        {rows.some((r) => r.unpriced_requests + r.unmeasured_requests > 0) && (
          <p className="mt-3 text-xs text-muted">
            * Some calls are not in this figure: {num(rows.reduce((n, r) => n + r.unpriced_requests, 0))} on a model with no known price,{" "}
            {num(rows.reduce((n, r) => n + r.unmeasured_requests, 0))} without token counts from the provider.
          </p>
        )}
        </div>
      )}
    </>
  );
}

export default function ObservePage() {
  const [data, setData] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [forecast, setForecast] = useState<Forecast | null>(null);
  const [spike, setSpike] = useState<SpikeMark | null>(null);
  const [appForecasts, setAppForecasts] = useState<Record<string, Forecast>>({});
  const [showForecast, setShowForecast] = useState(false);

  useEffect(() => {
    let stop = false;
    async function load() {
      try {
        const res = await read("/api/costs");
        const body = await res.json();
        if (stop) return;
        if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
        setData(body);
        setError(null);
      } catch (e) {
        if (!stop) setError(e instanceof Error ? e.message : "could not load costs");
      }
    }
    async function loadSlow() {
      const [f, an] = await Promise.all(
        ["/api/costs/forecast", "/api/ai/anomaly"].map((url) => read(url, SLOW_MS).then((r) => r.json()).catch(() => null)),
      );
      if (stop) return;
      if (f?.total) setForecast(f.total);
      if (f?.apps) setAppForecasts(f.apps);
      type Det = { checked_ms: number; assessment: { status: string; run_length: number; ratio: number | null } };
      const hit = Object.entries((an?.apps ?? {}) as Record<string, Det>).find(([, d]) => d.assessment.status === "spike");
      setSpike(hit ? { app: hit[0], startMs: hit[1].checked_ms - hit[1].assessment.run_length * 60_000, ratio: hit[1].assessment.ratio } : null);
    }
    const ends = [every(REFRESH_MS, load), every(SLOW_MS, loadSlow)];
    return () => {
      stop = true;
      ends.forEach((end) => end());
    };
  }, []);

  const latest = data?.recent.slice(0, 5) ?? [];

  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Overview</h1>
        </div>
        <div className="flex items-center gap-2 text-xs text-muted" aria-live="polite">
          {error ? (
            <span className="text-critical">Not updating: {error}</span>
          ) : data ? (
            <>
              <span aria-hidden className="relative flex size-2">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-success-solid opacity-60" />
                <span className="relative inline-flex size-2 rounded-full bg-success-solid" />
              </span>
              Live · updated {time(data.generated_ms)}
            </>
          ) : (
            "Loading…"
          )}
        </div>
      </header>

      {!data && !error && (
        <div className="grid gap-4 sm:grid-cols-3" aria-hidden>
          {Array.from({ length: 3 }, (_, i) => (
            <div key={i} className="h-28 animate-pulse rounded-xl bg-surface-muted" />
          ))}
        </div>
      )}

      {data && (
        <>
          <div className="mb-6 empty:hidden">
            <Checklist hasCalls={data.recent.length > 0} />
          </div>
          <AppsStrip />

          <div className="mt-10 grid gap-x-6 gap-y-8 sm:grid-cols-3">
            <Stat
              label="Spent today"
              value={usd(data.today.cost_usd)}
              sub={`${num(data.today.requests)} AI calls${data.today.unmeasured_requests > 0 ? `, ${num(data.today.unmeasured_requests)} of them could not be measured` : ""}`}
            />
            <Stat
              label="Spent this month"
              value={forecast ? usd(forecast.month_spent_usd) : "…"}
              sub={forecast ? `About ${usd(forecast.daily_rate_usd)} a day lately` : undefined}
            />
            <Stat
              onClick={() => setShowForecast((v) => !v)}
              open={showForecast}
              label="Likely by month end"
              value={forecast ? usd(forecast.month_end_usd) : "…"}
              sub={forecast ? `If it goes on like this for ${forecast.days_left.toFixed(0)} more days` : undefined}
            />
          </div>

          {showForecast && forecast && (
            <section aria-label="Forecast breakdown" className="mt-4 panel p-5 text-sm">
              <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
                <h2 className="font-medium">Month-end forecast, by app</h2>
                <button
                  onClick={() =>
                    downloadCsv(
                      "forecast.csv",
                      ["app", "spent_so_far_usd", "per_day_usd", "days_left", "month_end_usd", "lookback_hours", "method", "exported_at_utc"],
                      (() => {
                        const at = new Date().toISOString();
                        const tail = [Math.round(forecast.lookback_hours), forecast.method, at];
                        return [
                          ...Object.entries(appForecasts).map(([a, f]) => [a, f.month_spent_usd.toFixed(2), f.daily_rate_usd.toFixed(2), f.days_left.toFixed(1), f.month_end_usd.toFixed(2), ...tail]),
                          ["All apps", forecast.month_spent_usd.toFixed(2), forecast.daily_rate_usd.toFixed(2), forecast.days_left.toFixed(1), forecast.month_end_usd.toFixed(2), ...tail],
                        ];
                      })(),
                    )
                  }
                  className="inline-flex min-h-10 items-center gap-2 rounded-full border border-border-input px-4 font-medium hover:bg-surface-muted"
                >
                  <Download aria-hidden className="size-4" /> Download CSV
                </button>
              </div>
              <p>
                <b>How it is worked out:</b> spent this month, plus the average spend per day over the last{" "}
                {Math.round(forecast.lookback_hours)} hours, times the {forecast.days_left.toFixed(0)} days left. It assumes that rate holds.
              </p>
              {Object.keys(appForecasts).length > 0 && (
                <div className="relative mt-3 overflow-x-auto">
                  <table className="w-full min-w-[480px] tabular-nums">
                    <thead className="text-left text-muted">
                      <tr>
                        <th className="pb-2 font-normal">App</th>
                        <th className="pb-2 text-right font-normal">Spent so far</th>
                        <th className="pb-2 text-right font-normal">Per day</th>
                        <th className="pb-2 text-right font-normal">Month-end</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.entries(appForecasts)
                        .sort((a, b) => b[1].month_end_usd - a[1].month_end_usd)
                        .map(([app, f]) => (
                          <tr key={app} className="border-t border-border">
                            <td className="py-2">
                              <Link href={`/apps/${encodeURIComponent(app)}`} className="text-primary hover:underline">
                                {app}
                              </Link>
                            </td>
                            <td className="py-2 text-right">{usd(f.month_spent_usd)}</td>
                            <td className="py-2 text-right">{usd(f.daily_rate_usd)}</td>
                            <td className="py-2 text-right">{usd(f.month_end_usd)}</td>
                          </tr>
                        ))}
                      <tr className="border-t border-border font-medium">
                        <td className="py-2">All apps</td>
                        <td className="py-2 text-right">{usd(forecast.month_spent_usd)}</td>
                        <td className="py-2 text-right">{usd(forecast.daily_rate_usd)}</td>
                        <td className="py-2 text-right">{usd(forecast.month_end_usd)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          <section className="mt-10 panel p-5">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-baseline gap-x-3">
                <h2 className="font-medium">Last hour</h2>
                <p className="text-sm text-muted tabular-nums">{usd(data.last_hour.cost_usd)} spent, minute by minute</p>
              </div>
              <button
                onClick={() => window.dispatchEvent(new CustomEvent(EXPLAIN_EVENT, { detail: { app: spike?.app } }))}
                className="inline-flex min-h-10 items-center rounded-full border border-border-input px-4 text-sm font-medium hover:bg-surface-muted"
              >
                {spike ? "Why did it go up?" : "Why did cost change?"}
              </button>
            </div>
            <MinuteChart points={data.per_minute} spike={spike} />
            <WhyPanel apps={Object.keys(appForecasts)} />
          </section>

          <Details
            intro="by model, version and conversation"
            tabs={[
              {
                name: "Models",
                show: () => (
                  <>
                    <Breakdown what="Model, today" rows={data.by_model} />
                    <p className="mt-4 text-sm text-muted tabular-nums">
                      All models today: {num(data.today.input_tokens)} tokens in, {num(data.today.output_tokens)} out.
                    </p>
                  </>
                ),
              },
              { name: "Versions", show: () => <Breakdown what="App and version, today" rows={data.by_version} /> },
              { name: "Conversations", show: () => <Conversations /> },
              { name: "Usual spending", show: () => <SpikePanel /> },
            ]}
          />

          <section className="mt-6 panel p-5">
            <div className="mb-3 flex items-baseline justify-between">
              <h2 className="font-medium">Latest AI calls</h2>
              <Link href="/requests" className="text-sm text-primary hover:underline">
                See all
              </Link>
            </div>
            {data.recent.length === 0 ? (
              <p className="text-sm text-muted">
                No AI calls yet today. Connect an app on the Connect page and its calls show up here within seconds.
              </p>
            ) : (
              <div className="relative overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-muted">
                    <tr>
                      <th className="pb-2 font-normal">Time</th>
                      <th className="pb-2 font-normal">App</th>
                      <th className="pb-2 font-normal">Model</th>
                      <th className="pb-2 text-right font-normal">Cost</th>
                    </tr>
                  </thead>
                  <tbody className="tabular-nums">
                    {latest.map((r) => (
                      <tr key={`${r.ts_ms}-${r.app}-${r.input_tokens}-${r.output_tokens}`} className="border-t border-border">
                        <td className="py-2 pr-2">{time(r.ts_ms)}</td>
                        <td className="py-2 pr-2">
                          <Link href={`/apps/${encodeURIComponent(r.app)}`} className="text-primary hover:underline">
                            {r.app}
                          </Link>{" "}
                          <span className="text-muted">{r.version}</span>
                        </td>
                        <td className="py-2 pr-2 break-all" title={r.model}>
                          {modelName(r.model)}
                        </td>
                        <td className="py-2 text-right">
                          {r.usage_missing ? (
                            <span className="text-warning" title="The provider never said how many tokens this call used, so its cost is unknown">
                              not measured
                            </span>
                          ) : r.status >= 400 && !r.cost_usd ? (
                            r.status === 429 && r.finish_reason === "aq_budget_reached" ? (
                              <span className="text-hold" title="Refused by a budget rule (HTTP 429)">Refused: budget</span>
                            ) : (
                              <span className="text-critical">Error {r.status}</span>
                            )
                          ) : !r.costed ? (
                            <span className="text-muted">pricing…</span>
                          ) : !r.priced || r.cost_usd === null ? (
                            <span className="text-warning" title="No price known for this model">no price</span>
                          ) : (
                            usd(r.cost_usd)
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {latest.some((r) => r.usage_missing || (r.costed && !r.priced)) && (
                  <p className="mt-3 text-xs text-muted">
                    Not measured: the provider never said how many tokens the call used. No price: we have no price for that model.
                  </p>
                )}
              </div>
            )}
          </section>
        </>
      )}
    </main>
  );
}

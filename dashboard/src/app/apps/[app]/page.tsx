"use client";

// One app in one place: budget and decision, the release that moved the cost,
// models, forecast and the latest calls.

import Link from "next/link";
import { useParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { ArrowLeft, ChevronRight, Repeat } from "lucide-react";
import StatusBadge from "@/components/StatusBadge";
import { OPEN_HOLD_EVENT } from "@/components/HoldDialog";
import { openSwitch } from "@/components/SwitchModelDialog";
import { type AppView, NUSD, postJSON } from "@/lib/types";
import { count, modelName, money } from "@/lib/format";
import { groupBy, rowStatus, useRequests } from "@/lib/requests";

type Forecast = { month_spent_usd: number; daily_rate_usd: number; days_left: number; month_end_usd: number };
type Pattern = { assessment: { status: string; ratio: number; expected_low_usd_per_min: number; expected_high_usd_per_min: number; recent_usd_per_min?: number } };

const card = "min-w-0 rounded-xl border border-border bg-surface p-5";
const barColor: Record<AppView["mode"], string> = {
  normal: "bg-success-solid",
  warning: "bg-warning-solid",
  holding: "bg-hold-solid",
  stopped: "bg-critical-solid",
};

function AppDetail() {
  const { app: raw } = useParams<{ app: string }>();
  const app = decodeURIComponent(raw);
  const [view, setView] = useState<AppView | null | undefined>(undefined);
  const [forecast, setForecast] = useState<Forecast | null>(null);
  const [pattern, setPattern] = useState<Pattern | null>(null);
  const { rows } = useRequests("24h", 15_000);
  const [busy, setBusy] = useState(false);
  const [actError, setActError] = useState<string | null>(null);

  async function act(body: object) {
    setBusy(true);
    setActError(null);
    try {
      await postJSON("/api/control/manage", { tenant: "dev", app, ...body });
    } catch (e) {
      setActError(e instanceof Error ? e.message : "failed");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    let stop = false;
    async function load() {
      const [s, f, a] = await Promise.all([
        fetch("/api/limits/state?tenant=dev", { cache: "no-store" }).then((r) => r.json()).catch(() => ({})),
        fetch("/api/costs/forecast?tenant=dev", { cache: "no-store" }).then((r) => r.json()).catch(() => ({})),
        fetch("/api/ai/anomaly?tenant=dev", { cache: "no-store" }).then((r) => r.json()).catch(() => ({})),
      ]);
      if (stop) return;
      setView(((s.apps ?? []) as AppView[]).find((x) => x.app === app) ?? null);
      setForecast(f.apps?.[app] ?? null);
      setPattern(a.apps?.[app] ?? null);
    }
    load();
    const id = setInterval(load, 3000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [app]);

  const mine = useMemo(() => (rows ?? []).filter((r) => r.app === app), [rows, app]);
  const versions = useMemo(() => {
    // Oldest release first, so each row can be compared with the one before.
    const firstSeen = new Map<string, number>();
    for (const r of mine) firstSeen.set(r.version, Math.min(firstSeen.get(r.version) ?? Infinity, r.ts_ms));
    const g = groupBy(mine, (r) => r.version).sort((a, b) => (firstSeen.get(a.label) ?? 0) - (firstSeen.get(b.label) ?? 0));
    return g.map((v, i) => {
      const per = v.requests ? v.cost / v.requests : 0;
      const prev = i > 0 && g[i - 1].requests ? g[i - 1].cost / g[i - 1].requests : null;
      return { ...v, per, change: prev ? (per - prev) / prev : null, tokensPer: v.requests ? v.input / v.requests : 0 };
    });
  }, [mine]);
  const models = useMemo(() => groupBy(mine, (r) => r.model), [mine]);
  const jump = versions.filter((v) => v.change !== null && v.change > 0.25).at(-1);
  const prevOf = (label: string) => versions[versions.findIndex((v) => v.label === label) - 1];

  if (view === undefined) {
    return (
      <main className="mx-auto w-full max-w-7xl space-y-4 px-4 py-6 sm:px-6" aria-busy="true">
        <div className="h-10 w-64 animate-pulse rounded-md bg-surface-muted" />
        <div className="h-40 animate-pulse rounded-xl bg-surface-muted" />
      </main>
    );
  }

  const pct = view ? view.spend_bp / 100 : 0;
  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6">
      <Link href="/" className="mb-3 inline-flex min-h-10 items-center gap-1 text-sm text-muted hover:text-foreground">
        <ArrowLeft aria-hidden className="size-4" /> Overview
      </Link>
      <header className="mb-6 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold tracking-tight break-all">{app}</h1>
        {view && <StatusBadge status={view.mode} />}
        <Link href={`/requests?app=${encodeURIComponent(app)}&window=24h`} className="ml-auto inline-flex min-h-10 items-center gap-1 text-sm text-primary hover:underline">
          All requests <ChevronRight aria-hidden className="size-4" />
        </Link>
      </header>

      {!view && <p className="mb-6 text-sm text-muted">No budget data for this app yet. It appears after its first call through the proxy.</p>}

      {jump && (
        <p className="mb-6 rounded-xl border border-warning/30 bg-warning-subtle p-4 text-base">
          Release <b>{jump.label}</b> costs <b>{money(jump.per)}</b> per call, up {(jump.change! * 100).toFixed(0)}% from {prevOf(jump.label)?.label}. It sends about{" "}
          {count(Math.round(jump.tokensPer))} input tokens per call, against {count(Math.round(prevOf(jump.label)?.tokensPer ?? 0))} before.{" "}
          <Link href={`/requests?app=${encodeURIComponent(app)}&version=${encodeURIComponent(jump.label)}&window=24h`} className="font-medium text-primary underline">
            See its calls
          </Link>
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        {view && (
          <section aria-labelledby="budget-h" className={`${card} flex flex-col gap-3 lg:col-span-2`}>
            <h2 id="budget-h" className="font-medium">
              Budget
            </h2>
            {view.budget ? (
              <>
                <div className="flex justify-between text-sm tabular-nums">
                  <span>
                    {money(view.spend_nusd / NUSD)} of {money(view.limit_nusd / NUSD)} {view.budget.period === "day" ? "today" : "this month"}
                  </span>
                  <span>{pct.toFixed(0)}%</span>
                </div>
                <div className="h-2 rounded-full bg-surface-muted">
                  <div className={`h-2 rounded-full ${barColor[view.mode]}`} style={{ width: `${Math.min(pct, 100)}%` }} />
                </div>
              </>
            ) : (
              <p className="text-sm text-muted">No budget: this app can spend without limit.</p>
            )}
            <div className="flex flex-wrap gap-2">
              {view.mode === "stopped" && (
                <button
                  disabled={busy}
                  onClick={() =>
                    act(
                      view.stopped_by_owner && view.spend_bp < 10000
                        ? { action: "resume" }
                        : { action: "raise_limit", add_usd: (view.limit_nusd / NUSD) * 0.5 },
                    )
                  }
                  className="min-h-10 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
                >
                  {view.stopped_by_owner && view.spend_bp < 10000 ? "Resume AI calls" : `Raise limit to ${money((view.limit_nusd / NUSD) * 1.5)} and resume`}
                </button>
              )}
              {view.mode === "holding" && (
                <button
                  onClick={() => window.dispatchEvent(new CustomEvent(OPEN_HOLD_EVENT, { detail: view.decision_id }))}
                  className="min-h-10 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
                >
                  Decide
                </button>
              )}
              {view.suggestion && view.mode !== "holding" && (
                <button
                  onClick={() => openSwitch({ app, suggestion: view.suggestion! })}
                  className="inline-flex min-h-10 items-center gap-2 rounded-md border border-border-input px-4 text-sm font-medium hover:bg-surface-muted"
                >
                  <Repeat aria-hidden className="size-4" /> Cheaper model: {modelName(view.suggestion.to)}
                </button>
              )}
              <Link href="/control" className="inline-flex min-h-10 items-center px-2 text-sm text-primary hover:underline">
                Edit budget on Control
              </Link>
            </div>
            {view.mode === "stopped" && (
              <p className="text-sm text-muted">
                {view.stopped_by_owner ? "Stopped by you." : "Stopped because the budget ran out and nobody chose to continue."} New calls get a budget error
                (HTTP 429) until it resumes.
              </p>
            )}
            {actError && (
              <p role="alert" className="text-sm text-critical">
                {actError}
              </p>
            )}
          </section>
        )}

        <section aria-labelledby="fc-h" className={card}>
          <h2 id="fc-h" className="font-medium">
            This month
          </h2>
          {forecast ? (
            <>
              <dl className="mt-2 grid grid-cols-2 gap-3">
                <div>
                  <dt className="text-sm text-muted">Spent so far</dt>
                  <dd className="text-2xl font-semibold tracking-tight tabular-nums">{money(forecast.month_spent_usd)}</dd>
                </div>
                <div>
                  <dt className="text-sm text-muted">Month-end forecast</dt>
                  <dd className="text-2xl font-semibold tracking-tight tabular-nums">{money(forecast.month_end_usd)}</dd>
                </div>
              </dl>
              <p className="mt-2 text-sm text-muted">
                Forecast = spent so far + {money(forecast.daily_rate_usd)} a day for the {forecast.days_left.toFixed(0)} days left, if the recent rate holds.
              </p>
            </>
          ) : (
            <p className="mt-2 text-sm text-muted">No forecast yet.</p>
          )}
          {pattern && (
            <p className="mt-3 flex flex-wrap items-center gap-2 text-sm">
              <StatusBadge
                status={pattern.assessment.status === "spike" ? "spike" : "normal"}
                label={pattern.assessment.status === "spike" ? `Spike · ${pattern.assessment.ratio.toFixed(1)}× usual` : "Usual spend rate"}
              />
            </p>
          )}
        </section>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <section aria-labelledby="ver-h" className={card}>
          <h2 id="ver-h" className="mb-3 font-medium">
            By release, last 24 hours
          </h2>
          {rows === null ? (
            <div className="h-24 animate-pulse rounded-md bg-surface-muted" />
          ) : versions.length === 0 ? (
            <p className="text-sm text-muted">No calls in the last 24 hours.</p>
          ) : (
            <div className="relative overflow-x-auto">
              <table className="w-full min-w-[460px] text-sm tabular-nums">
                <thead className="text-left text-muted">
                  <tr>
                    <th className="pb-2 font-normal">Release</th>
                    <th className="pb-2 text-right font-normal">Calls</th>
                    <th className="pb-2 text-right font-normal">Input tokens / call</th>
                    <th className="pb-2 text-right font-normal">Cost / call</th>
                    <th className="pb-2 text-right font-normal">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {versions.map((v) => (
                    <tr key={v.label} className="border-t border-border">
                      <td className="py-2">
                        <Link href={`/requests?app=${encodeURIComponent(app)}&version=${encodeURIComponent(v.label)}&window=24h`} className="text-primary hover:underline">
                          {v.label}
                        </Link>
                      </td>
                      <td className="py-2 text-right">{count(v.requests)}</td>
                      <td className="py-2 text-right">{count(Math.round(v.tokensPer))}</td>
                      <td className="py-2 text-right">
                        {money(v.per)}
                        {v.change !== null && Math.abs(v.change) >= 0.05 && (
                          <span className={`ml-1 text-xs ${v.change > 0 ? "text-warning" : "text-success"}`}>
                            {v.change > 0 ? "+" : ""}
                            {(v.change * 100).toFixed(0)}%
                          </span>
                        )}
                      </td>
                      <td className="py-2 text-right">{money(v.cost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section aria-labelledby="mod-h" className={card}>
          <h2 id="mod-h" className="mb-3 font-medium">
            By model, last 24 hours
          </h2>
          {models.length === 0 ? (
            <p className="text-sm text-muted">No calls in the last 24 hours.</p>
          ) : (
            <ul className="space-y-3 text-sm">
              {models.map((m) => {
                const share = models.reduce((t, x) => t + x.cost, 0);
                const p = share ? (m.cost / share) * 100 : 0;
                return (
                  <li key={m.label}>
                    <div className="flex justify-between gap-2 tabular-nums">
                      <span className="break-all">{modelName(m.label)}</span>
                      <span className="shrink-0">
                        {money(m.cost)} · {p.toFixed(0)}%
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 rounded-full bg-surface-muted">
                      <div className="h-1.5 rounded-full bg-chart-1" style={{ width: `${p}%` }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <section aria-labelledby="calls-h" className={`${card} mt-4`}>
        <div className="mb-3 flex items-baseline justify-between">
          <h2 id="calls-h" className="font-medium">
            Latest calls
          </h2>
          <Link href={`/requests?app=${encodeURIComponent(app)}`} className="text-sm text-primary hover:underline">
            All requests
          </Link>
        </div>
        {mine.length === 0 ? (
          <p className="text-sm text-muted">No calls yet.</p>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm tabular-nums">
              <tbody>
                {mine.slice(0, 8).map((r, i) => {
                  const st = rowStatus(r);
                  return (
                    <tr key={`${r.ts_ms}-${i}`} className="border-t border-border first:border-t-0">
                      <td className="py-2 pr-3 whitespace-nowrap">
                        {new Date(r.ts_ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                      </td>
                      <td className="py-2 pr-3">{r.version}</td>
                      <td className="py-2 pr-3 break-all">{modelName(r.model)}</td>
                      <td className="py-2 pr-3 text-right">{count(r.input_tokens)} in</td>
                      <td className="py-2 pr-3 text-right">{money(r.cost_usd)}</td>
                      <td className={`py-2 ${st.tone === "ok" ? "text-muted" : st.tone === "hold" ? "text-hold" : "text-critical"}`}>{st.label}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}

export default function AppPage() {
  return (
    <Suspense fallback={<div className="mx-auto mt-6 h-64 w-full max-w-7xl animate-pulse rounded-xl bg-surface-muted" />}>
      <AppDetail />
    </Suspense>
  );
}

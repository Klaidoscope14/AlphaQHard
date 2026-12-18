"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { FlaskConical } from "lucide-react";
import CostTests, { type Idea } from "@/components/CostTests";
import { useAdmin } from "@/components/Me";
import Savings from "@/components/Savings";
import { money as fmtMoney } from "@/lib/format";

type Rec = {
  id: string;
  app: string;
  model: string;
  kind: string;
  title: string;
  detail: string;
  monthly_saving_usd: number | null;
  to?: string; // model to try
  basis: string;
  assumption?: string;
};

type Card = {
  instance_type: string;
  gpus: number; // may be a fraction, e.g. 0.125 = 1/8 of a GPU
  gpu_memory: string;
  vcpus: number;
  memory: string;
  usd_per_hour: number;
  usd_per_month: number;
  quota_group: string;
  fits_quota: boolean;
};

type Gpus = {
  region: string;
  cards: Card[];
  quotas: { g_and_vt_vcpus: number; p_vcpus: number; known: boolean; error?: string };
  warning: string;
  api_month_end_usd: number;
  api_daily_rate_usd: number;
  hours_per_month: number;
  quota_request_url: string;
};

const money = fmtMoney;

export default function OptimisePage() {
  const [recs, setRecs] = useState<{ recommendations: Rec[]; requests_analysed: number } | null>(null);
  const [gpus, setGpus] = useState<Gpus | null>(null);
  const [gpuError, setGpuError] = useState<string | null>(null);
  const [needed, setNeeded] = useState(1);
  // One forecast for the whole product: the cost service's, same as Overview.
  const [forecast, setForecast] = useState<{ month_end_usd: number; daily_rate_usd: number } | null>(null);

  useEffect(() => {
    fetch("/api/optimise/recommendations", { cache: "no-store" })
      .then((r) => r.json())
      .then((b) => setRecs(b.recommendations ? b : { recommendations: [], requests_analysed: 0 }))
      .catch(() => setRecs({ recommendations: [], requests_analysed: 0 }));
    fetch("/api/costs/forecast", { cache: "no-store" })
      .then((r) => r.json())
      .then((b) => b.total && setForecast(b.total))
      .catch(() => {});
    fetch("/api/optimise/gpus", { cache: "no-store" })
      .then(async (r) => {
        const b = await r.json();
        if (!r.ok) throw new Error(b.error ?? `HTTP ${r.status}`);
        setGpus(b);
      })
      .catch((e) => setGpuError(e instanceof Error ? e.message : "could not load GPU prices"));
  }, []);

  const [idea, setIdea] = useState<Idea | null>(null);
  const admin = useAdmin();
  const cheapest = gpus?.cards[0];
  const monthEnd = forecast?.month_end_usd ?? gpus?.api_month_end_usd ?? 0;
  const dailyRate = forecast?.daily_rate_usd ?? gpus?.api_daily_rate_usd ?? 0;
  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">Optimise</h1>
        <p className="text-sm text-muted">Ways to spend less, worked out from your real requests. Every estimate shows how it was calculated.</p>
      </header>

      <div className="mb-8">
        <Savings />
      </div>

      <section>
        <h2 className="mb-3 font-medium">Savings ideas, last 24 hours</h2>
        {!recs ? (
          <div className="grid gap-3 md:grid-cols-2" aria-busy="true">
            {[0, 1].map((i) => (
              <div key={i} className="h-36 animate-pulse rounded-xl bg-surface-muted" />
            ))}
          </div>
        ) : recs.recommendations.length === 0 ? (
          <p className="text-sm text-muted">No savings ideas from {recs.requests_analysed} requests. Nothing obvious to change.</p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {recs.recommendations.map((r) => (
              <div key={r.id} className="rounded-xl border border-border bg-surface p-5 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-medium">{r.title}</h3>
                  {r.monthly_saving_usd !== null && (
                    <span className="shrink-0 rounded-full bg-success-subtle px-2 py-0.5 text-xs font-medium text-success">
                      ~{money(r.monthly_saving_usd)}/month
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-muted break-all">
                  {r.app} · {r.model}
                </p>
                <p className="mt-2">{r.detail}</p>
                <p className="mt-2 text-xs text-muted">How: {r.basis}</p>
                {r.assumption && <p className="mt-1 text-xs text-muted">Assumes: {r.assumption}</p>}
                <div className="mt-3 flex flex-wrap gap-2">
                  {admin && r.to && (
                    <a
                      href="#new-test"
                      onClick={() => setIdea({ app: r.app, from: r.model, to: r.to ?? "" })}
                      className="inline-flex min-h-10 items-center gap-2 rounded-md bg-primary px-3 font-medium text-primary-foreground hover:bg-primary-hover"
                    >
                      <FlaskConical aria-hidden className="size-4" /> Try it on a few calls
                    </a>
                  )}
                  {r.kind === "cheaper_model" && (
                    <Link href="/control" className="inline-flex min-h-10 items-center rounded-md border border-border-input px-3 font-medium hover:bg-surface-muted">
                      Review the switch on Control
                    </Link>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <CostTests idea={idea} />

      <details className="group mt-8 rounded-xl border border-border bg-surface p-5">
        <summary className="flex min-h-10 cursor-pointer items-center justify-between gap-2 font-medium">
          Self-host on a GPU instead of paying per request?
          <span className="text-sm font-normal text-muted group-open:hidden">Show</span>
        </summary>
        <div className="mt-3">
        {gpuError && <p className="text-sm text-critical">{gpuError}</p>}
        {!gpus && !gpuError && <p className="text-sm text-muted">Reading AWS GPU prices…</p>}
        {gpus && (
          <>
            <p className="mb-3 text-sm text-muted">
              AWS on-demand Linux prices in {gpus.region}, {gpus.hours_per_month} hours a month.{" "}
              {gpus.quotas.known ? (
                <>
                  Your account may run {gpus.quotas.g_and_vt_vcpus} vCPUs of G/VT GPUs and {gpus.quotas.p_vcpus} of P GPUs.{" "}
                  {gpus.quotas.g_and_vt_vcpus === 0 && gpus.quotas.p_vcpus === 0 && (
                    <a href={gpus.quota_request_url} target="_blank" rel="noreferrer" className="underline">
                      Request a higher GPU limit
                    </a>
                  )}
                </>
              ) : (
                <>GPU limits unknown{gpus.quotas.error ? `: ${gpus.quotas.error}` : ""}.</>
              )}
              {gpus.warning && <span className="text-warning"> {gpus.warning}</span>}
            </p>

            <div className="mb-4 rounded-xl border border-border bg-surface p-5 text-sm">
              <p>
                Month-end forecast: <b>{money(monthEnd)}</b> ({money(dailyRate)} a day at the recent rate; same figure as
                on Overview).
              </p>
              {cheapest && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-1">
                    GPUs your model would need:
                    <input
                      type="number"
                      min={1}
                      value={needed}
                      onChange={(e) => setNeeded(Math.max(1, Number(e.target.value)))}
                      className="h-10 w-20 rounded-md border border-border-input bg-transparent px-2"
                    />
                  </label>
                  <span>
                    → cheapest option {needed} × {cheapest.instance_type} ≈ <b>{money(needed * cheapest.usd_per_month)}</b>/month running
                    all the time.{" "}
                    {needed * cheapest.usd_per_month > monthEnd ? "Paying per request is cheaper." : "Self-hosting could be cheaper."}
                  </span>
                </div>
              )}
              <p className="mt-2 text-xs text-muted">
                We can&apos;t know how many GPUs your model needs; it depends on the model size and your traffic. Enter your own estimate.
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {gpus.cards.map((c) => (
                <div key={c.instance_type} className="rounded-xl border border-border bg-surface p-5 text-sm">
                  <div className="flex items-center justify-between">
                    <h3 className="font-medium">{c.instance_type}</h3>
                    <span
                      className={`rounded px-2 py-0.5 text-xs ${ c.fits_quota ?"bg-success-subtle text-success"
                          : "bg-surface-muted text-muted"
                      }`}
                    >
                      {c.fits_quota ? "Within your limit" : "Needs a higher limit"}
                    </span>
                  </div>
                  <p className="mt-1 text-muted">
                    {c.gpus >= 1 ? `${c.gpus} GPU` : `1/${Math.round(1 / c.gpus)} of a GPU`} · {c.gpu_memory} GPU memory · {c.vcpus} vCPU ·{" "}
                    {c.memory}
                  </p>
                  <p className="mt-2 tabular-nums">
                    <b>${c.usd_per_hour.toFixed(3)}</b>/hour · {money(c.usd_per_month)}/month
                  </p>
                </div>
              ))}
            </div>
          </>
        )}
        </div>
      </details>
    </main>
  );
}

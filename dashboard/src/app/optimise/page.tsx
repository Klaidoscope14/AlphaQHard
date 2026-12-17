"use client";

import { useEffect, useState } from "react";
import { usd } from "@/lib/types";

type Rec = {
  id: string;
  app: string;
  model: string;
  kind: string;
  title: string;
  detail: string;
  monthly_saving_usd: number | null;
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

function money(v: number): string {
  return v >= 1000 ? `$${Math.round(v).toLocaleString("en-US")}` : usd(v);
}

export default function OptimisePage() {
  const [recs, setRecs] = useState<{ recommendations: Rec[]; requests_analysed: number } | null>(null);
  const [gpus, setGpus] = useState<Gpus | null>(null);
  const [gpuError, setGpuError] = useState<string | null>(null);
  const [needed, setNeeded] = useState(1);

  useEffect(() => {
    fetch("/api/optimise/recommendations?tenant=dev", { cache: "no-store" })
      .then((r) => r.json())
      .then((b) => setRecs(b.recommendations ? b : { recommendations: [], requests_analysed: 0 }))
      .catch(() => setRecs({ recommendations: [], requests_analysed: 0 }));
    fetch("/api/optimise/gpus?tenant=dev", { cache: "no-store" })
      .then(async (r) => {
        const b = await r.json();
        if (!r.ok) throw new Error(b.error ?? `HTTP ${r.status}`);
        setGpus(b);
      })
      .catch((e) => setGpuError(e instanceof Error ? e.message : "could not load GPU prices"));
  }, []);

  const cheapest = gpus?.cards[0];
  return (
    <main className="mx-auto w-full max-w-6xl px-6 py-8">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold">Optimise</h1>
        <p className="text-sm text-zinc-500">Ways to spend less, worked out from your real requests. Every estimate shows how it was calculated.</p>
      </header>

      <section>
        <h2 className="mb-3 font-medium">Savings ideas (last 24 hours)</h2>
        {!recs ? (
          <p className="text-sm text-zinc-500">Loading…</p>
        ) : recs.recommendations.length === 0 ? (
          <p className="text-sm text-zinc-500">No savings ideas from {recs.requests_analysed} requests. Nothing obvious to change.</p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {recs.recommendations.map((r) => (
              <div key={r.id} className="rounded-lg border border-zinc-200 p-4 text-sm dark:border-zinc-800">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-medium">{r.title}</h3>
                  {r.monthly_saving_usd !== null && (
                    <span className="shrink-0 rounded bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                      ~{money(r.monthly_saving_usd)}/month
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-zinc-500 break-all">
                  {r.app} · {r.model}
                </p>
                <p className="mt-2">{r.detail}</p>
                <p className="mt-2 text-xs text-zinc-500">How: {r.basis}</p>
                {r.assumption && <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">Assumes: {r.assumption}</p>}
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="mt-8">
        <h2 className="mb-1 font-medium">Self-host on a GPU instead of paying per request?</h2>
        {gpuError && <p className="text-sm text-red-600">{gpuError}</p>}
        {!gpus && !gpuError && <p className="text-sm text-zinc-500">Reading AWS GPU prices…</p>}
        {gpus && (
          <>
            <p className="mb-3 text-sm text-zinc-500">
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
              {gpus.warning && <span className="text-amber-600"> {gpus.warning}</span>}
            </p>

            <div className="mb-4 rounded-lg border border-zinc-200 p-4 text-sm dark:border-zinc-800">
              <p>
                Your API spend is on course for <b>{usd(gpus.api_month_end_usd)}</b> this month (estimate,{" "}
                {usd(gpus.api_daily_rate_usd)}/day).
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
                      className="w-16 rounded border border-zinc-300 bg-transparent px-1 dark:border-zinc-700"
                    />
                  </label>
                  <span>
                    → cheapest option {needed} × {cheapest.instance_type} ≈ <b>{money(needed * cheapest.usd_per_month)}</b>/month running
                    all the time.{" "}
                    {needed * cheapest.usd_per_month > gpus.api_month_end_usd ? "Paying per request is cheaper." : "Self-hosting could be cheaper."}
                  </span>
                </div>
              )}
              <p className="mt-2 text-xs text-zinc-500">
                We can&apos;t know how many GPUs your model needs; it depends on the model size and your traffic. Enter your own estimate.
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {gpus.cards.map((c) => (
                <div key={c.instance_type} className="rounded-lg border border-zinc-200 p-4 text-sm dark:border-zinc-800">
                  <div className="flex items-center justify-between">
                    <h3 className="font-medium">{c.instance_type}</h3>
                    <span
                      className={`rounded px-2 py-0.5 text-xs ${
                        c.fits_quota
                          ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                          : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400"
                      }`}
                    >
                      {c.fits_quota ? "Within your limit" : "Needs a higher limit"}
                    </span>
                  </div>
                  <p className="mt-1 text-zinc-500">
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
      </section>
    </main>
  );
}

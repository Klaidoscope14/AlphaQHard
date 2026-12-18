"use client";

import { useEffect, useState } from "react";
import CostTests, { type Idea } from "@/components/CostTests";
import { useAdmin } from "@/components/Me";
import Savings from "@/components/Savings";
import { ErrorText, Page, Section, Tag } from "@/components/ui";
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
  to?: string; // model to try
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
  const [idea, setIdea] = useState<Idea | null>(null);
  const admin = useAdmin();

  useEffect(() => {
    fetch("/api/optimise/recommendations", { cache: "no-store" })
      .then((r) => r.json())
      .then((b) => setRecs(b.recommendations ? b : { recommendations: [], requests_analysed: 0 }))
      .catch(() => setRecs({ recommendations: [], requests_analysed: 0 }));
    fetch("/api/optimise/gpus", { cache: "no-store" })
      .then(async (r) => {
        const b = await r.json();
        if (!r.ok) throw new Error(b.error ?? `HTTP ${r.status}`);
        setGpus(b);
      })
      .catch((e) => setGpuError(e instanceof Error ? e.message : "could not load GPU prices"));
  }, []);

  const cheapest = gpus?.cards[0];
  return (
    <Page title="Spend less for the same answers" intro="Worked out from your real requests. Every estimate shows how it was calculated.">
      <Savings />

      <Section label="Savings ideas, last 24 hours">
        {!recs ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : recs.recommendations.length === 0 ? (
          <p className="card text-sm text-muted">No savings ideas from {recs.requests_analysed} requests. Nothing obvious to change.</p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {recs.recommendations.map((r) => (
              <div key={r.id} className="card text-sm">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-lg leading-snug tracking-tight">{r.title}</h3>
                  {r.monthly_saving_usd !== null && (
                    <Tag tone="mint">~{money(r.monthly_saving_usd)}/month</Tag>
                  )}
                </div>
                <p className="mt-1 text-xs text-muted break-all">
                  {r.app} · {r.model}
                </p>
                <p className="mt-2">{r.detail}</p>
                <p className="mt-2 text-xs text-muted">How: {r.basis}</p>
                {r.assumption && <p className="mt-1 text-xs text-amber-ink">Assumes: {r.assumption}</p>}
                {admin && r.to && (
                  <a
                    href="#new-test"
                    className="btn mt-3 inline-block"
                    onClick={() => setIdea({ app: r.app, from: r.model, to: r.to ?? "" })}
                  >
                    Try it on a few calls
                  </a>
                )}
              </div>
            ))}
          </div>
        )}
      </Section>

      <CostTests idea={idea} />

      <Section label="Self-host on a GPU instead?">
        {gpuError && <ErrorText>{gpuError}</ErrorText>}
        {!gpus && !gpuError && <p className="text-sm text-muted">Reading AWS GPU prices…</p>}
        {gpus && (
          <>
            <p className="mb-3 bg-paper text-sm text-muted">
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
              {gpus.warning && <span className="text-amber-ink"> {gpus.warning}</span>}
            </p>

            <div className="mb-4 card text-sm">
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
                      className="w-16 field"
                    />
                  </label>
                  <span>
                    → cheapest option {needed} × {cheapest.instance_type} ≈ <b>{money(needed * cheapest.usd_per_month)}</b>/month running
                    all the time.{" "}
                    {needed * cheapest.usd_per_month > gpus.api_month_end_usd ? "Paying per request is cheaper." : "Self-hosting could be cheaper."}
                  </span>
                </div>
              )}
              <p className="mt-2 text-xs text-muted">
                We can&apos;t know how many GPUs your model needs; it depends on the model size and your traffic. Enter your own estimate.
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {gpus.cards.map((c) => (
                <div key={c.instance_type} className="card text-sm">
                  <div className="flex items-center justify-between">
                    <h3 className="text-lg tracking-tight">{c.instance_type}</h3>
                    <Tag tone={c.fits_quota ? "mint" : "plain"}>{c.fits_quota ? "Within your limit" : "Needs a higher limit"}</Tag>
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
      </Section>
    </Page>
  );
}

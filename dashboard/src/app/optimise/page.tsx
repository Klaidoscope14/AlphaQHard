"use client";

import { useEffect, useState } from "react";
import CostTests, { type Idea } from "@/components/CostTests";
import SwitchResults from "@/components/SwitchResults";
import { useAdmin } from "@/components/Me";
import { ErrorText, Page, Section, Tag } from "@/components/ui";
import { usd } from "@/lib/types";

type Rec = {
  id: string;
  app: string;
  model: string;
  kind: string;
  title: string;
  detail: string;
  // Set only on ideas that carry a saving: over the calls looked at, and per
  // month once there is a day of them.
  saving_usd: number | null;
  saving_pct: number | null;
  monthly_saving_usd: number | null;
  basis: string;
  limit?: string;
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

type SelfHost = {
  model: string;
  verdict: "api_cheaper" | "server_cheaper" | "below_break_even" | "";
  reason: string;
  benchmark?: { server: string; instance_type: string; engine: string; source: string; read: string };
  usd_per_month?: number;
  cost_per_call_usd?: number;
  break_even_calls?: number;
  most_calls?: number;
  calls_per_month?: number;
};

type Gpus = {
  region: string;
  cards: Card[];
  quotas: { g_and_vt_vcpus: number; p_vcpus: number; known: boolean; error?: string };
  warning: string;
  self_host: SelfHost;
  hours_per_month: number;
  quota_request_url: string;
};

function money(v: number): string {
  return v >= 1000 ? `$${Math.round(v).toLocaleString("en-US")}` : usd(v);
}

const count = (v: number) => Math.round(v).toLocaleString("en-US");

function SelfHostCheck({ s }: { s: SelfHost }) {
  return (
    <div className="mb-4 card text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg tracking-tight break-all">{s.model ? `${s.model} on your own server` : "Your own server"}</h3>
        <Tag tone={s.verdict === "server_cheaper" ? "mint" : "plain"}>{s.verdict ? "Estimate" : "No verdict"}</Tag>
      </div>
      <p className="mt-2">{s.reason}</p>
      {s.break_even_calls !== undefined && (
        <p className="mt-2">
          {s.benchmark?.instance_type} costs {money(s.usd_per_month ?? 0)} a month. Your calls cost {usd(s.cost_per_call_usd ?? 0)} each, so it pays
          off above <b>{count(s.break_even_calls)}</b> calls a month. At the published speed it can answer at most {count(s.most_calls ?? 0)}.{" "}
          {s.calls_per_month !== undefined && `You make about ${count(s.calls_per_month)}.`}
        </p>
      )}
      {s.benchmark && (
        <p className="mt-2 text-xs text-muted">
          Speed from a{" "}
          <a href={s.benchmark.source} target="_blank" rel="noreferrer" className="underline">
            published test
          </a>{" "}
          on {s.benchmark.server} ({s.benchmark.engine}), read {s.benchmark.read}. It used short prompts; long ones are slower.
        </p>
      )}
    </div>
  );
}

export default function OptimisePage() {
  const [recs, setRecs] = useState<{ recommendations: Rec[]; requests_analysed: number; days?: number } | null>(null);
  const [gpus, setGpus] = useState<Gpus | null>(null);
  const [gpuError, setGpuError] = useState<string | null>(null);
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

  return (
    <Page
      title="Spend less on the same calls"
      intro="Worked out from your real calls. We show a saving only after a cost test has measured it on your app. It does not check the answers, so do that yourself before you switch."
    >
      <SwitchResults />

      <Section label={`Savings ideas, last ${recs?.days ?? 7} days`}>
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
                  {r.saving_usd !== null && (
                    <Tag tone="mint">
                      Measured: {r.saving_pct?.toFixed(0)}% less
                      {r.monthly_saving_usd !== null && `, ${money(r.monthly_saving_usd)}/month`}
                    </Tag>
                  )}
                </div>
                <p className="mt-1 text-xs text-muted break-all">
                  {r.app} · {r.model}
                </p>
                <p className="mt-2">{r.detail}</p>
                <p className="mt-2 text-xs text-muted">How: {r.basis}</p>
                {r.limit && <p className="mt-1 text-xs text-amber-ink">{r.limit}</p>}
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

            <SelfHostCheck s={gpus.self_host} />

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

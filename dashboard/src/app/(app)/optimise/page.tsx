"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { FlaskConical } from "lucide-react";
import CostTests, { type Idea } from "@/components/CostTests";
import { type GpuAnswer, GpuLaunchButton, GpuServer } from "@/components/GpuLaunch";
import SwitchResults from "@/components/SwitchResults";
import { useAdmin } from "@/components/Me";
import { usePoll } from "@/lib/poll";
import SwitchCounts from "@/components/SwitchCounts";
import { Tag } from "@/components/ui";
import { money } from "@/lib/format";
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
  to?: string; // model to try
  basis: string;
  limit?: string;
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
  warning: string;
  self_host: SelfHost;
  hours_per_month: number;
  quota_request_url: string;
};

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
  const [recsFailed, setRecsFailed] = useState(false);
  const [gpus, setGpus] = useState<Gpus | null>(null);
  const [gpuError, setGpuError] = useState<string | null>(null);
  // Limits come from the connected account; ours would say nothing about theirs.
  const limits = usePoll<GpuAnswer>("/api/gpu", 60_000)[0]?.limits ?? null;
  const fits = (c: Card) => !!limits && c.vcpus <= (c.quota_group === "P" ? limits.p_vcpus : limits.g_and_vt_vcpus);
  const [idea, setIdea] = useState<Idea | null>(null);
  const admin = useAdmin();

  useEffect(() => {
    fetch("/api/optimise/recommendations", { cache: "no-store" })
      .then((r) => r.json())
      .then((b) => {
        if (!b.recommendations) throw new Error("no answer");
        setRecs(b);
      })
      .catch(() => setRecsFailed(true));
    fetch("/api/optimise/gpus", { cache: "no-store" })
      .then(async (r) => {
        const b = await r.json();
        if (!r.ok) throw new Error(b.error ?? `HTTP ${r.status}`);
        setGpus(b);
      })
      .catch((e) => setGpuError(e instanceof Error ? e.message : "could not load GPU prices"));
  }, []);

  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6">
      <header className="mb-6">
        <h1 className="page-title">Optimise</h1>
        <p className="max-w-3xl text-sm text-muted">
          Spend less on the same calls, worked out from your real ones. We show a saving only after a cost test has measured it on your app. It does
          not check the answers, so do that yourself before you switch.
        </p>
      </header>

      <div className="mb-8">
        <SwitchResults />
        <SwitchCounts />
      </div>

      <section>
        <h2 className="mb-3 font-medium">Savings ideas, last {recs?.days ?? 7} days</h2>
        {!recs && recsFailed ? (
          <p className="text-sm text-critical">Savings ideas could not be loaded. Reload the page to try again.</p>
        ) : !recs ? (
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
              <div key={r.id} className="panel p-5 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-medium">{r.title}</h3>
                  {r.saving_usd !== null && (
                    <span className="shrink-0 rounded-full bg-success-subtle px-2 py-0.5 text-xs font-medium text-success">
                      Measured: {r.saving_pct?.toFixed(0)}% less
                      {r.monthly_saving_usd !== null && `, ${money(r.monthly_saving_usd)}/month`}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-muted break-all">
                  {r.app} · {r.model}
                </p>
                <p className="mt-2">{r.detail}</p>
                <p className="mt-2 text-xs text-muted">How: {r.basis}</p>
                {r.limit && <p className="mt-1 text-xs text-warning">{r.limit}</p>}
                <div className="mt-3 flex flex-wrap gap-2">
                  {admin && r.to && (
                    <a
                      href="#new-test"
                      onClick={() => setIdea({ app: r.app, from: r.model, to: r.to ?? "" })}
                      className="inline-flex min-h-10 items-center gap-2 rounded-full bg-primary px-4 font-medium text-primary-foreground hover:bg-primary-hover"
                    >
                      <FlaskConical aria-hidden className="size-4" /> Try it on a few calls
                    </a>
                  )}
                  {r.kind === "cheaper_model" && (
                    <Link href="/control" className="inline-flex min-h-10 items-center rounded-full border border-border-input px-4 font-medium hover:bg-surface-muted">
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

      <GpuServer />

      <details className="group mt-8 panel p-5">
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
              {limits ? (
                <>
                  Your account may run {limits.g_and_vt_vcpus} vCPUs of G/VT GPUs and {limits.p_vcpus} of P GPUs.{" "}
                  {limits.g_and_vt_vcpus === 0 && limits.p_vcpus === 0 && (
                    <a href={gpus.quota_request_url} target="_blank" rel="noreferrer" className="underline">
                      Request a higher GPU limit
                    </a>
                  )}
                </>
              ) : (
                <>Connect your AWS account to see which of these it may run.</>
              )}
              {gpus.warning && <span className="text-warning"> {gpus.warning}</span>}
            </p>

            <SelfHostCheck s={gpus.self_host} />

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {gpus.cards.map((c) => (
                <div key={c.instance_type} className="panel p-5 text-sm">
                  <div className="flex items-center justify-between">
                    <h3 className="font-medium">{c.instance_type}</h3>
                    {limits && <Tag tone={fits(c) ? "mint" : "plain"}>{fits(c) ? "Within your limit" : "Needs a higher limit"}</Tag>}
                  </div>
                  <p className="mt-1 text-muted">
                    {c.gpus >= 1 ? `${c.gpus} GPU` : `1/${Math.round(1 / c.gpus)} of a GPU`} · {c.gpu_memory} GPU memory · {c.vcpus} vCPU ·{" "}
                    {c.memory}
                  </p>
                  <p className="mt-2 tabular-nums">
                    <b>${c.usd_per_hour.toFixed(3)}</b>/hour · {money(c.usd_per_month)}/month
                  </p>
                  <GpuLaunchButton type={c.instance_type} usdPerHour={c.usd_per_hour} fits={fits(c)} />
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

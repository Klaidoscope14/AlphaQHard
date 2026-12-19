"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { FlaskConical } from "lucide-react";
import CostTests, { type Idea } from "@/components/CostTests";
import { type GpuAnswer, GpuLaunchButton, GpuServer } from "@/components/GpuLaunch";
import SwitchResults from "@/components/SwitchResults";
import { useAdmin } from "@/components/Me";
import { usePoll } from "@/lib/poll";
import Fold from "@/components/Fold";
import { Tag } from "@/components/ui";
import { alertText, modelName, money } from "@/lib/format";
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
    <div className="mb-4 rounded-lg border border-border p-4 text-sm">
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

const VERDICT: Record<SelfHost["verdict"], string> = {
  api_cheaper: "Paying per call is cheaper for you",
  below_break_even: "Paying per call is cheaper at your volume",
  server_cheaper: "Your own server could be cheaper",
  "": "See what it would cost",
};

// Ideas we can put a figure on come first, then those a test can settle.
const ORDER = ["cheaper_model", "worth_testing"];
const rank = (r: Rec) => (ORDER.includes(r.kind) ? ORDER.indexOf(r.kind) : ORDER.length);

function IdeaCard({ r, onTry }: { r: Rec; onTry?: () => void }) {
  const measured = r.kind === "cheaper_model";
  const untested = r.kind === "worth_testing";
  // For the other kinds, `basis` says what to do about it.
  const more = measured || untested || r.kind === "unmeasured";
  return (
    <article className="panel flex flex-col p-5">
      <p className="text-sm text-muted break-all">{r.app}</p>
      <h3 className="mt-1 text-lg break-words">
        {measured ? `Switch to ${modelName(r.to ?? "")}` : untested ? `${modelName(r.to ?? "")} might be cheaper` : r.title}
      </h3>
      {r.saving_pct !== null && (
        <p className="mt-2">
          <b className="text-success">{r.saving_pct.toFixed(0)}% cheaper</b>
          {r.monthly_saving_usd !== null && `, about ${money(r.monthly_saving_usd)} a month`}
        </p>
      )}
      <p className="mt-2 text-sm">
        {measured
          ? "We measured this on your app's own calls. Check that the answers are still good before you switch."
          : untested
            ? "Its prices are lower, but that does not always make the bill lower. A small test will tell."
            : alertText(r.detail)}
      </p>
      {!more && <p className="mt-2 text-sm text-muted">{r.basis}</p>}
      {more && (
        <details className="mt-2 text-sm">
          <summary className="min-h-10 cursor-pointer py-2 text-muted">How do we know?</summary>
          <div className="grid gap-2 pb-2 text-muted">
            <p className="break-words">
              Now on {modelName(r.model)}. {(measured || untested) && alertText(r.detail)}
            </p>
            <p>{r.basis}</p>
          </div>
        </details>
      )}
      <div className="mt-auto flex flex-wrap gap-2 pt-2">
        {measured && (
          <Link href="/control" className="btn btn-main">
            Switch on Control
          </Link>
        )}
        {onTry && r.to && (
          <button onClick={onTry} className={untested ? "btn btn-main" : "btn"}>
            <FlaskConical aria-hidden className="size-4" /> {measured ? "Test again" : "Try it on a few calls"}
          </button>
        )}
        {r.kind === "unpriced" && (
          <Link href={`/settings?price=${encodeURIComponent(r.model)}`} className="btn btn-main">
            Add the price
          </Link>
        )}
      </div>
    </article>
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
  // undefined: the test form is closed. null: open and empty.
  const [idea, setIdea] = useState<Idea | null | undefined>(undefined);
  const admin = useAdmin();

  // The switch dialog sends people here with the test already chosen.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const [app, from, to] = ["app", "from", "to"].map((k) => q.get(k) ?? "");
    if (!app) return;
    window.history.replaceState(null, "", "/optimise");
    const t = setTimeout(() => setIdea({ app, from, to }), 0);
    return () => clearTimeout(t);
  }, []);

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
      <header className="mb-8">
        <h1 className="page-title">Optimise</h1>
        <p className="text-muted">Ways to pay less for the same AI calls.</p>
      </header>

      <section aria-label="Ideas">
        {!recs && recsFailed ? (
          <p className="text-sm text-critical">Savings ideas could not be loaded. Reload the page to try again.</p>
        ) : !recs ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" aria-busy="true">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-44 animate-pulse rounded-xl bg-surface-muted" />
            ))}
          </div>
        ) : recs.recommendations.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border-input p-6 text-muted">
            {recs.requests_analysed > 0
              ? `We looked at ${count(recs.requests_analysed)} calls from the last ${recs.days ?? 7} days and found nothing to change.`
              : "Ideas show up here once your apps have made some AI calls."}
          </p>
        ) : (
          <>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {[...recs.recommendations]
                .sort((a, b) => rank(a) - rank(b))
                .map((r) => (
                  <IdeaCard key={r.id} r={r} onTry={admin ? () => setIdea({ app: r.app, from: r.model, to: r.to ?? "" }) : undefined} />
                ))}
            </div>
            <p className="mt-3 text-sm text-muted">
              From {count(recs.requests_analysed)} calls in the last {recs.days ?? 7} days.
            </p>
          </>
        )}
      </section>

      <CostTests idea={idea} onAsk={setIdea} />

      <GpuServer />

      <div className="mt-10 panel">
      <SwitchResults />
      <Fold title="Running a model yourself" now={gpuError ? "Could not be loaded" : gpus ? VERDICT[gpus.self_host.verdict] : "Loading…"}>
        <p className="mb-4 max-w-2xl text-sm text-muted">
          Instead of paying for every call, you can rent a server with a graphics card (GPU) from AWS and run an open model on it. You pay for every
          hour it is on.
        </p>
        {gpuError && <p className="text-sm text-critical">{gpuError}</p>}
        {!gpus && !gpuError && <p className="text-sm text-muted">Reading AWS GPU prices…</p>}
        {gpus && (
          <>
            <p className="mb-3 text-sm text-muted">
              AWS prices in {gpus.region}, for a server that is always on.{" "}
              {limits ? (
                <>
                  Your AWS account may use {limits.g_and_vt_vcpus} vCPUs of G and VT servers and {limits.p_vcpus} of P servers.{" "}
                  {limits.g_and_vt_vcpus === 0 && limits.p_vcpus === 0 && (
                    <a href={gpus.quota_request_url} target="_blank" rel="noreferrer" className="underline">
                      Request a higher GPU limit
                    </a>
                  )}
                </>
              ) : (
                <>Connect your AWS account to see which of these you can start.</>
              )}
              {gpus.warning && <span className="text-warning"> {gpus.warning}</span>}
            </p>

            <SelfHostCheck s={gpus.self_host} />

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {gpus.cards.map((c) => (
                <div key={c.instance_type} className="rounded-lg border border-border p-4 text-sm">
                  <div className="flex items-center justify-between">
                    <h3 className="font-medium">{c.instance_type}</h3>
                    {limits && <Tag tone={fits(c) ? "mint" : "plain"}>{fits(c) ? "Within your limit" : "Needs a higher limit"}</Tag>}
                  </div>
                  <p className="mt-1 text-muted">
                    {c.gpus >= 1 ? `${c.gpus} GPU` : `1/${Math.round(1 / c.gpus)} of a GPU`} with {c.gpu_memory} of memory
                  </p>
                  <p className="mt-2 tabular-nums">
                    <b>${c.usd_per_hour.toFixed(2)}</b> an hour, {money(c.usd_per_month)} a month
                  </p>
                  <GpuLaunchButton type={c.instance_type} usdPerHour={c.usd_per_hour} fits={fits(c)} />
                </div>
              ))}
            </div>
          </>
        )}
      </Fold>
      </div>
    </main>
  );
}

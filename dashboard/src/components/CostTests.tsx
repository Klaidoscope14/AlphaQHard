"use client";

// Try before you switch: copy a few live calls to another model and compare
// what they really cost. The app's own answers are not touched.

import { useState } from "react";
import { useAdmin } from "@/components/Me";
import { ErrorText, Section, Tag } from "@/components/ui";
import { ago, useAction, usePoll } from "@/lib/poll";
import { postJSON, usd } from "@/lib/types";

type Test = {
  id: string;
  app: string;
  from: string;
  to: string;
  max_tokens: number | null;
  one_in: number;
  calls: number;
  cap_nusd: number;
  created_ms: number;
  created_by: string;
  status: "running" | "done";
  end_reason: string;
  ended_ms: number;
  claimed: number;
  finished: number;
  spent_usd: number;
};
type Side = {
  calls: number;
  failed: number;
  avg_cost_usd: number;
  avg_latency_ms: number;
  avg_input_tokens: number;
  avg_output_tokens: number;
  cached_pct: number;
  cut_off_pct: number;
};
type Outcome = {
  pairs: number;
  unknown: number;
  verdict: "measuring" | "cheaper" | "dearer" | "unclear";
  current: Side;
  candidate: Side;
  saving_pct: number | null;
  saving_low_pct: number | null;
  saving_high_pct: number | null;
};
export type Idea = { app: string; from: string; to: string };

const short = (m: string) => m.split("/").pop() ?? m;

function Verdict({ o }: { o: Outcome }) {
  const v = Math.abs(o.saving_pct ?? 0).toFixed(0);
  if (o.verdict === "cheaper") return <Tag tone="mint">Measured: {v}% cheaper</Tag>;
  if (o.verdict === "dearer") return <Tag tone="red">Measured: {v}% dearer</Tag>;
  return <Tag>{o.verdict === "unclear" ? "No clear difference" : "Too few calls to say"}</Tag>;
}

function TestCard({ t, onChange }: { t: Test; onChange: () => void }) {
  const admin = useAdmin();
  const { busy, error, run } = useAction();
  const [switched, setSwitched] = useState(false);
  // A little extra time at the end: calls that started last may still be arriving.
  const until = t.ended_ms ? t.ended_ms + 1000 : 9_999_999_999_999;
  const [o] = usePoll<Outcome>(
    `/api/tests/result?test=${t.id}&from_ms=${t.created_ms}&to_ms=${until}`,
    t.status === "running" ? 3000 : 60_000,
  );
  const rows: [string, (s: Side) => string][] = [
    ["Cost per call", (s) => usd(s.avg_cost_usd)],
    ["Time per call", (s) => `${(s.avg_latency_ms / 1000).toFixed(1)} s`],
    ["Answer length", (s) => `${s.avg_output_tokens.toFixed(0)} tokens`],
    ["Input from cache", (s) => `${s.cached_pct.toFixed(0)}%`],
    ["Answers cut off", (s) => `${s.cut_off_pct.toFixed(0)}%`],
    ["Failed calls", (s) => `${s.failed} of ${s.calls}`],
  ];
  return (
    <article className="card text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg tracking-tight break-all">
          {t.app}:{" "}
          {t.to !== t.from ? `try ${short(t.to)}` : t.max_tokens ? `answers up to ${t.max_tokens} tokens` : `${short(t.to)} against itself`}
        </h3>
        {o && <Verdict o={o} />}
      </div>
      <p className="mt-1 text-muted">
        {t.status === "running"
          ? `${t.finished} of ${t.calls} calls measured. Waiting for ${t.claimed >= t.calls ? "the last answers" : "your app's next calls"}.`
          : `Finished ${ago(t.ended_ms)}: ${t.end_reason}.`}{" "}
        The test itself cost {usd(t.spent_usd)}.
      </p>
      {o && o.pairs > 0 && (
        <>
          <div className="mt-3 overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th />
                  <th className="!text-right">Now: {short(t.from)}</th>
                  <th className="!text-right">
                    Tried: {short(t.to)}
                    {t.max_tokens ? `, up to ${t.max_tokens} tokens` : ""}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map(([label, show]) => (
                  <tr key={label}>
                    <td>{label}</td>
                    <td className="!text-right">{show(o.current)}</td>
                    <td className="!text-right">{show(o.candidate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-muted">
            The same {o.pairs} calls on both,{" "}
            {t.one_in > 1 ? `one in every ${t.one_in} the app made` : "taken one after another, so other times of day may differ"}.{" "}
            {o.saving_low_pct !== null && o.saving_high_pct !== null
              ? `Likely saving: ${o.saving_low_pct.toFixed(0)}% to ${o.saving_high_pct.toFixed(0)}%. `
              : "Too few calls for a likely range. "}
            {o.candidate.failed > 0 && "A failed copy counts as its own cost plus the original call's, because it saves nothing. "}
            {o.unknown > 0 && `${o.unknown} more were left out because the provider gave no token counts. `}
            This measures cost and speed, not whether the answers are as good. Check that yourself before switching.
          </p>
        </>
      )}
      {error && <ErrorText>{error}</ErrorText>}
      {admin && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {t.status === "running" ? (
            <button className="btn" disabled={busy} onClick={() => run(async () => { await postJSON("/api/tests/stop", { id: t.id }); onChange(); })}>
              End test
            </button>
          ) : t.to !== t.from && t.max_tokens === null && o?.verdict === "cheaper" ? (
            switched ? (
              <span className="text-mint-ink">Switched. You can undo it in the history on the Control page.</span>
            ) : (
              <button
                className="btn btn-main"
                disabled={busy}
                onClick={async () => {
                  if (!window.confirm(`Switch all of ${t.app}'s calls on ${t.from} to ${t.to}?`)) return;
                  const ok = await run(() => postJSON("/api/control/manage", { app: t.app, action: "switch_model", from: t.from, to: t.to }));
                  if (ok) setSwitched(true);
                }}
              >
                Switch to {short(t.to)}
              </button>
            )
          ) : null}
          {t.status === "done" && t.max_tokens !== null && (
            <span className="text-muted">To keep the lower answer limit, set max_tokens to {t.max_tokens} in your app.</span>
          )}
        </div>
      )}
    </article>
  );
}

function NewTest({ idea, onStarted }: { idea: Idea | null; onStarted: () => void }) {
  const [known] = usePoll<{ models: string[]; apps: Record<string, string[]> }>("/api/optimise/models", 60_000);
  const { busy, error, run } = useAction();
  const [form, setForm] = useState({ app: idea?.app ?? "", from: idea?.from ?? "", to: idea?.to ?? "", max: "", calls: 30, cap: 0.05, spread: true });
  const apps = known?.apps ?? {};
  const app = form.app || Object.keys(apps)[0] || "";
  const used = apps[app] ?? [];
  const from = used.includes(form.from) ? form.from : (used[0] ?? form.from);
  const to = form.to || known?.models.find((m) => m !== from) || "";
  if (known && Object.keys(apps).length === 0) {
    return <p className="card text-sm text-muted">No calls in the last day. A test needs an app that is in use.</p>;
  }
  const options = (list: string[]) => [...new Set(list.filter(Boolean))].map((m) => <option key={m}>{m}</option>);
  return (
    <form
      id="new-test"
      className="card text-sm"
      onSubmit={async (e) => {
        e.preventDefault();
        const max_tokens = form.max ? Number(form.max) : null;
        if (await run(() => postJSON("/api/tests", { app, from, to, max_tokens, calls: form.calls, cap_usd: form.cap, spread: form.spread }))) onStarted();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label>
          App
          <select className="field mt-1 block w-full" value={app} onChange={(e) => setForm({ ...form, app: e.target.value, from: "" })}>
            {options(Object.keys(apps))}
          </select>
        </label>
        <label>
          Model it uses now
          <select className="field mt-1 block w-full" value={from} onChange={(e) => setForm({ ...form, from: e.target.value })}>
            {options([...used, from])}
          </select>
        </label>
        <label>
          Model to try
          <select className="field mt-1 block w-full" value={to} onChange={(e) => setForm({ ...form, to: e.target.value })}>
            {options([...(known?.models ?? []), to])}
          </select>
        </label>
        <label>
          Answer limit in tokens (optional)
          <input type="number" min={1} className="field mt-1 block w-full" value={form.max} placeholder="As your app asks" onChange={(e) => setForm({ ...form, max: e.target.value })} />
        </label>
        <label>
          Calls to copy
          <input type="number" min={5} max={100} required className="field mt-1 block w-full" value={form.calls} onChange={(e) => setForm({ ...form, calls: Number(e.target.value) })} />
        </label>
        <label>
          Which calls
          <select className="field mt-1 block w-full" value={form.spread ? "spread" : "next"} onChange={(e) => setForm({ ...form, spread: e.target.value === "spread" })}>
            <option value="spread">A sample over about an hour (more typical)</option>
            <option value="next">The very next calls (quick)</option>
          </select>
        </label>
        <label>
          Spend at most (USD)
          <input type="number" min={0.001} max={5} step={0.001} required className="field mt-1 block w-full" value={form.cap} onChange={(e) => setForm({ ...form, cap: Number(e.target.value) })} />
        </label>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button className="btn btn-main" disabled={busy || !app || !to}>
          Start test
        </button>
        <span className="text-muted">The copies are real calls on your provider bill. Calls already on their way may go slightly over the limit.</span>
      </div>
      {error && <ErrorText>{error}</ErrorText>}
    </form>
  );
}

export default function CostTests({ idea }: { idea: Idea | null }) {
  const admin = useAdmin();
  const [data, load] = usePoll<{ tests: Test[] }>("/api/tests", 3000);
  const tests = data?.tests ?? [];
  if (!admin && tests.length === 0) return null;
  return (
    <Section
      label="Try before you switch"
      intro="We copy a few of your app's live calls to another model and measure both. Your app gets its own answers as usual; the copies are thrown away in your AWS account. No prompts or keys are stored."
    >
      <div className="grid gap-3">
        {admin && <NewTest key={idea ? `${idea.app}:${idea.to}` : "new"} idea={idea} onStarted={load} />}
        {tests.slice(0, 5).map((t) => (
          <TestCard key={t.id} t={t} onChange={load} />
        ))}
      </div>
    </Section>
  );
}

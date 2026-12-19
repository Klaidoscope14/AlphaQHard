"use client";

// Try before you switch: copy a few live calls to another model and compare
// what they really cost. The app's own answers are not touched.

import { FlaskConical } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useAdmin } from "@/components/Me";
import { ErrorText, Section, Tag } from "@/components/ui";
import { money } from "@/lib/format";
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
  if (o.verdict === "cheaper") return <Tag tone="mint">{v}% cheaper</Tag>;
  if (o.verdict === "dearer") return <Tag tone="red">{v}% more expensive</Tag>;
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
    <article className="panel p-5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg tracking-tight break-all">
          {t.app}:{" "}
          {t.to !== t.from ? `trying ${short(t.to)}` : t.max_tokens ? `answers up to ${t.max_tokens} tokens` : `${short(t.to)} against itself`}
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
          <p className="mt-2">
            Each call costs {money(o.current.avg_cost_usd)} now and cost {money(o.candidate.avg_cost_usd)} in the test.
            {o.verdict === "cheaper" && " Check that the answers are still good before you switch."}
          </p>
          <details className="mt-2">
          <summary className="min-h-10 cursor-pointer py-2 text-muted">See all the numbers</summary>
          <div className="overflow-x-auto">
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
            This measures cost and speed, not whether the answers are as good.
          </p>
          </details>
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
              <span className="text-mint-ink">Switched. You can undo it on the Control page, under Past changes.</span>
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

function NewTest({ idea, onStarted, onClose }: { idea: Idea | null; onStarted: () => void; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = box.current;
    if (d && !d.open) d.showModal();
  }, []);
  const [known] = usePoll<{ models: string[]; apps: Record<string, string[]> }>("/api/optimise/models", 60_000);
  const { busy, error, run } = useAction();
  const [form, setForm] = useState({ app: idea?.app ?? "", from: idea?.from ?? "", to: idea?.to ?? "", max: "", calls: 30, cap: 0.05, spread: true });
  const apps = known?.apps ?? {};
  const app = form.app || Object.keys(apps)[0] || "";
  const used = apps[app] ?? [];
  const from = used.includes(form.from) ? form.from : (used[0] ?? form.from);
  const to = form.to || known?.models.find((m) => m !== from) || "";
  const unused = !!known && Object.keys(apps).length === 0;
  const options = (list: string[]) => [...new Set(list.filter(Boolean))].map((m) => <option key={m}>{m}</option>);
  return (
    <dialog
      ref={box}
      onClose={onClose}
      aria-labelledby="test-h"
      className="m-auto max-h-[calc(100dvh-2rem)] w-[min(34rem,calc(100vw-2rem))] overflow-y-auto border border-border bg-surface p-6 text-foreground backdrop:bg-black/60"
    >
      <h2 id="test-h" className="text-2xl font-medium">
        Try another model
      </h2>
      {unused ? (
        <div className="mt-3 grid justify-items-start gap-4 text-sm">
          <p>None of your apps made an AI call in the last day. A test needs an app that is in use.</p>
          <button className="btn" onClick={onClose}>
            Close
          </button>
        </div>
      ) : (
        <form
          className="mt-3 grid gap-5 text-sm"
          onSubmit={async (e) => {
            e.preventDefault();
            const max_tokens = form.max ? Number(form.max) : null;
            if (await run(() => postJSON("/api/tests", { app, from, to, max_tokens, calls: form.calls, cap_usd: form.cap, spread: form.spread }))) {
              onStarted();
              onClose();
            }
          }}
        >
          <p className="text-muted">
            We send a copy of {form.calls} of your app&apos;s calls to the other model and compare the cost. Your users notice nothing, and the copied
            answers are thrown away.
          </p>
          <label>
            App
            <select className="field mt-1 block w-full" value={app} onChange={(e) => setForm({ ...form, app: e.target.value, from: "" })}>
              {options([...Object.keys(apps), app])}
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
            Spend at most, in dollars
            <input type="number" min={0.001} max={5} step={0.001} required className="field mt-1 block w-full" value={form.cap} onChange={(e) => setForm({ ...form, cap: Number(e.target.value) })} />
            <span className="mt-1 block text-xs text-muted">
              The copies are real calls on your AI provider&apos;s bill. Calls already on their way may go slightly over.
            </span>
          </label>
          <details>
            <summary className="min-h-10 cursor-pointer py-2 text-muted">More options</summary>
            <div className="mt-2 grid gap-4">
              <label>
                How many calls to copy
                <input type="number" min={5} max={100} required className="field mt-1 block w-full" value={form.calls} onChange={(e) => setForm({ ...form, calls: Number(e.target.value) })} />
              </label>
              <label>
                Which calls
                <select className="field mt-1 block w-full" value={form.spread ? "spread" : "next"} onChange={(e) => setForm({ ...form, spread: e.target.value === "spread" })}>
                  <option value="spread">Some from the next hour or so (more typical)</option>
                  <option value="next">The very next ones (quick)</option>
                </select>
              </label>
              <label>
                Longest answer, in tokens
                <input type="number" min={1} className="field mt-1 block w-full" value={form.max} placeholder="Leave empty to keep what your app asks for" onChange={(e) => setForm({ ...form, max: e.target.value })} />
              </label>
            </div>
          </details>
          {error && <ErrorText>{error}</ErrorText>}
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-main" disabled={busy || !app || !to}>
              {busy ? "Starting…" : "Start the test"}
            </button>
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}

/** The tests so far. `idea` opens the form, filled in; `undefined` keeps it closed. */
export default function CostTests({ idea, onAsk }: { idea: Idea | null | undefined; onAsk: (idea: Idea | null | undefined) => void }) {
  const admin = useAdmin();
  const [data, load] = usePoll<{ tests: Test[] }>("/api/tests", 3000);
  const tests = data?.tests ?? [];
  if (!admin && tests.length === 0) return null;
  return (
    <Section
      label="Your tests"
      aside={
        admin && (
          <button className="btn" onClick={() => onAsk(null)}>
            <FlaskConical aria-hidden className="size-4" /> Try another model
          </button>
        )
      }
    >
      {admin && idea !== undefined && <NewTest idea={idea} onStarted={load} onClose={() => onAsk(undefined)} />}
      {tests.length === 0 ? (
        <p className="text-sm text-muted">No tests yet. A test copies a few of your app&apos;s calls to another model and shows what they would cost.</p>
      ) : (
        <div className="grid gap-3">
          {tests.slice(0, 5).map((t) => (
            <TestCard key={t.id} t={t} onChange={load} />
          ))}
        </div>
      )}
    </Section>
  );
}

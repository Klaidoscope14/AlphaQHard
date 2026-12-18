"use client";

import { useCallback, useEffect, useState } from "react";
import History from "@/components/History";
import LoopGuard from "@/components/LoopGuard";
import { useAdmin } from "@/components/Me";
import Releases from "@/components/Releases";
import SpikeSettings from "@/components/SpikeSettings";
import Link from "next/link";
import { useAction, usePoll } from "@/lib/poll";
import { ErrorText, Meter, Notice, Page, Section, Tag, type Tone } from "@/components/ui";
import {
  type AppView,
  type Budget,
  type Decision,
  type Mode,
  NUSD,
  postJSON,
  canSwitch,
  savingText,
  switchQuestion,
  usd,
} from "@/lib/types";

const modeTone: Record<Mode, Tone> = { normal: "mint", warning: "amber", holding: "red", stopped: "plain" };
const modeLabel: Record<Mode, string> = {
  normal: "Normal",
  warning: "Warning",
  holding: "On hold",
  stopped: "Stopped",
};

function Countdown({ until }: { until: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const s = Math.max(0, Math.round((until - now) / 1000));
  return <span className="tabular-nums">{Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}</span>;
}

function AppCard({ a, decision, onDone }: { a: AppView; decision?: Decision; onDone: () => void }) {
  const admin = useAdmin();
  const limitUsd = a.limit_nusd / NUSD;
  const [add, setAdd] = useState(() => (limitUsd > 0 ? +(limitUsd * 0.5).toFixed(6) : 0.01));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pct = a.spend_bp / 100;

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "failed");
    } finally {
      setBusy(false);
    }
  }
  const manage = (body: object) => run(() => postJSON("/api/control/manage", { app: a.app, ...body }));
  const resolve = (action: "continue" | "stop") =>
    run(() =>
      postJSON("/api/control/resolve", { decision_id: decision?.decision_id ?? a.decision_id, action, add_usd: add }),
    );

  function switchModel() {
    const s = a.suggestion;
    if (!s) return;
    if (!window.confirm(switchQuestion(a.app, s))) return;
    manage({ action: "switch_model", from: s.from, to: s.to });
  }

  return (
    <div className="card">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xl tracking-tight break-all">{a.app}</h3>
        <Tag tone={modeTone[a.mode]}>{modeLabel[a.mode]}</Tag>
      </div>

      {a.budget ? (
        <>
          <div className="mt-3 flex justify-between text-sm tabular-nums">
            <span>
              {usd(a.spend_nusd / NUSD)} of {usd(limitUsd)} {a.budget.period === "day" ? "today" : "this month"}
            </span>
            <span>{pct.toFixed(0)}%</span>
          </div>
          <div className="mt-1">
            <Meter pct={pct} warnAt={a.budget.warn_pct} />
          </div>
          <p className="mt-1 text-xs text-muted">
            Warn at {a.budget.warn_pct}% · at 100%: {a.budget.at_limit === "hold" ? "hold and ask" : "stop"}
            {a.budget.app === "*" && " · default budget"} · rule: {a.reasons.join(", ") || "—"}
          </p>
        </>
      ) : (
        <p className="mt-2 text-sm text-muted">No budget: unrestricted.</p>
      )}

      {Object.entries(a.model_switch).map(([from, to]) => (
        <div key={from} className="mt-3 flex items-center justify-between gap-2 text-sm">
          <span className="break-all">
            Using <b>{to}</b> instead of {from}
          </span>
          {admin && (
            <button disabled={busy} onClick={() => manage({ action: "switch_model", from, to: null })} className="text-xs underline">
              Undo
            </button>
          )}
        </div>
      ))}

      {a.suggestion && a.mode !== "holding" && (
        <div className="mt-3">
          <Notice tone="lavender">
            Another model: {a.suggestion.to} ({savingText(a.suggestion)}).{" "}
            {admin &&
              (canSwitch(a.suggestion) ? (
                <button disabled={busy} onClick={switchModel} className="underline">
                  Switch…
                </button>
              ) : (
                <Link href="/optimise" className="underline">
                  Try it on a few calls
                </Link>
              ))}
          </Notice>
        </div>
      )}

      {a.mode === "holding" && (
        <div className="mt-3 border border-red-strong p-3 text-sm">
          <p>Budget reached. New AI calls are on hold.</p>
          {a.hold_until_ms && (
            <p className="mt-1 text-muted">
              If nobody decides in <Countdown until={a.hold_until_ms} />, the default applies:{" "}
              <b>{a.budget?.on_timeout === "continue" ? "continue (raise limit by half)" : "stop"}</b>.
            </p>
          )}
          {admin ? (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1">
              Raise limit by $
              <input
                type="number"
                min={0}
                step="any"
                value={add}
                onChange={(e) => setAdd(Number(e.target.value))}
                className="w-28 field"
              />
            </label>
            <button
              disabled={busy || !(add > 0)}
              onClick={() => resolve("continue")}
              className="btn btn-main"
            >
              Continue
            </button>
            <button
              disabled={busy}
              onClick={() => resolve("stop")}
              className="btn btn-danger"
            >
              Stop
            </button>
          </div>
          ) : (
            <p className="mt-2 text-muted">Only an admin can decide.</p>
          )}
        </div>
      )}

      {a.mode === "stopped" && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted">
            {a.stopped_by_owner ? "Stopped by the owner." : "Stopped: budget reached."}
          </span>
          {!admin ? null : a.stopped_by_owner && a.spend_bp < 10000 ? (
            <button disabled={busy} onClick={() => manage({ action: "resume" })} className="btn">
              Resume
            </button>
          ) : (
            <>
              <input
                type="number"
                min={0}
                step="any"
                value={add}
                onChange={(e) => setAdd(Number(e.target.value))}
                className="w-28 field"
              />
              <button
                disabled={busy || !(add > 0)}
                onClick={() => manage({ action: "raise_limit", add_usd: add })}
                className="btn"
              >
                Raise limit and resume
              </button>
            </>
          )}
        </div>
      )}
      {admin && a.mode !== "stopped" && a.mode !== "holding" && a.budget && (
        <button disabled={busy} onClick={() => manage({ action: "stop" })} className="mt-3 text-xs text-red-ink underline">
          Stop this app&apos;s AI calls
        </button>
      )}
      {error && <ErrorText>{error}</ErrorText>}
    </div>
  );
}

const emptyBudget: Budget = {
  app: "*",
  period: "day",
  limit_nusd: 0.01 * NUSD,
  warn_pct: 80,
  at_limit: "hold",
  hold_timeout_s: 120,
  on_timeout: "stop",
  suggest_model: null,
};

function BudgetForm({ initial, onSaved }: { initial: Budget; onSaved: () => void }) {
  // The parent remounts this form (via `key`) when a different budget is picked.
  const [b, setB] = useState(initial);
  const [limitUsd, setLimitUsd] = useState(String(initial.limit_nusd / NUSD));
  const [error, setError] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const limit = Number(limitUsd);
    if (!(limit >= 0)) return setError("Limit must be a number");
    try {
      await postJSON(
        "/api/limits/budgets",
        { budget: { ...b, limit_nusd: Math.round(limit * NUSD), suggest_model: b.suggest_model || null } },
        "PUT",
      );
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "save failed");
    }
  }

    return (
    <form onSubmit={save} className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
      <label className="flex flex-col gap-1">
        App (* = every app)
        <input className="field" value={b.app} onChange={(e) => setB({ ...b, app: e.target.value })} required />
      </label>
      <label className="flex flex-col gap-1">
        Period
        <select className="field" value={b.period} onChange={(e) => setB({ ...b, period: e.target.value as Budget["period"] })}>
          <option value="day">Daily</option>
          <option value="month">Monthly</option>
        </select>
      </label>
      <label className="flex flex-col gap-1">
        Limit (USD)
        <input className="field" type="number" min={0} step="any" value={limitUsd} onChange={(e) => setLimitUsd(e.target.value)} />
      </label>
      <label className="flex flex-col gap-1">
        Warn at (%)
        <input className="field" type="number" min={1} max={100} value={b.warn_pct} onChange={(e) => setB({ ...b, warn_pct: Number(e.target.value) })} />
      </label>
      <label className="flex flex-col gap-1">
        At 100%
        <select className="field" value={b.at_limit} onChange={(e) => setB({ ...b, at_limit: e.target.value as Budget["at_limit"] })}>
          <option value="hold">Hold calls and ask me</option>
          <option value="stop">Stop calls</option>
        </select>
      </label>
      <label className="flex flex-col gap-1">
        Wait for my answer (seconds)
        <input className="field" type="number" min={10} max={86400} value={b.hold_timeout_s} onChange={(e) => setB({ ...b, hold_timeout_s: Number(e.target.value) })} />
      </label>
      <label className="flex flex-col gap-1">
        If I don&apos;t answer
        <select className="field" value={b.on_timeout} onChange={(e) => setB({ ...b, on_timeout: e.target.value as Budget["on_timeout"] })}>
          <option value="stop">Stop</option>
          <option value="continue">Continue (raise limit by half)</option>
        </select>
      </label>
      <label className="flex flex-col gap-1">
        Cheaper model to suggest (optional)
        <input className="field" value={b.suggest_model ?? ""} placeholder="e.g. deepseek-ai/deepseek-v4.1-flash-1017" onChange={(e) => setB({ ...b, suggest_model: e.target.value })} />
      </label>
      <div className="flex items-center gap-3 sm:col-span-2 lg:col-span-4">
        <button type="submit" className="btn btn-main">
          Save budget
        </button>
        {error && <span className="text-red-ink">{error}</span>}
      </div>
    </form>
  );
}

type Suggested = { app: string; full_days: number; days_needed: number; busiest_day_usd: number; daily_usd: number | null };

/** Budgets worked out from real spend, for apps that have none of their own. */
function SuggestedBudgets({ budgets, onSaved }: { budgets: Budget[]; onSaved: () => void }) {
  const [data] = usePoll<{ budgets: Suggested[] }>("/api/limits/suggested", 60_000);
  const { busy, error, run } = useAction();
  const open = (data?.budgets ?? []).filter((s) => !budgets.some((b) => b.app === s.app));
  if (open.length === 0) return null;
  return (
    <div className="mb-6 grid gap-2 text-sm">
      {open.map((s) => (
        <div key={s.app} className="flex flex-wrap items-center justify-between gap-3">
          {s.daily_usd === null ? (
            <span className="text-muted">
              {s.app}: we can suggest a budget after {s.days_needed} full days of spend ({s.full_days} so far).
            </span>
          ) : (
            <>
              <span>
                {s.app}: suggested budget <b>{usd(s.daily_usd)}</b> a day, 1.5 times its busiest of the last {s.full_days} full days (
                {usd(s.busiest_day_usd)}).
              </span>
              <button
                className="btn"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const budget = { ...emptyBudget, app: s.app, limit_nusd: Math.round((s.daily_usd ?? 0) * NUSD) };
                    await postJSON("/api/limits/budgets", { budget }, "PUT");
                    onSaved();
                  })
                }
              >
                Use this budget
              </button>
            </>
          )}
        </div>
      ))}
      {error && <ErrorText>{error}</ErrorText>}
    </div>
  );
}

export default function ControlPage() {
  const admin = useAdmin();
  const [apps, setApps] = useState<AppView[]>([]);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const [editing, setEditing] = useState<Budget>(emptyBudget);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [s, d] = await Promise.all([
        fetch(`/api/limits/state`, { cache: "no-store" }).then((r) => r.json()),
        fetch(`/api/control/decisions`, { cache: "no-store" }).then((r) => r.json()),
      ]);
      if (s.error) throw new Error(s.error);
      setApps(s.apps ?? []);
      setBudgets(s.budgets ?? []);
      setDecisions(d.decisions ?? []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "could not load");
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(load, 0);
    const id = setInterval(load, 2000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [load]);

  async function removeBudget(app: string) {
    if (!window.confirm(`Delete the budget for ${app}?`)) return;
    await fetch(`/api/limits/budgets?app=${encodeURIComponent(app)}`, { method: "DELETE" });
    load();
  }

  const waiting = new Map(decisions.filter((d) => d.status === "waiting").map((d) => [d.app, d]));

  return (
    <Page
      title="Decide what happens before the money runs out"
      intro={
        error ? (
          <span className="text-red-ink">Not updating: {error}</span>
        ) : (
          "Rules are checked every 2 seconds. At the limit, new AI calls wait for your answer."
        )
      }
    >
      <Section label="Apps">
        {apps.length === 0 ? (
          <p className="card text-sm text-muted">No apps yet. Connect an app, or add a budget below.</p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {apps.map((a) => (
              <AppCard key={a.app} a={a} decision={waiting.get(a.app)} onDone={load} />
            ))}
          </div>
        )}
      </Section>

      <Section label="Budgets">
        <div className="card">
        {budgets.length > 0 && (
          <div className="mb-6 overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>App</th>
                <th>Limit</th>
                <th>Warn</th>
                <th>At 100%</th>
                <th>No answer</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {budgets.map((b) => (
                <tr key={b.app}>
                  <td>{b.app === "*" ? "* (every app)" : b.app}</td>
                  <td>
                    {usd(b.limit_nusd / NUSD)} / {b.period}
                  </td>
                  <td>{b.warn_pct}%</td>
                  <td>
                    {b.at_limit === "hold" ? `hold ${b.hold_timeout_s}s and ask` : "stop"}
                  </td>
                  <td>{b.at_limit === "hold" ? b.on_timeout : "—"}</td>
                  <td className="!text-right">
                    {admin && (
                      <>
                        <button onClick={() => setEditing(b)} className="mr-3 underline">
                          Edit
                        </button>
                        <button onClick={() => removeBudget(b.app)} className="text-red-ink underline">
                          Delete
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
        {budgets.length === 0 && !admin && <p className="text-sm text-muted">No budgets yet.</p>}
        {admin && <SuggestedBudgets budgets={budgets} onSaved={load} />}
        {admin && <BudgetForm key={`${editing.app}:${editing.limit_nusd}:${editing.period}`} initial={editing} onSaved={() => { setEditing(emptyBudget); load(); }} />}
        </div>
      </Section>

      <LoopGuard apps={apps.map((a) => a.app)} />

      <Releases />

      <SpikeSettings />

      <History onChange={load} />
    </Page>
  );
}

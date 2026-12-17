"use client";

import { useCallback, useEffect, useState } from "react";
import SpikeSettings from "@/components/SpikeSettings";
import {
  type AppView,
  type Budget,
  type Decision,
  type Mode,
  NUSD,
  postJSON,
  savingText,
  usd,
} from "@/lib/types";

const TENANT = "dev";

const modeStyle: Record<Mode, string> = {
  normal: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  warning: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  holding: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
  stopped: "bg-zinc-200 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200",
};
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
  const manage = (body: object) => run(() => postJSON("/api/control/manage", { tenant: TENANT, app: a.app, ...body }));
  const resolve = (action: "continue" | "stop") =>
    run(() =>
      postJSON("/api/control/resolve", { tenant: TENANT, decision_id: decision?.decision_id ?? a.decision_id, action, add_usd: add }),
    );

  function switchModel() {
    const s = a.suggestion;
    if (!s) return;
    if (!window.confirm(`Switch ${a.app} from ${s.from} to ${s.to}?\n\n${savingText(s)}.`)) return;
    manage({ action: "switch_model", from: s.from, to: s.to });
  }

  return (
    <div className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-medium break-all">{a.app}</h3>
        <span className={`rounded px-2 py-0.5 text-xs font-medium ${modeStyle[a.mode]}`}>{modeLabel[a.mode]}</span>
      </div>

      {a.budget ? (
        <>
          <div className="mt-3 flex justify-between text-sm tabular-nums">
            <span>
              {usd(a.spend_nusd / NUSD)} of {usd(limitUsd)} {a.budget.period === "day" ? "today" : "this month"}
            </span>
            <span>{pct.toFixed(0)}%</span>
          </div>
          <div className="mt-1 h-2 rounded bg-zinc-100 dark:bg-zinc-800">
            <div
              className={`h-2 rounded ${pct >= 100 ? "bg-red-600" : pct >= a.budget.warn_pct ? "bg-amber-500" : "bg-emerald-600"}`}
              style={{ width: `${Math.min(pct, 100)}%` }}
            />
          </div>
          <p className="mt-1 text-xs text-zinc-500">
            Warn at {a.budget.warn_pct}% · at 100%: {a.budget.at_limit === "hold" ? "hold and ask" : "stop"}
            {a.budget.app === "*" && " · default budget"} · rule: {a.reasons.join(", ") || "—"}
          </p>
        </>
      ) : (
        <p className="mt-2 text-sm text-zinc-500">No budget: unrestricted.</p>
      )}

      {Object.entries(a.model_switch).map(([from, to]) => (
        <div key={from} className="mt-3 flex items-center justify-between gap-2 text-sm">
          <span className="break-all">
            Using <b>{to}</b> instead of {from}
          </span>
          <button disabled={busy} onClick={() => manage({ action: "switch_model", from, to: null })} className="text-xs underline">
            Undo
          </button>
        </div>
      ))}

      {a.suggestion && a.mode !== "holding" && (
        <div className="mt-3 rounded-md bg-amber-50 p-2 text-sm dark:bg-amber-950">
          Cheaper option: {a.suggestion.to} ({savingText(a.suggestion)}).{" "}
          <button disabled={busy} onClick={switchModel} className="font-medium underline">
            Switch…
          </button>
        </div>
      )}

      {a.mode === "holding" && (
        <div className="mt-3 rounded-md border border-red-300 p-3 text-sm dark:border-red-900">
          <p className="font-medium">Budget reached. New AI calls are on hold.</p>
          {a.hold_until_ms && (
            <p className="mt-1 text-zinc-600 dark:text-zinc-400">
              If nobody decides in <Countdown until={a.hold_until_ms} />, the default applies:{" "}
              <b>{a.budget?.on_timeout === "continue" ? "continue (raise limit by half)" : "stop"}</b>.
            </p>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1">
              Raise limit by $
              <input
                type="number"
                min={0}
                step="any"
                value={add}
                onChange={(e) => setAdd(Number(e.target.value))}
                className="w-28 rounded border border-zinc-300 bg-transparent px-1 py-0.5 dark:border-zinc-700"
              />
            </label>
            <button
              disabled={busy || !(add > 0)}
              onClick={() => resolve("continue")}
              className="rounded bg-emerald-600 px-3 py-1 font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              Continue
            </button>
            <button
              disabled={busy}
              onClick={() => resolve("stop")}
              className="rounded bg-red-600 px-3 py-1 font-medium text-white hover:bg-red-700 disabled:opacity-50"
            >
              Stop
            </button>
          </div>
        </div>
      )}

      {a.mode === "stopped" && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-zinc-600 dark:text-zinc-400">
            {a.stopped_by_owner ? "Stopped by the owner." : "Stopped: budget reached."}
          </span>
          {a.stopped_by_owner && a.spend_bp < 10000 ? (
            <button disabled={busy} onClick={() => manage({ action: "resume" })} className="rounded border px-2 py-0.5">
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
                className="w-28 rounded border border-zinc-300 bg-transparent px-1 py-0.5 dark:border-zinc-700"
              />
              <button
                disabled={busy || !(add > 0)}
                onClick={() => manage({ action: "raise_limit", add_usd: add })}
                className="rounded border px-2 py-0.5"
              >
                Raise limit and resume
              </button>
            </>
          )}
        </div>
      )}
      {a.mode !== "stopped" && a.mode !== "holding" && a.budget && (
        <button disabled={busy} onClick={() => manage({ action: "stop" })} className="mt-3 text-xs text-red-600 underline">
          Stop this app&apos;s AI calls
        </button>
      )}
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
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
        { tenant: TENANT, budget: { ...b, limit_nusd: Math.round(limit * NUSD), suggest_model: b.suggest_model || null } },
        "PUT",
      );
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "save failed");
    }
  }

  const field = "rounded border border-zinc-300 bg-transparent px-2 py-1 dark:border-zinc-700";
  return (
    <form onSubmit={save} className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
      <label className="flex flex-col gap-1">
        App (* = every app)
        <input className={field} value={b.app} onChange={(e) => setB({ ...b, app: e.target.value })} required />
      </label>
      <label className="flex flex-col gap-1">
        Period
        <select className={field} value={b.period} onChange={(e) => setB({ ...b, period: e.target.value as Budget["period"] })}>
          <option value="day">Daily</option>
          <option value="month">Monthly</option>
        </select>
      </label>
      <label className="flex flex-col gap-1">
        Limit (USD)
        <input className={field} type="number" min={0} step="any" value={limitUsd} onChange={(e) => setLimitUsd(e.target.value)} />
      </label>
      <label className="flex flex-col gap-1">
        Warn at (%)
        <input className={field} type="number" min={1} max={100} value={b.warn_pct} onChange={(e) => setB({ ...b, warn_pct: Number(e.target.value) })} />
      </label>
      <label className="flex flex-col gap-1">
        At 100%
        <select className={field} value={b.at_limit} onChange={(e) => setB({ ...b, at_limit: e.target.value as Budget["at_limit"] })}>
          <option value="hold">Hold calls and ask me</option>
          <option value="stop">Stop calls</option>
        </select>
      </label>
      <label className="flex flex-col gap-1">
        Wait for my answer (seconds)
        <input className={field} type="number" min={10} max={86400} value={b.hold_timeout_s} onChange={(e) => setB({ ...b, hold_timeout_s: Number(e.target.value) })} />
      </label>
      <label className="flex flex-col gap-1">
        If I don&apos;t answer
        <select className={field} value={b.on_timeout} onChange={(e) => setB({ ...b, on_timeout: e.target.value as Budget["on_timeout"] })}>
          <option value="stop">Stop</option>
          <option value="continue">Continue (raise limit by half)</option>
        </select>
      </label>
      <label className="flex flex-col gap-1">
        Cheaper model to suggest (optional)
        <input className={field} value={b.suggest_model ?? ""} placeholder="e.g. deepseek-ai/deepseek-v4.1-flash-1017" onChange={(e) => setB({ ...b, suggest_model: e.target.value })} />
      </label>
      <div className="flex items-center gap-3 sm:col-span-2 lg:col-span-4">
        <button type="submit" className="rounded bg-blue-600 px-3 py-1.5 font-medium text-white hover:bg-blue-700">
          Save budget
        </button>
        {error && <span className="text-red-600">{error}</span>}
      </div>
    </form>
  );
}

export default function ControlPage() {
  const [apps, setApps] = useState<AppView[]>([]);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const [editing, setEditing] = useState<Budget>(emptyBudget);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [s, d] = await Promise.all([
        fetch(`/api/limits/state?tenant=${TENANT}`, { cache: "no-store" }).then((r) => r.json()),
        fetch(`/api/control/decisions?tenant=${TENANT}`, { cache: "no-store" }).then((r) => r.json()),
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
    await fetch(`/api/limits/budgets?tenant=${TENANT}&app=${encodeURIComponent(app)}`, { method: "DELETE" });
    load();
  }

  const waiting = new Map(decisions.filter((d) => d.status === "waiting").map((d) => [d.app, d]));
  const history = decisions.filter((d) => d.status !== "waiting").sort((x, y) => (y.resolved_by ? 1 : 0) - (x.resolved_by ? 1 : 0));

  return (
    <main className="mx-auto w-full max-w-6xl px-6 py-8">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold">Control</h1>
        <p className="text-sm text-zinc-500">
          Budgets and what happens when they run out. Rules are checked with Cedar every 2 seconds.
          {error && <span className="ml-2 text-red-600">Not updating: {error}</span>}
        </p>
      </header>

      <section>
        <h2 className="mb-3 font-medium">Apps</h2>
        {apps.length === 0 ? (
          <p className="text-sm text-zinc-500">No apps yet. Send a request through the proxy, or add a budget below.</p>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {apps.map((a) => (
              <AppCard key={a.app} a={a} decision={waiting.get(a.app)} onDone={load} />
            ))}
          </div>
        )}
      </section>

      <section className="mt-8 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
        <h2 className="mb-3 font-medium">Budgets</h2>
        {budgets.length > 0 && (
          <table className="mb-4 w-full text-sm">
            <thead className="text-left text-zinc-500">
              <tr>
                <th className="pb-2 font-normal">App</th>
                <th className="pb-2 font-normal">Limit</th>
                <th className="pb-2 font-normal">Warn</th>
                <th className="pb-2 font-normal">At 100%</th>
                <th className="pb-2 font-normal">No answer</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {budgets.map((b) => (
                <tr key={b.app} className="border-t border-zinc-100 dark:border-zinc-900">
                  <td className="py-1.5">{b.app === "*" ? "* (every app)" : b.app}</td>
                  <td className="py-1.5 tabular-nums">
                    {usd(b.limit_nusd / NUSD)} / {b.period}
                  </td>
                  <td className="py-1.5">{b.warn_pct}%</td>
                  <td className="py-1.5">
                    {b.at_limit === "hold" ? `hold ${b.hold_timeout_s}s and ask` : "stop"}
                  </td>
                  <td className="py-1.5">{b.at_limit === "hold" ? b.on_timeout : "—"}</td>
                  <td className="py-1.5 text-right">
                    <button onClick={() => setEditing(b)} className="mr-3 underline">
                      Edit
                    </button>
                    <button onClick={() => removeBudget(b.app)} className="text-red-600 underline">
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <BudgetForm key={`${editing.app}:${editing.limit_nusd}:${editing.period}`} initial={editing} onSaved={() => { setEditing(emptyBudget); load(); }} />
      </section>

      <SpikeSettings />

      {history.length > 0 && (
        <section className="mt-8 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
          <h2 className="mb-3 font-medium">Past decisions</h2>
          <ul className="space-y-1 text-sm">
            {history.slice(0, 10).map((d) => (
              <li key={d.decision_id}>
                {d.app}: <b>{d.status}</b> by {d.resolved_by ?? "—"}
                {d.added_usd ? `, limit raised by ${usd(d.added_usd)}` : ""}
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}

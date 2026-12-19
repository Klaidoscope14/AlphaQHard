"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Pencil, Plus, Repeat, Trash2, Undo2 } from "lucide-react";
import History from "@/components/History";
import LoopGuard from "@/components/LoopGuard";
import { useAdmin } from "@/components/Me";
import Releases from "@/components/Releases";
import SpikeSettings from "@/components/SpikeSettings";
import { usePoll, useAction } from "@/lib/poll";
import { ErrorText, Unavailable } from "@/components/ui";
import Gauge from "@/components/Gauge";
import StatusBadge from "@/components/StatusBadge";
import { OPEN_HOLD_EVENT } from "@/components/HoldDialog";
import { openSwitch } from "@/components/SwitchModelDialog";
import { type AppView, type Budget, type Decision, NUSD, canSwitch, postJSON, savingText, waitingText } from "@/lib/types";
import { duration, modelName, money } from "@/lib/format";


const btn = "inline-flex min-h-10 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium disabled:opacity-50";
const primaryBtn = `${btn} bg-primary text-primary-foreground hover:bg-primary-hover`;
const ghostBtn = `${btn} border border-border-input hover:bg-surface-muted`;

/** Budget rule as a sentence Maya would say. */
function atLimitText(b: Budget): string {
  return b.at_limit === "hold" ? `Hold up to ${duration(b.hold_timeout_s)} and ask me` : "Stop calls";
}
function noAnswerText(b: Budget): string {
  if (b.at_limit !== "hold") return "—";
  return b.on_timeout === "continue" ? "Continue (+50%)" : "Stop";
}
const appLabel = (app: string) => (app === "*" ? "Every app (default)" : app);

function Countdown({ until }: { until: number }) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, []);
  if (!now) return <span className="tabular-nums">–:––</span>;
  const s = Math.max(0, Math.round((until - now) / 1000));
  return (
    <span className="tabular-nums">
      {Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}
    </span>
  );
}

function AppCard({ a, decision, onDone }: { a: AppView; decision?: Decision; onDone: () => void }) {
  const limitUsd = a.limit_nusd / NUSD;
  const admin = useAdmin();
  const [busy, setBusy] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function manage(body: object) {
    setBusy(true);
    setError(null);
    try {
      await postJSON("/api/control/manage", { app: a.app, ...body });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "failed");
    } finally {
      setBusy(false);
      setConfirmStop(false);
    }
  }

  return (
    <div className="flex flex-col gap-3 panel p-5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="truncate font-medium">
          <Link href={`/apps/${encodeURIComponent(a.app)}`} className="hover:text-primary hover:underline">
            {a.app}
          </Link>
        </h3>
        <StatusBadge status={a.mode} />
      </div>

      {a.budget ? (
        <div>
          <Gauge label={`${a.app} budget used`} spent={a.spend_nusd / NUSD} limit={limitUsd} period={a.budget.period} mode={a.mode} />
          <p className="mt-3 text-xs text-muted">
            Warns at {a.budget.warn_pct}% · at the limit: {atLimitText(a.budget).toLowerCase()}
            {a.budget.app === "*" && " · uses the default budget"}
          </p>
        </div>
      ) : (
        <p className="text-sm text-muted">No budget: this app can spend without limit.</p>
      )}

      {Object.entries(a.model_switch).map(([from, to]) => (
        <div key={from} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-muted p-3 text-sm">
          <span className="min-w-0 break-all">
            Using <b>{modelName(to)}</b> instead of {modelName(from)}
          </span>
          {admin && (
            <button disabled={busy} onClick={() => manage({ action: "switch_model", from, to: null })} className={ghostBtn}>
              <Undo2 aria-hidden className="size-4" /> Undo
            </button>
          )}
        </div>
      ))}

      {admin && a.suggestion && a.mode !== "holding" && (
        <div className="flex flex-col gap-2 rounded-lg border border-warning/30 bg-warning-subtle p-3 text-sm">
          <span>
            Another model: <b className="break-all">{modelName(a.suggestion.to)}</b> ({savingText(a.suggestion)}).
          </span>
          <button disabled={busy} onClick={() => openSwitch({ app: a.app, suggestion: a.suggestion!, onDone })} className={`${primaryBtn} self-start`}>
            <Repeat aria-hidden className="size-4" /> {canSwitch(a.suggestion) ? "Review switch" : "Review"}
          </button>
        </div>
      )}

      {a.mode === "holding" && (
        <div className="flex flex-col gap-2 rounded-lg border border-hold/40 bg-hold-subtle p-3 text-sm">
          <p className="font-medium">
            Budget reached.{" "}
            {a.waiting_calls !== undefined
              ? `${waitingText(a.waiting_calls)} for ${admin ? "your" : "an admin's"} answer.`
              : `New AI calls are waiting for ${admin ? "your" : "an admin's"} answer.`}
          </p>
          {a.hold_until_ms && (
            <p>
              In <Countdown until={a.hold_until_ms} /> the default applies:{" "}
              <b>{a.budget?.on_timeout === "continue" ? "continue (+50%)" : "stop"}</b>.
            </p>
          )}
          <button
            onClick={() => window.dispatchEvent(new CustomEvent(OPEN_HOLD_EVENT, { detail: decision?.decision_id ?? a.decision_id }))}
            className={`${admin ? primaryBtn : ghostBtn} self-start`}
          >
            {admin ? "Decide" : "See details"}
          </button>
        </div>
      )}

      {a.mode === "stopped" && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted">
            {a.stopped_by_owner ? "Stopped by you. New calls get a budget error." : "Stopped: budget reached. New calls get a budget error."}
          </span>
          {!admin ? null : a.stopped_by_owner && a.spend_bp < 10000 ? (
            <button disabled={busy} onClick={() => manage({ action: "resume" })} className={ghostBtn}>
              Resume
            </button>
          ) : (
            <button disabled={busy} onClick={() => manage({ action: "raise_limit", add_usd: limitUsd * 0.5 })} className={ghostBtn}>
              Raise limit to {money(limitUsd * 1.5)} and resume
            </button>
          )}
        </div>
      )}

      {admin && a.mode !== "stopped" && a.mode !== "holding" && a.budget && (
        <div className="mt-auto pt-1">
          {confirmStop ? (
            <div role="group" aria-label="Confirm stop" className="flex flex-wrap items-center gap-2 rounded-lg border border-destructive/40 p-3 text-sm">
              <span className="w-full">Stop all AI calls from {a.app}? New calls get a budget error until you resume or a new {a.budget.period} starts.</span>
              <button disabled={busy} onClick={() => manage({ action: "stop" })} className={`${btn} bg-destructive text-white hover:bg-destructive-hover`}>
                Stop calls
              </button>
              <button onClick={() => setConfirmStop(false)} className={ghostBtn}>
                Cancel
              </button>
            </div>
          ) : (
            <button onClick={() => setConfirmStop(true)} className="min-h-10 text-sm text-critical underline underline-offset-4">
              Stop this app&apos;s AI calls…
            </button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-critical">
          {error}
        </p>
      )}
    </div>
  );
}

const PRESETS: { label: string; period: Budget["period"]; usd: number }[] = [
  { label: "Daily $5", period: "day", usd: 5 },
  { label: "Daily $50", period: "day", usd: 50 },
  { label: "Monthly $500", period: "month", usd: 500 },
];

const newBudget: Budget = {
  app: "",
  period: "day",
  limit_nusd: 5 * NUSD,
  warn_pct: 80,
  at_limit: "hold",
  hold_timeout_s: 300,
  on_timeout: "stop",
  suggest_model: null,
};

function BudgetForm({ initial, apps, onSaved, onCancel }: { initial: Budget; apps: string[]; onSaved: () => void; onCancel: () => void }) {
  const [b, setB] = useState(initial);
  const [limitUsd, setLimitUsd] = useState(String(initial.limit_nusd / NUSD));
  const [waitMin, setWaitMin] = useState(String(Math.max(1, Math.round(initial.hold_timeout_s / 60))));
  const [error, setError] = useState<string | null>(null);
  const editing = initial.app !== "";

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const limit = Number(limitUsd);
    const mins = Number(waitMin);
    if (!b.app) return setError("Choose which app this budget is for.");
    if (!(limit > 0)) return setError("The limit must be more than $0.");
    if (!(mins >= 1 && mins <= 1440)) return setError("Wait between 1 and 1,440 minutes.");
    try {
      await postJSON(
        "/api/limits/budgets",
        {
          budget: { ...b, limit_nusd: Math.round(limit * NUSD), hold_timeout_s: Math.round(mins * 60), suggest_model: b.suggest_model || null },
        },
        "PUT",
      );
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "save failed");
    }
  }

  const field = "h-11 rounded-md border border-border-input bg-transparent px-3";
  const preview =
    `${b.app ? appLabel(b.app) : "The app you choose"}: up to ${money(Number(limitUsd) || 0)} per ${b.period}. Warn at ${b.warn_pct}%. ` +
    (b.at_limit === "hold"
      ? `At the limit, hold new calls and ask me; if I don't answer in ${waitMin || "?"} min, ${b.on_timeout === "continue" ? "continue with 50% more" : "stop"}.`
      : "At the limit, stop new calls.");

  return (
    <form onSubmit={save} className="flex flex-col gap-4 rounded-xl border border-primary/40 bg-surface p-5 text-sm">
      <h3 className="text-base font-medium">{editing ? `Edit budget · ${appLabel(initial.app)}` : "New budget"}</h3>
      {!editing && (
        <label className="flex flex-col gap-1">
          App
          <select className={field} value={b.app} onChange={(e) => setB({ ...b, app: e.target.value })}>
            <option value="">Choose…</option>
            <option value="*">Every app (default)</option>
            {apps.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="flex flex-wrap gap-2" role="group" aria-label="Presets">
        {PRESETS.map((p) => {
          const on = b.period === p.period && Number(limitUsd) === p.usd;
          return (
            <button
              type="button"
              key={p.label}
              aria-pressed={on}
              onClick={() => {
                setB({ ...b, period: p.period });
                setLimitUsd(String(p.usd));
              }}
              className={`min-h-10 rounded-md border px-3 ${on ? "border-primary bg-primary-subtle font-medium text-primary" : "border-border-input hover:bg-surface-muted"}`}
            >
              {p.label}
            </button>
          );
        })}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          Limit (USD)
          <span className="flex gap-2">
            <input className={`${field} min-w-0 flex-1`} inputMode="decimal" value={limitUsd} onChange={(e) => setLimitUsd(e.target.value)} />
            <select aria-label="Budget period" className={field} value={b.period} onChange={(e) => setB({ ...b, period: e.target.value as Budget["period"] })}>
              <option value="day">per day</option>
              <option value="month">per month</option>
            </select>
          </span>
        </label>
        <label className="flex flex-col gap-1">
          Warn me at (%)
          <input className={field} type="number" min={1} max={100} value={b.warn_pct} onChange={(e) => setB({ ...b, warn_pct: Number(e.target.value) })} />
          <span className="text-xs text-muted">The warning also names a cheaper model if a cost test found one, or one worth testing.</span>
        </label>
        <label className="flex flex-col gap-1">
          When the limit is reached
          <select className={field} value={b.at_limit} onChange={(e) => setB({ ...b, at_limit: e.target.value as Budget["at_limit"] })}>
            <option value="hold">Hold calls and ask me</option>
            <option value="stop">Stop calls straight away</option>
          </select>
        </label>
        {b.at_limit === "hold" && (
          <label className="flex flex-col gap-1">
            If I don&apos;t answer within
            <span className="flex items-center gap-2">
              <input aria-label="Minutes to wait for an answer" className={`${field} w-20`} inputMode="numeric" value={waitMin} onChange={(e) => setWaitMin(e.target.value)} />
              <span>min, then</span>
              <select aria-label="If nobody answers" className={`${field} min-w-0 flex-1`} value={b.on_timeout} onChange={(e) => setB({ ...b, on_timeout: e.target.value as Budget["on_timeout"] })}>
                <option value="stop">stop</option>
                <option value="continue">continue (+50%)</option>
              </select>
            </span>
            <span className="text-xs text-muted">
              Each call waits 5 minutes at most, and only as long as your app does. Set your app&apos;s timeout above 5 minutes to make use of it.
            </span>
          </label>
        )}
      </div>
      <details className="text-sm">
        <summary className="min-h-10 cursor-pointer py-2 text-muted">Advanced: model to suggest at the warning</summary>
        <input
          aria-label="Model to suggest at the warning"
          className={`${field} mt-1 w-full`}
          value={b.suggest_model ?? ""}
          placeholder="e.g. deepseek-ai/deepseek-v4.1-flash-1017"
          onChange={(e) => setB({ ...b, suggest_model: e.target.value })}
        />
      </details>
      <p className="rounded-lg bg-surface-muted p-3" aria-live="polite">
        {preview}
      </p>
      {error && (
        <p role="alert" className="text-critical">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryBtn}>
          Save budget
        </button>
        <button type="button" onClick={onCancel} className={ghostBtn}>
          Cancel
        </button>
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
    <div className="mt-4 grid gap-2 border-t border-border pt-4 text-sm">
      {open.map((s) => (
        <div key={s.app} className="flex flex-wrap items-center justify-between gap-3">
          {s.daily_usd === null ? (
            <span className="text-muted">
              {s.app}: we can suggest a budget after {s.days_needed} full days of spend ({s.full_days} so far).
            </span>
          ) : (
            <>
              <span>
                {s.app}: suggested budget <b>{money(s.daily_usd)}</b> a day, 1.5 times its busiest of the last {s.full_days} full days (
                {money(s.busiest_day_usd)}).
              </span>
              <button
                className={ghostBtn}
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const budget = { ...newBudget, app: s.app, limit_nusd: Math.round((s.daily_usd ?? 0) * NUSD) };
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
  const [apps, setApps] = useState<AppView[] | null>(null);
  // Null until they are read: "no budgets" must never be a guess.
  const [budgets, setBudgets] = useState<Budget[] | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const [editing, setEditing] = useState<Budget | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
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
    setDeleteError(null);
    const r = await fetch(`/api/limits/budgets?app=${encodeURIComponent(app)}`, { method: "DELETE" }).catch(() => null);
    if (!r?.ok) {
      const why = await r?.json().catch(() => null);
      setDeleteError(`The budget for ${appLabel(app)} was not deleted: ${why?.error ?? "the service did not answer"}.`);
    }
    setConfirmDelete(null);
    load();
  }

  const waiting = new Map(decisions.filter((d) => d.status === "waiting").map((d) => [d.app, d]));
  const history = decisions.filter((d) => d.status !== "waiting");
  const decidedBy = (d: Decision) => (d.resolved_by === "timeout" ? "the default (no answer)" : d.resolved_by ?? "—");

  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Control</h1>
          <p className="text-sm text-muted">Budgets for each app, and what happens when one runs out.</p>
          {error && <p className="mt-1 text-sm text-critical">Not updating: {error}</p>}
        </div>
        {admin && !editing && (
          <button onClick={() => setEditing(newBudget)} className={primaryBtn}>
            <Plus aria-hidden className="size-4" /> New budget
          </button>
        )}
      </header>

      {editing && (
        <div className="mb-6">
          <BudgetForm
            key={`${editing.app}:${editing.limit_nusd}:${editing.period}`}
            initial={editing}
            apps={(apps ?? []).map((a) => a.app).filter((a) => !budgets?.some((b) => b.app === a))}
            onSaved={() => {
              setEditing(null);
              load();
            }}
            onCancel={() => setEditing(null)}
          />
        </div>
      )}

      <section aria-labelledby="apps-h">
        <h2 id="apps-h" className="mb-3 font-medium">
          Apps
        </h2>
        {apps === null && error ? (
          <Unavailable what="Your apps" />
        ) : apps === null ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" aria-busy="true">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-44 animate-pulse rounded-xl bg-surface-muted" />
            ))}
          </div>
        ) : apps.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border-input p-6 text-sm text-muted">
            No apps yet. Connect an AI app on the Connect page; it shows up here after its first call.
          </p>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {apps.map((a) => (
              <AppCard key={a.app} a={a} decision={waiting.get(a.app)} onDone={load} />
            ))}
          </div>
        )}
      </section>

      <section aria-labelledby="budgets-h" className="mt-8 panel p-5">
        <h2 id="budgets-h" className="mb-3 font-medium">
          Budgets
        </h2>
        {deleteError && <ErrorText>{deleteError}</ErrorText>}
        {budgets === null ? (
          error ? (
            <p className="text-sm text-critical">Budgets could not be loaded. The ones you set still apply to your apps.</p>
          ) : (
            <div className="h-24 animate-pulse rounded-lg bg-surface-muted" aria-busy="true" />
          )
        ) : budgets.length === 0 ? (
          <p className="text-sm text-muted">No budgets yet. Apps can spend without limit.</p>
        ) : (
          <div className="relative max-h-96 min-w-0 overflow-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="text-left text-muted">
                <tr>
                  <th className="pb-2 font-normal">App</th>
                  <th className="pb-2 text-right font-normal">Limit</th>
                  <th className="pb-2 text-right font-normal">Warn at</th>
                  <th className="pb-2 pl-4 font-normal">At the limit</th>
                  <th className="pb-2 font-normal">If no answer</th>
                  <th className="pb-2">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {budgets.map((b) => (
                  <tr key={b.app} className="border-t border-border">
                    <td className="py-2">{appLabel(b.app)}</td>
                    <td className="py-2 text-right tabular-nums">
                      {money(b.limit_nusd / NUSD)} / {b.period}
                    </td>
                    <td className="py-2 text-right tabular-nums">{b.warn_pct}%</td>
                    <td className="py-2 pl-4">{atLimitText(b)}</td>
                    <td className="py-2">{noAnswerText(b)}</td>
                    <td className="py-2 text-right">
                      {!admin ? null : confirmDelete === b.app ? (
                        <span className="inline-flex items-center gap-2">
                          <span>Delete?</span>
                          <button onClick={() => removeBudget(b.app)} className={`${btn} bg-destructive text-white hover:bg-destructive-hover`}>
                            Delete
                          </button>
                          <button onClick={() => setConfirmDelete(null)} className={ghostBtn}>
                            Keep
                          </button>
                        </span>
                      ) : (
                        <span className="inline-flex gap-1">
                          <button onClick={() => setEditing(b)} aria-label={`Edit budget for ${appLabel(b.app)}`} className="flex size-10 items-center justify-center rounded-md hover:bg-surface-muted">
                            <Pencil aria-hidden className="size-4" />
                          </button>
                          <button
                            onClick={() => setConfirmDelete(b.app)}
                            aria-label={`Delete budget for ${appLabel(b.app)}`}
                            className="flex size-10 items-center justify-center rounded-md text-destructive hover:bg-critical-subtle"
                          >
                            <Trash2 aria-hidden className="size-4" />
                          </button>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {admin && budgets && <SuggestedBudgets budgets={budgets} onSaved={load} />}
      </section>

      {history.length > 0 && (
        <section aria-labelledby="past-h" className="mt-8 panel p-5">
          <h2 id="past-h" className="mb-3 font-medium">
            Past decisions
          </h2>
          <ul className="space-y-1 text-sm">
            {history.slice(0, 10).map((d) => (
              <li key={d.decision_id}>
                {d.app}: <b>{d.status === "continued" ? "continued" : "stopped"}</b> by {decidedBy(d)}
                {d.added_usd ? `, limit raised by ${money(d.added_usd)}` : ""}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="mt-8">
        <LoopGuard apps={(apps ?? []).map((a) => a.app)} />
        <Releases />
      </div>

      <SpikeSettings />

      <div className="mt-8">
        <History onChange={load} />
      </div>
    </main>
  );
}

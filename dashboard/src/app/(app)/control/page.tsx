"use client";

import { every, forget, read } from "@/lib/live";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pencil, Plus, Repeat, Undo2 } from "lucide-react";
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

/** What happens when the budget runs out, in one or two sentences. */
function ruleText(b: Budget): string {
  if (b.at_limit !== "hold") return "When it runs out, new calls are stopped.";
  return `When it runs out, new calls wait and we ask you. No answer in ${duration(b.hold_timeout_s)}? ${b.on_timeout === "continue" ? "The budget goes up by 50%." : "Calls stop."}`;
}
const appLabel = (app: string) => (app === "*" ? "Every other app" : app);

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

function AppCard({ a, decision, onDone, onEdit }: { a: AppView; decision?: Decision; onDone: () => void; onEdit: () => void }) {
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
        {(a.budget || a.mode !== "normal") && (
          <StatusBadge status={a.mode} label={a.mode === "holding" ? "Waiting for you" : a.mode === "warning" ? "Nearly used up" : undefined} />
        )}
      </div>

      {a.budget ? (
        <div>
          <Gauge label={`${a.app} budget used`} spent={a.spend_nusd / NUSD} limit={limitUsd} period={a.budget.period} mode={a.mode} />
          {a.mode !== "holding" && a.mode !== "stopped" && <p className="mt-4 text-sm text-muted">{ruleText(a.budget)}</p>}
        </div>
      ) : (
        <p className="text-sm text-muted">No budget yet. This app can spend without a limit.</p>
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
            {a.suggestion.known?.measured?.verdict === "cheaper" ? (
              <>
                <b className="break-all">{modelName(a.suggestion.to)}</b> cost {a.suggestion.known.measured.saving_pct.toFixed(0)}% less in a test on this
                app&apos;s calls.
              </>
            ) : (
              <>
                You could try <b className="break-all">{modelName(a.suggestion.to)}</b>: {savingText(a.suggestion)}.
              </>
            )}
          </span>
          <button disabled={busy} onClick={() => openSwitch({ app: a.app, suggestion: a.suggestion!, onDone })} className={`${primaryBtn} self-start`}>
            <Repeat aria-hidden className="size-4" /> {canSwitch(a.suggestion) ? "See the switch" : "Take a look"}
          </button>
        </div>
      )}

      {a.mode === "holding" && (
        <div className="flex flex-col gap-2 rounded-lg border border-hold/40 bg-hold-subtle p-3 text-sm">
          <p className="font-medium">{a.waiting_calls ? `${waitingText(a.waiting_calls)}.` : "New AI calls are waiting."}</p>
          {a.hold_until_ms && (
            <p>
              No answer in <Countdown until={a.hold_until_ms} />? {a.budget?.on_timeout === "continue" ? "The budget goes up by 50%." : "Calls stop."}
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
            {a.stopped_by_owner ? "You stopped this app. Its AI calls get an error." : "The budget ran out, so its AI calls get an error."}
          </span>
          {!admin ? null : a.stopped_by_owner && a.spend_bp < 10000 ? (
            <button disabled={busy} onClick={() => manage({ action: "resume" })} className={ghostBtn}>
              Start again
            </button>
          ) : (
            <button disabled={busy} onClick={() => manage({ action: "raise_limit", add_usd: limitUsd * 0.5 })} className={ghostBtn}>
              Raise to {money(limitUsd * 1.5)} and start again
            </button>
          )}
        </div>
      )}

      {admin && !confirmStop && (
        <div className="mt-auto flex flex-wrap items-center justify-between gap-x-4 pt-2">
          <button onClick={onEdit} className={ghostBtn}>
            <Pencil aria-hidden className="size-4" /> {a.budget ? "Change budget" : "Set a budget"}
          </button>
          {a.mode !== "stopped" && a.mode !== "holding" && a.budget && (
            <button onClick={() => setConfirmStop(true)} className="min-h-10 text-sm text-muted underline underline-offset-4 hover:text-critical">
              Stop this app
            </button>
          )}
        </div>
      )}
      {confirmStop && (
        <div role="group" aria-label="Confirm stop" className="mt-auto flex flex-wrap items-center gap-2 rounded-lg border border-destructive/40 p-3 text-sm">
          <span className="w-full">
            Stop all AI calls from {a.app}? They get an error until you start it again, or until the next {a.budget?.period ?? "day"}.
          </span>
          <button disabled={busy} onClick={() => manage({ action: "stop" })} className={`${btn} bg-destructive text-white hover:bg-destructive-hover`}>
            Stop it
          </button>
          <button onClick={() => setConfirmStop(false)} className={ghostBtn}>
            Cancel
          </button>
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

function BudgetForm({ initial, saved, apps, onSaved, onCancel }: { initial: Budget; saved: boolean; apps: string[]; onSaved: () => void; onCancel: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  const [removing, setRemoving] = useState(false);
  useEffect(() => {
    const d = box.current;
    if (d && !d.open) d.showModal();
  }, []);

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

  async function remove() {
    setError(null);
    const r = await fetch(`/api/limits/budgets?app=${encodeURIComponent(b.app)}`, { method: "DELETE" }).catch(() => null);
    forget();
    if (r?.ok) return onSaved();
    const why = await r?.json().catch(() => null);
    setError(`It was not removed: ${why?.error ?? "the service did not answer"}.`);
  }

  const field = "h-11 rounded-md border border-border-input bg-transparent px-3";
  return (
    <dialog
      ref={box}
      onClose={onCancel}
      aria-labelledby="budget-form-h"
      className="m-auto max-h-[calc(100dvh-2rem)] w-[min(34rem,calc(100vw-2rem))] overflow-y-auto border border-border bg-surface p-6 text-foreground backdrop:bg-black/60"
    >
    <form onSubmit={save} className="flex flex-col gap-5 text-sm">
      <h2 id="budget-form-h" className="text-2xl font-medium">
        {editing ? `Budget for ${initial.app === "*" ? "every other app" : initial.app}` : "Add a budget"}
      </h2>
      {!editing && (
        <label className="flex flex-col gap-1">
          App
          <select className={field} value={b.app} onChange={(e) => setB({ ...b, app: e.target.value })}>
            <option value="">Choose…</option>
            <option value="*">Every app without its own budget</option>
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
      <div className="grid gap-5">
        <label className="flex flex-col gap-1">
          It may spend, in dollars
          <span className="flex gap-2">
            <input className={`${field} min-w-0 flex-1`} inputMode="decimal" value={limitUsd} onChange={(e) => setLimitUsd(e.target.value)} />
            <select aria-label="Budget period" className={field} value={b.period} onChange={(e) => setB({ ...b, period: e.target.value as Budget["period"] })}>
              <option value="day">per day</option>
              <option value="month">per month</option>
            </select>
          </span>
        </label>
        <label className="flex flex-col gap-1">
          When it runs out
          <select className={field} value={b.at_limit} onChange={(e) => setB({ ...b, at_limit: e.target.value as Budget["at_limit"] })}>
            <option value="hold">Let new calls wait, and ask me</option>
            <option value="stop">Stop new calls right away</option>
          </select>
        </label>
        {b.at_limit === "hold" && (
          <label className="flex flex-col gap-1">
            If I don&apos;t answer within
            <span className="flex items-center gap-2">
              <input aria-label="Minutes to wait for an answer" className={`${field} w-20`} inputMode="numeric" value={waitMin} onChange={(e) => setWaitMin(e.target.value)} />
              <span>minutes,</span>
              <select aria-label="If nobody answers" className={`${field} min-w-0 flex-1`} value={b.on_timeout} onChange={(e) => setB({ ...b, on_timeout: e.target.value as Budget["on_timeout"] })}>
                <option value="stop">stop the calls</option>
                <option value="continue">raise the budget by 50%</option>
              </select>
            </span>
            <span className="text-xs text-muted">
              A single call waits 5 minutes at most. Set your app&apos;s own timeout above that, or it gives up sooner.
            </span>
          </label>
        )}
      </div>
      <details className="text-sm">
        <summary className="min-h-10 cursor-pointer py-2 text-muted">More options</summary>
        <div className="mt-2 grid gap-4">
          <label className="flex flex-col gap-1">
            Warn me when this much is used (%)
            <input className={field} type="number" min={1} max={100} value={b.warn_pct} onChange={(e) => setB({ ...b, warn_pct: Number(e.target.value) })} />
          </label>
          <label className="flex flex-col gap-1">
            Model to suggest in that warning
            <input
              className={field}
              value={b.suggest_model ?? ""}
              placeholder="Leave empty and we pick one"
              onChange={(e) => setB({ ...b, suggest_model: e.target.value })}
            />
          </label>
        </div>
      </details>
      {error && (
        <p role="alert" className="text-critical">
          {error}
        </p>
      )}
      {removing ? (
        <div role="group" aria-label="Confirm removing" className="flex flex-wrap items-center gap-2 rounded-lg border border-destructive/40 p-3">
          <span className="w-full">
            {b.app === "*" ? "Remove it? Apps without their own budget can then spend without a limit." : `Remove it? ${b.app} then follows the budget for every other app, if there is one.`}
          </span>
          <button type="button" onClick={remove} className={`${btn} bg-destructive text-white hover:bg-destructive-hover`}>
            Remove
          </button>
          <button type="button" onClick={() => setRemoving(false)} className={ghostBtn}>
            Keep it
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <button type="submit" className={primaryBtn}>
            Save
          </button>
          <button type="button" onClick={onCancel} className={ghostBtn}>
            Cancel
          </button>
          {saved && (
            <button type="button" onClick={() => setRemoving(true)} className="ml-auto min-h-10 text-muted underline underline-offset-4 hover:text-critical">
              Remove budget
            </button>
          )}
        </div>
      )}
    </form>
    </dialog>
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
    <div className="mt-4 grid gap-2 text-sm">
      {open.map((s) => (
        <div key={s.app} className="flex flex-wrap items-center justify-between gap-3">
          {s.daily_usd === null ? (
            <span className="text-muted">
              We can suggest a budget for {s.app} after {s.days_needed} full days ({s.full_days} so far).
            </span>
          ) : (
            <>
              <span>
                We suggest <b>{money(s.daily_usd)}</b> a day for {s.app}. Its busiest day cost {money(s.busiest_day_usd)}.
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
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const [editing, setEditing] = useState<Budget | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [s, d] = await Promise.all([
        read("/api/limits/state").then((r) => r.json()),
        read("/api/control/decisions").then((r) => r.json()),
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
    return every(2000, load);
  }, [load]);

  const waiting = new Map(decisions.filter((d) => d.status === "waiting").map((d) => [d.app, d]));
  const order: AppView["mode"][] = ["holding", "stopped", "warning", "normal"];
  const sorted = [...(apps ?? [])].sort((a, b) => order.indexOf(a.mode) - order.indexOf(b.mode));
  const own = (app: string) => budgets?.find((b) => b.app === app);
  const shared = own("*");
  // Budgets for apps that have not made a call yet: they have no card.
  const early = (budgets ?? []).filter((b) => b.app !== "*" && !apps?.some((a) => a.app === b.app));

  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6">
      <header className="mb-8 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Control</h1>
          <p className="text-muted">How much each app may spend, and what happens when it runs out.</p>
          {error && <p className="mt-1 text-sm text-critical">Not updating: {error}</p>}
        </div>
        {admin && (
          <button onClick={() => setEditing(newBudget)} className={primaryBtn}>
            <Plus aria-hidden className="size-4" /> Add a budget
          </button>
        )}
      </header>

      {editing && (
        <BudgetForm
          key={editing.app}
          initial={editing}
          saved={!!own(editing.app)}
          apps={(apps ?? []).map((a) => a.app).filter((a) => !own(a))}
          onSaved={() => {
            setEditing(null);
            load();
          }}
          onCancel={() => setEditing(null)}
        />
      )}

      <section aria-label="Your apps">
        {apps === null && error ? (
          <Unavailable what="Your apps" />
        ) : apps === null ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" aria-busy="true">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-44 animate-pulse rounded-xl bg-surface-muted" />
            ))}
          </div>
        ) : apps.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border-input p-6 text-muted">
            Your apps show up here after their first AI call.{" "}
            <Link href="/connect" className="underline underline-offset-4 hover:text-foreground">
              Connect an app
            </Link>
          </p>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {sorted.map((a) => (
              <AppCard
                key={a.app}
                a={a}
                decision={waiting.get(a.app)}
                onDone={load}
                onEdit={() => setEditing(own(a.app) ?? { ...(a.budget ?? newBudget), app: a.app })}
              />
            ))}
          </div>
        )}
        {budgets === null ? (
          error && <p className="mt-4 text-sm text-critical">Budgets could not be loaded. The ones you set still apply to your apps.</p>
        ) : (
          <ul className="mt-4 text-sm text-muted">
            {[...(shared ? [shared] : []), ...early].map((b) => (
              <li key={b.app} className="flex flex-wrap items-center gap-x-3">
                <span>
                  {appLabel(b.app)}: {money(b.limit_nusd / NUSD)} a {b.period}
                  {b.app !== "*" && " (no calls yet)"}
                </span>
                {admin && (
                  <button onClick={() => setEditing(b)} aria-label={`Change the budget for ${appLabel(b.app)}`} className="min-h-10 underline underline-offset-4 hover:text-foreground">
                    Change
                  </button>
                )}
              </li>
            ))}
            {!shared && (apps?.length ?? 0) > 0 && <li>New apps can spend without a limit until you add a budget for every other app.</li>}
          </ul>
        )}
        {admin && budgets && <SuggestedBudgets budgets={budgets} onSaved={load} />}
      </section>

      <div className="mt-10 panel">
        <LoopGuard apps={(apps ?? []).map((a) => a.app)} />
        <Releases />
        <SpikeSettings />
        <History onChange={load} />
      </div>
    </main>
  );
}

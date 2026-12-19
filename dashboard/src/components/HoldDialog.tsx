"use client";

// Hold decision: opens on any page when an app's budget is reached and calls
// are waiting. Centred dialog on desktop, bottom sheet on phones.
// "Decide later" closes it for this decision; the alert bar can reopen it.

import { every, read } from "@/lib/live";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CircleStop, PauseCircle, Play } from "lucide-react";
import { type AppView, type Decision, NUSD, postJSON } from "@/lib/types";
import { money as usd } from "@/lib/format";
import { useAdmin } from "@/components/Me";

export const OPEN_HOLD_EVENT = "aq:open-hold";
/** Asked to open without saying which hold: the first one. */
const ANY = "any";
const LATER_KEY = "aq-decide-later";
const CHOICES = [0.25, 0.5, 1] as const;

function useNow() {
  // Read the clock only after mount, so prerendering never sees Date.now().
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
  return now;
}

function later(): string[] {
  try {
    return JSON.parse(sessionStorage.getItem(LATER_KEY) ?? "[]");
  } catch {
    return [];
  }
}

export default function HoldDialog() {
  const ref = useRef<HTMLDialogElement>(null);
  const admin = useAdmin();
  const [decision, setDecision] = useState<Decision | null>(null);
  const [apps, setApps] = useState<AppView[]>([]);
  // The app on screen, not the next one waiting.
  const app = apps.find((a) => a.app === decision?.app) ?? null;
  const [pick, setPick] = useState<number | "custom">(0.5);
  const [custom, setCustom] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Result of a decision. A timeout result stays until closed: the person
  // must know their default ran.
  const [done, setDone] = useState<{ text: string; resumeApp?: string; sticky?: boolean } | null>(null);
  const shownId = useRef<string | null>(null);
  const forced = useRef<string | null>(null);
  // The one being answered here: a refresh that sees it settled is not news.
  const mine = useRef<string | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  // When the result replaces the controls, move focus to it so keyboard and
  // screen-reader users aren't dropped on the page body.
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => {
      const el = resultRef.current;
      (el?.querySelector<HTMLElement>("a, button") ?? el)?.focus();
    }, 0);
    return () => clearTimeout(t);
  }, [done]);
  const now = useNow();

  const load = useCallback(async () => {
    try {
      const [d, s] = await Promise.all([
        read("/api/control/decisions").then((r) => r.json()),
        read("/api/limits/state").then((r) => r.json()),
      ]);
      const all = (d.decisions ?? []) as Decision[];
      const waiting = all.filter((x) => x.status === "waiting");
      // The decision on screen was settled elsewhere: by the timer, or another person.
      const gone = shownId.current && shownId.current !== mine.current ? all.find((x) => x.decision_id === shownId.current && x.status !== "waiting") : undefined;
      if (gone) {
        shownId.current = null;
        const stopped = gone.status === "stopped";
        const who = gone.resolved_by === "timeout" ? "Time ran out and nobody answered, so we did what you chose for this" : `${gone.resolved_by ?? "Someone"} already decided`;
        setDone({
          text: `${who}: ${gone.app} ${stopped ? "is stopped. Its AI calls get an error." : "continues with a bigger budget."}`,
          resumeApp: stopped ? gone.app : undefined,
          sticky: true,
        });
      }
      const skip = later();
      const next = waiting.find((x) => x.decision_id === forced.current || forced.current === ANY) ?? waiting.find((x) => !skip.includes(x.decision_id)) ?? null;
      setDecision((cur) => {
        const keep = cur && (cur.decision_id === mine.current || waiting.some((w) => w.decision_id === cur.decision_id)) ? cur : next;
        shownId.current = keep?.decision_id ?? null;
        return keep;
      });
      setApps((s.apps ?? []) as AppView[]);
    } catch {
      /* best-effort */
    }
  }, []);

  useEffect(() => {
    const end = every(2000, load);
    const open = (e: Event) => {
      forced.current = (e as CustomEvent<string>).detail ?? ANY;
      load();
    };
    window.addEventListener(OPEN_HOLD_EVENT, open);
    return () => {
      end();
      window.removeEventListener(OPEN_HOLD_EVENT, open);
    };
  }, [load]);

  // The result closes itself; Close stays for keyboard and screen-reader users.
  useEffect(() => {
    if (!done || done.sticky) return;
    const t = setTimeout(() => setDone(null), 5000);
    return () => clearTimeout(t);
  }, [done]);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if ((decision || done) && !d.open) d.showModal();
    if (!decision && !done && d.open) d.close();
  }, [decision, done]);

  function decideLater() {
    if (decision) sessionStorage.setItem(LATER_KEY, JSON.stringify([...later(), decision.decision_id]));
    forced.current = null;
    setDecision(null);
    setDone(null);
  }

  const limit = decision?.limit_usd ?? (app ? app.limit_nusd / NUSD : 0);
  const add = pick === "custom" ? Number(custom) : limit * pick;
  const secs = decision ? Math.max(0, Math.round((decision.deadline_ms - now) / 1000)) : 0;

  async function resolve(action: "continue" | "stop") {
    if (!decision) return;
    setBusy(true);
    setError(null);
    mine.current = decision.decision_id;
    try {
      await postJSON("/api/control/resolve", { decision_id: decision.decision_id, action, add_usd: add });
      setDone({
        text:
        action === "continue"
          ? `${decision.app} continues. The waiting calls are going through now. New budget: ${usd(limit + add)}.`
          : `${decision.app} is stopped. Its AI calls get an error until you start it again on Control, or until its next budget period.`,
      });
      forced.current = null;
      shownId.current = null;
      setDecision(null);
    } catch (e) {
      mine.current = null;
      setError(e instanceof Error ? e.message : "Could not save the decision");
    } finally {
      setBusy(false);
    }
  }

  const opt = (on: boolean) =>
    `flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-md border px-3 text-sm transition-colors ${
      on ? "border-primary bg-primary-subtle font-medium text-primary" : "border-border-input hover:bg-surface-muted"
    }`;

  return (
    <dialog
      ref={ref}
      role="alertdialog"
      aria-labelledby="hold-title"
      aria-describedby="hold-desc"
      onCancel={(e) => {
        e.preventDefault();
        decideLater();
      }}
      className="bg-surface text-foreground shadow-overlay backdrop:bg-scrim max-sm:mx-0 max-sm:mt-auto max-sm:mb-0 max-sm:w-full max-sm:max-w-full max-sm:rounded-t-2xl sm:m-auto sm:w-full sm:max-w-lg sm:rounded-xl"
    >
      {done ? (
        <div className="flex flex-col gap-4 p-6" ref={resultRef} tabIndex={-1}>
          <p role="status" className="text-base">
            {done.text}
          </p>
          {!done.sticky && <p className="text-xs text-muted">Closes in a few seconds.</p>}
          <div className="flex flex-col gap-2 sm:flex-row-reverse">
            {done.resumeApp && (
              <Link
                href={`/apps/${encodeURIComponent(done.resumeApp)}`}
                onClick={() => setDone(null)}
                className="flex min-h-11 flex-1 items-center justify-center rounded-full bg-primary px-4 font-medium text-primary-foreground hover:bg-primary-hover"
              >
                Start {done.resumeApp} again
              </Link>
            )}
            <button
              onClick={() => setDone(null)}
              className={`min-h-11 rounded-md px-4 font-medium ${
                done.resumeApp ? "border border-border-input hover:bg-surface-muted" : "bg-primary text-primary-foreground hover:bg-primary-hover"
              }`}
            >
              Close
            </button>
          </div>
        </div>
      ) : decision ? (
        <div className="flex flex-col gap-5 p-5 sm:p-6">
          <div aria-hidden className="mx-auto -mt-1 h-1 w-10 rounded-full bg-border sm:hidden" />
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-hold-subtle px-2 py-0.5 text-xs font-medium text-hold">
              <PauseCircle aria-hidden className="size-3.5" /> Waiting for you
            </span>
            <span className="text-xs text-muted">{app?.budget?.period === "month" ? "monthly" : "daily"} budget</span>
          </div>

          <div>
            <h2 id="hold-title" className="text-xl font-semibold leading-tight">
              {decision.app} used up its budget
            </h2>
            <p id="hold-desc" className="mt-1 text-sm text-muted">
              It spent {usd(decision.spend_usd)} of {usd(limit)}. New AI calls wait for up to 5 minutes each, so people using {decision.app} wait too.
            </p>
          </div>

          <div className="h-2 rounded-full bg-surface-muted">
            <div className="h-2 rounded-full bg-hold-solid" style={{ width: "100%" }} />
          </div>

          {app?.waiting_calls !== undefined && (
            <p className="flex items-baseline gap-2 text-sm" aria-live="polite">
              <span className="text-2xl font-semibold tabular-nums">{app.waiting_calls.toLocaleString("en-US")}</span>
              <span>
                {app.waiting_calls === 1 ? "call is" : "calls are"} waiting right now.
              </span>
            </p>
          )}

          <div className="flex items-center gap-3 rounded-lg bg-surface-muted p-3" aria-live="off">
            <span className="text-2xl font-semibold tabular-nums">
              {secs > 0 ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}` : "0:00"}
            </span>
            <span className="text-sm">
              {secs === 0 && now > 0 ? "Time is up: " : "If nobody answers in time, "}
              <b>{decision.on_timeout === "continue" ? "the budget goes up by 50%" : "calls stop"}</b>.
            </span>
          </div>

          {!admin ? (
            <>
              <p className="rounded-lg border border-border p-3 text-sm">
                You can view this but not decide. Ask an admin to continue or stop {decision.app}.
              </p>
              <button
                onClick={decideLater}
                className="min-h-11 rounded-md border border-border-input px-4 font-medium hover:bg-surface-muted"
              >
                Close
              </button>
            </>
          ) : (
          <>
          <fieldset>
            <legend className="mb-2 text-sm font-medium">Raise the budget by</legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {CHOICES.map((c) => (
                <label key={c} className={opt(pick === c)}>
                  <input type="radio" name="raise" className="sr-only" checked={pick === c} onChange={() => setPick(c)} />+{c * 100}%
                </label>
              ))}
              <label className={opt(pick === "custom")}>
                <input type="radio" name="raise" className="sr-only" checked={pick === "custom"} onChange={() => setPick("custom")} />
                Custom
              </label>
            </div>
            {pick === "custom" && (
              <label className="mt-2 flex items-center gap-2 text-sm">
                Add $
                <input
                  autoFocus
                  inputMode="decimal"
                  value={custom}
                  onChange={(e) => setCustom(e.target.value)}
                  className="h-10 w-28 rounded-md border border-border-input bg-transparent px-2"
                />
              </label>
            )}
          </fieldset>

          {error && <p className="text-sm text-critical">{error}</p>}

          <div className="flex flex-col gap-2 sm:flex-row-reverse">
            <button
              disabled={busy || !(add > 0)}
              onClick={() => resolve("continue")}
              className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-full bg-primary px-4 font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
            >
              <Play aria-hidden className="size-4" /> Raise to {usd(limit + (add > 0 ? add : 0))} and continue
            </button>
            <button
              disabled={busy}
              onClick={() => resolve("stop")}
              className="flex min-h-12 items-center justify-center gap-2 rounded-full border-2 border-destructive px-4 font-medium text-destructive hover:bg-critical-subtle disabled:opacity-50 sm:flex-none"
            >
              <CircleStop aria-hidden className="size-4" /> Stop calls
            </button>
          </div>
          <button onClick={decideLater} className="mx-auto min-h-10 px-3 text-sm text-muted underline underline-offset-4 hover:text-foreground">
            Decide later
          </button>
          </>
          )}
        </div>
      ) : null}
    </dialog>
  );
}

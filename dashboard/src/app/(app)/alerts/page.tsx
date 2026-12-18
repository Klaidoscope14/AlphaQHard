"use client";

// Every alert, newest first, with the action that answers it. The alert bar
// only shows the last 30 minutes; this is the full history.

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Activity, CircleCheck, CircleStop, Info, PauseCircle, Play, Repeat, TriangleAlert, type LucideIcon } from "lucide-react";
import { type Alert, type Decision, postJSON } from "@/lib/types";
import { alertText } from "@/lib/format";
import { OPEN_HOLD_EVENT } from "@/components/HoldDialog";
import { openSwitch } from "@/components/SwitchModelDialog";
import { useAdmin } from "@/components/Me";
import { ErrorText, Unavailable } from "@/components/ui";

const ICON: Record<string, { icon: LucideIcon; cls: string; label: string }> = {
  limit_hold: { icon: PauseCircle, cls: "text-hold", label: "Hold" },
  budget_warning: { icon: TriangleAlert, cls: "text-warning", label: "Budget warning" },
  unpriced: { icon: TriangleAlert, cls: "text-warning", label: "No price" },
  spike: { icon: Activity, cls: "text-critical", label: "Spend spike" },
  decision: { icon: CircleCheck, cls: "text-success", label: "Decision" },
  released: { icon: Play, cls: "text-success", label: "Calls released" },
};
const TIMED_OUT_STOP = { icon: CircleStop, cls: "text-critical", label: "Stopped by the timer" };
const TIMED_OUT_GO = { icon: Play, cls: "text-success", label: "Continued by the timer" };

function kindOf(a: Alert) {
  if (a.kind === "decision" && a.message.includes("(timeout)")) return a.message.includes("stopped") ? TIMED_OUT_STOP : TIMED_OUT_GO;
  return ICON[a.kind] ?? fallback;
}

function dayLabel(ms: number) {
  const d = new Date(ms);
  const today = new Date();
  const y = new Date(today);
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
}
const fallback = { icon: Info, cls: "text-info", label: "Info" };

const when = (ms: number) => {
  const mins = Math.round((Date.now() - ms) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  return new Date(ms).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
};

export default function AlertsPage() {
  const admin = useAdmin();
  const [alerts, setAlerts] = useState<Alert[] | null>(null);
  const [show, setShow] = useState<"active" | "all">("active");
  const [waiting, setWaiting] = useState<Set<string>>(new Set());

  const [failed, setFailed] = useState(false);
  const [actError, setActError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const [b, d] = await Promise.all([
        fetch("/api/alerts", { cache: "no-store" }).then((r) => (r.ok ? r.json() : Promise.reject(new Error("unavailable")))),
        fetch("/api/control/decisions", { cache: "no-store" }).then((r) => r.json()).catch(() => ({})),
      ]);
      setAlerts(b.alerts ?? []);
      setFailed(false);
      setWaiting(new Set(((d.decisions ?? []) as Decision[]).filter((x) => x.status === "waiting").map((x) => x.app)));
    } catch {
      // Keep what we had. An empty list would say nothing needs attention.
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(load, 0);
    const id = setInterval(load, 5000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [load]);

  async function dismiss(a: Alert) {
    setActError(null);
    await postJSON("/api/alerts/dismiss", { id: a.id, ts_ms: a.ts_ms }).catch((e) =>
      setActError(`"${kindOf(a).label}" for ${a.app} was not dismissed: ${e instanceof Error ? e.message : "try again"}`),
    );
    load();
  }

  const list = (alerts ?? []).filter((a) => show === "all" || !a.dismissed);
  // What happened after a hold: the first decision or release for that app.
  const after = (h: Alert) =>
    [...(alerts ?? [])].reverse().find((b) => b.app === h.app && b.ts_ms > h.ts_ms && (b.kind === "decision" || b.kind === "released"));
  const groups: { day: string; items: Alert[] }[] = [];
  for (const a of list) {
    const day = dayLabel(a.ts_ms);
    if (groups.at(-1)?.day !== day) groups.push({ day, items: [] });
    groups.at(-1)!.items.push(a);
  }
  const tab = (on: boolean) =>
    `min-h-10 rounded-md px-3 text-sm ${on ? "bg-primary-subtle font-medium text-primary" : "text-muted hover:bg-surface-muted hover:text-foreground"}`;

  return (
    <main className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-6">
      <header className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Alerts</h1>
          <p className="text-sm text-muted">Budget holds, warnings, spend spikes and the decisions made about them.</p>
        </div>
        <div role="group" aria-label="Show" className="flex gap-1">
          <button aria-pressed={show === "active"} onClick={() => setShow("active")} className={tab(show === "active")}>
            Not dismissed
          </button>
          <button aria-pressed={show === "all"} onClick={() => setShow("all")} className={tab(show === "all")}>
            All
          </button>
        </div>
      </header>

      {failed && <Unavailable what="Alerts" stale={alerts !== null} />}
      {actError && <ErrorText>{actError}</ErrorText>}

      {alerts === null ? (
        failed ? null : (
        <div className="h-64 animate-pulse rounded-xl bg-surface-muted" aria-busy="true" />
        )
      ) : list.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border-input p-6 text-sm text-muted">
          {show === "active" ? "Nothing needs you. Dismissed alerts are under All." : "No alerts yet."}
        </p>
      ) : (
        <div className="flex flex-col gap-6">
        {groups.map((g) => (
        <section key={g.day} aria-label={g.day}>
        <h2 className="mb-2 text-sm font-medium text-muted">{g.day}</h2>
        <ul className="divide-y divide-border panel">
          {g.items.map((a) => {
            const k = kindOf(a);
            const Icon = k.icon;
            const next = a.kind === "limit_hold" ? after(a) : undefined;
            const live = a.kind === "limit_hold" && !next && waiting.has(a.app);
            return (
              <li key={a.id} className={`flex flex-wrap items-start gap-3 p-4 ${a.dismissed ? "opacity-70" : ""}`}>
                <Icon aria-hidden className={`mt-0.5 size-5 shrink-0 ${k.cls}`} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm">
                    <span className="font-medium">{k.label}</span>
                    <span className="text-muted">
                      {" "}
                      ·{" "}
                      <Link href={`/apps/${encodeURIComponent(a.app)}`} className="hover:underline">
                        {a.app}
                      </Link>{" "}
                      · {when(a.ts_ms)}
                      {a.dismissed && " · dismissed"}
                    </span>
                  </p>
                  <p className="mt-1 text-sm">{alertText(a.message)}</p>
                  {next && (
                    <p className="mt-1 text-sm text-muted">
                      Then, {when(next.ts_ms)}: {alertText(next.message)}
                    </p>
                  )}
                  {a.kind === "limit_hold" && !next && !live && (
                    <p className="mt-1 text-sm text-muted">No longer waiting. See the app for its current state.</p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {k === TIMED_OUT_STOP && !a.dismissed && (
                    <Link
                      href={`/apps/${encodeURIComponent(a.app)}`}
                      className="inline-flex min-h-10 items-center rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
                    >
                      Resume…
                    </Link>
                  )}
                  {live && !a.dismissed && (
                    <button
                      onClick={() => window.dispatchEvent(new CustomEvent(OPEN_HOLD_EVENT, { detail: a.extra?.decision_id }))}
                      className="min-h-10 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
                    >
                      Decide
                    </button>
                  )}
                  {a.kind === "budget_warning" && a.extra?.suggestion && !a.dismissed && (
                    <button
                      onClick={() => openSwitch({ app: a.app, suggestion: a.extra!.suggestion!, onDone: () => dismiss(a) })}
                      className="inline-flex min-h-10 items-center gap-1 rounded-full border border-border-input px-4 text-sm hover:bg-surface-muted"
                    >
                      <Repeat aria-hidden className="size-4" /> Another model…
                    </button>
                  )}
                  {a.kind === "spike" && (
                    <Link href="/overview#why" className="inline-flex min-h-10 items-center rounded-full border border-border-input px-4 text-sm hover:bg-surface-muted">
                      See why
                    </Link>
                  )}
                  {admin && !a.dismissed && (
                    <button onClick={() => dismiss(a)} className="min-h-10 px-2 text-sm text-muted underline underline-offset-4 hover:text-foreground">
                      Dismiss
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        </section>
        ))}
        </div>
      )}
    </main>
  );
}

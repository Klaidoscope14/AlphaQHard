"use client";

// Alerts in two groups: what still needs the owner, with the action that
// answers it, and everything else by day. The alert bar on other pages shows
// only the most urgent of these.

import { every, read } from "@/lib/live";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type MouseEvent, type ReactNode, useCallback, useEffect, useState } from "react";
import { Activity, CircleCheck, CircleStop, Info, PauseCircle, Play, Repeat, TriangleAlert, Unplug, type LucideIcon } from "lucide-react";
import { type Alert, type Decision, postJSON } from "@/lib/types";
import { alertText } from "@/lib/format";
import { alertHref, spikeFacts } from "@/lib/alerts";
import { pageOf } from "@/lib/pages";
import Pager from "@/components/Pager";
import { OPEN_HOLD_EVENT } from "@/components/HoldDialog";
import { openSwitch } from "@/components/SwitchModelDialog";
import { useAdmin } from "@/components/Me";
import { ErrorText, Unavailable } from "@/components/ui";
import { ago } from "@/lib/poll";

const HOUR = 3600_000;
const PAGE = 10;
const NEWEST = 100; // what /api/alerts/all reads
const LOOP_FOR_MS = HOUR / 2; // a quiet loop has ended by itself
const SPIKE_FOR_MS = 24 * HOUR;

/** What happened, as the end of a sentence that starts with the app's name. */
const KIND: Record<string, { icon: LucideIcon; cls: string; says: string }> = {
  limit_hold: { icon: PauseCircle, cls: "text-hold", says: "used up its budget" },
  limit_stopped: { icon: CircleStop, cls: "text-critical", says: "used up its budget and was stopped" },
  budget_warning: { icon: TriangleAlert, cls: "text-warning", says: "has nearly used up its budget" },
  unpriced: { icon: TriangleAlert, cls: "text-warning", says: "uses a model without a price" },
  spike: { icon: Activity, cls: "text-critical", says: "is spending more than usual" },
  spike_over: { icon: CircleCheck, cls: "text-success", says: "is back to its usual spending" },
  loop: { icon: Repeat, cls: "text-warning", says: "keeps asking for the same thing" },
  loop_stopped: { icon: CircleCheck, cls: "text-success", says: "was stopped from repeating itself" },
  release_cost: { icon: TriangleAlert, cls: "text-warning", says: "costs more since its new version" },
  cost_test: { icon: Info, cls: "text-info", says: "finished a cost test" },
  released: { icon: Play, cls: "text-success", says: "is working again" },
};

function kindOf(a: Alert) {
  if (a.kind === "spike" && a.extra && "ratio" in a.extra)
    return { ...KIND.spike, says: a.extra.ratio ? `is spending ${a.extra.ratio.toFixed(1)} times its usual amount` : "has suddenly started spending" };
  if (a.kind === "decision") {
    const why = a.message.includes("(timeout)") ? " because nobody answered" : "";
    return a.message.includes("stopped")
      ? { icon: CircleStop, cls: "text-critical", says: `was stopped${why}` }
      : { icon: Play, cls: "text-success", says: `got a bigger budget${why}` };
  }
  if (a.kind === "drift")
    return a.level === "critical"
      ? { icon: Unplug, cls: "text-critical", says: "is no longer connected" }
      : { icon: Info, cls: "text-info", says: "changed its connection" };
  return KIND[a.kind] ?? { icon: Info, cls: "text-info", says: "" };
}

const BUDGET = ["limit_hold", "limit_stopped", "decision", "released"];

/** Still open: nothing newer settled it, and someone has to do something. */
function needsYou(a: Alert, all: Alert[], waiting: Set<string>, now: number): boolean {
  if (a.dismissed) return false;
  const newer = (kinds: string[]) => all.some((b) => b.app === a.app && b.ts_ms > a.ts_ms && kinds.includes(b.kind));
  switch (a.kind) {
    case "limit_hold":
      return waiting.has(a.extra?.decision_id ?? "");
    case "limit_stopped":
      return !newer(BUDGET);
    case "decision":
      return a.message.includes("(timeout)") && a.message.includes("stopped") && !newer(BUDGET);
    case "loop":
      return (
        !!a.extra?.loop_id &&
        now - a.ts_ms < LOOP_FOR_MS &&
        !all.some((b) => b.kind === "loop_stopped" && b.ts_ms > a.ts_ms && b.extra?.loop_id === a.extra?.loop_id)
      );
    case "spike":
      return now - a.ts_ms < SPIKE_FOR_MS && !newer(["spike", "spike_over"]);
    case "drift":
      return a.level === "critical" && !newer(["drift"]);
    case "unpriced":
      return !newer(["unpriced"]);
    default:
      return false;
  }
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

const when = (ms: number) =>
  Date.now() - ms < HOUR ? ago(ms) : new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

function Row({ a, urgent, onDismiss, children }: { a: Alert; urgent?: boolean; onDismiss?: () => void; children?: ReactNode }) {
  const k = kindOf(a);
  const Icon = k.icon;
  const router = useRouter();
  const href = alertHref(a);
  const spike = a.kind === "spike" ? spikeFacts(a) : null;
  // The whole row leads there for the mouse; the title is the link for the keyboard.
  const go = (e: MouseEvent) => {
    if (!(e.target as HTMLElement).closest("a, button") && !window.getSelection()?.toString()) router.push(href);
  };
  // Most messages start with the app's name, which the title already has.
  const text = alertText(a.message.startsWith(a.app) ? a.message.slice(a.app.length).replace(/^:?\s+/, "") : a.message)
    // Settled since, so nothing waits any more.
    .replace(urgent ? "" : " New AI calls are waiting for an answer.", "");
  return (
    <li onClick={go} className={`flex cursor-pointer flex-wrap items-center gap-x-4 hover:bg-surface-muted gap-y-2 ${urgent ? "p-5" : "px-5 py-3"} ${a.dismissed ? "opacity-70" : ""}`}>
      <Icon aria-hidden className={`size-5 shrink-0 self-start mt-0.5 ${k.cls}`} />
      <div className="min-w-56 flex-1">
        <p className={urgent ? "text-lg" : ""}>
          <Link href={href} className="hover:underline">
            <b className="font-medium break-all">{a.kind === "gpu" ? "Your GPU server" : a.app}</b> {k.says}
          </Link>
        </p>
        {spike && spike.facts.length > 0 ? (
          <>
            <dl className="mt-1 flex flex-wrap gap-x-6 gap-y-1 text-sm tabular-nums">
              {spike.facts.map(([name, value]) => (
                <div key={name} className="flex gap-1.5">
                  <dt className="text-muted">{name}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            {spike.reason && <p className="mt-1 max-w-2xl text-sm text-muted">{spike.reason}</p>}
          </>
        ) : (
          <p className="mt-0.5 max-w-2xl text-sm text-muted">
            {text.charAt(0).toUpperCase() + text.slice(1)} <span className="whitespace-nowrap">{when(a.ts_ms)}.</span>
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {children}
        {onDismiss && !a.dismissed && (
          <button
            onClick={onDismiss}
            aria-label={`Dismiss: ${a.app} ${k.says}`}
            className="min-h-10 px-2 text-sm text-muted underline underline-offset-4 hover:text-foreground"
          >
            Dismiss
          </button>
        )}
      </div>
    </li>
  );
}

/** The one thing to do about an open alert. */
function Answer({ a, admin }: { a: Alert; admin: boolean }) {
  if (a.kind === "limit_hold")
    return (
      <button onClick={() => window.dispatchEvent(new CustomEvent(OPEN_HOLD_EVENT, { detail: a.extra?.decision_id }))} className="btn btn-main">
        {admin ? "Decide" : "See details"}
      </button>
    );
  const label = { spike: "See why", loop: "Stop it on Control", drift: "Connect it again", unpriced: "Add the price" }[a.kind] ?? "Start it again";
  if (!admin && a.kind !== "spike") return null;
  return (
    <Link href={alertHref(a)} className="btn btn-main">
      {label}
    </Link>
  );
}

export default function AlertsPage() {
  const admin = useAdmin();
  const [alerts, setAlerts] = useState<Alert[] | null>(null);
  const [waiting, setWaiting] = useState<Set<string>>(new Set());
  const [now, setNow] = useState(0);
  const [showDismissed, setShowDismissed] = useState(false);
  const [page, setPage] = useState(1);
  const [failed, setFailed] = useState(false);
  const [actError, setActError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [b, d] = await Promise.all([
        read("/api/alerts/all", 5000).then((r) => (r.ok ? r.json() : Promise.reject(new Error("unavailable")))),
        read("/api/control/decisions").then((r) => (r.ok ? r.json() : Promise.reject(new Error("unavailable")))),
      ]);
      setAlerts(b.alerts ?? []);
      setWaiting(new Set(((d.decisions ?? []) as Decision[]).filter((x) => x.status === "waiting").map((x) => x.decision_id)));
      setNow(Date.now());
      setFailed(false);
    } catch {
      // Keep what we had. An empty list would say nothing needs attention.
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    return every(10_000, load);
  }, [load]);

  async function dismiss(a: Alert) {
    setActError(null);
    await postJSON("/api/alerts/dismiss", { id: a.id, ts_ms: a.ts_ms }).catch((e) =>
      setActError(`The alert for ${a.app} was not dismissed: ${e instanceof Error ? e.message : "try again"}`),
    );
    load();
  }

  const all = alerts ?? [];
  const open = all.filter((a) => needsYou(a, all, waiting, now));
  const rest = all.filter((a) => !open.includes(a));
  const hidden = rest.filter((a) => a.dismissed).length;
  const days: { day: string; items: Alert[] }[] = [];
  const listed = rest.filter((x) => showDismissed || !x.dismissed);
  const shown = pageOf(listed, page, PAGE);
  for (const a of shown.items) {
    const day = dayLabel(a.ts_ms);
    if (days.at(-1)?.day !== day) days.push({ day, items: [] });
    days.at(-1)!.items.push(a);
  }

  return (
    <main className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-6">
      <header className="mb-8">
        <h1 className="page-title">Alerts</h1>
        <p className="text-muted">What needs you, and what happened.</p>
      </header>

      {failed && <Unavailable what="Alerts" stale={alerts !== null} />}
      {actError && <ErrorText>{actError}</ErrorText>}

      {alerts === null ? (
        failed ? null : (
          <div className="h-64 animate-pulse rounded-xl bg-surface-muted" aria-busy="true" />
        )
      ) : (
        <>
          <section aria-labelledby="needs-h">
            <h2 id="needs-h" className="mb-3 font-medium">
              Needs you
            </h2>
            {open.length === 0 ? (
              <p className="panel flex items-center gap-3 p-5">
                <CircleCheck aria-hidden className="size-5 shrink-0 text-success" /> Nothing needs you right now.
              </p>
            ) : (
              <ul className="panel divide-y divide-border">
                {open.map((a) => (
                  // A call that is waiting stays listed until someone decides.
                  <Row key={a.id} a={a} urgent onDismiss={admin && a.kind !== "limit_hold" ? () => dismiss(a) : undefined}>
                    <Answer a={a} admin={admin} />
                  </Row>
                ))}
              </ul>
            )}
          </section>

          {(days.length > 0 || hidden > 0) && (
            <section aria-labelledby="info-h" className="mt-10">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <h2 id="info-h" className="font-medium">
                  For your information
                </h2>
                {hidden > 0 && (
                  <button
                    onClick={() => {
                      setShowDismissed(!showDismissed);
                      setPage(1);
                    }}
                    className="min-h-10 text-sm text-muted underline underline-offset-4 hover:text-foreground"
                  >
                    {showDismissed ? "Hide dismissed" : `Show ${hidden} dismissed`}
                  </button>
                )}
              </div>
              {days.map((g) => (
                <div key={g.day} className="mb-6">
                  <h3 className="mb-2 text-sm text-muted">{g.day}</h3>
                  <ul className="panel divide-y divide-border">
                    {g.items.map((a) => (
                      <Row key={a.id} a={a} onDismiss={admin ? () => dismiss(a) : undefined}>
                        {a.kind === "budget_warning" && a.extra?.suggestion && !a.dismissed && (
                          <button onClick={() => openSwitch({ app: a.app, suggestion: a.extra!.suggestion!, onDone: () => dismiss(a) })} className="btn">
                            Try another model
                          </button>
                        )}
                        {a.kind === "release_cost" && !a.dismissed && (
                          <Link href={alertHref(a)} className="btn">
                            Compare versions
                          </Link>
                        )}
                        {a.kind === "cost_test" && !a.dismissed && (
                          <Link href={alertHref(a)} className="btn">
                            See the result
                          </Link>
                        )}
                        {a.kind === "spike" && !a.dismissed && (
                          <Link href={alertHref(a)} className="btn">
                            See why
                          </Link>
                        )}
                      </Row>
                    ))}
                  </ul>
                </div>
              ))}
              <Pager page={shown.page} size={PAGE} total={listed.length} onPage={setPage} what="alerts" />
              {all.length >= NEWEST && <p className="mt-2 text-xs text-muted">These are your newest {NEWEST} alerts.</p>}
            </section>
          )}
        </>
      )}
    </main>
  );
}

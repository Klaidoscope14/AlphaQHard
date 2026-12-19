"use client";

// The one banner on every page: something needs a decision now (a held app, an
// agent stuck in a loop, an app that was disconnected), or a decision was just made for you because nobody
// answered. Warnings, spikes, releases and cost tests live on the app cards and
// in Alerts, so they don't compete with it.

import { every, read } from "@/lib/live";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { CircleStop, PauseCircle, Play, Repeat, Unplug, X } from "lucide-react";
import { type Alert, type Decision, postJSON } from "@/lib/types";
import { alertText } from "@/lib/format";
import { alertHref } from "@/lib/alerts";
import { OPEN_HOLD_EVENT } from "@/components/HoldDialog";
import { useAdmin } from "@/components/Me";

const HOLD_FOR_MS = 30 * 60_000;
const OUTCOME_FOR_MS = 15 * 60_000;
const LOOP_FOR_MS = 30 * 60_000;
const DRIFT_FOR_MS = 24 * 3600_000; // until fixed, that app's spending is not counted

const primary =
  "inline-flex min-h-10 items-center rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50";
const secondary = "inline-flex min-h-10 items-center rounded-full border border-border-input px-4 text-sm hover:bg-surface-muted";

export default function AlertBar() {
  const path = usePathname();
  const admin = useAdmin();
  const [holds, setHolds] = useState<Alert[]>([]);
  const [loops, setLoops] = useState<Alert[]>([]);
  const [drifts, setDrifts] = useState<Alert[]>([]);
  const [outcomes, setOutcomes] = useState<{ alert: Alert; decision: Decision | undefined }[]>([]);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [a, d] = await Promise.all([
        read("/api/alerts").then((r) => r.json()),
        read("/api/control/decisions").then((r) => r.json()).catch(() => ({})),
      ]);
      const now = Date.now();
      const all = (a.alerts ?? []) as Alert[]; // newest first
      const decisions = (d.decisions ?? []) as Decision[];
      const waiting = new Set(decisions.filter((x) => x.status === "waiting").map((x) => x.decision_id));
      const known = decisions.length > 0;
      // A hold is live only while its decision is still waiting. Without
      // decision data, fall back to "no later decision or release alert".
      const live = (h: Alert) =>
        known && h.extra?.decision_id
          ? waiting.has(h.extra.decision_id)
          : !all.some((b) => b.app === h.app && b.ts_ms > h.ts_ms && (b.kind === "decision" || b.kind === "released"));
      setHolds(all.filter((x) => x.kind === "limit_hold" && !x.dismissed && now - x.ts_ms < HOLD_FOR_MS && live(x)));
      // A loop is settled once someone stopped it.
      const stopped = (l: Alert) =>
        all.some((b) => b.kind === "loop_stopped" && b.ts_ms > l.ts_ms && b.extra?.loop_id === l.extra?.loop_id);
      setLoops(all.filter((x) => x.kind === "loop" && !x.dismissed && now - x.ts_ms < LOOP_FOR_MS && !stopped(x)).slice(0, 3));
      // An app a deploy disconnected, unless it was reconnected since.
      const newestDrift = (x: Alert) => !all.some((b) => b.kind === "drift" && b.app === x.app && b.ts_ms > x.ts_ms);
      setDrifts(all.filter((x) => x.kind === "drift" && x.level === "critical" && !x.dismissed && now - x.ts_ms < DRIFT_FOR_MS && newestDrift(x)));
      // Decisions the timer made: the person needs to know their default ran.
      setOutcomes(
        all
          .filter((x) => x.kind === "decision" && !x.dismissed && now - x.ts_ms < OUTCOME_FOR_MS && x.message.includes("(timeout)"))
          .map((x) => ({
            alert: x,
            decision: decisions.find((dd) => dd.app === x.app && dd.resolved_by === "timeout"),
          })),
      );
    } catch {
      /* alerts are best-effort */
    }
  }, []);

  useEffect(() => {
    return every(3000, load);
  }, [load]);

  async function dismiss(a: Alert) {
    await postJSON("/api/alerts/dismiss", { id: a.id, ts_ms: a.ts_ms }).catch(() => {});
    load();
  }

  async function stopLoop(a: Alert) {
    setBusy(a.id);
    setError(null);
    try {
      await postJSON("/api/loops/stop", { id: a.extra?.loop_id });
      setConfirming(null);
      await dismiss(a);
    } catch (e) {
      setError(e instanceof Error ? e.message : "could not stop it");
    } finally {
      setBusy(null);
    }
  }

  // Connect is a setup page; a decision about running apps doesn't belong on it.
  // Alerts lists all of this itself.
  if (path.startsWith("/connect") || path === "/alerts") return null;
  // Overview opens with the same message, and Control shows both where they are decided.
  const held = path === "/overview" || path === "/control" ? [] : holds;
  const stuck = path === "/control" ? [] : loops;
  if (held.length === 0 && stuck.length === 0 && drifts.length === 0 && outcomes.length === 0 && !error) return null;

  const dismissButton = (a: Alert) =>
    !admin ? null : (
      <button
        onClick={() => dismiss(a)}
        aria-label="Dismiss"
        className="flex size-10 items-center justify-center rounded-md text-muted hover:bg-surface-muted hover:text-foreground"
      >
        <X aria-hidden className="size-4" />
      </button>
    );

  return (
    <div className="flex flex-col gap-2" aria-live="polite">
      {error && (
        <p role="alert" className="rounded-lg border border-critical/40 bg-critical-subtle px-3 py-2 text-sm text-critical">
          That did not work: {error}
        </p>
      )}
      {held.map((a) => (
        <div key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-hold/40 bg-hold-subtle px-3 py-2 text-sm">
          <PauseCircle aria-hidden className="size-4 shrink-0 text-hold" />
          <span className="min-w-48 flex-1">
            <Link href={alertHref(a)} className="hover:underline">
              <b>{a.app}</b> used up its budget. New AI calls are waiting for {admin ? "your answer" : "an admin to answer"}.
            </Link>
          </span>
          <button
            onClick={() => window.dispatchEvent(new CustomEvent(OPEN_HOLD_EVENT, { detail: a.extra?.decision_id }))}
            className={admin ? primary : secondary}
          >
            {admin ? "Decide now" : "See details"}
          </button>
        </div>
      ))}
      {stuck.map((a) => (
        <div key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-warning/40 bg-warning-subtle px-3 py-2 text-sm">
          <Repeat aria-hidden className="size-4 shrink-0 text-warning" />
          <span className="min-w-48 flex-1">
            {confirming === a.id ? (
              "Stop this loop? The agent's next repeated call gets an error instead of an answer, so it can't keep spending."
            ) : (
              <Link href={alertHref(a)} className="hover:underline">
                {alertText(a.message)}
              </Link>
            )}
          </span>
          {admin && a.extra?.loop_id && confirming !== a.id && (
            <button onClick={() => setConfirming(a.id)} className={secondary}>
              Stop this loop…
            </button>
          )}
          {confirming === a.id && (
            <>
              <button onClick={() => stopLoop(a)} disabled={busy === a.id} className={primary}>
                {busy === a.id ? "Stopping…" : "Stop it"}
              </button>
              <button
                onClick={() => setConfirming(null)}
                className="min-h-10 px-2 text-sm text-muted underline underline-offset-4 hover:text-foreground"
              >
                Cancel
              </button>
            </>
          )}
          {confirming !== a.id && dismissButton(a)}
        </div>
      ))}
      {drifts.map((a) => (
        <div key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-critical/40 bg-critical-subtle px-3 py-2 text-sm">
          <Unplug aria-hidden className="size-4 shrink-0 text-critical" />
          <span className="min-w-48 flex-1">
            <Link href={alertHref(a)} className="hover:underline">
              {alertText(a.message)}
            </Link>
          </span>
          {admin && (
            <Link href="/connect" className={primary}>
              Open Connect
            </Link>
          )}
          {dismissButton(a)}
        </div>
      ))}
      {outcomes.map(({ alert: a, decision }) => {
        const stopped = decision ? decision.status === "stopped" : a.message.includes("stopped");
        return (
          <div
            key={a.id}
            role="status"
            className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-3 py-2 text-sm ${
              stopped ? "border-critical/40 bg-critical-subtle" : "border-border bg-surface"
            }`}
          >
            {stopped ? (
              <CircleStop aria-hidden className="size-4 shrink-0 text-critical" />
            ) : (
              <Play aria-hidden className="size-4 shrink-0 text-success" />
            )}
            <span className="min-w-48 flex-1">
              <Link href={alertHref(a)} className="hover:underline">
                Nobody answered in time, so your default ran: <b>{a.app}</b>{" "}
                {stopped ? "is stopped. Its AI calls now get a budget error." : "continues with a 50% higher limit."}
              </Link>
            </span>
            {stopped && admin && (
              <Link href={`/apps/${encodeURIComponent(a.app)}`} className={primary}>
                Resume…
              </Link>
            )}
            {dismissButton(a)}
          </div>
        );
      })}
    </div>
  );
}

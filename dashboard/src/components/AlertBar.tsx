"use client";

// Live alerts shown on every page. Model switches always ask first.

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useAdmin } from "@/components/Me";
import { type Alert, canSwitch, postJSON, switchQuestion } from "@/lib/types";

const SHOW_FOR_MS = 30 * 60_000; // hide alerts older than 30 minutes

const style: Record<Alert["level"], string> = {
  critical: "bg-red text-red-ink",
  warning: "bg-amber text-amber-ink",
  info: "bg-wash text-ink",
};

export default function AlertBar() {
  const admin = useAdmin();
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/alerts", { cache: "no-store" });
      if (!res.ok) return;
      const body = await res.json();
      const now = Date.now();
      const all = body.alerts as Alert[]; // newest first
      // A hold alert is out of date once a later decision or release exists for that app.
      const settled = (a: Alert) =>
        (a.kind === "limit_hold" &&
          all.some((b) => b.app === a.app && b.ts_ms > a.ts_ms && (b.kind === "decision" || b.kind === "released"))) ||
        // So is a loop someone already stopped.
        (a.kind === "loop" &&
          all.some((b) => b.kind === "loop_stopped" && b.ts_ms > a.ts_ms && b.extra?.loop_id === a.extra?.loop_id));
      setAlerts(all.filter((a) => !a.dismissed && now - a.ts_ms < SHOW_FOR_MS && !settled(a)).slice(0, 4));
    } catch {
      /* alerts are best-effort */
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(load, 0);
    const id = setInterval(load, 3000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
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
      await dismiss(a);
    } catch (e) {
      setError(e instanceof Error ? e.message : "could not stop it");
    } finally {
      setBusy(null);
    }
  }

  async function switchModel(a: Alert) {
    const s = a.extra?.suggestion;
    if (!s) return;
    // Ask before switching, as the owner requested.
    if (!window.confirm(switchQuestion(a.app, s))) return;
    setBusy(a.id);
    setError(null);
    try {
      await postJSON("/api/control/manage", { app: a.app, action: "switch_model", from: s.from, to: s.to });
      await dismiss(a);
    } catch (e) {
      setError(e instanceof Error ? e.message : "switch failed");
    } finally {
      setBusy(null);
    }
  }

  if (alerts.length === 0 && !error) return null;
  return (
    <div className="mx-auto mt-4 w-full max-w-6xl space-y-px px-6" aria-live="polite">
      {error && <div role="alert" className="bg-red p-2 text-sm text-red-ink">That did not work: {error}</div>}
      {alerts.map((a) => (
        <div key={a.id} className={`flex flex-wrap items-center gap-3 px-3 py-2 text-sm ${style[a.level]}`}>
          {/* Long alerts (spike explanations) are clamped; the full text is on hover. */}
          <span className="line-clamp-2 flex-1" title={a.message}>
            {a.message}
          </span>
          {admin && a.kind === "budget_warning" && a.extra?.suggestion && !canSwitch(a.extra.suggestion) && (
            <Link href="/optimise" className="btn">
              Try {a.extra.suggestion.to.split("/").pop()} on a few calls
            </Link>
          )}
          {admin && a.kind === "budget_warning" && a.extra?.suggestion && canSwitch(a.extra.suggestion) && (
            <button
              onClick={() => switchModel(a)}
              disabled={busy === a.id}
              className="btn"
            >
              Switch to {a.extra.suggestion.to.split("/").pop()}…
            </button>
          )}
          {admin && a.kind === "loop" && a.extra?.loop_id && (
            <button onClick={() => stopLoop(a)} disabled={busy === a.id} className="btn btn-main">
              Stop this loop
            </button>
          )}
          {(a.kind === "release_cost" || a.kind === "cost_test") && (
            <Link href={a.kind === "cost_test" ? "/optimise" : "/control"} className="btn">
              See the numbers
            </Link>
          )}
          {a.kind === "drift" && (
            <Link href="/connect" className="btn">
              Open Connect
            </Link>
          )}
          {a.kind === "limit_hold" && (
            <Link href="/control" className="btn btn-main">
              Decide
            </Link>
          )}
          <button onClick={() => dismiss(a)} className="text-xs underline opacity-70 hover:opacity-100">
            Dismiss
          </button>
        </div>
      ))}
    </div>
  );
}

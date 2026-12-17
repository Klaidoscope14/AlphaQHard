"use client";

// Live alerts shown on every page. Model switches always ask first.

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { type Alert, postJSON, savingText } from "@/lib/types";

const SHOW_FOR_MS = 30 * 60_000; // hide alerts older than 30 minutes

const style: Record<Alert["level"], string> = {
  critical: "border-red-300 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-100",
  warning: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100",
  info: "border-zinc-200 bg-zinc-50 text-zinc-800 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200",
};

export default function AlertBar() {
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/alerts?tenant=dev", { cache: "no-store" });
      if (!res.ok) return;
      const body = await res.json();
      const now = Date.now();
      const all = body.alerts as Alert[]; // newest first
      // A hold alert is out of date once a later decision or release exists for that app.
      const settled = (a: Alert) =>
        a.kind === "limit_hold" &&
        all.some((b) => b.app === a.app && b.ts_ms > a.ts_ms && (b.kind === "decision" || b.kind === "released"));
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
    await postJSON("/api/alerts/dismiss", { tenant: "dev", id: a.id, ts_ms: a.ts_ms }).catch(() => {});
    load();
  }

  async function switchModel(a: Alert) {
    const s = a.extra?.suggestion;
    if (!s) return;
    // Ask before switching, as the owner requested.
    if (!window.confirm(`Switch ${a.app} from ${s.from} to ${s.to}?\n\n${savingText(s)}.`)) return;
    setBusy(a.id);
    setError(null);
    try {
      await postJSON("/api/control/manage", { tenant: "dev", app: a.app, action: "switch_model", from: s.from, to: s.to });
      await dismiss(a);
    } catch (e) {
      setError(e instanceof Error ? e.message : "switch failed");
    } finally {
      setBusy(null);
    }
  }

  if (alerts.length === 0 && !error) return null;
  return (
    <div className="mx-auto mt-4 w-full max-w-6xl space-y-2 px-6" aria-live="polite">
      {error && <div className="rounded-md border border-red-300 p-2 text-sm text-red-700">Could not switch: {error}</div>}
      {alerts.map((a) => (
        <div key={a.id} className={`flex flex-wrap items-center gap-3 rounded-md border px-3 py-2 text-sm ${style[a.level]}`}>
          {/* Long alerts (spike explanations) are clamped; the full text is on hover. */}
          <span className="line-clamp-2 flex-1" title={a.message}>
            {a.message}
          </span>
          {a.kind === "budget_warning" && a.extra?.suggestion && (
            <button
              onClick={() => switchModel(a)}
              disabled={busy === a.id}
              className="rounded bg-amber-600 px-2.5 py-1 font-medium text-white hover:bg-amber-700 disabled:opacity-50"
            >
              Switch to {a.extra.suggestion.to.split("/").pop()}…
            </button>
          )}
          {a.kind === "limit_hold" && (
            <Link href="/control" className="rounded bg-red-600 px-2.5 py-1 font-medium text-white hover:bg-red-700">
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

"use client";

// The one banner on every page: something needs a decision now, or a decision
// was just made for you because nobody answered. Warnings and spikes live on
// the app cards and in Alerts, so they don't compete with it.

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { CircleStop, PauseCircle, Play, X } from "lucide-react";
import { type Alert, type Decision, postJSON } from "@/lib/types";
import { OPEN_HOLD_EVENT } from "@/components/HoldDialog";

const HOLD_FOR_MS = 30 * 60_000;
const OUTCOME_FOR_MS = 15 * 60_000;

export default function AlertBar() {
  const path = usePathname();
  const [holds, setHolds] = useState<Alert[]>([]);
  const [outcomes, setOutcomes] = useState<{ alert: Alert; decision: Decision | undefined }[]>([]);

  const load = useCallback(async () => {
    try {
      const [a, d] = await Promise.all([
        fetch("/api/alerts?tenant=dev", { cache: "no-store" }).then((r) => r.json()),
        fetch("/api/control/decisions?tenant=dev", { cache: "no-store" }).then((r) => r.json()).catch(() => ({})),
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

  // Connect is a setup page; a decision about running apps doesn't belong on it.
  if (path.startsWith("/connect")) return null;
  if (holds.length === 0 && outcomes.length === 0) return null;

  return (
    <div className="flex flex-col gap-2" aria-live="polite">
      {holds.map((a) => (
        <div key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-hold/40 bg-hold-subtle px-3 py-2 text-sm">
          <PauseCircle aria-hidden className="size-4 shrink-0 text-hold" />
          <span className="min-w-48 flex-1">
            <b>{a.app}</b> reached its budget. New AI calls are waiting for your answer.
          </span>
          <button
            onClick={() => window.dispatchEvent(new CustomEvent(OPEN_HOLD_EVENT, { detail: a.extra?.decision_id }))}
            className="min-h-10 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
          >
            Decide now
          </button>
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
              Nobody answered in time, so your default ran: <b>{a.app}</b>{" "}
              {stopped ? "is stopped. Its AI calls now get a budget error." : "continues with a 50% higher limit."}
            </span>
            {stopped && (
              <Link
                href={`/apps/${encodeURIComponent(a.app)}`}
                className="inline-flex min-h-10 items-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
              >
                Resume…
              </Link>
            )}
            <button
              onClick={() => dismiss(a)}
              aria-label="Dismiss"
              className="flex size-10 items-center justify-center rounded-md text-muted hover:bg-surface-muted hover:text-foreground"
            >
              <X aria-hidden className="size-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

"use client";

// "Am I OK?" at a glance: every app's budget status, with a link to act.

import Link from "next/link";
import { useEffect, useState } from "react";
import { Activity, ChevronRight } from "lucide-react";
import Gauge from "@/components/Gauge";
import StatusBadge from "@/components/StatusBadge";
import { Unavailable } from "@/components/ui";
import { type AppView, NUSD, waitingText } from "@/lib/types";

export default function AppsStrip() {
  const [apps, setApps] = useState<AppView[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [spikes, setSpikes] = useState<Record<string, number>>({});

  useEffect(() => {
    let stop = false;
    async function load() {
      try {
        const [s, an] = await Promise.all([
          fetch("/api/limits/state", { cache: "no-store" }).then((r) => r.json()),
          fetch("/api/ai/anomaly", { cache: "no-store" }).then((r) => r.json()).catch(() => ({})),
        ]);
        if (stop) return;
        if (s.apps) setApps(s.apps);
        setFailed(!s.apps);
        const sp: Record<string, number> = {};
        for (const [app, d] of Object.entries((an.apps ?? {}) as Record<string, { assessment: { status: string; ratio: number } }>)) {
          if (d.assessment.status === "spike") sp[app] = d.assessment.ratio;
        }
        setSpikes(sp);
      } catch {
        if (!stop) setFailed(true);
      }
    }
    load();
    const id = setInterval(load, 3000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, []);

  if (!apps && failed) return <Unavailable what="Budgets" />;
  if (!apps || apps.length === 0) return null;
  const order: AppView["mode"][] = ["holding", "stopped", "warning", "normal"];
  const sorted = [...apps].sort((a, b) => order.indexOf(a.mode) - order.indexOf(b.mode));
  const holding = apps.filter((a) => a.mode === "holding").map((a) => a.app);
  const waitingTotal = apps.reduce((n, a) => n + (a.mode === "holding" ? (a.waiting_calls ?? 0) : 0), 0);
  const stopped = apps.filter((a) => a.mode === "stopped").map((a) => a.app);
  const warning = apps.filter((a) => a.mode === "warning");
  const fine = apps.filter((a) => a.mode === "normal").length;
  const list = (xs: string[]) => (xs.length <= 2 ? xs.join(" and ") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
  const parts = [
    holding.length > 0 &&
      `${list(holding)} ${holding.length === 1 ? "needs" : "need"} your decision${
        waitingTotal > 0 ? ` (${waitingText(waitingTotal)})` : ""
      }.`,
    stopped.length > 0 && `${list(stopped)} ${stopped.length === 1 ? "is" : "are"} stopped.`,
    ...warning.map((a) => `${a.app} is at ${(a.spend_bp / 100).toFixed(0)}% of its budget.`),
    ...Object.keys(spikes)
      .filter((x) => apps.some((a) => a.app === x))
      .map((x) => `${x} is spending ${spikes[x].toFixed(1)}× its usual rate.`),
    fine > 0 && `${fine === apps.length ? "All apps are" : `${fine} other app${fine === 1 ? " is" : "s are"}`} within budget.`,
  ].filter(Boolean);

  return (
    <section aria-labelledby="apps-strip">
      {failed && <Unavailable what="Budgets" stale />}
      <p className="mb-8 max-w-4xl text-xl leading-snug tracking-tight">
        {parts.join(" ")}
      </p>
      <div className="mb-3 flex items-baseline justify-between">
        <h2 id="apps-strip" className="font-medium">
          Apps
        </h2>
        <Link href="/control" className="flex items-center gap-1 text-sm text-primary hover:underline">
          Budgets and controls <ChevronRight aria-hidden className="size-4" />
        </Link>
      </div>
      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {sorted.map((a) => {
          return (
            <li key={a.app}>
              <Link
                href={`/apps/${encodeURIComponent(a.app)}`}
                className="panel flex h-full flex-col gap-4 p-4 hover:bg-surface-muted"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium">{a.app}</span>
                  <StatusBadge status={a.mode} />
                </div>
                {a.budget ? (
                  <Gauge label={`${a.app} budget used`} spent={a.spend_nusd / NUSD} limit={a.limit_nusd / NUSD} period={a.budget.period} mode={a.mode} />
                ) : (
                  <span className="text-sm text-muted">No budget set</span>
                )}
                {spikes[a.app] && (
                  <span className="flex items-center gap-1.5 text-sm text-critical">
                    <Activity aria-hidden className="size-4" /> Spending {spikes[a.app].toFixed(1)}× its usual rate
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

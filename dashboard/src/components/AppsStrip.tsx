"use client";

// "Am I OK?" at a glance: one message with the most urgent thing and one button
// for it, then every app with its budget.

import { SLOW_MS, every, read } from "@/lib/live";
import Link from "next/link";
import { type ReactNode, useEffect, useState } from "react";
import { Activity, ChevronRight, CircleCheck, CircleStop, PauseCircle, TriangleAlert } from "lucide-react";
import Gauge from "@/components/Gauge";
import { OPEN_HOLD_EVENT } from "@/components/HoldDialog";
import { useAdmin } from "@/components/Me";
import StatusBadge from "@/components/StatusBadge";
import { EXPLAIN_EVENT } from "@/components/WhyPanel";
import { Unavailable } from "@/components/ui";
import { money, spikeText } from "@/lib/format";
import { type AppView, NUSD, waitingText } from "@/lib/types";

const list = (xs: string[]) => (xs.length <= 2 ? xs.join(" and ") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

/** What needs attention, the most urgent first. */
function news(apps: AppView[], spikes: Record<string, number | null>): { kind: "held" | "stopped" | "spike" | "warning"; app: string; text: string }[] {
  const of = (mode: AppView["mode"]) => apps.filter((a) => a.mode === mode);
  return [
    ...of("holding").map((a) => ({
      kind: "held" as const,
      app: a.app,
      text: `${a.app} reached its ${money(a.limit_nusd / NUSD)} budget.${a.waiting_calls ? ` ${waitingText(a.waiting_calls)}.` : " New AI calls are waiting."}`,
    })),
    ...of("stopped").map((a) => ({ kind: "stopped" as const, app: a.app, text: `${a.app} is stopped. Its AI calls get an error.` })),
    ...apps
      .filter((a) => a.app in spikes)
      .map((a) => ({
        kind: "spike" as const,
        app: a.app,
        text: `${a.app} ${spikeText(spikes[a.app])}${a.mode === "warning" ? ` and has used ${(a.spend_bp / 100).toFixed(0)}% of its budget` : ""}.`,
      })),
    ...of("warning")
      .filter((a) => !(a.app in spikes))
      .map((a) => ({ kind: "warning" as const, app: a.app, text: `${a.app} has used ${(a.spend_bp / 100).toFixed(0)}% of its budget.` })),
  ];
}

const LOOK = {
  held: { icon: PauseCircle, cls: "bg-hold-subtle", ink: "text-hold" },
  stopped: { icon: CircleStop, cls: "bg-critical-subtle", ink: "text-critical" },
  spike: { icon: Activity, cls: "bg-critical-subtle", ink: "text-critical" },
  warning: { icon: TriangleAlert, cls: "bg-warning-subtle", ink: "text-warning" },
  fine: { icon: CircleCheck, cls: "bg-surface", ink: "text-success" },
};

const button = "inline-flex min-h-11 shrink-0 items-center rounded-full bg-primary px-6 font-medium text-primary-foreground hover:bg-primary-hover";

function Message({ apps, spikes }: { apps: AppView[]; spikes: Record<string, number | null> }) {
  const admin = useAdmin();
  const [first, ...rest] = news(apps, spikes);
  const look = LOOK[first?.kind ?? "fine"];
  const Icon = look.icon;
  let act: ReactNode = null;
  if (first?.kind === "held") {
    act = (
      <button className={button} onClick={() => window.dispatchEvent(new CustomEvent(OPEN_HOLD_EVENT))}>
        {admin ? "Decide" : "See details"}
      </button>
    );
  } else if (first?.kind === "spike") {
    act = (
      <button className={button} onClick={() => window.dispatchEvent(new CustomEvent(EXPLAIN_EVENT, { detail: { app: first.app } }))}>
        See why
      </button>
    );
  } else if (first) {
    act = (
      <Link className={button} href={`/apps/${encodeURIComponent(first.app)}`}>
        Open {first.app}
      </Link>
    );
  }
  return (
    <div className={`mb-10 flex flex-wrap items-center gap-x-5 gap-y-4 rounded-xl p-5 ${look.cls}`} aria-live="polite">
      <Icon aria-hidden className={`size-7 shrink-0 ${look.ink}`} />
      <div className="min-w-60 flex-1">
        <p className="text-xl leading-snug font-medium tracking-tight">
          {first ? first.text : `Everything is fine. ${apps.length === 1 ? `${apps[0].app} is` : `All ${apps.length} apps are`} within budget.`}
        </p>
        {rest.length > 0 && <p className="mt-1 text-muted">Also: {rest.map((r) => r.text).join(" ")}</p>}
      </div>
      {act}
    </div>
  );
}

export default function AppsStrip() {
  const [apps, setApps] = useState<AppView[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [spikes, setSpikes] = useState<Record<string, number | null>>({});

  useEffect(() => {
    let stop = false;
    async function load() {
      try {
        const [s, an] = await Promise.all([
          read("/api/limits/state").then((r) => r.json()),
          read("/api/ai/anomaly", SLOW_MS).then((r) => r.json()).catch(() => ({})),
        ]);
        if (stop) return;
        if (s.apps) setApps(s.apps);
        setFailed(!s.apps);
        const sp: Record<string, number | null> = {};
        for (const [app, d] of Object.entries((an.apps ?? {}) as Record<string, { assessment: { status: string; ratio: number | null } }>)) {
          if (d.assessment.status === "spike") sp[app] = d.assessment.ratio;
        }
        setSpikes(sp);
      } catch {
        if (!stop) setFailed(true);
      }
    }
    const end = every(3000, load);
    return () => {
      stop = true;
      end();
    };
  }, []);

  if (!apps && failed) return <Unavailable what="Budgets" />;
  if (!apps) return null;
  if (apps.length === 0) {
    return <p className="mb-10 rounded-xl bg-surface p-5 text-muted">Your apps show up here after their first AI call.</p>;
  }
  const order: AppView["mode"][] = ["holding", "stopped", "warning", "normal"];
  const sorted = [...apps].sort((a, b) => order.indexOf(a.mode) - order.indexOf(b.mode));
  const free = apps.filter((a) => !a.budget).map((a) => a.app);

  return (
    <section aria-labelledby="apps-strip">
      {failed && <Unavailable what="Budgets" stale />}
      <Message apps={apps} spikes={spikes} />
      <div className="mb-3 flex items-baseline justify-between">
        <h2 id="apps-strip" className="font-medium">
          Your apps
        </h2>
        <Link href="/control" className="flex items-center gap-1 text-sm text-primary hover:underline">
          Change budgets <ChevronRight aria-hidden className="size-4" />
        </Link>
      </div>
      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {sorted.map((a) => (
          <li key={a.app}>
            <Link href={`/apps/${encodeURIComponent(a.app)}`} className="panel flex h-full flex-col gap-5 p-5 hover:bg-surface-muted">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium">{a.app}</span>
                {a.budget && <StatusBadge status={a.mode} label={a.mode === "holding" ? "Waiting for you" : a.mode === "warning" ? "Nearly used up" : undefined} />}
              </div>
              {a.budget ? (
                <Gauge label={`${a.app} budget used`} spent={a.spend_nusd / NUSD} limit={a.limit_nusd / NUSD} period={a.budget.period} mode={a.mode} />
              ) : (
                <span className="text-sm text-muted">No budget yet</span>
              )}
            </Link>
          </li>
        ))}
      </ul>
      {free.length > 0 && (
        <p className="mt-3 text-sm text-muted">
          {list(free)} can spend without a limit.{" "}
          <Link href="/control" className="underline underline-offset-4 hover:text-foreground">
            Set a budget
          </Link>
        </p>
      )}
    </section>
  );
}

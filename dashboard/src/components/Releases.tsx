"use client";

// Does the newest version of an app cost more per request than the one before?
// And if so: go back.

import { useState } from "react";
import { useAdmin } from "@/components/Me";
import Fold from "@/components/Fold";
import { ErrorText, Tag, type Tone, Unavailable } from "@/components/ui";
import { ago, useAction, usePoll } from "@/lib/poll";
import { postJSON, usd } from "@/lib/types";
import { type Confidence, Sure } from "@/components/ReleaseTable";

type Check = {
  version: string;
  previous: string;
  verdict: "learning" | "dearer" | "cheaper" | "same";
  since_ms: number;
  requests: number;
  previous_requests: number;
  usd_per_request: number;
  previous_usd_per_request: number;
  change_pct: number | null;
  low_pct: number | null;
  high_pct: number | null;
  reason: string;
  confidence?: Confidence;
  conversation: {
    verdict: "dearer" | "cheaper" | "same";
    conversations: number;
    usd: number;
    previous_usd: number;
    change_pct: number;
    low_pct: number;
    high_pct: number;
    calls: number;
    previous_calls: number;
  } | null;
};
type Choice = { id: string; version: string; when: string; newer: boolean };
type Choices = { current?: string; releases: Choice[]; why_none?: string };

const TONE: Record<Check["verdict"], Tone> = { learning: "plain", dearer: "red", cheaper: "mint", same: "mint" };

function signed(v: number): string {
  return `${v > 0 ? "+" : ""}${v.toFixed(0)}%`;
}

function RollBack({ app }: { app: string }) {
  const [choices, setChoices] = useState<Choices | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const { busy, error, run } = useAction();

  const look = () =>
    run(async () => {
      const r = await fetch(`/api/rollback?app=${encodeURIComponent(app)}`, { cache: "no-store" });
      const b = await r.json();
      if (!r.ok) throw new Error(b.error ?? "could not read the versions");
      setChoices(b);
    });
  const go = (c: Choice) => {
    const ask = `Change ${app} from version ${choices?.current} to ${c.version}?\n\nThis changes your live app. Your next deploy replaces it again.`;
    if (!window.confirm(ask)) return;
    run(async () => {
      const b = await postJSON("/api/rollback", { app, id: c.id });
      setDone(`Now running ${b.to}. ECS services take a few minutes to replace their containers.`);
      setChoices(null);
    });
  };

  return (
    <div className="mt-3">
      {error && <ErrorText>{error}</ErrorText>}
      {done && <p className="text-mint-ink">{done}</p>}
      {!choices ? (
        <button className="btn" disabled={busy} onClick={look}>
          {busy ? "Looking…" : "Go back to an earlier version…"}
        </button>
      ) : choices.releases.length === 0 ? (
        <p className="text-muted">{choices.why_none}</p>
      ) : (
        <ul className="divide-y divide-line">
          {choices.releases.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
              <span className="break-all">
                {c.version} {c.newer && <span className="text-muted">(newer)</span>}{" "}
                {c.when && <span className="text-muted">made {new Date(c.when).toLocaleString()}</span>}
              </span>
              <button className="btn btn-danger" disabled={busy} onClick={() => go(c)}>
                Change to this
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function Releases() {
  const admin = useAdmin();
  const [data, , failed] = usePoll<{ apps: Record<string, Check> }>("/api/releases", 15_000);
  const apps = Object.entries(data?.apps ?? {});
  const dearer = apps.filter(([, c]) => c.verdict === "dearer" || c.conversation?.verdict === "dearer");
  const more = (c: Check) => (c.verdict === "dearer" ? `${(c.change_pct ?? 0).toFixed(0)}% more per call` : `${c.conversation?.change_pct.toFixed(0)}% more per conversation`);
  const now = !data
    ? failed
      ? "Could not be loaded"
      : "Loading…"
    : dearer.length > 0
      ? `${dearer[0][0]} ${dearer[0][1].version} costs ${more(dearer[0][1])}${dearer.length > 1 ? `, and ${dearer.length - 1} more` : ""}`
      : apps.length === 0
        ? "Nothing to compare until an app gets a second version"
        : "No new version costs more than the one before";
  return (
    <Fold id="releases" title="New versions of your apps" now={now} urgent={dearer.length > 0}>
      <p className="mb-4 max-w-2xl text-sm text-muted">
        Does the newest version cost more than the one before? We compare the cost of each AI call and each conversation.
      </p>
      {!data ? (
        failed ? <Unavailable what="Release costs" /> : <div className="h-16 animate-pulse rounded-xl bg-surface-muted" aria-busy="true" />
      ) : apps.length === 0 ? (
        <p className="text-sm text-muted">This fills in when an app gets a second version.</p>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {apps.map(([app, c]) => (
            <article key={app} className="rounded-lg border border-border p-4 text-sm">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-lg tracking-tight break-all">{app}</h3>
                <Tag tone={TONE[c.verdict]}>
                  {c.verdict === "learning"
                    ? "Measuring"
                    : c.verdict === "same"
                      ? "About the same"
                      : `${Math.abs(c.change_pct ?? 0).toFixed(0)}% ${c.verdict === "dearer" ? "more" : "less"} per call than ${c.previous}`}
                </Tag>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-3">
                {(
                  [
                    [c.previous, c.previous_usd_per_request, c.previous_requests, "Before"],
                    [c.version, c.usd_per_request, c.requests, `Since ${ago(c.since_ms)}`],
                  ] as const
                ).map(([version, cost, n, when]) => (
                  <div key={when} className="bg-wash p-3">
                    <dt className="text-xs text-muted">{when}</dt>
                    <dd className="break-all">{version}</dd>
                    <dd className="mt-1 text-lg tabular-nums">{usd(cost)}</dd>
                    <dd className="text-xs text-muted">per call, {n} measured</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-3 text-muted">
                {c.verdict !== "learning" && `The true difference is most likely between ${signed(c.low_pct ?? 0)} and ${signed(c.high_pct ?? 0)}.`}
                {c.verdict !== "learning" && c.reason && ` Main reason: ${c.reason}.`}
              </p>
              {c.confidence && <Sure c={c.confidence} />}
              {c.conversation && (
                <p className="mt-3 border-t border-line pt-3">
                  Per conversation:{" "}
                  <Tag tone={TONE[c.conversation.verdict]}>
                    {c.conversation.verdict === "same" ? "About the same" : signed(c.conversation.change_pct)}
                  </Tag>{" "}
                  {usd(c.conversation.previous_usd)} before, {usd(c.conversation.usd)} now, with {c.conversation.previous_calls.toFixed(1)} calls
                  before and {c.conversation.calls.toFixed(1)} now.
                </p>
              )}
              {admin && <RollBack app={app} />}
            </article>
          ))}
        </div>
      )}
    </Fold>
  );
}

"use client";

// "Why did cost change?", for someone who sees it for the first time: what
// happened in one line, what caused it, what to do, and the full figures only
// on request. Works even if the AI is down.

import Link from "next/link";
import { useCallback, useEffect, useState, useRef } from "react";
import { ArrowDown, ArrowUp, CircleCheck } from "lucide-react";
import { postJSON } from "@/lib/types";
import { clock, count, money } from "@/lib/format";
import { perHour } from "@/lib/alerts";

/** detail.app: only this app. */
export const EXPLAIN_EVENT = "aq:explain";

type Segment = {
  label: string;
  plain: string;
  baseline_usd_per_min: number;
  current_usd_per_min: number;
  change_usd_per_min: number;
  share_of_change_pct: number;
  share_low_pct: number;
  share_high_pct: number;
  baseline_requests_per_min: number;
  current_requests_per_min: number;
  baseline_usd_per_request: number;
  current_usd_per_request: number;
};

type Explanation = {
  app: string;
  headline: string;
  current_minutes: number;
  baseline_minutes: number;
  end_ms: number;
  ai_summary: string | null;
  ai_checked: boolean;
  ai_note: string | null;
  breakdown: {
    baseline_usd_per_min: number;
    current_usd_per_min: number;
    change_usd_per_min: number;
    within_normal_variation: boolean;
    segments: Segment[];
  };
};

type Question = { app: string; now: number; before: number; end?: number };

const WINDOWS = [
  { label: "The last 15 minutes with the 15 before", now: 15, before: 15 },
  { label: "The last hour with the hour before", now: 60, before: 60 },
  { label: "The last 6 hours with the 6 before", now: 360, before: 360 },
];
const HOUR = WINDOWS[1];
const span = (min: number) => (min % 60 === 0 ? (min === 60 ? "hour" : `${min / 60} hours`) : min === 1 ? "minute" : `${min} minutes`);

/** The question an alert's link asks: /overview?why=app&at=…&now=…&before=…#why */
function fromAddress(): Question | null {
  const q = new URLSearchParams(window.location.search);
  const at = Number(q.get("at"));
  const minutes = (key: string, other: number) => Math.min(360, Math.max(1, Number(q.get(key)) || other));
  if (window.location.hash !== "#why") return null;
  return { app: q.get("why") ?? "", now: minutes("now", 60), before: minutes("before", 60), end: at > 0 && at <= Date.now() ? at : undefined };
}

/** One app or version, and what it did. Bars show how much of the change it made. */
function Cause({ s, most, href }: { s: Segment; most: number; href: string }) {
  const up = s.change_usd_per_min > 0;
  const Icon = up ? ArrowUp : ArrowDown;
  return (
    <li className="py-3 first:pt-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p>
          <b className="break-all">{s.label}</b> {s.plain}.
        </p>
        <p className={`flex items-center gap-1 whitespace-nowrap tabular-nums ${up ? "text-critical" : "text-success"}`}>
          <Icon aria-hidden className="size-4" />
          {perHour(Math.abs(s.change_usd_per_min))} {up ? "more" : "less"}
        </p>
      </div>
      <div aria-hidden className="mt-2 h-1.5 rounded-full bg-surface-muted">
        <div className={`h-1.5 rounded-full ${up ? "bg-critical-solid" : "bg-success-solid"}`} style={{ width: `${Math.max(2, (100 * Math.abs(s.change_usd_per_min)) / most)}%` }} />
      </div>
      <Link href={href} className="mt-1 inline-block min-h-8 py-1 text-xs text-muted underline underline-offset-4 hover:text-foreground">
        See these calls
      </Link>
    </li>
  );
}

/** What someone can do about the biggest cause. */
function NextStep({ s }: { s: Segment }) {
  const app = encodeURIComponent(s.label.split(" ")[0]);
  const dearer = s.baseline_usd_per_request > 0 && s.current_usd_per_request > s.baseline_usd_per_request * 1.2;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {dearer && (
        <Link href={`/apps/${app}#releases`} className="btn btn-main">
          Compare its versions
        </Link>
      )}
      <Link href="/control" className={dearer ? "btn" : "btn btn-main"}>
        Set or change its budget
      </Link>
      <Link href={`/apps/${app}`} className="btn">
        Open {s.label.split(" ")[0]}
      </Link>
    </div>
  );
}

export default function WhyPanel({ apps }: { apps: string[] }) {
  const [q, setQ] = useState<Question>({ app: "", ...HOUR });
  const [data, setData] = useState<Explanation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const focusNext = useRef(false);
  const latest = useRef(0);

  const ask = useCallback(async (next: Question, focus = false) => {
    const mine = ++latest.current;
    setQ(next);
    setBusy(true);
    setError(null);
    focusNext.current = focus;
    const end_ms = next.end ?? Date.now();
    const explain = (use_ai: boolean): Promise<Explanation> =>
      postJSON("/api/ai/explain", { app: next.app, current_minutes: next.now, baseline_minutes: next.before, end_ms, use_ai });
    let words = false;
    const show = (x: Explanation) => {
      if (mine === latest.current) setData(x); // else: asked again meanwhile
    };
    // The numbers take half a second, the AI's words much longer: show each when it is ready.
    const numbers = explain(false).then(
      (x) => {
        if (!words) show({ ...x, ai_note: null });
        return x;
      },
      () => null,
    );
    try {
      const x = await explain(true);
      words = true;
      show(x);
    } catch (e) {
      const x = await numbers;
      if (x) show({ ...x, ai_note: "The AI's explanation is not available right now. Everything else here is complete." });
      else if (mine === latest.current) setError(e instanceof Error ? e.message : "could not explain");
    } finally {
      if (mine === latest.current) setBusy(false);
    }
  }, []);

  // Asked by a button elsewhere on the page, or by an alert's link.
  useEffect(() => {
    const onAsk = (e: Event) => void ask({ app: (e as CustomEvent<{ app?: string } | null>).detail?.app ?? "", now: HOUR.now, before: HOUR.before }, true);
    window.addEventListener(EXPLAIN_EVENT, onAsk);
    const t = setTimeout(() => {
      const asked = fromAddress();
      if (asked) void ask(asked, true);
    }, 0);
    return () => {
      clearTimeout(t);
      window.removeEventListener(EXPLAIN_EVENT, onAsk);
    };
  }, [ask]);

  useEffect(() => {
    if (!data || !focusNext.current) return;
    focusNext.current = false;
    resultRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    resultRef.current?.focus({ preventScroll: true });
  }, [data]);

  // Calls for one row, in exactly the time it was measured in.
  function evidence(label: string, which: "now" | "before") {
    const [app, ...rest] = label.split(" ");
    const end = data?.end_ms ?? 0;
    const middle = end - (data?.current_minutes ?? 60) * 60_000;
    const [from, to] = which === "now" ? [middle, end] : [middle - (data?.baseline_minutes ?? 60) * 60_000, middle];
    const p = new URLSearchParams({ app, from: String(from), to: String(to) });
    if (rest.length) p.set("version", rest.join(" "));
    return `/requests?${p}`;
  }

  if (!data && !busy && !error) return null;
  const b = data?.breakdown;
  const moved = (b?.segments ?? []).filter((s) => Math.abs(s.change_usd_per_min) > 1e-12);
  // What went the way the total went is the reason; the rest only softened it.
  const up = (b?.change_usd_per_min ?? 0) > 0;
  const causes = moved.filter((s) => s.change_usd_per_min > 0 === up).slice(0, 3);
  const others = moved.filter((s) => s.change_usd_per_min > 0 !== up).slice(0, 2);
  const most = Math.max(...moved.map((s) => Math.abs(s.change_usd_per_min)), 1e-12);
  const row = (s: Segment) => <Cause key={s.label} s={s} most={most} href={evidence(s.label, s.current_requests_per_min > 0 ? "now" : "before")} />;
  const chosen = q.end ? "alert" : String(Math.max(0, WINDOWS.findIndex((w) => w.now === q.now)));
  const select = "h-10 max-w-full rounded-md border border-border-input px-2 text-sm";
  return (
    <section id="why" aria-labelledby="why-h" className="mt-5 scroll-mt-24 border-t border-border pt-5">
      <h3 id="why-h" className="font-medium">
        Why did cost change?
      </h3>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
        <label className="flex items-center gap-2">
          <span className="text-muted">For</span>
          <select value={q.app} onChange={(e) => void ask({ ...q, app: e.target.value })} className={select}>
            <option value="">all apps together</option>
            {[...new Set([...apps, q.app].filter(Boolean))].sort().map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          <span className="text-muted">compare</span>
          <select
            value={chosen}
            onChange={(e) => {
              const w = WINDOWS[Number(e.target.value)];
              if (w) void ask({ app: q.app, now: w.now, before: w.before });
            }}
            className={select}
          >
            {q.end && (
              <option value="alert">
                The {span(q.now)} before {clock(q.end)} with the {span(q.before)} before that
              </option>
            )}
            {WINDOWS.map((x, i) => (
              <option key={x.label} value={i}>
                {x.label}
              </option>
            ))}
          </select>
        </label>
        {busy && !data && <span className="text-muted">Working it out…</span>}
        {error && <span className="text-critical">{error}</span>}
      </div>

      {data && b && (
        <div ref={resultRef} tabIndex={-1} aria-label="Explanation" className="mt-5 grid gap-6 outline-none">
          <p className="max-w-3xl text-xl leading-snug font-medium tracking-tight">
            {data.app && <span className="break-all">{data.app}: </span>}
            {data.headline}
          </p>

          {data.ai_summary ? (
            <div className="max-w-3xl rounded-lg bg-info-subtle p-4">
              <p className="leading-relaxed whitespace-pre-line">{data.ai_summary}</p>
              <p className="mt-2 flex flex-wrap items-center gap-1 text-xs text-muted">
                {data.ai_checked && <CircleCheck aria-hidden className="size-3.5 text-success" />}
                {data.ai_checked ? "Written by AI. The numbers match your data; the wording is the AI's." : "Written by AI. Its numbers are not checked yet."}
              </p>
            </div>
          ) : (
            (data.ai_note ?? busy) && (
              <p className="text-xs text-muted" role="status">
                {data.ai_note ?? "The AI is writing its explanation…"}
              </p>
            )
          )}

          {!b.within_normal_variation && causes.length > 0 && (
            <div className="max-w-3xl text-sm">
              <h4 className="mb-3 font-medium">{up ? "What made it go up" : "What made it go down"}</h4>
              <ul className="divide-y divide-border">{causes.map(row)}</ul>
              {others.length > 0 && (
                <>
                  <h4 className="mt-4 mb-3 font-medium">{up ? "Went down at the same time" : "Went up at the same time"}</h4>
                  <ul className="divide-y divide-border">{others.map(row)}</ul>
                </>
              )}
              {up && (
                <div className="mt-4">
                  <NextStep s={causes[0]} />
                </div>
              )}
            </div>
          )}

          {b.segments.length > 0 && (
            <details className="text-sm">
              <summary className="min-h-10 cursor-pointer py-2 text-muted">All the figures</summary>
              <p className="mb-3 max-w-3xl text-muted">
                &quot;Now&quot; is the {span(data.current_minutes)} up to {clock(data.end_ms)}, &quot;before&quot; the {span(data.baseline_minutes)} before
                that. The part of the change counts rises and falls together, and the range says how far chance could move it.
              </p>
              <div className="relative overflow-x-auto">
                <table className="w-full min-w-[640px] tabular-nums">
                  <thead className="text-left text-muted">
                    <tr>
                      <th className="pb-2 font-normal">App and version</th>
                      <th className="pb-2 text-right font-normal">Cost an hour</th>
                      <th className="pb-2 text-right font-normal">Calls an hour</th>
                      <th className="pb-2 text-right font-normal">Cost of a call</th>
                      <th className="pb-2 text-right font-normal">Part of the change</th>
                    </tr>
                  </thead>
                  <tbody>
                    {b.segments.map((s) => (
                      <tr key={s.label} className="border-t border-border">
                        <td className="py-2">{s.label}</td>
                        <td className="py-2 text-right">
                          {money(s.baseline_usd_per_min * 60)} → {money(s.current_usd_per_min * 60)}
                        </td>
                        <td className="py-2 text-right">
                          {count(Math.round(s.baseline_requests_per_min * 60))} → {count(Math.round(s.current_requests_per_min * 60))}
                        </td>
                        <td className="py-2 text-right">
                          {money(s.baseline_usd_per_request)} → {money(s.current_usd_per_request)}
                        </td>
                        <td className="py-2 text-right">
                          {Math.abs(s.share_of_change_pct).toFixed(0)}%{" "}
                          <span className="text-muted">
                            ({Math.min(Math.abs(s.share_low_pct), Math.abs(s.share_high_pct)).toFixed(0)} to{" "}
                            {Math.max(Math.abs(s.share_low_pct), Math.abs(s.share_high_pct)).toFixed(0)}%)
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </div>
      )}
    </section>
  );
}

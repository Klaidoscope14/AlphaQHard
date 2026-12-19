"use client";

// Requests log: every AI call with app, version, model, tokens, cost and
// status. Filters live in the URL so other screens can link to a slice,
// e.g. /requests?app=gift-shop-python&version=v2.4.

import { every, read } from "@/lib/live";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Fragment, Suspense, useEffect, useMemo, useState } from "react";
import { ChevronDown, Download, X } from "lucide-react";
import { downloadCsv, plural } from "@/lib/csv";
import { type AppView, waitingText } from "@/lib/types";
import { type WindowKey, WINDOWS, rowStatus, useRequests, MAX_ROWS } from "@/lib/requests";
import { count, modelName, money } from "@/lib/format";

const PAGE = 50;
const time = (ms: number) => new Date(ms).toLocaleTimeString("en-GB");
const day = (ms: number) => {
  const d = new Date(ms).toDateString();
  if (d === new Date().toDateString()) return "Today";
  if (d === new Date(Date.now() - 24 * 3600_000).toDateString()) return "Yesterday";
  return new Date(ms).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
};
const tone = { ok: "text-muted", hold: "text-hold", error: "text-critical" } as const;
const field = "h-10 min-w-0 rounded-md border border-border-input bg-surface px-2 text-sm";

/** "18 Dec 14:02–15:02 UTC" */
function fixedLabel(r: { from: number; to: number }) {
  const t = (ms: number) => new Date(ms).toISOString().slice(11, 16);
  const day = new Date(r.from).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  return `${day} ${t(r.from)}\u2013${t(r.to)} UTC`;
}

function RequestsLog() {
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const win = (params.get("window") as WindowKey) || "1h";
  const app = params.get("app") ?? "";
  const version = params.get("version") ?? "";
  const model = params.get("model") ?? "";
  const status = params.get("status") ?? "";
  // A fixed range (from the "Why" table) wins over the rolling window.
  const fromP = Number(params.get("from"));
  const toP = Number(params.get("to"));
  const fixed = fromP > 0 && toP > fromP ? { from: fromP, to: toP } : null;
  const { rows, truncated, error, range } = useRequests(win, 10_000, fixed);
  const [open, setOpen] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [holding, setHolding] = useState<{ app: string; waiting?: number }[]>([]);

  // Held calls are still waiting inside the proxy: they reach this log only
  // when they finish or are refused, so say that instead of showing nothing.
  useEffect(() => {
    let stop = false;
    const load = () =>
      read("/api/limits/state")
        .then((r) => r.json())
        .then(
          (s) =>
            !stop &&
            setHolding(
              ((s.apps ?? []) as AppView[]).filter((a) => a.mode === "holding").map((a) => ({ app: a.app, waiting: a.waiting_calls })),
            ),
        )
        .catch(() => {});
    const end = every(5000, load);
    return () => {
      stop = true;
      end();
    };
  }, []);

  function set(key: string, value: string) {
    setLimit(PAGE);
    const next = new URLSearchParams(params.toString());
    if (value) next.set(key, value);
    else next.delete(key);
    if (key === "app") next.delete("version");
    if (key === "window") {
      next.delete("from");
      next.delete("to");
    }
    router.replace(`${path}?${next.toString()}`, { scroll: false });
  }

  const options = useMemo(() => {
    const all = rows ?? [];
    const uniq = (xs: string[]) => [...new Set(xs)].sort();
    return {
      apps: uniq(all.map((r) => r.app)),
      versions: uniq(all.filter((r) => !app || r.app === app).map((r) => r.version)),
      models: uniq(all.map((r) => r.model)),
    };
  }, [rows, app]);

  const shown = useMemo(
    () =>
      (rows ?? []).filter(
        (r) =>
          (!app || r.app === app) &&
          (!version || r.version === version) &&
          (!model || r.model === model) &&
          (!status || rowStatus(r).tone === status),
      ),
    [rows, app, version, model, status],
  );
  const ids = useMemo(() => {
    const seen = new Map<string, number>();
    return shown.map((r) => {
      const id = `${r.ts_ms}-${r.app}-${r.input_tokens}-${r.output_tokens}`;
      const n = seen.get(id) ?? 0;
      seen.set(id, n + 1);
      return `${id}-${n}`;
    });
  }, [shown]);
  const total = shown.reduce((t, r) => t + r.cost_usd, 0);
  const refused = shown.filter((r) => rowStatus(r).tone === "hold").length;
  const errors = shown.filter((r) => rowStatus(r).tone === "error").length;
  const filtered = !!(app || version || model || status);
  // A link can set these, and a filter that is on must be in sight.
  const showMore = more || !!(version || model || status);

  function exportCsv() {
    const label = [app, version, model, status].filter(Boolean).join("-") || "all";
    const iso = (ms?: number) => (ms ? new Date(ms).toISOString() : "");
    const scope = [
      iso(range?.from),
      iso(range?.to),
      [app && `app=${app}`, version && `version=${version}`, model && `model=${model}`, status && `result=${status}`].filter(Boolean).join(";") || "none",
      truncated,
      new Date().toISOString(),
    ];
    downloadCsv(
      `requests-${fixed ? "range" : win}-${label}.csv`,
      [
        "time_utc", "app", "version", "model", "end_user", "input_tokens", "output_tokens", "cached_tokens", "cost_usd", "priced",
        "http_status", "result", "finish_reason", "latency_ms", "export_from_utc", "export_to_utc", "export_filters", "export_truncated", "exported_at_utc",
      ],
      shown.map((r) => [
        new Date(r.ts_ms).toISOString(),
        r.app,
        r.version,
        r.model,
        r.end_user,
        r.input_tokens,
        r.output_tokens,
        r.cached_tokens,
        r.cost_usd.toFixed(8),
        r.priced,
        r.status,
        rowStatus(r).label,
        r.finish_reason,
        r.latency_ms,
        ...scope,
      ]),
    );
  }

  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6">
      <header className="mb-6">
        <h1 className="page-title">Requests</h1>
        <p className="text-muted">Every AI call your apps made, newest first.</p>
      </header>

      <div role="group" aria-label="Filters" className="mb-4 flex flex-wrap items-end gap-3 text-sm">
        <div role="group" aria-label="Time" className="flex gap-1">
          {fixed && (
            <span className="flex min-h-10 items-center rounded-md bg-primary-subtle px-3 font-medium text-primary">{fixedLabel(fixed)}</span>
          )}
          {WINDOWS.map((w) => {
            const on = !fixed && w.key === win;
            return (
              <button
                key={w.key}
                aria-pressed={on}
                onClick={() => set("window", w.key)}
                className={`min-h-10 rounded-md px-3 ${on ? "bg-primary-subtle font-medium text-primary" : "text-muted hover:bg-surface-muted hover:text-foreground"}`}
              >
                {w.label}
              </button>
            );
          })}
        </div>
        <select aria-label="App" className={field} value={app} onChange={(e) => set("app", e.target.value)}>
          <option value="">All apps</option>
          {[...new Set([...options.apps, app].filter(Boolean))].map((a) => (
            <option key={a}>{a}</option>
          ))}
        </select>
        {!showMore && (
          <button onClick={() => setMore(true)} className="min-h-10 px-2 text-muted underline underline-offset-4 hover:text-foreground">
            More filters
          </button>
        )}
        {showMore && (
          <>
            <select aria-label="Version" className={field} value={version} onChange={(e) => set("version", e.target.value)}>
              <option value="">All versions</option>
              {[...new Set([...options.versions, version].filter(Boolean))].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
            <select aria-label="Model" className={field} value={model} onChange={(e) => set("model", e.target.value)}>
              <option value="">All models</option>
              {[...new Set([...options.models, model].filter(Boolean))].map((m) => (
                <option key={m} value={m}>
                  {modelName(m)}
                </option>
              ))}
            </select>
            <select aria-label="Result" className={field} value={status} onChange={(e) => set("status", e.target.value)}>
              <option value="">All results</option>
              <option value="ok">Answered</option>
              <option value="hold">Stopped by a budget</option>
              <option value="error">Failed</option>
            </select>
          </>
        )}
        {filtered && (
          <button
            onClick={() => {
              setMore(false);
              setLimit(PAGE);
              router.replace(`${path}?window=${win}${fixed ? `&from=${fixed.from}&to=${fixed.to}` : ""}`, { scroll: false });
            }}
            className="inline-flex min-h-10 items-center gap-1 px-2 text-primary"
          >
            <X aria-hidden className="size-4" /> Clear
          </button>
        )}
      </div>

      {error && <p className="mb-3 text-sm text-critical">Not updating: {error}</p>}

      {holding
        .filter((h) => !app || h.app === app)
        .map((h) => (
          <p key={h.app} className="mb-3 text-sm text-muted">
            {h.waiting ? waitingText(h.waiting) : "New calls are waiting"} at <b>{h.app}</b>. They show up here once you decide.
          </p>
        ))}

      {rows === null ? (
        <div className="h-96 animate-pulse rounded-xl bg-surface-muted" aria-busy="true" />
      ) : (
        <section className="panel">
          <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-2 text-sm">
            <p className="flex-1" aria-live="polite">
              <b className="tabular-nums">{plural(shown.length, "call")}</b> cost <b className="tabular-nums">{money(total)}</b>
              {refused > 0 && <>, {count(refused)} stopped by a budget</>}
              {errors > 0 && <>, {count(errors)} failed</>}
              {truncated && (
                <span className="text-warning">. Only the newest {MAX_ROWS.toLocaleString("en-US")} are loaded, so pick a shorter time to see the rest</span>
              )}
            </p>
            <button
              onClick={exportCsv}
              disabled={shown.length === 0}
              className="inline-flex min-h-10 items-center gap-2 rounded-full border border-border-input px-4 font-medium hover:bg-surface-muted disabled:opacity-50"
            >
              <Download aria-hidden className="size-4" /> Download
            </button>
          </div>
          {shown.length === 0 ? (
            <p className="p-6 text-sm text-muted">No AI calls here. Pick a longer time{filtered ? " or clear the filters" : ""}.</p>
          ) : (
            <div>
              <table className="w-full text-sm">
                <thead className="text-left text-muted">
                  <tr>
                    <th className="px-4 py-2 font-normal">Time</th>
                    <th className="py-2 pr-3 font-normal">App</th>
                    <th className="py-2 pr-3 font-normal max-md:hidden">Model</th>
                    <th className="py-2 pr-3 font-normal max-sm:hidden">Result</th>
                    <th className="py-2 pr-3 text-right font-normal">Cost</th>
                    <th className="w-12 py-2 pr-2">
                      <span className="sr-only">Details</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {shown.slice(0, limit).map((r, i) => {
                    const st = rowStatus(r);
                    // Not the position: new calls push rows down, and an open one must stay open.
                    const id = ids[i];
                    const isOpen = open === id;
                    const newDay = i === 0 ? day(r.ts_ms) !== "Today" : day(shown[i - 1].ts_ms) !== day(r.ts_ms);
                    const result = st.tone === "ok" ? "Answered" : st.label;
                    return (
                      <Fragment key={id}>
                      {newDay && (
                        <tr className="border-t border-border bg-surface-muted">
                          <th colSpan={6} scope="colgroup" className="px-4 py-2 text-left font-medium">
                            {day(r.ts_ms)}
                          </th>
                        </tr>
                      )}
                      {/* The whole row opens for the mouse; the button does it for the keyboard. */}
                      <tr
                        onClick={() => setOpen(isOpen ? null : id)}
                        className={`cursor-pointer border-t border-border hover:bg-surface-muted ${isOpen ? "bg-surface-muted" : ""}`}
                      >
                        <td className="px-4 py-2 whitespace-nowrap text-muted">{time(r.ts_ms)}</td>
                        <td className="py-2 pr-3 break-all">
                          {r.app}
                          {st.tone !== "ok" && <span className={`block sm:hidden ${tone[st.tone]}`}>{result}</span>}
                        </td>
                        <td className="py-2 pr-3 break-all max-md:hidden">{modelName(r.model)}</td>
                        <td className={`py-2 pr-3 whitespace-nowrap max-sm:hidden ${tone[st.tone]}`}>{result}</td>
                        <td className="py-2 pr-3 text-right">{r.priced ? money(r.cost_usd) : <span className="text-warning">{r.usage_missing ? "not measured" : "no price"}</span>}</td>
                        <td className="py-1 pr-2">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpen(isOpen ? null : id);
                            }}
                            aria-expanded={isOpen}
                            aria-label={isOpen ? "Hide details" : "Show details"}
                            className="flex size-9 items-center justify-center rounded-md"
                          >
                            <ChevronDown aria-hidden className={`size-4 transition-transform ${isOpen ? "rotate-180" : ""}`} />
                          </button>
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-surface-muted">
                          <td colSpan={6} className="px-4 pt-1 pb-4">
                            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm lg:grid-cols-4">
                              <div>
                                <dt className="text-muted">Model</dt>
                                <dd className="break-all">
                                  {r.model}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-muted">Version</dt>
                                <dd>
                                  <button onClick={() => set("version", r.version)} title={`Show only ${r.version}`} className="underline underline-offset-4">
                                    {r.version}
                                  </button>
                                </dd>
                              </div>
                              <div>
                                <dt className="text-muted">Question and answer length</dt>
                                <dd>
                                  {count(r.input_tokens)} tokens in, {count(r.output_tokens)} out
                                  {r.cached_tokens > 0 && `, ${count(r.cached_tokens)} from the cache`}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-muted">Exact cost</dt>
                                <dd>
                                  {r.priced ? `$${r.cost_usd.toFixed(6)}` : r.usage_missing ? "The provider never said how many tokens this call used" : "We have no price for this model"}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-muted">Result</dt>
                                <dd>
                                  HTTP {r.status}
                                  {r.finish_reason === "aq_budget_reached" && ", stopped by your budget"}
                                  {r.status === 429 && r.finish_reason !== "aq_budget_reached" && ", the AI provider got too many calls"}
                                  {r.finish_reason && r.finish_reason !== "aq_budget_reached" && `, ended with "${r.finish_reason}"`}
                                  {r.status >= 400 && r.finish_reason !== "aq_budget_reached" && ". We do not keep the provider's error message."}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-muted">Time taken</dt>
                                <dd>
                                  {r.latency_ms !== undefined ? `${(r.latency_ms / 1000).toFixed(1)} s` : "Not reported"}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-muted">User</dt>
                                <dd className="break-all">
                                  {r.end_user ?? "Not sent by the app (x-aq-user header)"}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-muted">App</dt>
                                <dd className="break-all">
                                  <Link href={`/apps/${encodeURIComponent(r.app)}`} className="underline underline-offset-4">
                                    Open {r.app}
                                  </Link>
                                </dd>
                              </div>
                            </dl>
                          </td>
                        </tr>
                      )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
              {shown.length > limit && (
                <div className="border-t border-border p-4 text-center">
                  <button onClick={() => setLimit(limit + 100)} className="btn">
                    Show more
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </main>
  );
}

export default function RequestsPage() {
  return (
    <Suspense fallback={<div className="mx-auto mt-6 h-96 w-full max-w-7xl animate-pulse rounded-xl bg-surface-muted" />}>
      <RequestsLog />
    </Suspense>
  );
}

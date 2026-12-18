"use client";

// Requests log: every AI call with app, version, model, tokens, cost and
// status. Filters live in the URL so other screens can link to a slice,
// e.g. /requests?app=gift-shop-python&version=v2.4.

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Fragment, Suspense, useEffect, useMemo, useState } from "react";
import { ChevronDown, Download, PauseCircle, X } from "lucide-react";
import { downloadCsv, plural } from "@/lib/csv";
import { type AppView, waitingText } from "@/lib/types";
import { type WindowKey, WINDOWS, rowStatus, useRequests, MAX_ROWS } from "@/lib/requests";
import { count, modelName, money } from "@/lib/format";

const time = (ms: number) =>
  new Date(ms).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" });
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
  const [holding, setHolding] = useState<{ app: string; waiting?: number }[]>([]);

  // Held calls are still waiting inside the proxy: they reach this log only
  // when they finish or are refused, so say that instead of showing nothing.
  useEffect(() => {
    let stop = false;
    const load = () =>
      fetch("/api/limits/state", { cache: "no-store" })
        .then((r) => r.json())
        .then(
          (s) =>
            !stop &&
            setHolding(
              ((s.apps ?? []) as AppView[]).filter((a) => a.mode === "holding").map((a) => ({ app: a.app, waiting: a.waiting_calls })),
            ),
        )
        .catch(() => {});
    load();
    const id = setInterval(load, 5000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, []);

  function set(key: string, value: string) {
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
  const total = shown.reduce((t, r) => t + r.cost_usd, 0);
  const refused = shown.filter((r) => rowStatus(r).tone === "hold").length;
  const errors = shown.filter((r) => rowStatus(r).tone === "error").length;
  const filtered = !!(app || version || model || status);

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
      <header className="mb-4">
        <h1 className="text-2xl font-semibold tracking-tight">Requests</h1>
        <p className="text-sm text-muted">Every AI call through the proxy. Filter to trace a cost to an app, a release or a model.</p>
      </header>

      <div role="group" aria-label="Filters" className="mb-4 flex flex-wrap items-end gap-3 text-sm">
        <label className="flex flex-col gap-1">
          Time
          <select className={field} value={fixed ? "fixed" : win} onChange={(e) => set("window", e.target.value)}>
            {fixed && <option value="fixed">{fixedLabel(fixed)}</option>}
            {WINDOWS.map((w) => (
              <option key={w.key} value={w.key}>
                {w.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          App
          <select className={field} value={app} onChange={(e) => set("app", e.target.value)}>
            <option value="">All apps</option>
            {options.apps.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          Version
          <select className={field} value={version} onChange={(e) => set("version", e.target.value)}>
            <option value="">All versions</option>
            {options.versions.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          Model
          <select className={field} value={model} onChange={(e) => set("model", e.target.value)}>
            <option value="">All models</option>
            {options.models.map((m) => (
              <option key={m} value={m}>
                {modelName(m)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          Result
          <select className={field} value={status} onChange={(e) => set("status", e.target.value)}>
            <option value="">All results</option>
            <option value="ok">OK</option>
            <option value="hold">Refused by a budget</option>
            <option value="error">Errors</option>
          </select>
        </label>
        {filtered && (
          <button
            onClick={() => router.replace(`${path}?window=${win}${fixed ? `&from=${fixed.from}&to=${fixed.to}` : ""}`, { scroll: false })}
            className="inline-flex min-h-10 items-center gap-1 px-2 text-primary"
          >
            <X aria-hidden className="size-4" /> Clear filters
          </button>
        )}
      </div>

      {error && <p className="mb-3 text-sm text-critical">Not updating: {error}</p>}

      {holding.filter((h) => !app || h.app === app).map((h) => (
        <p key={h.app} className="mb-3 flex items-start gap-2 rounded-lg border border-hold/40 bg-hold-subtle p-3 text-sm">
          <PauseCircle aria-hidden className="mt-0.5 size-4 shrink-0 text-hold" />
          <span>
            <b>{h.app}</b> is on hold.{" "}
            {h.waiting !== undefined ? <b>{waitingText(h.waiting)}</b> : "Its new calls are waiting"} inside the proxy for a decision, so{" "}
            {h.waiting === 1 ? "it is" : "they are"} not in this log yet. Each one appears when
            it goes through after you continue, or as &ldquo;Refused: budget&rdquo; if it is stopped.
          </span>
        </p>
      ))}

      {rows === null ? (
        <div className="h-96 animate-pulse rounded-xl bg-surface-muted" aria-busy="true" />
      ) : (
        <section className="rounded-xl border border-border bg-surface">
          <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-2 text-sm">
            <p className="flex-1" aria-live="polite">
              <b className="tabular-nums">{plural(shown.length, "request")}</b> · <b className="tabular-nums">{money(total)}</b>
              {refused > 0 && <> · {plural(refused, "refused by a budget", "refused by a budget")}</>}
              {errors > 0 && <> · {plural(errors, "error")}</>}
              {fixed && <span className="text-muted"> · {fixedLabel(fixed)}</span>}
              {truncated && (
                <span className="text-warning"> · only the latest {MAX_ROWS.toLocaleString("en-US")} calls in this range are loaded; narrow the time or filters</span>
              )}
            </p>
            <button
              onClick={exportCsv}
              disabled={shown.length === 0}
              className="inline-flex min-h-10 items-center gap-2 rounded-md border border-border-input px-3 font-medium hover:bg-surface-muted disabled:opacity-50"
            >
              <Download aria-hidden className="size-4" /> Download CSV
            </button>
          </div>
          {shown.length === 0 ? (
            <p className="p-6 text-sm text-muted">No requests match these filters in this time window.</p>
          ) : (
            <div className="relative max-h-[70vh] overflow-auto">
              <table className="w-full min-w-[860px] text-sm">
                <thead className="sticky top-0 bg-surface text-left text-muted">
                  <tr>
                    <th className="px-4 py-2 font-normal">Time</th>
                    <th className="py-2 pr-3 font-normal">App</th>
                    <th className="py-2 pr-3 font-normal">Version</th>
                    <th className="py-2 pr-3 font-normal">Model</th>
                    <th className="py-2 pr-3 font-normal">User</th>
                    <th className="py-2 pr-3 text-right font-normal">Tokens in / out</th>
                    <th className="py-2 pr-3 text-right font-normal">Cost</th>
                    <th className="py-2 pr-3 font-normal">Result</th>
                    <th className="py-2 pr-4">
                      <span className="sr-only">Details</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {shown.slice(0, 500).map((r, i) => {
                    const st = rowStatus(r);
                    const id = `${r.ts_ms}-${r.app}-${i}`;
                    const isOpen = open === id;
                    return (
                      <Fragment key={id}>
                      <tr className={`border-t border-border ${isOpen ? "bg-surface-muted" : ""}`}>
                        <td className="px-4 py-2 whitespace-nowrap">{time(r.ts_ms)}</td>
                        <td className="py-2 pr-3">
                          <Link href={`/apps/${encodeURIComponent(r.app)}`} className="text-primary hover:underline">
                            {r.app}
                          </Link>
                        </td>
                        <td className="py-2 pr-3">
                          <button
                            onClick={() => set("version", r.version)}
                            title={`Show only ${r.version}`}
                            className="rounded-full border border-border px-2 py-0.5 text-xs hover:border-border-input"
                          >
                            {r.version}
                          </button>
                        </td>
                        <td className="py-2 pr-3 break-all">{modelName(r.model)}</td>
                        <td className="py-2 pr-3 text-muted">{r.end_user ?? "—"}</td>
                        <td className="py-2 pr-3 text-right">
                          {count(r.input_tokens)} / {count(r.output_tokens)}
                        </td>
                        <td className="py-2 pr-3 text-right">{r.priced ? money(r.cost_usd) : <span className="text-warning">{r.usage_missing ? "not measured" : "no price"}</span>}</td>
                        <td className={`py-2 pr-3 whitespace-nowrap ${tone[st.tone]}`}>{st.label}</td>
                        <td className="py-1 pr-2">
                          <button
                            onClick={() => setOpen(isOpen ? null : id)}
                            aria-expanded={isOpen}
                            aria-label={isOpen ? "Hide details" : "Show details"}
                            className="flex size-9 items-center justify-center rounded-md hover:bg-surface-muted"
                          >
                            <ChevronDown aria-hidden className={`size-4 transition-transform ${isOpen ? "rotate-180" : ""}`} />
                          </button>
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-surface-muted">
                          <td colSpan={9} className="px-4 pb-4">
                            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
                              <div>
                                <dt className="text-muted">Time</dt>
                                <dd>{new Date(r.ts_ms).toISOString().replace("T", " ").replace("Z", " UTC")}</dd>
                              </div>
                              <div>
                                <dt className="text-muted">Model</dt>
                                <dd className="break-all">{r.model}</dd>
                              </div>
                              <div>
                                <dt className="text-muted">Tokens</dt>
                                <dd>
                                  {count(r.input_tokens)} in · {count(r.output_tokens)} out · {count(r.cached_tokens)} cached
                                </dd>
                              </div>
                              <div>
                                <dt className="text-muted">Cost</dt>
                                <dd>{r.priced ? `$${r.cost_usd.toFixed(6)}` : r.usage_missing ? "The provider never said how many tokens this call used" : "No price known for this model"}</dd>
                              </div>
                              <div>
                                <dt className="text-muted">Result</dt>
                                <dd>
                                  HTTP {r.status}
                                  {r.finish_reason === "aq_budget_reached" && " · refused by your budget rule"}
                                  {r.status === 429 && r.finish_reason !== "aq_budget_reached" && " · the provider limited the rate"}
                                  {r.finish_reason && ` · finished: ${r.finish_reason}`}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-muted">User</dt>
                                <dd>{r.end_user ?? "Not labelled (x-aq-user header)"}</dd>
                              </div>
                              <div>
                                <dt className="text-muted">Latency</dt>
                                <dd>{r.latency_ms !== undefined ? `${(r.latency_ms / 1000).toFixed(2)} s` : "Not reported"}</dd>
                              </div>
                              <div>
                                <dt className="text-muted">Error body</dt>
                                <dd>Not stored: the proxy keeps the status, not the provider&apos;s message.</dd>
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
              {shown.length > 500 && (
                <p className="border-t border-border px-4 py-3 text-sm text-muted">
                  Showing the newest 500 of {count(shown.length)}. The totals above include all of them.
                </p>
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

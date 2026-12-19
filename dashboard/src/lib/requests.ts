"use client";

// Raw request rows from the cost service, shared by the Requests log and app pages.

import { every } from "@/lib/live";
import { useEffect, useState } from "react";

export type RequestRow = {
  ts_ms: number;
  app: string;
  version: string;
  model: string;
  end_user: string | null;
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
  cost_usd: number;
  priced: boolean;
  /** The provider never said how many tokens the call used. */
  usage_missing?: boolean;
  status: number;
  finish_reason: string | null;
  /** Missing from older cost services. */
  latency_ms?: number;
};

export const WINDOWS = [
  { key: "1h", label: "Last hour", ms: 3600_000 },
  { key: "6h", label: "Last 6 hours", ms: 6 * 3600_000 },
  { key: "24h", label: "Last 24 hours", ms: 24 * 3600_000 },
] as const;
export type WindowKey = (typeof WINDOWS)[number]["key"];

/** Polls the rows for a window; newest first. */
/** Finish reason the proxy records for a call refused by a budget rule. */
const BUDGET_REFUSED = "aq_budget_reached";

/** A fixed time range (ms since epoch), e.g. the windows an explanation compared. */
export type FixedRange = { from: number; to: number };

export function useRequests(windowKey: WindowKey, refreshMs = 10_000, fixed?: FixedRange | null) {
  const [rows, setRows] = useState<RequestRow[] | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [range, setRange] = useState<FixedRange | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stop = false;
    const ms = WINDOWS.find((w) => w.key === windowKey)?.ms ?? 3600_000;
    async function load() {
      try {
        const to = fixed ? fixed.to : Date.now();
        const from = fixed ? fixed.from : to - ms;
        const r = await fetch(`/api/costs/requests?from_ms=${from}&to_ms=${to}&limit=${MAX_ROWS}&newest=true`, { cache: "no-store" });
        const b = await r.json();
        if (!r.ok) throw new Error(b.error ?? `HTTP ${r.status}`);
        if (stop) return;
        setRows([...(b.requests as RequestRow[])].reverse());
        setTruncated(!!b.truncated);
        setRange({ from, to });
        setError(null);
      } catch (e) {
        if (!stop) setError(e instanceof Error ? e.message : "could not load requests");
      }
    }
    // A fixed range doesn't change: load it once.
    const end = fixed ? void load() : every(refreshMs, load);
    return () => {
      stop = true;
      end?.();
    };
  }, [windowKey, refreshMs, fixed?.from, fixed?.to]); // eslint-disable-line react-hooks/exhaustive-deps

  return { rows, truncated, error, range };
}

/** Plain status for a row: budget refusals are not production errors. */
/** Most rows one request log load asks for. */
export const MAX_ROWS = 5000;

export function rowStatus(r: RequestRow): { label: string; tone: "ok" | "hold" | "error" } {
  if (r.status === 429 && r.finish_reason === BUDGET_REFUSED) return { label: "Refused: budget", tone: "hold" };
  if (r.status === 429) return { label: "Rate limited (429)", tone: "error" };
  if (r.status >= 400) return { label: `Error ${r.status}`, tone: "error" };
  return { label: "OK", tone: "ok" };
}

/** Sum cost and count by a key. */
export function groupBy(rows: RequestRow[], key: (r: RequestRow) => string) {
  const m = new Map<string, { label: string; cost: number; requests: number; input: number; output: number }>();
  for (const r of rows) {
    const k = key(r);
    const g = m.get(k) ?? { label: k, cost: 0, requests: 0, input: 0, output: 0 };
    g.cost += r.cost_usd;
    g.requests += 1;
    g.input += r.input_tokens;
    g.output += r.output_tokens;
    m.set(k, g);
  }
  return [...m.values()].sort((a, b) => b.cost - a.cost);
}

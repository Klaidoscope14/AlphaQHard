// Shapes returned by our services (see the Rust and Go code).

type Mode = "normal" | "warning" | "holding" | "stopped";

import { forget } from "@/lib/live";

export type Budget = {
  app: string; // "*" = default for every app
  period: "day" | "month";
  limit_nusd: number;
  warn_pct: number;
  at_limit: "hold" | "stop";
  hold_timeout_s: number;
  on_timeout: "stop" | "continue";
  suggest_model: string | null;
};

type Alternative = {
  model: string;
  breaks_even_at_length: number | null;
  // From a cost test on the app's own calls. null: nobody knows yet.
  measured: {
    verdict: "cheaper" | "dearer" | "unclear" | "measuring";
    calls: number;
    saving_pct: number;
    low_pct: number;
    high_pct: number;
    saving_usd: number;
  } | null;
};

export type Suggestion = {
  from: string;
  to: string;
  calls: number;
  cost_usd: number;
  chosen: boolean; // by the owner, whatever it costs
  known: Alternative | null; // null: no price for the model
};

export type AppView = {
  app: string;
  mode: Mode;
  spend_nusd: number;
  limit_nusd: number;
  spend_bp: number;
  since_ms: number;
  hold_until_ms: number | null;
  decision_id: string | null;
  stopped_by_owner: boolean;
  model_switch: Record<string, string>;
  reasons: string[];
  budget: Budget | null;
  suggestion: Suggestion | null;
  /** Calls waiting in proxies for a decision right now. Missing from older limit services. */
  waiting_calls?: number;
};

/** "1 call is" / "12 calls are" waiting. */
export function waitingText(n: number): string {
  return n === 1 ? "1 call is waiting" : `${n.toLocaleString("en-US")} calls are waiting`;
}

export type Decision = {
  decision_id: string;
  app: string;
  status: "waiting" | "applying" | "continued" | "stopped" | "lapsed";
  resolved_ms?: number;
  deadline_ms: number;
  on_timeout: "stop" | "continue";
  limit_usd: number;
  spend_usd: number;
  resolved_by?: string;
  added_usd?: number;
};

export type Alert = {
  id: string;
  app: string;
  level: "info" | "warning" | "critical";
  kind: string;
  message: string;
  ts_ms: number;
  dismissed: boolean;
  extra?: { suggestion?: Suggestion | null; decision_id?: string; loop_id?: string | null; models?: string[] } & {
    // On a spike. Older ones have no reason and no usual rate.
    ratio?: number | null;
    change_ms?: number;
    current_usd_per_min?: number;
    usual_usd_per_min?: number;
    current_minutes?: number;
    baseline_minutes?: number;
    reason?: string;
  };
};

export const NUSD = 1e9;

export function usd(v: number): string {
  if (v === 0) return "$0.00";
  if (Math.abs(v) < 0.01) return `$${v.toFixed(6)}`;
  if (Math.abs(v) < 1) return `$${v.toFixed(3)}`;
  return `$${v.toFixed(2)}`;
}

export async function postJSON(url: string, body: unknown, method = "POST") {
  const res = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  forget();
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
}

export function savingText(s: Suggestion): string {
  const m = s.known?.measured;
  if (!s.known) return "we do not know its price";
  if (!m) return "not tested on this app's calls yet, so we cannot say whether it is cheaper";
  const range = `${m.low_pct.toFixed(0)}% to ${m.high_pct.toFixed(0)}%`;
  if (m.verdict !== "cheaper") return `a cost test on ${m.calls} calls did not find it cheaper (likely saving ${range})`;
  return `a cost test on ${m.calls} calls measured ${m.saving_pct.toFixed(0)}% less (likely ${range}): ${usd(m.saving_usd)} of the last ${usd(s.cost_usd)}`;
}

/** Offer the switch itself only if it was measured cheaper or the owner chose it. */
export const canSwitch = (s: Suggestion) => s.chosen || s.known?.measured?.verdict === "cheaper";

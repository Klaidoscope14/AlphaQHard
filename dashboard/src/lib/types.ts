// Shapes returned by our services (see the Rust and Go code).

export type Mode = "normal" | "warning" | "holding" | "stopped";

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

export type Suggestion = {
  from: string;
  to: string;
  input_saving_pct: number | null;
  output_saving_pct: number | null;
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
  extra?: { suggestion?: Suggestion | null; decision_id?: string; loop_id?: string | null };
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
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
}

export function savingText(s: Suggestion): string {
  if (s.input_saving_pct === null || s.output_saving_pct === null) return "saving unknown (no price for one of the models)";
  return `about ${s.input_saving_pct}% cheaper on input and ${s.output_saving_pct}% on output tokens`;
}

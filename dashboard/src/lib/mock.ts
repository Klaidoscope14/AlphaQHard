// Sample-data mode for running the dashboard on its own (AQ_MOCK=1).
// Answers the same paths the real services do, with a small in-memory state
// so hold/continue/stop, budgets and alerts behave like the demo story.
// Server-only: imported by lib/backend.ts.

import type { AppView, Budget, Decision, Alert, Suggestion } from "./types";

const NUSD = 1e9;
const MIN = 60_000;

type Store = {
  started: number;
  budgets: Budget[];
  spend: Record<string, number>; // USD today
  mode: Record<string, AppView["mode"]>;
  stoppedByOwner: Record<string, boolean>;
  modelSwitch: Record<string, Record<string, string>>;
  decisions: Decision[];
  alerts: Alert[];
  gpu: Record<string, unknown> & { status: string; started_ms: number } | null;
  connection: { account_id: string; region: string; provider: string; status: "waiting" | "connected" } | null;
  connected: Set<string>;
  detection: Record<string, { wait_minutes: number; min_usd_per_min: number }>;
};

const g = globalThis as unknown as { __aqMock?: Store };

/** A switch a (sample) cost test measured as cheaper. */
function suggestion(from: string, to: string): Suggestion {
  const measured = { verdict: "cheaper" as const, calls: 30, saving_pct: 61, low_pct: 55, high_pct: 66, saving_usd: 14.3 };
  return { from, to, calls: 9_120, cost_usd: 23.4, chosen: false, known: { model: to, breaks_even_at_length: 3.4, measured } };
}

function budget(app: string, limit: number): Budget {
  return {
    app,
    period: "day",
    limit_nusd: limit * NUSD,
    warn_pct: 80,
    at_limit: "hold",
    hold_timeout_s: 300,
    on_timeout: "stop",
    suggest_model: app === "*" ? null : "deepseek-ai/deepseek-v4.1-flash-1017",
  };
}

function store(): Store {
  if (g.__aqMock) return g.__aqMock;
  const now = Date.now();
  const s: Store = {
    started: now,
    budgets: [budget("*", 5), budget("support-bot", 5)],
    spend: { "gift-shop-python": 4.1, "support-bot": 5.0, "image-tagger": 1.0 },
    mode: { "gift-shop-python": "warning", "support-bot": "holding", "image-tagger": "normal" },
    stoppedByOwner: {},
    modelSwitch: {},
    decisions: [
      {
        decision_id: "dec-1",
        app: "support-bot",
        status: "waiting",
        deadline_ms: now + 4.5 * MIN,
        on_timeout: "stop",
        limit_usd: 5,
        spend_usd: 5,
      },
    ],
    alerts: [
      {
        id: "al-hold",
        app: "support-bot",
        level: "critical",
        kind: "limit_hold",
        message: "support-bot reached its day AI budget ($5.000000). New AI calls are on hold: continue or stop?",
        ts_ms: now - 30_000,
        dismissed: false,
        extra: { decision_id: "dec-1" },
      },
      {
        id: "al-warn",
        app: "gift-shop-python",
        level: "warning",
        kind: "budget_warning",
        message: "gift-shop-python has used 82% of its $5.00 daily budget.",
        ts_ms: now - 4 * MIN,
        dismissed: false,
        extra: {
          suggestion: suggestion("deepseek-ai/deepseek-v4-0925", "deepseek-ai/deepseek-v4.1-flash-1017"),
        },
      },
      {
        id: "al-spike",
        app: "gift-shop-python",
        level: "info",
        kind: "spike",
        message: "gift-shop-python spends 4.3× its usual rate since 12 min ago. Likely cause: release v2.4 sends ~3,400 input tokens per call, up from ~900.",
        ts_ms: now - 9 * MIN,
        dismissed: false,
      },
    ],
    connection: null,
    gpu: null,
    connected: new Set(),
    detection: {},
  };
  g.__aqMock = s;
  return s;
}

// Deterministic noise so the chart doesn't jump on every refresh.
function noise(i: number) {
  const x = Math.sin(i * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

function perMinute(app: string, minuteIndex: number): number {
  // minuteIndex: 0 = 59 minutes ago … 59 = this minute
  const base = app === "gift-shop-python" ? 0.012 : app === "support-bot" ? 0.009 : 0.003;
  const spike = app === "gift-shop-python" && minuteIndex >= 48 ? 0.04 + noise(minuteIndex) * 0.01 : 0;
  const held = app === "support-bot" && minuteIndex >= 59 ? -base : 0;
  return Math.max(0, base * (0.75 + noise(minuteIndex * 7 + app.length) * 0.5) + spike + held);
}

const APPS = ["gift-shop-python", "support-bot", "image-tagger"];
// Functions connected in the sample Connect flow also send calls (step 4).
const nameInCosts = (id: string) => id.replace(/^eks:[^/]+\/([^/]+)\/[^/]+\/(.+)$/, "$2.$1").replace(/^ecs:.*\//, "");
const connectedTraffic = () => [...store().connected].filter((f) => !APPS.includes(f) && f !== "image-resizer").map(nameInCosts);
const VERSIONS: Record<string, string> = { "gift-shop-python": "v2.4", "support-bot": "v1.9", "image-tagger": "v0.3" };
const MODELS = ["deepseek-ai/deepseek-v4-0925", "deepseek-ai/deepseek-v4.1-flash-1017", "qwen/qwen3-72b"];

function costs() {
  const s = store();
  const now = Date.now();
  const thisMin = Math.floor(now / MIN) * MIN;
  const per_minute = Array.from({ length: 60 }, (_, i) => {
    const c = APPS.reduce((t, a) => t + perMinute(a, i), 0);
    return { minute_ms: thisMin - (59 - i) * MIN, cost_usd: c, requests: Math.round(c * 1800) };
  });
  const hour = per_minute.reduce((t, p) => t + p.cost_usd, 0);
  const todayCost = Object.values(s.spend).reduce((a, b) => a + b, 0);
  const totals = (cost: number) => ({
    cost_usd: cost,
    requests: Math.round(cost * 1800),
    input_tokens: Math.round(cost * 2_900_000),
    output_tokens: Math.round(cost * 610_000),
    unpriced_requests: 0,
    unmeasured_requests: 0,
  });
  const extra = connectedTraffic().map((app, i) => ({
    ts_ms: now - 2000 - i * 1000,
    app,
    version: "v1.0",
    end_user: null,
    model: MODELS[1],
    input_tokens: 640,
    output_tokens: 180,
    cost_usd: (640 * 0.07 + 180 * 0.3) / 1e6,
    costed: true,
    priced: true,
    latency_ms: 900,
    status: 200,
  }));
  const recent = Array.from({ length: 14 }, (_, i) => {
    const app = APPS[i % 5 === 4 ? 2 : i % 3 === 2 ? 1 : 0];
    const inTok = 800 + Math.round(noise(i) * 2400);
    const outTok = 120 + Math.round(noise(i + 3) * 500);
    const model = s.modelSwitch[app]?.[MODELS[0]] ?? (app === "image-tagger" ? MODELS[2] : MODELS[0]);
    const refused = s.mode[app] === "stopped";
    return {
      ts_ms: now - i * 7_000 - Math.round(noise(i) * 4000),
      app,
      version: VERSIONS[app],
      end_user: i % 4 === 0 ? null : `user-${100 + ((i * 37) % 900)}`,
      model,
      input_tokens: inTok,
      output_tokens: outTok,
      cost_usd: (inTok * 0.27 + outTok * 1.1) / 1e6,
      costed: true,
      priced: true,
      latency_ms: 600 + Math.round(noise(i + 9) * 2200),
      status: refused ? 429 : 200,
      finish_reason: refused ? "aq_budget_reached" : "stop",
    };
  });
  const byModel = [
    { label: MODELS[0], ...totals(todayCost * 0.71) },
    { label: MODELS[2], ...totals(todayCost * 0.17) },
    { label: MODELS[1], ...totals(todayCost * 0.12) },
  ];
  const byVersion = APPS.map((a) => ({ label: `${a} ${VERSIONS[a]}`, ...totals(s.spend[a]) })).sort((x, y) => y.cost_usd - x.cost_usd);
  return {
    tenant: "dev",
    generated_ms: now,
    today: totals(todayCost),
    last_hour: totals(hour),
    per_minute,
    by_model: byModel,
    by_version: byVersion,
    recent: [...extra, ...recent],
  };
}

// Raw rows for /v1/requests: ~1 row per app every 2 minutes, plus a burst
// for gift-shop-python v2.4 in the last 12 minutes (the spike).
function requests(fromMs: number, toMs: number, limit: number) {
  const s = store();
  const step = 2 * MIN;
  const out = [];
  for (let t = Math.ceil(fromMs / step) * step; t <= toMs; t += step) {
    const k = Math.floor(t / step);
    for (const app of [...APPS, ...connectedTraffic()]) {
      const spike = app === "gift-shop-python" && toMs - t < 12 * MIN;
      const v = app === "gift-shop-python" && toMs - t > 6 * 3600_000 ? "v2.3" : VERSIONS[app] ?? "v1.0";
      const n = spike ? 3 : 1;
      for (let j = 0; j < n; j++) {
        const r = noise(k * 31 + app.length * 7 + j);
        const inTok = v === "v2.4" ? 3000 + Math.round(r * 800) : 700 + Math.round(r * 500);
        const outTok = 120 + Math.round(noise(k + j + 5) * 400);
        const model = s.modelSwitch[app]?.[MODELS[0]] ?? (app === "image-tagger" ? MODELS[2] : r > 0.85 ? MODELS[1] : MODELS[0]);
        const refused = s.mode[app] === "stopped" && toMs - t < 5 * MIN;
        out.push({
          ts_ms: t + j * 9000 + Math.round(r * 5000),
          app,
          version: v,
          model,
          end_user: r > 0.3 ? `user-${100 + (k % 900)}` : null,
          input_tokens: refused ? 0 : inTok,
          output_tokens: refused ? 0 : outTok,
          cached_tokens: 0,
          cost_usd: refused ? 0 : (inTok * 0.27 + outTok * 1.1) / 1e6,
          priced: true,
          status: refused ? 429 : r > 0.985 ? 502 : 200,
          finish_reason: refused ? "aq_budget_reached" : "stop",
          latency_ms: refused ? 4 : 500 + Math.round(r * 2500),
        });
      }
    }
  }
  return { requests: out.slice(-limit), truncated: out.length > limit };
}

function budgetFor(app: string): Budget | null {
  const s = store();
  return s.budgets.find((b) => b.app === app) ?? s.budgets.find((b) => b.app === "*") ?? null;
}

function state() {
  const s = store();
  const now = Date.now();
  // Apply the hold timeout default.
  for (const d of s.decisions) {
    if (d.status === "waiting" && now > d.deadline_ms) {
      d.status = d.on_timeout === "continue" ? "continued" : "stopped";
      d.resolved_by = "timeout";
      s.mode[d.app] = d.status === "stopped" ? "stopped" : "normal";
      s.alerts.unshift({
        id: `al-${now}`,
        app: d.app,
        level: "info",
        kind: "decision",
        message:
          d.status === "stopped"
            ? `${d.app}: AI calls stopped (timeout).`
            : `${d.app}: limit raised by $${(d.limit_usd * 0.5).toFixed(6)}, held calls released (timeout).`,
        ts_ms: now,
        dismissed: false,
      });
    }
  }
  const apps: AppView[] = APPS.map((app) => {
    const b = budgetFor(app);
    const limit = b ? b.limit_nusd / NUSD : 0;
    const spend = s.spend[app];
    const d = s.decisions.find((x) => x.app === app && x.status === "waiting");
    const mode = s.mode[app];
    return {
      app,
      mode,
      spend_nusd: Math.round(spend * NUSD),
      limit_nusd: b?.limit_nusd ?? 0,
      spend_bp: limit > 0 ? Math.round((spend / limit) * 10000) : 0,
      since_ms: now - 20 * MIN,
      hold_until_ms: d?.deadline_ms ?? null,
      decision_id: d?.decision_id ?? null,
      stopped_by_owner: !!s.stoppedByOwner[app],
      model_switch: s.modelSwitch[app] ?? {},
      reasons: mode === "normal" ? [] : [mode === "warning" ? "spend_at_or_above_warn" : "spend_at_or_above_limit"],
      budget: b,
      // Sample traffic: about 12 calls a minute arrive while held; each waits at most 5 minutes.
      waiting_calls:
        mode === "holding" && d ? Math.max(1, Math.round((12 * Math.min(now - (d.deadline_ms - 5 * MIN), 5 * MIN)) / MIN)) : 0,
      suggestion:
        mode === "warning" && !s.modelSwitch[app]
          ? suggestion(MODELS[0], MODELS[1])
          : null,
    };
  });
  return { apps, budgets: s.budgets };
}

function anomaly() {
  const out: Record<string, unknown> = {};
  for (const app of APPS) {
    const series = Array.from({ length: 60 }, (_, i) => perMinute(app, i));
    const spike = app === "gift-shop-python";
    const base = app === "gift-shop-python" ? 0.012 : app === "support-bot" ? 0.009 : 0.003;
    out[app] = {
      status: spike ? "spike" : "normal",
      checked_ms: Date.now(),
      settings: { wait_minutes: 5 },
      minutes: series.map((_, i) => i),
      usd_per_min: series,
      assessment: {
        status: spike ? "spike" : "normal",
        change_probability: spike ? 0.97 : 0.04,
        run_length: spike ? 12 : 240,
        current_usd_per_min: series[59],
        recent_usd_per_min: series.slice(-5).reduce((a, b) => a + b, 0) / 5,
        expected_low_usd_per_min: base * 0.7,
        expected_high_usd_per_min: base * 1.3,
        ratio: spike ? 4.3 : 1,
      },
    };
  }
  return { apps: out };
}

function explain() {
  return {
    current_minutes: 60,
    baseline_minutes: 60,
    ai_summary:
      "Spend rose from $0.024/min to $0.061/min (+154%) in the last hour. 86% of the increase comes from gift-shop-python v2.4: its requests per minute stayed about the same, but cost per request went from $0.00026 to $0.00098 because prompts grew from about 900 to 3,400 input tokens after the v2.4 release.",
    ai_checked: true,
    ai_note: null,
    calculated_summary:
      "Cost per minute rose 154% (from $0.024 to $0.061). gift-shop-python v2.4 accounts for 86% of the change (likely 79–91%).",
    tool_calls: ["get_cost_breakdown", "get_version_history", "get_token_stats"],
    breakdown: {
      baseline_usd_per_min: 0.024,
      current_usd_per_min: 0.061,
      change_pct: 154,
      within_normal_variation: false,
      segments: [
        {
          label: "gift-shop-python v2.4",
          baseline_usd_per_min: 0.012,
          current_usd_per_min: 0.044,
          change_usd_per_min: 0.032,
          share_of_change_pct: 86.2,
          share_low_pct: 79.1,
          share_high_pct: 91.4,
          baseline_requests_per_min: 46.2,
          current_requests_per_min: 44.9,
          baseline_usd_per_request: 0.00026,
          current_usd_per_request: 0.00098,
        },
        {
          label: "support-bot v1.9",
          baseline_usd_per_min: 0.009,
          current_usd_per_min: 0.013,
          change_usd_per_min: 0.004,
          share_of_change_pct: 11.4,
          share_low_pct: 6.2,
          share_high_pct: 17.9,
          baseline_requests_per_min: 30.1,
          current_requests_per_min: 41.7,
          baseline_usd_per_request: 0.0003,
          current_usd_per_request: 0.00031,
        },
      ],
    },
  };
}

function recommendations() {
  const none = { saving_usd: null, saving_pct: null, monthly_saving_usd: null };
  return {
    requests_analysed: 18_420,
    days: 7,
    recommendations: [
      {
        id: "r1",
        app: "gift-shop-python",
        model: MODELS[0],
        kind: "cheaper_model",
        title: "Switch to deepseek-v4.1-flash-1017",
        to: MODELS[1],
        detail: "That is $14.30 of the $23.40 the last 9,120 calls cost. A switch moves all of this app's calls on this model.",
        saving_usd: 14.3,
        saving_pct: 61,
        monthly_saving_usd: 61.2,
        basis: "Measured by a cost test on 30 of this app's calls; likely between 55% and 66% less.",
        limit: "The test did not check the answers. Do that before you switch.",
      },
      {
        id: "r2",
        app: "gift-shop-python",
        model: MODELS[0],
        kind: "unmeasured",
        title: "Some calls could not be measured",
        detail: "12 of 9,132 calls ended without the provider saying how many tokens they used. Your bill may be higher than shown.",
        ...none,
        basis: "Calls that reached the provider but returned no token usage.",
      },
      {
        id: "r3",
        app: "support-bot",
        model: MODELS[0],
        kind: "worth_testing",
        title: `Worth testing: ${MODELS[1]}`,
        to: MODELS[1],
        detail: "Its prices are lower, but a switch pays only if its answers, hidden reasoning included, stay under 3.4 times as long as now.",
        ...none,
        basis: "Each of these calls priced again on the new model, with nothing cached.",
      },
    ],
  };
}

function gpus() {
  return {
    region: "ap-south-1",
    cards: [
      { instance_type: "g4dn.xlarge", gpus: 1, gpu_memory: "16 GB", vcpus: 4, memory: "16 GiB", usd_per_hour: 0.579, usd_per_month: 423, quota_group: "G and VT" },
      { instance_type: "g6.xlarge", gpus: 1, gpu_memory: "24 GB", vcpus: 4, memory: "16 GiB", usd_per_hour: 0.98, usd_per_month: 715, quota_group: "G and VT" },
      { instance_type: "g5.xlarge", gpus: 1, gpu_memory: "24 GB", vcpus: 4, memory: "16 GiB", usd_per_hour: 1.21, usd_per_month: 883, quota_group: "G and VT" },
      { instance_type: "g6e.xlarge", gpus: 1, gpu_memory: "48 GB", vcpus: 4, memory: "32 GiB", usd_per_hour: 2.24, usd_per_month: 1635, quota_group: "G and VT" },
    ],
    warning: "Sample data: prices are illustrative.",
    self_host: { model: MODELS[1], verdict: "", reason: "Sample data: no comparison for these models." },
    hours_per_month: 730,
    quota_request_url: "https://console.aws.amazon.com/servicequotas/",
  };
}

function json(body: unknown, status = 200) {
  return Response.json(body, { status });
}

export async function mockResponse(url: string, init: RequestInit = {}): Promise<Response> {
  const s = store();
  const u = new URL(url);
  const path = u.pathname;
  const method = (init.method ?? "GET").toUpperCase();
  const body = init.body ? JSON.parse(String(init.body)) : {};

  switch (path) {
    case "/v1/costs":
      return json(costs());
    case "/v1/forecast": {
      const spent = 148.3 + Object.values(s.spend).reduce((a, b) => a + b, 0);
      const method = "spent this month + (spend per day over the last 3 days, or since the month began) × days left";
      const share: Record<string, [number, number]> = { "gift-shop-python": [0.46, 4.9], "support-bot": [0.38, 3.8], "image-tagger": [0.16, 1.4] };
      const apps = Object.fromEntries(
        Object.entries(share).map(([a, [sh, rate]]) => {
          const ms = 148.3 * sh + s.spend[a];
          return [a, { month_spent_usd: ms, daily_rate_usd: rate, lookback_hours: 72, days_left: 13, month_end_usd: ms + 13 * rate, method }];
        }),
      );
      return json({ total: { month_spent_usd: spent, daily_rate_usd: 10.1, lookback_hours: 72, days_left: 13, month_end_usd: spent + 13 * 10.1, method }, apps });
    }
    case "/v1/requests": {
      const to = Number(u.searchParams.get("to_ms")) || Date.now();
      const from = Number(u.searchParams.get("from_ms")) || to - 24 * 3600_000;
      return json(requests(from, Math.min(to, Date.now()), Number(u.searchParams.get("limit")) || 2000));
    }
    case "/v1/state":
      return json(state());
    case "/v1/budgets": {
      if (method === "PUT") {
        const b = body.budget as Budget;
        s.budgets = [...s.budgets.filter((x) => x.app !== b.app), b];
        return json({ ok: true });
      }
      if (method === "DELETE") {
        const app = u.searchParams.get("app");
        s.budgets = s.budgets.filter((x) => x.app !== app);
        return json({ ok: true });
      }
      return json({ budgets: s.budgets });
    }
    case "/v1/decisions":
      state();
      return json({ decisions: s.decisions });
    case "/v1/decisions/resolve": {
      const d = s.decisions.find((x) => x.decision_id === body.decision_id);
      if (!d || d.status !== "waiting") return json({ error: "decision already made" }, 409);
      if (body.action === "continue") {
        const add = Number(body.add_usd) || d.limit_usd * 0.5;
        d.status = "continued";
        d.added_usd = add;
        const b = budgetFor(d.app);
        if (b) {
          const nb = { ...b, app: d.app, limit_nusd: b.limit_nusd + add * NUSD };
          s.budgets = [...s.budgets.filter((x) => x.app !== d.app), nb];
        }
        s.mode[d.app] = "normal";
      } else {
        d.status = "stopped";
        s.mode[d.app] = "stopped";
      }
      d.resolved_by = "you";
      s.alerts.unshift({ id: `al-${Date.now()}`, app: d.app, level: "info", kind: "decision", message: body.action === "continue" ? `${d.app}: limit raised by $${(d.added_usd ?? 0).toFixed(6)}, held calls released (you).` : `${d.app}: AI calls stopped (you).`, ts_ms: Date.now(), dismissed: false });
      return json({ ok: true, decision: d });
    }
    case "/v1/manage": {
      const app = body.app as string;
      if (body.action === "switch_model") {
        s.modelSwitch[app] = { ...(s.modelSwitch[app] ?? {}) };
        if (body.to) s.modelSwitch[app][body.from] = body.to;
        else delete s.modelSwitch[app][body.from];
      } else if (body.action === "stop") {
        s.mode[app] = "stopped";
        s.stoppedByOwner[app] = true;
      } else if (body.action === "resume") {
        s.mode[app] = "normal";
        s.stoppedByOwner[app] = false;
      } else if (body.action === "raise_limit") {
        const b = budgetFor(app);
        if (b) s.budgets = [...s.budgets.filter((x) => x.app !== app), { ...b, app, limit_nusd: b.limit_nusd + Number(body.add_usd) * NUSD }];
        s.mode[app] = "normal";
        s.stoppedByOwner[app] = false;
      }
      return json({ ok: true });
    }
    case "/v1/alerts":
      return json({ alerts: s.alerts });
    case "/v1/alerts/dismiss": {
      const a = s.alerts.find((x) => x.id === body.id);
      if (a) a.dismissed = true;
      return json({ ok: true });
    }
    case "/v1/anomaly":
      return json(anomaly());
    case "/v1/explain":
      await new Promise((r) => setTimeout(r, 1200));
      return json(explain());
    case "/v1/detection/settings":
      if (method === "PUT") {
        s.detection[body.app ?? "*"] = { wait_minutes: body.wait_minutes, min_usd_per_min: body.min_usd_per_min };
        return json({ ok: true });
      }
      return json({ defaults: { wait_minutes: 5, min_usd_per_min: 0.00005 }, apps: s.detection });
    case "/v1/recommendations":
      return json(recommendations());
    case "/v1/gpu": {
      const g = s.gpu;
      if (g && g.status === "starting" && Date.now() - g.started_ms > 8000) Object.assign(g, { status: "running", gpu: "Tesla T4, 15360 MiB, 580.95.05" });
      return json({ server: g, type: "g4dn.xlarge", max_hours: 3, limits: s.connection?.status === "connected" ? { g_and_vt_vcpus: 4, p_vcpus: 0 } : null });
    }
    case "/v1/gpu/launch": {
      const now = Date.now();
      s.gpu = { instance_id: "i-0123456789abcdef0", type: "g4dn.xlarge", region: "ap-south-1", status: "starting", by: "you@example.com", started_ms: now, ends_ms: now + body.hours * 3_600_000, usd_per_hour: body.usd_per_hour };
      return json({ server: s.gpu, type: "g4dn.xlarge", max_hours: 3, limits: s.connection?.status === "connected" ? { g_and_vt_vcpus: 4, p_vcpus: 0 } : null });
    }
    case "/v1/gpu/stop":
      Object.assign(s.gpu ?? {}, { status: "ended", ended_ms: Date.now(), why: "stopped by you@example.com" });
      return json({ server: s.gpu, type: "g4dn.xlarge", max_hours: 3, limits: s.connection?.status === "connected" ? { g_and_vt_vcpus: 4, p_vcpus: 0 } : null });
    case "/v1/gpus":
      return json(gpus());
    case "/v1/connect/status":
      if (s.connection && s.connection.status === "waiting" && Date.now() - s.started > 0) {
        s.connection = { ...s.connection, status: "connected" };
      }
      return json({ connection: s.connection, stack_status: s.connection ? "CREATE_COMPLETE" : null });
    case "/v1/connect/start":
      s.connection = { account_id: body.account_id, region: "ap-south-1", provider: body.provider ?? "hive", status: "waiting" };
      return json({ connect_url: "https://console.aws.amazon.com/cloudformation/home#/stacks/quickcreate", connection: s.connection });
    case "/v1/discover":
      return json({
        functions: [
          { name: "gift-shop-python", title: "gift-shop-python", kind: "Lambda", runtime: "python3.13", language: "Python", score: 0.92, clues: ["OPENAI_API_KEY set", "uses the openai library"], recommended: true, connected: s.connected.has("gift-shop-python") },
          { name: "ecs:shop/gift-shop-java", title: "gift-shop-java (shop cluster)", kind: "ECS", runtime: "container", language: "Java", score: 0.71, clues: ["OPENAI_BASE_URL set"], recommended: true, connected: s.connected.has("ecs:shop/gift-shop-java") },
          { name: "image-resizer", title: "image-resizer", kind: "Lambda", runtime: "nodejs22.x", language: "Node.js", score: 0.05, clues: [], recommended: false, connected: s.connected.has("image-resizer") },
          ...[["support-bot", "deployment", true], ["web", "deployment", false]].map(([app, kind, ai]) => {
            const name = `eks:shop-live/live/${kind}/${app}`;
            return {
              name, title: `${app}.live`, kind: "Kubernetes", runtime: "eks", language: "container", score: ai ? 4 : 0, manual: true, cluster: "shop-live",
              clues: ai ? ["has setting HIVE_API_KEY", "name suggests AI"] : ["no AI clues found"], recommended: ai, connected: s.connected.has(name),
              setting: "OPENAI_BASE_URL", value: `https://abc123.lambda-url.ap-south-1.on.aws/s/sample/a/${app}.live/v7/v1`,
            };
          }),
        ],
        clusters: [
          { name: "shop-live", status: "open" },
          { name: "shop-test", status: "closed", steps: [
            "aws eks create-access-entry --cluster-name shop-test --principal-arn arn:aws:iam::123456789012:role/aq-connector-dev --region ap-south-1",
            "aws eks associate-access-policy --cluster-name shop-test --principal-arn arn:aws:iam::123456789012:role/aq-connector-dev --region ap-south-1 --policy-arn arn:aws:eks::aws:cluster-access-policy/AmazonEKSViewPolicy --access-scope type=cluster",
          ] },
        ],
      });
    case "/v1/connect/apps":
      if (method === "GET") {
        const now = Date.now();
        return json({
          apps: [...s.connected].map((f) => ({
            function: f,
            title: nameInCosts(f),
            kind: f.startsWith("eks:") ? "Kubernetes" : f.startsWith("ecs:") ? "ECS service" : "Lambda function",
            status: "ok",
            version: "$LATEST",
            auto_version: true,
            checked_ms: now - 60_000,
            status_since_ms: now - 3_600_000,
            setting: "OPENAI_BASE_URL",
            value: "https://abc123.lambda-url.ap-south-1.on.aws/v1",
          })),
        });
      }
      if (method === "PUT") return json({ ok: true });
      for (const f of body.functions as string[]) s.connected.add(f);
      return json({ results: (body.functions as string[]).map((f) => ({ function: f, ok: true })) });
    // --- panels added on master (Phase 6–8) ---
    case "/v1/team":
      if (method !== "GET") return json({ ok: true });
      return json({
        members: [
          { email: "you@example.com", role: "admin", added_by: "sign-up" },
          { email: "finance@example.com", role: "viewer", added_by: "you@example.com" },
        ],
        invites_available: true,
      });
    case "/v1/channels":
      if (method !== "GET") return json({ ok: true });
      return json({ channels: [{ kind: "slack", to: "#ai-costs", level: "warning", last_error: "", last_ms: Date.now() - 7_200_000, confirmed: true }], email_available: true });
    case "/v1/channels/test":
      return json({ ok: true });
    case "/v1/prices":
      if (method !== "GET") return json({ ok: true });
      return json({
        prices: {
          hive: {
            "deepseek-ai/deepseek-v4.1-1017": { input: 0.27, output: 1.1, cached_input: 0.07 },
            "deepseek-ai/deepseek-v4.1-flash-1017": { input: 0.08, output: 0.3 },
          },
        },
        own: [],
      });
    case "/v1/changes":
      return json({
        changes: [
          { id: "c1", ts_ms: Date.now() - 50 * 60_000, user: "you@example.com", summary: "Budget for support-bot set to $5.00 a day", before: null, undone_by: null },
        ],
      });
    case "/v1/changes/undo":
      return json({ ok: true });
    case "/v1/loops":
      return json({
        loops: [
          { id: "l1", app: "support-bot", version: "v7", tool: "find_order", repeats: 9, calls: 41, cost_usd: 0.37, cuts: 0, last_ms: Date.now() - 4 * 60_000, stopped_by: null },
        ],
        settings: [{ app: "*", repeats: 5, action: "ask" }],
      });
    case "/v1/loops/settings":
    case "/v1/loops/stop":
      return json({ ok: true });
    case "/v1/releases":
      return json({ apps: {} });
    case "/v1/tests":
      if (method === "POST") return json({ ok: true });
      return json({ tests: [] });
    case "/v1/models":
      return json({ models: ["deepseek-ai/deepseek-v4.1-1017", "deepseek-ai/deepseek-v4.1-flash-1017"], apps: { "gift-shop-python": ["deepseek-ai/deepseek-v4.1-1017"] } });
    case "/v1/switch-counts":
      return json({ total: { switched_calls: 3120, loop_calls_refused: 18 } });
    case "/v1/switches":
      return json({ switches: [] });
    case "/v1/suggested-budgets":
      return json({ budgets: [] });
    case "/v1/conversations":
      return json({ apps: { "support-bot": { conversations: 214, avg_cost_usd: 0.021, avg_calls: 3.4, max_cost_usd: 0.37, max_calls: 41 } } });
    case "/v1/disconnect/apps":
      for (const f of body.functions as string[]) s.connected.delete(f);
      return json({ ok: true });
  }
  return json({ error: `no sample data for ${path}` }, 404);
}

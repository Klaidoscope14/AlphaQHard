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
        message: "gift-shop-python is spending 4.3 times its usual amount: $2.64 an hour instead of $0.61, for 12 minutes now. Main reason: gift-shop-python v2.4 pays 3.8 times as much for each call ($0.00098, before $0.00026).",
        ts_ms: now - 9 * MIN,
        dismissed: false,
        extra: {
          ratio: 4.3,
          change_ms: now - 21 * MIN,
          current_usd_per_min: 0.044,
          usual_usd_per_min: 0.0102,
          current_minutes: 12,
          baseline_minutes: 60,
          reason: "Main reason: gift-shop-python v2.4 pays 3.8 times as much for each call ($0.00098, before $0.00026).",
        },
      },
      {
        id: "al-release",
        app: "gift-shop-python",
        level: "warning",
        kind: "release_cost",
        message: "gift-shop-python v2.4 costs 277% more per call than v2.3: $0.00098 instead of $0.00026. Main reason: prompts are 278% longer. In use for 5 hours so far. Busy and quiet hours can differ, so look again after a full day.",
        ts_ms: now - 40 * MIN,
        dismissed: false,
      },
      {
        // As alerts looked before: one long paragraph.
        id: "al-old-spike",
        app: "image-tagger",
        level: "warning",
        kind: "spike",
        message: "Spike in image-tagger: spending from near zero for 9 minutes (100% probability the pattern changed around 15:22). Spend went from $0.0021 to $0.00044 per minute (-79.4%), likely change $-0.001857 to $-0.001535 per minute. support-bot v1.9: -66.4% of the change (likely -72.7% to -59.7%), mostly a mix of both.",
        ts_ms: now - 26 * 60 * MIN,
        dismissed: false,
        extra: { ratio: null, change_ms: now - 26 * 60 * MIN - 9 * MIN, current_usd_per_min: 0.00044 },
      },
      ...Array.from({ length: 24 }, (_, i) => ({
        id: `al-past-${i}`,
        app: ["support-bot", "gift-shop-python", "image-tagger"][i % 3],
        level: "info" as const,
        kind: ["spike_over", "budget_warning", "cost_test", "released"][i % 4],
        message: ["Spending is back within its expected range.", "Has used 80% of its $5.00 daily budget.", "The cost test is finished: 20 of 20 calls measured.", "AI calls go through again."][i % 4],
        ts_ms: now - (28 + i * 5) * 60 * MIN,
        dismissed: false,
      })),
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

/** The same answer for every window: enough to see every part of the panel. */
function explain(asked: { app?: string; current_minutes?: number; baseline_minutes?: number; end_ms?: number; use_ai?: boolean }) {
  const all = [
    {
      label: "gift-shop-python v2.4",
      plain: "pays 3.8 times as much for each call ($0.00098, before $0.00026)",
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
      plain: "makes more calls (2,502 an hour, before 1,806)",
      baseline_usd_per_min: 0.009,
      current_usd_per_min: 0.013,
      change_usd_per_min: 0.004,
      share_of_change_pct: 10.8,
      share_low_pct: 6.2,
      share_high_pct: 17.9,
      baseline_requests_per_min: 30.1,
      current_requests_per_min: 41.7,
      baseline_usd_per_request: 0.0003,
      current_usd_per_request: 0.00031,
    },
    {
      label: "image-tagger v3.1",
      plain: "makes fewer calls (120 an hour, before 186)",
      baseline_usd_per_min: 0.003,
      current_usd_per_min: 0.0019,
      change_usd_per_min: -0.0011,
      share_of_change_pct: -3.0,
      share_low_pct: -4.1,
      share_high_pct: -1.9,
      baseline_requests_per_min: 3.1,
      current_requests_per_min: 2,
      baseline_usd_per_request: 0.00097,
      current_usd_per_request: 0.00095,
    },
  ];
  const segments = all.filter((x) => !asked.app || x.label.startsWith(`${asked.app} `));
  const sum = (key: "baseline_usd_per_min" | "current_usd_per_min") => segments.reduce((t, x) => t + x[key], 0);
  const [was, now] = [sum("baseline_usd_per_min"), sum("current_usd_per_min")];
  const times = now >= 2 * was ? `is ${(now / was).toFixed(1)} times what it was` : `went ${now > was ? "up" : "down"} ${Math.abs(100 * (now / was - 1)).toFixed(0)}%`;
  const figures = `$${(now * 60).toFixed(2)} an hour now, $${(was * 60).toFixed(2)} an hour before`;
  return {
    app: asked.app ?? "",
    headline: `Spending ${times}: ${figures}.`,
    current_minutes: asked.current_minutes ?? 60,
    baseline_minutes: asked.baseline_minutes ?? 60,
    end_ms: asked.end_ms ?? Date.now(),
    ai_summary:
      asked.use_ai === false
        ? null
        : `What happened: Spending went from $${(was * 60).toFixed(2)} to $${(now * 60).toFixed(2)} an hour.\nWhy: ${segments[0]?.label} ${segments[0]?.plain}.\nWhat to do: Compare this version with the one before it, and go back if the extra cost was not planned.`,
    ai_checked: true,
    ai_note: null,
    breakdown: { baseline_usd_per_min: was, current_usd_per_min: now, change_usd_per_min: now - was, within_normal_variation: false, segments },
  };
}

function releases() {
  const H = 3_600_000;
  const now = Date.now();
  const release = (version: string, from: number, to: number, calls: number, usd_per_call: number, input_tokens: number, output_tokens: number) => ({
    version, first_ms: now - from * H, last_ms: now - to * H, calls, usd_per_call, input_tokens, output_tokens, live: to === 0,
  });
  const shop = [release("v2.4", 5, 0, 13_200, 0.00098, 3400, 310), release("v2.3", 80, 5, 61_400, 0.00026, 900, 300), release("v2.2", 200, 80, 90_100, 0.00031, 1100, 320)];
  const bot = [release("v1.9", 3, 0, 12, 0.00031, 820, 210), release("v1.8", 170, 3, 30_800, 0.0003, 800, 205)];
  const good = { level: "good", why: "Measured over at least a full day, on enough calls." };
  const against = (previous: string, previous_usd_per_call: number, verdict: string, pct: [number, number, number] | null, confidence: object) => ({
    previous, previous_usd_per_call, verdict, change_pct: pct?.[0] ?? null, low_pct: pct?.[1] ?? null, high_pct: pct?.[2] ?? null, confidence,
  });
  const young = { level: "low", why: "In use for 5 hours so far. Busy and quiet hours can differ, so look again after a full day." };
  return {
    history: {
      "gift-shop-python": [
        { ...shop[0], against: against("v2.3", 0.00026, "dearer", [277, 268, 286], young) },
        { ...shop[1], against: against("v2.2", 0.00031, "cheaper", [-16, -18, -14], good) },
        { ...shop[2], against: null },
      ],
      "support-bot": [
        { ...bot[0], against: against("v1.8", 0.0003, "learning", null, { level: "early", why: "Only 12 calls measured on one side. We compare from 20." }) },
        { ...bot[1], against: null },
      ],
    },
    apps: {
      "gift-shop-python": {
        version: "v2.4", previous: "v2.3", verdict: "dearer", since_ms: now - 5 * H, requests: 13_200, previous_requests: 61_400, usd_per_request: 0.00098,
        previous_usd_per_request: 0.00026, change_pct: 277, low_pct: 268, high_pct: 286, reason: "prompts are 278% longer", confidence: young, conversation: null,
      },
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
      { instance_type: "g6f.large", gpus: 0.125, gpu_memory: "3 GB", vcpus: 2, memory: "", usd_per_hour: 0.243, usd_per_month: 177, quota_group: "G and VT" },
      { instance_type: "g6f.xlarge", gpus: 0.125, gpu_memory: "3 GB", vcpus: 4, memory: "", usd_per_hour: 0.285, usd_per_month: 208, quota_group: "G and VT" },
      { instance_type: "g6f.2xlarge", gpus: 0.25, gpu_memory: "6 GB", vcpus: 8, memory: "", usd_per_hour: 0.57, usd_per_month: 416, quota_group: "G and VT" },
      { instance_type: "g4dn.xlarge", gpus: 1, gpu_memory: "16 GB", vcpus: 4, memory: "", usd_per_hour: 0.579, usd_per_month: 423, quota_group: "G and VT" },
      { instance_type: "g4dn.2xlarge", gpus: 1, gpu_memory: "16 GB", vcpus: 8, memory: "", usd_per_hour: 0.828, usd_per_month: 604, quota_group: "G and VT" },
      { instance_type: "g6.xlarge", gpus: 1, gpu_memory: "24 GB", vcpus: 4, memory: "", usd_per_hour: 0.966, usd_per_month: 705, quota_group: "G and VT" },
      { instance_type: "g6.2xlarge", gpus: 1, gpu_memory: "24 GB", vcpus: 8, memory: "", usd_per_hour: 1.174, usd_per_month: 857, quota_group: "G and VT" },
      { instance_type: "g5.xlarge", gpus: 1, gpu_memory: "24 GB", vcpus: 4, memory: "", usd_per_hour: 1.208, usd_per_month: 882, quota_group: "G and VT" },
      { instance_type: "g4dn.4xlarge", gpus: 1, gpu_memory: "16 GB", vcpus: 16, memory: "", usd_per_hour: 1.325, usd_per_month: 967, quota_group: "G and VT" },
      { instance_type: "g5.2xlarge", gpus: 1, gpu_memory: "24 GB", vcpus: 8, memory: "", usd_per_hour: 1.455, usd_per_month: 1062, quota_group: "G and VT" },
      { instance_type: "p2.xlarge", gpus: 1, gpu_memory: "NA", vcpus: 4, memory: "", usd_per_hour: 1.718, usd_per_month: 1254, quota_group: "P" },
      { instance_type: "g6e.xlarge", gpus: 1, gpu_memory: "48 GB", vcpus: 4, memory: "", usd_per_hour: 2.235, usd_per_month: 1632, quota_group: "G and VT" },
      { instance_type: "g7e.2xlarge", gpus: 1, gpu_memory: "96 GB", vcpus: 8, memory: "", usd_per_hour: 5.493, usd_per_month: 4010, quota_group: "G and VT" },
      { instance_type: "g6.12xlarge", gpus: 4, gpu_memory: "96 GB", vcpus: 48, memory: "", usd_per_hour: 5.526, usd_per_month: 4034, quota_group: "G and VT" },
      { instance_type: "p4d.24xlarge", gpus: 8, gpu_memory: "320 GB HBM2", vcpus: 96, memory: "", usd_per_hour: 26.34, usd_per_month: 19228, quota_group: "P" },
      { instance_type: "p5en.48xlarge", gpus: 8, gpu_memory: "141 GB HBM3e", vcpus: 192, memory: "", usd_per_hour: 75.96, usd_per_month: 55451, quota_group: "P" },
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
      return json(explain(body));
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
      return json(releases());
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

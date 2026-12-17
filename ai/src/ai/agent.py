"""Root-cause agent: investigates why spend changed and explains it.

Probabilistic part: a Strands agent decides where to look (which split,
which app or version to drill into) and writes the explanation.
Exact part: every figure comes from tools that do plain arithmetic; the
answer is checked so that each number in it appears in a tool result.
If the check fails, or the AI is unavailable, the calculated summary is
shown instead.
"""

from __future__ import annotations

import json
import re
import time
from dataclasses import dataclass, field

from strands import Agent, tool
from strands.models.openai import OpenAIModel

from . import clients, config
from .attribution import DIMENSIONS, compare

SYSTEM_PROMPT = """You are a cost analyst for AI applications. Find out why AI spend changed.

How to work:
- Start with compare_windows by "version", then drill into the biggest cause (for example by "end_user" or "model" with a filter) until the cause is clear.
- Use top_requests to see what the most expensive requests look like, and budget_state if limits matter.
- Every number you write must be copied from a tool result. Never calculate, estimate or invent numbers.
- If a tool says within_normal_variation is true, say the change is within normal variation.
- share_of_change_pct is each cause's part of all movement (rises and falls together); write money as plain decimals like $0.000058.

Answer in at most 110 words, in this shape:
Summary: one sentence.
Causes: up to 3 bullets, each with its share of the change and its likely range.
Next step: one sentence."""

def _plain(v: float) -> str:
    """A float as a short plain decimal (never scientific notation)."""
    text = f"{v:.6f}" if abs(v) < 1 else f"{v:.2f}"
    text = text.rstrip("0").rstrip(".") if "." in text else text
    return "0" if text in ("-0", "") else text


def _round(obj):
    """Writes floats as plain decimals, so the agent copies short, readable,
    checkable numbers (5.8e-05 would be hard to read and to check)."""
    if isinstance(obj, float):
        return _plain(obj)
    if isinstance(obj, dict):
        return {k: _round(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_round(v) for v in obj]
    return obj


@dataclass
class Investigation:
    """One explanation request: its time windows and everything tools returned."""

    tenant: str
    end_ms: int
    current_minutes: int
    baseline_minutes: int
    outputs: list[str] = field(default_factory=list)
    calls: list[str] = field(default_factory=list)
    _cache: dict = field(default_factory=dict)

    def requests(self, from_ms: int, to_ms: int) -> list[dict]:
        key = (from_ms, to_ms)
        if key not in self._cache:
            self._cache[key] = clients.cost("/v1/requests", tenant=self.tenant, from_ms=from_ms, to_ms=to_ms)["requests"]
        return self._cache[key]

    def compare(self, dimension: str, current_minutes: int, baseline_minutes: int, filters: dict) -> dict:
        cur_from = self.end_ms - current_minutes * 60_000
        base_from = cur_from - baseline_minutes * 60_000
        keep = lambda r: all(not v or r.get(k) == v for k, v in filters.items())
        base = [r for r in self.requests(base_from, cur_from) if keep(r) and r["status"] < 400]
        cur = [r for r in self.requests(cur_from, self.end_ms) if keep(r) and r["status"] < 400]
        c = compare(base, cur, dimension, baseline_minutes, current_minutes).to_dict()
        c["segments"] = c["segments"][:5]
        for s in c["segments"]:
            s["current_vs_baseline_ratio"] = (
                s["current_usd_per_min"] / s["baseline_usd_per_min"] if s["baseline_usd_per_min"] > 0 else None
            )
        c["current_vs_baseline_ratio"] = (
            c["current_usd_per_min"] / c["baseline_usd_per_min"] if c["baseline_usd_per_min"] > 0 else None
        )
        c["filters"] = {k: v for k, v in filters.items() if v}
        return c

    def record(self, name: str, result: dict) -> str:
        text = json.dumps(result)
        self.calls.append(name)
        self.outputs.append(text)
        return text


def build_tools(inv: Investigation):
    @tool
    def compare_windows(dimension: str, app: str = "", version: str = "", model: str = "") -> str:
        """Compares spend per minute in the current window with the baseline window before it,
        split by dimension: "app", "version", "model" or "end_user". Optional filters narrow
        it to one app, version or model. Returns the total change with a likely range, whether
        it is within normal variation, and each segment's share of the change with a likely range,
        plus requests per minute and cost per request (to tell more requests from pricier ones)."""
        if dimension not in DIMENSIONS:
            return json.dumps({"error": f"dimension must be one of {list(DIMENSIONS)}"})
        result = inv.compare(dimension, inv.current_minutes, inv.baseline_minutes, {"app": app, "version": version, "model": model})
        return inv.record("compare_windows", _round(result))

    @tool
    def top_requests(n: int = 5) -> str:
        """The most expensive individual requests in the current window, with app, version,
        model, end user, tokens and cost."""
        n = max(1, min(int(n), 10))
        reqs = inv.requests(inv.end_ms - inv.current_minutes * 60_000, inv.end_ms)
        top = sorted(reqs, key=lambda r: r["cost_usd"], reverse=True)[:n]
        return inv.record("top_requests", _round({"requests": top}))

    @tool
    def budget_state() -> str:
        """Each app's budget, spend so far and mode (normal, warning, holding, stopped)."""
        state = clients.limit("/v1/state", tenant=inv.tenant)
        apps = [
            {
                "app": a["app"],
                "mode": a["mode"],
                "spend_usd": a["spend_nusd"] / 1e9,
                "limit_usd": a["limit_nusd"] / 1e9,
                "spend_pct_of_budget": a["spend_bp"] / 100,
            }
            for a in state.get("apps", [])
        ]
        return inv.record("budget_state", _round({"apps": apps}))

    @tool
    def price_list() -> str:
        """Known model prices in USD per 1 million tokens."""
        return inv.record("price_list", json.loads(config.PRICES_FILE.read_text()))

    return [compare_windows, top_requests, budget_state, price_list]


# ---------- checking numbers ----------

NUMBER = re.compile(r"(?<![\w.])-?\d[\d,]*(?:\.\d+)?")


def numbers_in(text: str) -> list[str]:
    return NUMBER.findall(text)


def _tolerance(token: str) -> float:
    decimals = len(token.split(".")[1]) if "." in token else 0
    return 0.5 * 10 ** (-decimals) + 1e-12


def unsupported_numbers(answer: str, sources: list[str]) -> list[str]:
    """Numbers in the answer that do not appear (allowing for rounding) in any tool result.
    Small whole numbers (0-10) are allowed: list numbering, counts, "3 causes"."""
    candidates: list[float] = []
    for src in sources:
        for tok in numbers_in(src):
            try:
                candidates.append(float(tok.replace(",", "")))
            except ValueError:
                pass
    bad = []
    for tok in numbers_in(answer):
        value = abs(float(tok.replace(",", "")))
        if value <= 10 and "." not in tok:
            continue
        tol = _tolerance(tok)
        if not any(abs(abs(c) - value) <= max(tol, abs(c) * 0.005) for c in candidates):
            bad.append(tok)
    return bad


# ---------- the plain, calculated summary ----------


def calculated_summary(c: dict) -> str:
    if c["current_requests"] == 0 and c["baseline_requests"] == 0:
        return "No AI requests in either window."
    pct = f" ({c['change_pct']:+.1f}%)" if c["change_pct"] is not None else ""
    lines = [
        f"Spend went from ${c['baseline_usd_per_min']:.6f} to ${c['current_usd_per_min']:.6f} per minute"
        f"{pct}, likely change ${c['change_low_usd_per_min']:.6f} to ${c['change_high_usd_per_min']:.6f} per minute."
    ]
    if c["within_normal_variation"]:
        lines.append("This is within normal variation.")
    for s in c["segments"][:3]:
        if abs(s["change_usd_per_min"]) < 1e-12:
            continue
        why = (
            "more requests"
            if s["current_requests_per_min"] > s["baseline_requests_per_min"] * 1.2
            and s["current_usd_per_request"] <= s["baseline_usd_per_request"] * 1.2
            else "pricier requests"
            if s["current_usd_per_request"] > s["baseline_usd_per_request"] * 1.2
            else "a mix of both"
        )
        lines.append(
            f"{s['label']}: {s['share_of_change_pct']:.1f}% of the change "
            f"(likely {s['share_low_pct']:.1f}% to {s['share_high_pct']:.1f}%), mostly {why}."
        )
    return " ".join(lines)


# ---------- entry point ----------


def explain(
    tenant: str = "dev",
    current_minutes: int = 60,
    baseline_minutes: int = 60,
    end_ms: int | None = None,
    question: str = "Why did AI spend change?",
    use_ai: bool = True,
) -> dict:
    current_minutes = max(1, min(int(current_minutes), 24 * 60))
    baseline_minutes = max(1, min(int(baseline_minutes), 24 * 60))
    inv = Investigation(tenant, end_ms or int(time.time() * 1000), current_minutes, baseline_minutes)
    breakdown = inv.compare("version", current_minutes, baseline_minutes, {})
    calculated = calculated_summary(breakdown)
    result = {
        "tenant": tenant,
        "current_minutes": current_minutes,
        "baseline_minutes": baseline_minutes,
        "end_ms": inv.end_ms,
        "breakdown": breakdown,
        "calculated_summary": calculated,
        "ai_summary": None,
        "ai_checked": False,
        "ai_note": None,
        "tool_calls": [],
    }
    if not use_ai:
        result["ai_note"] = "AI summary not requested"
        return result
    key = config.hive_key()
    if not key:
        result["ai_note"] = "AI summary unavailable: no model key configured"
        return result

    model = OpenAIModel(
        client_args={
            "api_key": key,
            "base_url": config.PROXY_URL,
            "default_headers": {"x-aq-app": config.AGENT_APP, "x-aq-version": "phase3"},
            "timeout": 60.0,
        },
        model_id=config.AGENT_MODEL,
        params={"max_tokens": 700, "temperature": 0.2},
    )
    agent = Agent(model=model, tools=build_tools(inv), system_prompt=SYSTEM_PROMPT, callback_handler=None)
    window = f"The current window is the last {current_minutes} minutes; the baseline is the {baseline_minutes} minutes before it."
    try:
        answer = str(agent(f"{question}\n{window}")).strip()
    except Exception as e:  # the page must work without the AI
        result["ai_note"] = f"AI summary unavailable: {type(e).__name__}"
        result["tool_calls"] = inv.calls
        return result

    result["tool_calls"] = inv.calls
    bad = unsupported_numbers(answer, inv.outputs + [json.dumps(_round(breakdown))])
    if bad:
        result["ai_note"] = f"AI summary hidden: these numbers were not in the data: {', '.join(bad[:5])}"
    else:
        result["ai_summary"] = answer
        result["ai_checked"] = True
    return result

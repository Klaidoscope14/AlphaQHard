"""Edge cases for the seeded test environment.

Three extra customers next to the normal ones:
  {prefix}-edge   odd but valid calls, calls ingestion must refuse, duplicates
  {prefix}-tiny   exactly one call
  {prefix}-quiet  signed up, never called anything

Each case says what the platform should do with it, so the seed can check.
"""

from __future__ import annotations

import uuid

from population import BIG, PROVIDER, SMALL

MAX_TOKENS = 50_000_000  # ingestion's limit (inclusive)
UNPRICED = "acme-labs/unknown-model-x"


def ids(prefix: str) -> dict[str, str]:
    return {"edge": f"{prefix}-edge", "tiny": f"{prefix}-tiny", "quiet": f"{prefix}-quiet"}


def _ev(run: str, tenant: str, key: str, ts_ms: int, **over) -> dict:
    e = {
        "event_id": str(uuid.uuid5(uuid.NAMESPACE_URL, f"edge/{run}/{key}")), "tenant_id": tenant, "app": "edge-bot",
        "version": "v1.0", "provider": PROVIDER, "model": BIG, "input_tokens": 1200, "output_tokens": 300, "latency_ms": 900,
        "status": 200, "streamed": False, "ts_ms": ts_ms, "finish_reason": "stop",
    }  # fmt: skip
    e.update(over)
    return e


def events(prefix: str, run: str, t0: int) -> tuple[list[dict], list[dict], list[tuple[str, str]]]:
    """(valid, refused, notes). `t0`: the run's minute; history is before it."""
    t = ids(prefix)
    E, T = t["edge"], t["tiny"]
    base = (t0 - 90) * 60_000  # an hour and a half ago, inside any seed window
    m = lambda k: base + k * 60_000  # noqa: E731  (start of the k-th minute after base)
    ok: list[dict] = []
    notes: list[tuple[str, str]] = []

    def add(key: str, why: str, at: int, **over) -> None:
        ok.append(_ev(run, E, key, at, **over))
        notes.append((key, why))

    add("label-200", "app name of exactly 200 characters (the limit)", m(0) + 1000, app="a" * 200)
    add("unicode", "Unicode app and end user", m(0) + 2000, app="ünïcode-bot-日本", end_user="用户-42")
    add("spaces", "spaces and dots in the app name", m(0) + 3000, app="Support Bot v2.0")
    add("star-app", "an app literally named * (the budget wildcard)", m(0) + 4000, app="*")
    add("unpriced", "a model with no price: counted, cost 0, marked unpriced", m(1) + 1000, model=UNPRICED)
    add("cached", "8,000 of 10,000 input tokens from the cache", m(1) + 2000, input_tokens=10_000, cached_tokens=8_000)
    add("cached-over", "more cached than input tokens (provider bug): cache capped at input", m(1) + 3000, input_tokens=1000, cached_tokens=5000)
    add("zero", "zero tokens", m(1) + 4000, input_tokens=0, output_tokens=0)
    add("err-429", "rate limited: no output", m(2) + 1000, status=429, output_tokens=0, finish_reason=None)
    add("err-500", "provider error after reading the prompt", m(2) + 2000, status=500, output_tokens=0, finish_reason=None)
    add("err-400", "bad request", m(2) + 3000, status=400, input_tokens=0, output_tokens=0, finish_reason=None)
    add("max-tokens", "exactly the 50M token limit: one $5 call", m(3) + 1000, input_tokens=MAX_TOKENS, output_tokens=0)
    add("reasoning", "900 of 1,000 output tokens are hidden reasoning", m(3) + 2000, output_tokens=1000, reasoning_tokens=900)
    for i, why in enumerate(("length", "content_filter", "tool_calls")):
        add(f"finish-{why}", f"finish reason {why}", m(3) + 3000 + i, finish_reason=why, streamed=True)
    add("minute-end", "last millisecond of a minute", m(4) + 59_999)
    add("minute-start", "first millisecond of the next one", m(5))
    for s in range(60):
        add(f"long-conv-{s}", "a 60-step conversation", m(6) + s * 900, app="research-agent", input_tokens=2000 + s * 900,
            conversation={"id": "edge-long-conversation", "step": s})  # fmt: skip
    for s in range(8):
        loop = {"id": "edge-loop-cut", "tool": "lookup_order", "repeats": s, "cut": s >= 6} if s >= 2 else None
        add(f"loop-{s}", "a loop the guard cut off at repeat 6", m(8) + s * 2000, app="research-agent", input_tokens=2500, output_tokens=40,
            conversation={"id": "edge-loop-cut", "step": s}, **({"loop": loop} if loop else {}))  # fmt: skip
    add("dearer-switch", "switched to a dearer model: a negative saving", m(9) + 1000, model=BIG, switched_from=SMALL)
    add("id-64", "event id of exactly 64 characters", m(9) + 2000, event_id="e" * 64)
    for i in range(300):
        add(f"same-ms-{i}", "300 calls in the same millisecond", m(10) + 30_000, app="burst-bot", input_tokens=500 + i)
    add("old", "3 days old: stored, outside today and the window", (t0 - 3 * 1440) * 60_000 + 5000)
    add("ahead", "1 minute ahead (a fast clock): allowed", (t0 + 1) * 60_000)
    ok.append(_ev(run, T, "tiny-one", m(2) + 7000, app="hello-app", model=SMALL))
    notes.append(("tiny-one", "a customer with exactly one call"))

    # What ingestion must refuse.
    bad = [
        _ev(run, E, "bad-hash", m(11), app="app#1"),
        _ev(run, E, "bad-model", m(11), model=""),
        _ev(run, E, "bad-ts", 0),
        _ev(run, E, "bad-tokens", m(11), input_tokens=MAX_TOKENS + 1),
        _ev(run, E, "bad-id", m(11), event_id="e" * 65),
        _ev(run, E, "bad-label", m(11), app="a" * 201),
        _ev(run, E, "bad-conv", m(11), conversation={"id": "c" * 65, "step": 0}),
        _ev(run, E, "bad-loop", m(11), loop={"id": "loop#1", "tool": "x", "repeats": 3, "cut": False}),
        _ev(run, E, "bad-future", (t0 + 30) * 60_000),  # well over 2 minutes ahead, however long sending takes
        _ev(run, E, "bad-ancient", (t0 - 91 * 1440) * 60_000),  # older than the 90 days events are kept
    ]
    return ok, bad, notes


def settings(prefix: str) -> list[dict]:
    """Settings edge cases with the answer each should get (None: just report it)."""
    t = ids(prefix)
    E, T, Q = t["edge"], t["tiny"], t["quiet"]

    def budget(tenant, app, limit, warn=80, at="hold", on="stop", period="day"):
        return {"tenant": tenant, "budget": {"app": app, "period": period, "limit_nusd": limit, "warn_pct": warn, "at_limit": at,
                                             "hold_timeout_s": 3600, "on_timeout": on, "suggest_model": None}}  # fmt: skip

    def op(service, method, path, body, expect, why, role="admin"):
        return {"service": service, "method": method, "path": path, "body": body, "expect": expect, "why": why, "role": role}

    return [
        op("limit", "PUT", "/v1/budgets", budget(E, "edge-bot", 1), 200, "1 nano-dollar daily budget: held at once"),
        op("limit", "PUT", "/v1/budgets", budget(E, "*", 0, period="month"), 400, "a $0 budget is refused (use Stop)"),
        op("limit", "PUT", "/v1/budgets", budget(E, "burst-bot", 10**9, warn=100, at="stop"), 200, "warning at 100%: no warning before the stop"),
        op("limit", "PUT", "/v1/budgets", budget(Q, "*", 10**9), 200, "a budget for a customer with no calls"),
        op("limit", "PUT", "/v1/budgets", budget(T, "hello-app", 10**12, period="month"), 200, "a huge monthly budget"),
        op("limit", "PUT", "/v1/budgets", budget(E, "edge-bot", 10**9), 403, "a viewer cannot set a budget", role="viewer"),
        op("ai", "PUT", "/v1/detection/settings", {"tenant": E, "app": "burst-bot", "wait_minutes": 1}, 200, "shortest spike wait (1 min)"),
        op("ai", "PUT", "/v1/detection/settings", {"tenant": E, "app": "research-agent", "wait_minutes": 60}, 200, "longest spike wait (60 min)"),
        op("ai", "PUT", "/v1/detection/settings", {"tenant": E, "app": "edge-bot", "wait_minutes": 61}, 400, "61 min is refused"),
        op("ai", "PUT", "/v1/detection/settings", {"tenant": E, "app": "edge-bot", "wait_minutes": 0}, 400, "0 min is refused"),
        op("ai", "PUT", "/v1/detection/settings", {"tenant": E, "app": "", "wait_minutes": 5}, 400, "no app is refused"),
        op("limit", "PUT", "/v1/loops/settings", {"tenant": E, "app": "research-agent", "setting": {"app": "research-agent", "repeats": 3, "action": "off"}},
           200, "loop alerts off for one app"),  # fmt: skip
        op("limit", "PUT", "/v1/loops/settings", {"tenant": E, "app": "edge-bot", "setting": {"app": "edge-bot", "repeats": 0, "action": "stop"}},
           409, "stop loops after 0 repeats is refused (3-50)"),  # fmt: skip
        op("limit", "PUT", "/v1/prices", {"tenant": E, "provider": PROVIDER, "model": UNPRICED, "price": {"input": -1, "output": 1}},
           409, "a negative price is refused"),  # fmt: skip
        op("control", "POST", "/v1/manage", {"tenant": E, "app": "edge-bot", "action": "switch_model", "from": BIG, "to": UNPRICED},
           403, "switch to a model with no price is refused"),  # fmt: skip
    ]

"""Sample data for the public demo: a made-up festive shop with three AI apps.

Calls are invented here and sent through the same ingestion, cost, limit and
detection services as real ones, so the demo shows the real product. Nothing
calls an AI model. The dashboard says clearly that the data is made up.

What happens in a minute depends only on that minute, so sending it twice
changes nothing (events have fixed ids).
"""

from __future__ import annotations

import random
import time
import uuid

from . import clients, config, store

CLOCK = "DEMO#clock"
HISTORY_MIN = 26 * 60
BATCH = 100
BIG, SMALL = "deepseek-ai/deepseek-v4.1-flash-1017", "zai-org/glm-5.3-flash"
ADMIN = {"x-aq-user": "demo-setup", "x-aq-roles": "admin"}
# A new release of the support agent every 2 days; every other one is wasteful.
RELEASE_MIN = 2 * 24 * 60
LOOP_EVERY_MIN = 120


def _event(minute: int, n: int, second: float, app: str, version: str, model: str, rng: random.Random, inp: int, out: int, **more) -> dict:
    out = max(20, int(rng.gauss(out, out * 0.2)))
    return {
        "event_id": str(uuid.uuid5(uuid.NAMESPACE_URL, f"demo/{app}/{minute}/{n}")),
        "tenant_id": config.DEMO_TENANT,
        "app": app,
        "version": version,
        "provider": "hive",
        "model": model,
        "input_tokens": max(100, int(rng.gauss(inp, inp * 0.15))),
        "output_tokens": out,
        "latency_ms": 400 + out * 6,
        "status": 200,
        "streamed": True,
        "ts_ms": int((minute * 60 + second) * 1000),
        "finish_reason": "stop",
        **more,
    }


def support_release(minute: int) -> tuple[str, bool]:
    """(version, wasteful) of the support agent at a minute."""
    n = minute // RELEASE_MIN
    return f"v3.{n % 100}", n % 2 == 1


def minute_events(minute: int) -> list[dict]:
    """Every call the shop's apps made in one minute (some finish a little later)."""
    rng = random.Random(minute * 7919)
    events: list[dict] = []

    def talk(app: str, version: str, model: str, calls: int, inp: int, out: int, **more) -> None:
        user, cid, at = f"customer-{rng.randint(1, 40)}", f"demo{minute:x}{len(events):x}", rng.uniform(0, 20)
        for step in range(calls):
            # Every call resends the conversation, so prompts grow.
            events.append(_event(minute, len(events), at, app, version, model, rng, inp + step * 700, out, end_user=user,
                                 conversation={"id": cid, "step": step}, **more))  # fmt: skip
            at += rng.uniform(3, 9)

    if rng.random() < 0.35:
        version, wasteful = support_release(minute)
        talk("support-agent", version, BIG, rng.randint(5, 8) if wasteful else rng.randint(2, 4), 6000, 450)
    # A busy quarter of an hour every three hours.
    busy = minute % 180 < 15
    for _ in range(5 if busy else int(rng.random() < 0.4)):
        talk("gift-finder", "v1.8", SMALL, rng.randint(1, 2), 3500, 350, switched_from=BIG)
    # An agent that gets stuck looking up the same order.
    stuck = minute % LOOP_EVERY_MIN
    if stuck < 4:
        block = minute // LOOP_EVERY_MIN
        for i in range(3):
            step = stuck * 3 + i
            more = {"conversation": {"id": f"demoloop{block:x}", "step": step}, "end_user": "customer-7"}
            if step >= 2:
                more["loop"] = {"id": f"demoloop{block:x}", "tool": "find_order", "repeats": step, "cut": False}
            events.append(_event(minute, 900 + i, 5 + i * 18, "order-agent", "v1.4", BIG, rng, 2500 + step * 200, 60, **more))
    elif rng.random() < 0.15:
        talk("order-agent", "v1.4", BIG, rng.randint(1, 3), 2500, 150)
    return events


def _setup() -> None:
    """A budget, an approved model switch and a cost test, through the real APIs."""
    t, limit = config.DEMO_TENANT, config.LIMIT_URL
    clients.send(f"{config.CONTROL_URL}/v1/manage", {"tenant": t, "app": "gift-finder", "action": "switch_model", "from": BIG, "to": SMALL}, **ADMIN)
    clients.put(f"{limit}/v1/budgets", {"tenant": t, "budget": {
        "app": "support-agent", "period": "day", "limit_nusd": 4_000_000_000, "warn_pct": 60, "at_limit": "hold",
        "hold_timeout_s": 3600, "on_timeout": "continue", "suggest_model": None,
    }}, **ADMIN)  # fmt: skip
    # If an earlier setup stopped halfway, its test is already there.
    if not clients.limit("/v1/tests", tenant=t)["tests"]:
        clients.send(f"{limit}/v1/tests", {"tenant": t, "app": "support-agent", "from": BIG, "to": SMALL, "calls": 20, "cap_usd": 1}, **ADMIN)


def _copies(events: list[dict]) -> list[dict]:
    """What the proxy would add for a running cost test."""
    t = config.DEMO_TENANT
    tests = [x for x in clients.limit("/v1/tests", tenant=t)["tests"] if x["status"] == "running"]
    out = []
    for test in tests:
        for e in events:
            if e["app"] != test["app"] or e["model"] != test["from"]:
                continue
            if not clients.send(f"{config.LIMIT_URL}/v1/tests/claim", {"tenant": t, "test_id": test["id"]})["go"]:
                break
            copy = {k: v for k, v in e.items() if k != "conversation"}
            copy |= {
                "event_id": str(uuid.uuid5(uuid.NAMESPACE_URL, f"demo-copy/{test['id']}/{e['event_id']}")),
                "version": "cost-test", "model": test["to"], "latency_ms": int(e["latency_ms"] * 1.4),
                "output_tokens": int(e["output_tokens"] * 1.1), "test": {"id": test["id"], "copy_of": e["event_id"]},
            }  # fmt: skip
            out.append(copy)
    return out


def tick(now_ms: int | None = None) -> int:
    """Sends everything up to a minute ago. Returns how many calls were sent."""
    now_min = (now_ms or int(time.time() * 1000)) // 60_000
    clock = store.all_items(store.STATE, config.DEMO_TENANT).get(CLOCK)
    if clock is None:
        _setup()
    # Conversations run into the next minute, so stay two behind.
    first = max(clock["minute"] + 1 if clock else 0, now_min - HISTORY_MIN)
    sent, batch = 0, []
    for minute in range(first, now_min - 1):
        batch += minute_events(minute)
        last = minute == now_min - 2
        if len(batch) >= BATCH or last:
            if now_min - minute < 5:
                batch += _copies(batch)
            for i in range(0, len(batch), BATCH):
                clients.send(f"{config.INGEST_URL}/v1/events", {"events": batch[i : i + BATCH]})
            sent, batch = sent + len(batch), []
            store.put(store.STATE, config.DEMO_TENANT, CLOCK, {"minute": minute})
    return sent

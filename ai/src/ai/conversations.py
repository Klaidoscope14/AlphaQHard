"""Cost per conversation (one user question and all the calls an agent makes
to answer it). Cost per request misses the most common way agents get dearer:
the same price per call, but twice as many calls.

The proxy labels each call with a fingerprint of the conversation and its step
(0 = first call). Only these, never the text, reach us.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass

# A conversation with no call for this long is over.
QUIET_MS = 10 * 60_000
# The same question asked again after this long is a new conversation.
GAP_MS = 60 * 60_000


@dataclass
class Conversation:
    app: str
    version: str
    start_ms: int
    last_ms: int
    calls: int
    cost_usd: float


def group(requests: list[dict], now_ms: int) -> list[Conversation]:
    """Finished conversations, oldest first. `requests` is oldest first.

    Left out: conversations still going on, those whose start we did not see,
    and those with a call we have no price for, as their cost would be wrong."""
    by: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for r in requests:
        if r.get("conversation") and not r.get("test_id") and r["status"] < 400:
            by[(r["app"], r["conversation"])].append(r)
    out = []
    for (app, _), calls in by.items():
        runs: list[list[dict]] = []
        for r in calls:
            # Step 0 again means someone asked the same question afresh.
            if not runs or r["step"] == 0 or r["ts_ms"] - runs[-1][-1]["ts_ms"] > GAP_MS:
                runs.append([])
            runs[-1].append(r)
        for run in runs:
            if run[0]["step"] != 0 or run[-1]["ts_ms"] > now_ms - QUIET_MS or not all(r["priced"] for r in run):
                continue
            # A release in the middle: counts for the version it started on.
            out.append(Conversation(app, run[0]["version"], run[0]["ts_ms"], run[-1]["ts_ms"], len(run), sum(r["cost_usd"] for r in run)))
    return sorted(out, key=lambda c: c.start_ms)


def summary(requests: list[dict], now_ms: int) -> dict[str, dict]:
    """Per app: how many, the averages, and the dearest one."""
    apps: dict[str, list[Conversation]] = defaultdict(list)
    for c in group(requests, now_ms):
        apps[c.app].append(c)
    return {
        app: {
            "conversations": len(cs),
            "avg_cost_usd": sum(c.cost_usd for c in cs) / len(cs),
            "avg_calls": sum(c.calls for c in cs) / len(cs),
            "max_cost_usd": max(c.cost_usd for c in cs),
            "max_calls": max(c.calls for c in cs),
        }
        for app, cs in sorted(apps.items())
    }

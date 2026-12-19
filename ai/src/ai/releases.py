"""Release check: does an app's newest version cost more than the one before
it, per request or per conversation?

Cost per request is compared, not spend, so a busy day is not mistaken for an
expensive release. The likely range comes from resampling the requests of both
versions; we only call a release dearer (or cheaper) when the whole range says so.
"""

from __future__ import annotations

import math
import time
from dataclasses import asdict, dataclass

import numpy as np

from . import conversations
from .plain import money

# Label of the calls our proxy copies for cost tests; not a release.
TEST_VERSION = "cost-test"
ENOUGH = 20  # requests needed on each side
NOTABLE_PCT = 5.0  # smaller changes are reported as "about the same"
A_DAY_MS = 86_400_000
WIDE_PCT = 40.0  # a likely range wider than this says little
KEEP = 12  # releases of one app to show
BOOTSTRAP = 1000
SEED = 7  # fixed, so the same data always gives the same range


@dataclass
class ConversationCheck:
    verdict: str  # dearer | cheaper | same
    conversations: int
    previous_conversations: int
    usd: float
    previous_usd: float
    change_pct: float
    low_pct: float
    high_pct: float
    calls: float  # on average
    previous_calls: float


@dataclass
class ReleaseCheck:
    version: str
    previous: str
    # learning | dearer | cheaper | same
    verdict: str
    since_ms: int
    requests: int
    previous_requests: int
    usd_per_request: float
    previous_usd_per_request: float
    change_pct: float | None
    low_pct: float | None
    high_pct: float | None
    # What changed, measured the same way.
    input_tokens: float
    previous_input_tokens: float
    output_tokens: float
    previous_output_tokens: float
    models: list[str]
    previous_models: list[str]
    # The same comparison per conversation, if there are enough of them.
    conversation: ConversationCheck | None = None

    def to_dict(self) -> dict:
        return asdict(self)


def _usable(r: dict) -> bool:
    return r["priced"] and r["status"] < 400 and not r.get("test_id") and r["version"] != TEST_VERSION


def _mean(rows: list[dict], key: str) -> float:
    return sum(r[key] for r in rows) / len(rows) if rows else 0.0


def _range(before: list[float], after: list[float]) -> tuple[str, float, float, float]:
    """(verdict, change %, low %, high %) of the average of `after` against `before`."""
    rng = np.random.default_rng(SEED)

    def means(values: list[float]) -> np.ndarray:
        v = np.array(values)
        return np.array([rng.choice(v, len(v)).mean() for _ in range(BOOTSTRAP)])

    b, a = means(before), means(after)
    ok = b > 0
    low, high = (float(v) for v in np.percentile(100 * (a[ok] / b[ok] - 1), [2.5, 97.5]))
    change = 100 * (float(np.mean(after)) / float(np.mean(before)) - 1)
    return ("dearer" if low > NOTABLE_PCT else "cheaper" if high < -NOTABLE_PCT else "same"), change, low, high


def check_conversations(cs: list[conversations.Conversation], old: str, new: str) -> ConversationCheck | None:
    a, b = ([c for c in cs if c.version == v] for v in (old, new))
    if len(a) < ENOUGH or len(b) < ENOUGH or sum(c.cost_usd for c in a) <= 0:
        return None
    verdict, change, low, high = _range([c.cost_usd for c in a], [c.cost_usd for c in b])
    avg = lambda xs: sum(xs) / len(xs)  # noqa: E731
    return ConversationCheck(
        verdict, len(b), len(a), avg([c.cost_usd for c in b]), avg([c.cost_usd for c in a]), change, low, high,
        avg([c.calls for c in b]), avg([c.calls for c in a]),
    )  # fmt: skip


def check_app(reqs: list[dict], now_ms: int | None = None) -> ReleaseCheck | None:
    """Compares the newest version with the one before it. `reqs` is one app's,
    oldest first. None if there is only one version, or the newest one is no
    longer in use (it was rolled back)."""
    by: dict[str, list[dict]] = {}
    for r in filter(_usable, reqs):
        by.setdefault(r["version"], []).append(r)
    if len(by) < 2:
        return None
    # In order of first appearance.
    order = list(by)
    new, old = order[-1], order[-2]
    if by[new][-1]["ts_ms"] < max(rows[-1]["ts_ms"] for rows in by.values()):
        # An older version answered last: a gradual deploy, or a rollback.
        # Only worth comparing while the new one is still getting its share.
        latest = [r["version"] for r in filter(_usable, reqs)][-ENOUGH:]
        if new not in latest:
            return None
    a, b = by[old], by[new]
    cost_a, cost_b = _mean(a, "cost_usd"), _mean(b, "cost_usd")
    out = ReleaseCheck(
        version=new,
        previous=old,
        verdict="learning",
        since_ms=b[0]["ts_ms"],
        requests=len(b),
        previous_requests=len(a),
        usd_per_request=cost_b,
        previous_usd_per_request=cost_a,
        change_pct=None,
        low_pct=None,
        high_pct=None,
        input_tokens=_mean(b, "input_tokens"),
        previous_input_tokens=_mean(a, "input_tokens"),
        output_tokens=_mean(b, "output_tokens"),
        previous_output_tokens=_mean(a, "output_tokens"),
        models=sorted({r["model"] for r in b}),
        previous_models=sorted({r["model"] for r in a}),
    )
    now_ms = now_ms if now_ms is not None else int(time.time() * 1000)
    out.conversation = check_conversations(conversations.group(reqs, now_ms), old, new)
    if len(a) >= ENOUGH and len(b) >= ENOUGH and cost_a > 0:
        out.verdict, out.change_pct, out.low_pct, out.high_pct = _range([r["cost_usd"] for r in a], [r["cost_usd"] for r in b])
    return out


def dearer(c: ReleaseCheck) -> bool:
    return c.verdict == "dearer" or (c.conversation is not None and c.conversation.verdict == "dearer")


def reason(c: ReleaseCheck) -> str:
    """The measured differences behind a change, in words."""
    parts = []
    if c.models != c.previous_models:
        parts.append(f"it uses {', '.join(c.models)} instead of {', '.join(c.previous_models)}")
    for what, now, was in (
        ("prompts", c.input_tokens, c.previous_input_tokens),
        ("answers", c.output_tokens, c.previous_output_tokens),
    ):
        if was > 0 and abs(now / was - 1) >= 0.1:
            parts.append(f"{what} are {abs(100 * (now / was - 1)):.0f}% {'longer' if now > was else 'shorter'}")
    return " and ".join(parts)


def confidence(calls: int, previous_calls: int, live_ms: float, low: float | None, high: float | None) -> dict:
    """How far to trust a comparison, and why not further."""
    if calls < ENOUGH or previous_calls < ENOUGH:
        few = min(calls, previous_calls)
        return {"level": "early", "why": f"Only {few} {'call' if few == 1 else 'calls'} measured on one side. We compare from {ENOUGH}."}
    if live_ms < A_DAY_MS:
        hours = live_ms / 3_600_000
        age = "less than an hour" if hours < 1 else "1 hour" if hours < 1.5 else f"{hours:.0f} hours"
        return {"level": "low", "why": f"In use for {age} so far. Busy and quiet hours can differ, so look again after a full day."}
    if low is None or high is None or high - low > WIDE_PCT:
        return {"level": "low", "why": "The cost differs a lot from call to call, so the true figure could be some way off."}
    return {"level": "good", "why": "Measured over at least a full day, on enough calls."}


def confidence_of(c: ReleaseCheck, now_ms: int) -> dict:
    return confidence(c.requests, c.previous_requests, now_ms - c.since_ms, c.low_pct, c.high_pct)


def _stats(version: str, rows: list[dict]) -> dict:
    costs = np.array([r["cost_usd"] for r in rows])
    return {
        "version": version,
        "first_ms": rows[0]["ts_ms"],
        "last_ms": rows[-1]["ts_ms"],
        "calls": len(rows),
        "usd_per_call": float(costs.mean()),
        "sd_usd": float(costs.std(ddof=1)) if len(rows) > 1 else 0.0,
        "input_tokens": _mean(rows, "input_tokens"),
        "output_tokens": _mean(rows, "output_tokens"),
    }


def _against(new: dict, old: dict) -> dict:
    """The cost of a call in one release against the one before, with a 95% range."""
    out = {"previous": old["version"], "previous_usd_per_call": old["usd_per_call"], "verdict": "learning", "change_pct": None, "low_pct": None, "high_pct": None}
    if min(new["calls"], old["calls"]) >= ENOUGH and new["usd_per_call"] > 0 and old["usd_per_call"] > 0:
        ratio = new["usd_per_call"] / old["usd_per_call"]
        # The spread of both averages, on a log scale because it is a ratio.
        error = math.sqrt(sum(r["sd_usd"] ** 2 / r["calls"] / r["usd_per_call"] ** 2 for r in (new, old)))
        low, high = (100 * (ratio * math.exp(sign * 1.96 * error) - 1) for sign in (-1, 1))
        verdict = "dearer" if low > NOTABLE_PCT else "cheaper" if high < -NOTABLE_PCT else "same"
        out |= {"verdict": verdict, "change_pct": 100 * (ratio - 1), "low_pct": low, "high_pct": high}
    out["confidence"] = confidence(new["calls"], old["calls"], new["last_ms"] - new["first_ms"], out["low_pct"], out["high_pct"])
    return out


def history(reqs: list[dict], saved: list[dict] | None = None) -> list[dict]:
    """One app's releases, newest first, each over its whole life and against
    the one before it. `saved` is the last answer: it still knows releases
    whose calls are no longer in `reqs`."""
    by: dict[str, list[dict]] = {}
    for r in filter(_usable, reqs):
        by.setdefault(r["version"], []).append(r)
    live = max(by, key=lambda v: by[v][-1]["ts_ms"]) if by else None
    all_ = {r["version"]: r for r in saved or []}
    for version, rows in by.items():
        new, was = _stats(version, rows), all_.get(version)
        if was:
            first, last = min(was["first_ms"], new["first_ms"]), max(was["last_ms"], new["last_ms"])
            # An old release's calls leave one by one: keep the fuller figures.
            if version != live and was["calls"] > new["calls"]:
                new = {k: was[k] for k in new}
            new |= {"first_ms": first, "last_ms": last}
        all_[version] = new
    order = sorted(all_.values(), key=lambda r: r["first_ms"])[-KEEP:]
    out = []
    for i, r in enumerate(order):
        plain = {k: r[k] for k in ("version", "first_ms", "last_ms", "calls", "usd_per_call", "sd_usd", "input_tokens", "output_tokens")}
        out.append({**plain, "against": _against(r, order[i - 1]) if i else None, "live": r["version"] == live})
    return out[::-1]


def message(app: str, c: ReleaseCheck, now_ms: int | None = None) -> str:
    talk = c.conversation
    if talk and talk.verdict == "dearer":
        what = (
            f"{app} {c.version} costs {talk.change_pct:.0f}% more per conversation than {c.previous}: "
            f"{money(talk.usd)} instead of {money(talk.previous_usd)}."
        )
        if talk.calls >= talk.previous_calls * 1.1:
            what += f" It now makes {talk.calls:.1f} calls per conversation, before {talk.previous_calls:.1f}."
    else:
        what = (
            f"{app} {c.version} costs {c.change_pct:.0f}% more per call than {c.previous}: "
            f"{money(c.usd_per_request)} instead of {money(c.previous_usd_per_request)}."
        )
    why = reason(c)
    sure = confidence_of(c, now_ms if now_ms is not None else int(time.time() * 1000))
    return what + (f" Main reason: {why}." if why else "") + (f" {sure['why']}" if sure["level"] != "good" else "")


def by_app(requests: list[dict]) -> dict[str, list[dict]]:
    apps: dict[str, list[dict]] = {}
    for r in requests:
        apps.setdefault(r["app"], []).append(r)
    return apps


def check_all(requests: list[dict], now_ms: int | None = None) -> dict[str, ReleaseCheck]:
    found = {app: check_app(rows, now_ms) for app, rows in by_app(requests).items()}
    return {app: c for app, c in found.items() if c}

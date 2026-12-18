"""Release check: does an app's newest version cost more per request than the
one before it?

Cost per request is compared, not spend, so a busy day is not mistaken for an
expensive release. The likely range comes from resampling the requests of both
versions; we only call a release dearer (or cheaper) when the whole range says so.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass

import numpy as np

# Label of the calls our proxy copies for cost tests; not a release.
TEST_VERSION = "cost-test"
ENOUGH = 20  # requests needed on each side
NOTABLE_PCT = 5.0  # smaller changes are reported as "about the same"
BOOTSTRAP = 1000
SEED = 7  # fixed, so the same data always gives the same range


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

    def to_dict(self) -> dict:
        return asdict(self)


def _usable(r: dict) -> bool:
    return r["priced"] and r["status"] < 400 and not r.get("test_id") and r["version"] != TEST_VERSION


def _mean(rows: list[dict], key: str) -> float:
    return sum(r[key] for r in rows) / len(rows) if rows else 0.0


def check_app(reqs: list[dict]) -> ReleaseCheck | None:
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
    if len(a) < ENOUGH or len(b) < ENOUGH or cost_a <= 0:
        return out
    rng = np.random.default_rng(SEED)

    def means(rows: list[dict]) -> np.ndarray:
        costs = np.array([r["cost_usd"] for r in rows])
        return np.array([rng.choice(costs, len(costs)).mean() for _ in range(BOOTSTRAP)])

    before, after = means(a), means(b)
    ok = before > 0
    low, high = (float(v) for v in np.percentile(100 * (after[ok] / before[ok] - 1), [2.5, 97.5]))
    out.change_pct, out.low_pct, out.high_pct = 100 * (cost_b / cost_a - 1), low, high
    out.verdict = "dearer" if low > NOTABLE_PCT else "cheaper" if high < -NOTABLE_PCT else "same"
    return out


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


def message(app: str, c: ReleaseCheck) -> str:
    why = reason(c)
    return (
        f"{app} {c.version} costs {c.change_pct:.0f}% more per request than {c.previous} "
        f"(likely {c.low_pct:.0f}% to {c.high_pct:.0f}%, {c.requests} requests measured)."
        + (f" Main difference: {why}." if why else "")
        + " You can roll back on the Control page."
    )


def check_all(requests: list[dict]) -> dict[str, ReleaseCheck]:
    apps: dict[str, list[dict]] = {}
    for r in requests:
        apps.setdefault(r["app"], []).append(r)
    found = {app: check_app(rows) for app, rows in apps.items()}
    return {app: c for app, c in found.items() if c}

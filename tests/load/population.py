"""Made-up customers, their AI apps and their end users.

Everything comes from one seed, so the same seed gives the same customers and
the same calls every time. Standard library only.
"""

from __future__ import annotations

import bisect
import json
import math
import pathlib
import random
import uuid
from dataclasses import dataclass, field

REPO = pathlib.Path(__file__).resolve().parents[2]
PRICES = json.loads((REPO / "config" / "prices.json").read_text())
PROVIDER = "hive"
BIG, SMALL = "deepseek-ai/deepseek-v4.1-flash-1017", "zai-org/glm-5.3-flash"

# How each kind of app behaves. inp/out: typical tokens of the first call;
# growth: extra prompt tokens per later step (the conversation is resent).
ARCHETYPES: dict[str, dict] = {
    "chat": {"steps": (1, 1), "inp": 900, "out": 250, "growth": 0, "big_share": 0.3},
    "support-agent": {"steps": (2, 6), "inp": 4000, "out": 400, "growth": 700, "big_share": 0.8},
    "rag-search": {"steps": (1, 2), "inp": 6000, "out": 300, "growth": 200, "big_share": 0.5},
    "summariser": {"steps": (1, 1), "inp": 12000, "out": 600, "growth": 0, "big_share": 0.6},
}
# size: (share of customers, conversations a minute at the busiest hour, end users, apps)
TIERS: dict[str, tuple[float, float, int, tuple[int, int]]] = {
    "small": (0.6, 0.5, 40, (1, 2)),
    "medium": (0.3, 3.0, 400, (2, 3)),
    "large": (0.1, 12.0, 3000, (3, 4)),
}


@dataclass
class App:
    name: str
    kind: str
    version: str
    model: str
    rate: float  # conversations a minute at the busiest hour


@dataclass
class Tenant:
    id: str
    tier: str
    users: int
    tz_hours: int  # the customer's offset from UTC; traffic follows their day
    apps: list[App]
    _cum: list[float] = field(default_factory=list, repr=False)

    def user(self, rng: random.Random) -> str:
        """An end user, heavy users more often (Zipf, s = 1.1)."""
        if not self._cum:
            total = 0.0
            for k in range(1, self.users + 1):
                total += 1 / k**1.1
                self._cum.append(total)
        i = bisect.bisect_left(self._cum, rng.random() * self._cum[-1])
        return f"u{i + 1:05d}"

    def app(self, name: str) -> App:
        return next(a for a in self.apps if a.name == name)


def build(n: int, seed: int = 1, prefix: str = "synth") -> list[Tenant]:
    """`n` customers. The first is always large, so there is a busy app to spike."""
    rng = random.Random(seed)
    tiers = list(TIERS)
    out = []
    for i in range(n):
        tier = "large" if i == 0 else rng.choices(tiers, [TIERS[t][0] for t in tiers])[0]
        _, rate, users, (lo, hi) = TIERS[tier]
        kinds = rng.sample(list(ARCHETYPES), rng.randint(lo, hi))
        if i == 0 and "support-agent" not in kinds:
            kinds[0] = "support-agent"
        apps = []
        for kind in kinds:
            share = rng.lognormvariate(0, 0.5)
            model = BIG if rng.random() < ARCHETYPES[kind]["big_share"] else SMALL
            apps.append(App(kind, kind, f"v1.{rng.randint(0, 9)}", model, rate * share))
        out.append(Tenant(f"{prefix}-{i:03d}", tier, max(5, int(users * rng.lognormvariate(0, 0.4))), rng.choice([0, 1, 5, 8, -5]), apps))
    return out


def day_curve(minute: int, tz_hours: int) -> float:
    """0.35 at night to 1.0 mid-afternoon, local time."""
    hour = ((minute / 60) + tz_hours) % 24
    return 0.35 + 0.65 * (0.5 - 0.5 * math.cos(2 * math.pi * (hour - 3) / 24))


def poisson(rng: random.Random, lam: float) -> int:
    if lam <= 0:
        return 0
    if lam > 30:
        return max(0, round(rng.gauss(lam, math.sqrt(lam))))
    k, p, limit = 0, 1.0, math.exp(-lam)
    while True:
        p *= rng.random()
        if p <= limit:
            return k
        k += 1


def cost_nusd(model: str, inp: int, out: int, cached: int = 0) -> int:
    """Same arithmetic as the cost service (aq-types pricing.rs). Unpriced models cost 0."""
    p = PRICES[PROVIDER].get(model)
    if p is None:
        return 0
    cached = min(cached, inp)
    # Same order of additions; Rust's round() goes half away from zero.
    return math.floor((inp - cached) * p["input"] * 1000.0 + cached * p.get("cached_input", p["input"]) * 1000.0
                      + out * p["output"] * 1000.0 + 0.5)


def event_id(run: str, tenant: str, minute: int, n: int | str) -> str:
    return str(uuid.uuid5(uuid.NAMESPACE_URL, f"synth/{run}/{tenant}/{minute}/{n}"))

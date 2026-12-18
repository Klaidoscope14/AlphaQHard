"""What a production-like test environment holds, besides traffic: budgets
(some customers already warned or held), spike wait times, loop settings and
approved model switches. Worked out from the seed and the traffic each
customer actually made, so the numbers look like a real company's.

Only the plan lives here; run.py sends it through the platform's own APIs,
the same way the dashboard would, so every rule is checked as for a person.
"""

from __future__ import annotations

import random

from population import ARCHETYPES, BIG, SMALL, Tenant

# What the seeded customers look like on the Control page.
STATES = ("calm", "calm", "calm", "warning", "held")
DEFAULT_HISTORY_SCENARIOS = (
    # A spike yesterday afternoon on the big customer, that ended.
    "spike:factor=6,at=-900,for=45",
    # The second customer shipped a release that takes twice the steps.
    "release:factor=2,at=-300,tenant={t1}",
    # A stuck agent, a while ago.
    "loop:at=-200,for=4",
)


def history_scenarios(pop: list[Tenant]) -> list[str]:
    t1 = pop[min(1, len(pop) - 1)]
    return [s.format(t1=t1.id) for s in DEFAULT_HISTORY_SCENARIOS]


def plan(pop: list[Tenant], seed: int, spend_today_nusd: dict[tuple[str, str], int]) -> list[dict]:
    """Calls to make: {"service", "method", "path", "body", "why"}.

    `spend_today_nusd`: (tenant, app) -> what the seeded history spent today.
    """
    rng = random.Random(f"seed-config/{seed}")
    ops: list[dict] = []
    for i, t in enumerate(pop):
        state = "held" if i == 2 else "warning" if i == 3 else rng.choice(STATES[:3])
        busiest = max(t.apps, key=lambda a: spend_today_nusd.get((t.id, a.name), 0))
        today = spend_today_nusd.get((t.id, busiest.name), 0)
        # Everyone has a monthly limit for all apps, well above what they spend.
        month = sum(spend_today_nusd.get((t.id, a.name), 0) for a in t.apps) * 30 * rng.uniform(1.5, 3)
        ops.append(_budget(t.id, "*", "month", max(month, 1_000_000_000), 80, "hold", "continue", "monthly limit for every app"))
        # The busiest app's daily limit decides how it looks right now.
        if state == "held" and today:
            ops.append(_budget(t.id, busiest.name, "day", int(today * 0.95), 80, "hold", "continue", "already over: calls are held"))
        elif state == "warning" and today:
            ops.append(_budget(t.id, busiest.name, "day", int(today / 0.88), 80, "hold", "stop", "at 88%: warned, suggests a cheaper model"))
        elif today:
            ops.append(_budget(t.id, busiest.name, "day", int(today * rng.uniform(2.5, 5)), 80, rng.choice(["hold", "stop"]), "stop", "daily limit, far off"))
        for a in t.apps:
            wait = rng.choice([3, 5, 5, 10])
            ops.append({"service": "ai", "method": "PUT", "path": "/v1/detection/settings", "why": f"spike wait {wait} min",
                        "body": {"tenant": t.id, "app": a.name, "wait_minutes": wait, "min_usd_per_min": 0.00005}})  # fmt: skip
            if ARCHETYPES[a.kind]["steps"][1] > 1:
                action = rng.choice(["ask", "ask", "stop"])
                ops.append({"service": "limit", "method": "PUT", "path": "/v1/loops/settings", "why": f"loops: {action} after 5 repeats",
                            "body": {"tenant": t.id, "app": a.name, "setting": {"app": a.name, "repeats": 5, "action": action}}})  # fmt: skip
            # Some owners already moved a simple app to the cheaper model.
            if a.model == BIG and a.kind in ("chat", "summariser") and rng.random() < 0.5:
                ops.append({"service": "control", "method": "POST", "path": "/v1/manage", "why": "approved switch to the cheaper model",
                            "body": {"tenant": t.id, "app": a.name, "action": "switch_model", "from": BIG, "to": SMALL}})  # fmt: skip
    return ops


def _budget(tenant: str, app: str, period: str, limit: float, warn: int, at_limit: str, on_timeout: str, why: str) -> dict:
    body = {"tenant": tenant, "budget": {"app": app, "period": period, "limit_nusd": int(limit), "warn_pct": warn, "at_limit": at_limit,
                                         "hold_timeout_s": 3600, "on_timeout": on_timeout, "suggest_model": None}}  # fmt: skip
    return {"service": "limit", "method": "PUT", "path": "/v1/budgets", "body": body, "why": f"{app} {period} budget: {why}"}

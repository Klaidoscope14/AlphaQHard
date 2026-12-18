"""Changes laid over normal traffic, and the calls each minute brings.

An effect is timed in minutes from the start of the run (t0): negative minutes
have already happened and are sent as history.

    spike:factor=10,at=-8,for=30,tenant=synth-000,app=support-agent
    burst:factor=20,at=2,for=2           (every customer, every app)
    noisy:factor=50,at=0,for=10,tenant=synth-001
    ramp:factor=5,at=0,for=20
    release:factor=3,at=0                (more steps per conversation)
    loop:at=0,for=5
"""

from __future__ import annotations

import random
from dataclasses import dataclass

from population import ARCHETYPES, PROVIDER, Tenant, cost_nusd, day_curve, event_id, poisson

KINDS = ("spike", "ramp", "burst", "noisy", "release", "loop")


@dataclass
class Effect:
    kind: str
    at: int = 0
    length: int = 10_000  # minutes; "for" on the command line
    factor: float = 10.0
    tenant: str = ""  # "" = the default target; "*" = everyone
    app: str = ""

    def active(self, rel: int) -> bool:
        return self.at <= rel < self.at + self.length

    def hits(self, tenant: str, app: str) -> bool:
        return self.tenant in ("*", tenant) and self.app in ("*", app)


def parse(text: str, pop: list[Tenant]) -> Effect:
    kind, _, rest = text.partition(":")
    if kind not in KINDS:
        raise ValueError(f"unknown scenario {kind!r}; one of {', '.join(KINDS)}")
    e = Effect(kind)
    for part in filter(None, rest.split(",")):
        k, _, v = part.partition("=")
        match k:
            case "at":
                e.at = int(v)
            case "for":
                e.length = int(v)
            case "factor":
                e.factor = float(v)
            case "tenant":
                e.tenant = v
            case "app":
                e.app = v
            case _:
                raise ValueError(f"{kind}: unknown setting {k!r}")
    # Defaults: everyone for a burst; otherwise the busiest app of the first (large) customer.
    if kind == "burst":
        e.tenant, e.app = e.tenant or "*", e.app or "*"
    elif kind == "noisy":
        e.tenant, e.app = e.tenant or pop[min(1, len(pop) - 1)].id, e.app or "*"
    else:
        t = next((x for x in pop if x.id == e.tenant), pop[0])
        e.tenant = t.id
        e.app = e.app or max(t.apps, key=lambda a: a.rate).name
        if e.app not in {a.name for a in t.apps}:
            raise ValueError(f"{t.id} has no app {e.app!r}; it has {', '.join(a.name for a in t.apps)}")
    if kind == "loop":
        e.factor = 0
    return e


def multiplier(effects: list[Effect], tenant: str, app: str, rel: int) -> float:
    m = 1.0
    for e in effects:
        if e.kind in ("spike", "burst", "noisy") and e.active(rel) and e.hits(tenant, app):
            m *= e.factor
        elif e.kind == "ramp" and e.active(rel) and e.hits(tenant, app):
            m *= 1 + (e.factor - 1) * min(1.0, (rel - e.at + 1) / max(1, e.length))
    return m


def minute_events(t: Tenant, effects: list[Effect], run: str, minute: int, t0: int, seed: int) -> list[dict]:
    """Every call `t` makes in one minute (absolute minute since 1970).

    Depends only on its arguments, so sending a minute twice changes nothing.
    """
    rel = minute - t0
    events: list[dict] = []
    rng = random.Random()

    def add(app, version: str, inp: int, out: int, at: float, n: int, **more) -> None:
        inp, out = max(50, inp), max(10, out)
        events.append({
            "event_id": event_id(run, t.id, minute, f"{app.name}/{n}" if n >= 0 else f"loop/{-n}"), "tenant_id": t.id, "app": app.name, "version": version,
            "provider": PROVIDER, "model": app.model, "input_tokens": inp, "output_tokens": out, "latency_ms": 300 + out * 5,
            "status": 200, "streamed": rng.random() < 0.5, "ts_ms": int((minute * 60 + at) * 1000), "finish_reason": "stop", **more,
        })  # fmt: skip

    for app in t.apps:
        # Each app has its own random stream, so changing one app leaves the others exactly as they were.
        rng.seed(f"{seed}/{t.id}/{app.name}/{minute}")
        first = len(events)
        a = ARCHETYPES[app.kind]
        lam = app.rate * day_curve(minute, t.tz_hours) * multiplier(effects, t.id, app.name, rel)
        version, step_x = app.version, 1.0
        for e in effects:
            if e.kind == "release" and rel >= e.at and e.hits(t.id, app.name):
                version, step_x = app.version + "-next", e.factor
        for c in range(poisson(rng, lam)):
            user, cid = t.user(rng), f"s{minute:x}{app.name[:3]}{c:x}"
            steps = max(1, round(rng.randint(*a["steps"]) * step_x))
            at = rng.uniform(0, 40)
            for step in range(steps):
                if at >= 59.9:  # keep every call inside its own minute, so totals line up by minute
                    break
                inp = int(rng.gauss(a["inp"], a["inp"] * 0.15)) + step * a["growth"]
                add(app, version, inp, int(rng.gauss(a["out"], a["out"] * 0.2)), at, len(events) - first, end_user=user,
                    conversation={"id": cid, "step": step})
                at += rng.uniform(1, 4)
    for e in effects:
        if e.kind == "loop" and e.active(rel) and e.tenant == t.id:
            app, lid = t.app(e.app), f"sloop{(e.at & 0xFFFF):x}"
            rng.seed(f"{seed}/{t.id}/loop/{minute}")
            for i in range(3):
                step = (rel - e.at) * 3 + i
                more = {"conversation": {"id": lid, "step": step}, "end_user": "u00007"}
                if step >= 2:
                    more["loop"] = {"id": lid, "tool": "find_order", "repeats": step, "cut": False}
                add(app, app.version, 2500 + step * 200, 60, 5 + i * 18, -(i + 1), **more)
    return events


def totals(events: list[dict]) -> dict[tuple[str, str, int], list[int]]:
    """(tenant, app, minute) -> [requests, nano-dollars]."""
    out: dict[tuple[str, str, int], list[int]] = {}
    for e in events:
        k = (e["tenant_id"], e["app"], e["ts_ms"] // 60_000)
        row = out.setdefault(k, [0, 0])
        row[0] += 1
        row[1] += cost_nusd(e["model"], e["input_tokens"], e["output_tokens"], e.get("cached_tokens", 0))
    return out


def expectations(effects: list[Effect], end_rel: int, wait_minutes: int) -> list[dict]:
    """What the detector should do, given how the run ends.

    `end_rel`: last minute sent, relative to t0. A step up that has lasted the
    wait time by then should alert; a burst shorter than it should not.
    """
    out = []
    for e in effects:
        lasted = min(end_rel + 1, e.at + e.length) - e.at
        if e.kind in ("spike", "noisy", "ramp") and e.factor >= 2 and lasted >= wait_minutes + 2 and e.at > -60:
            out.append({"alert": True, "tenant": e.tenant, "app": e.app, "why": f"{e.kind} x{e.factor:g} for {lasted} min"})
        elif e.kind == "burst" and e.length < wait_minutes:
            out.append({"alert": False, "tenant": e.tenant, "app": e.app, "why": f"burst of {e.length} min is shorter than the {wait_minutes} min wait"})
    return out

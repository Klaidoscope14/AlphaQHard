"""Spike detector loop: every 30 s, assess each app's spend per minute with
Bayesian change-point detection; alert once when a spike starts (with the
root-cause explanation) and once when it ends."""

from __future__ import annotations

import math
import os
import signal
import sys
import time
import traceback
from dataclasses import asdict

from . import clients, config, demo, heartbeat, releases, store
from .agent import explain
from .changepoint import assess
from .lease import Lease
from .plain import per_hour

HISTORY_MINUTES = 120
# Releases change slowly, and this reads many requests.
RELEASE_EVERY_S = 300
RELEASE_DAYS = 7
RELEASE_REQUESTS = 15_000


def settings_for(tenant: str) -> dict[str, dict]:
    raw = store.all_items(store.SETTINGS, tenant)
    return {k.removeprefix("APP#"): v for k, v in raw.items()}


def app_settings(all_settings: dict[str, dict], app: str) -> dict:
    s = {"wait_minutes": config.DEFAULT_WAIT_MINUTES, "min_usd_per_min": config.DEFAULT_MIN_USD_PER_MIN}
    s.update(all_settings.get("*", {}))
    s.update(all_settings.get(app, {}))
    return s


def why_line(why: dict) -> str:
    """The AI's "Why" sentence if its numbers were checked, else ours."""
    for line in (why["ai_summary"] or "").splitlines():
        if line.strip().lower().startswith("why:"):
            return line.split(":", 1)[1].strip()
    return why["reason"]


def announce_spike(tenant: str, app: str, a, ratio: float | None, minutes: list[int], now_ms: int, record: dict) -> None:
    change_ms = minutes[a.change_minute_index] if a.change_minute_index is not None else now_ms
    baseline = max(15, min(60, (a.change_minute_index or 30)))
    # About this app only: the others may have moved the other way.
    why = explain(tenant, current_minutes=a.run_length, baseline_minutes=baseline, question=f"Why did {app}'s AI spend jump?",
                  use_ai=tenant != config.DEMO_TENANT, app=app)  # fmt: skip
    usual = a.current_usd_per_min / ratio if ratio else 0.0
    size = f"is spending {ratio:.1f} times its usual amount" if ratio else "has suddenly started spending"
    figures = f"{per_hour(a.current_usd_per_min)} an hour" + (f" instead of {per_hour(usual)}" if usual else "")
    reason = why_line(why)
    message = f"{app} {size}: {figures}, for {a.run_length} minutes now. {reason}".strip()
    clients.alert(
        tenant, app, "warning", "spike", message,
        probability=a.change_probability, ratio=ratio, change_ms=change_ms,
        expected_high_usd_per_min=a.expected_high_usd_per_min, current_usd_per_min=a.current_usd_per_min,
        usual_usd_per_min=usual, reason=reason, current_minutes=a.run_length, baseline_minutes=baseline,
        explanation={k: why[k] for k in ("ai_summary", "ai_checked", "calculated_summary", "ai_note")},
    )
    record["explanation"] = why
    print(f"[{tenant}] spike in {app}: p={a.change_probability:.3f} ratio={ratio} run={a.run_length}")


def check_tenant(tenant: str) -> None:
    series = clients.cost("/v1/series", tenant=tenant, minutes=HISTORY_MINUTES)
    minutes = series["minutes"]
    states = {k.removeprefix("APP#"): v for k, v in store.all_items(store.STATE, tenant).items() if k.startswith("APP#")}
    all_settings = settings_for(tenant)
    now_ms = int(time.time() * 1000)

    # Apps with no spend at all any more: nothing left to assess or show.
    for app, old in states.items():
        if app not in series["apps"]:
            if old.get("status") == "spike":
                clients.alert(tenant, app, "info", "spike_over", f"{app}: spending has stopped.")
            store.delete(store.STATE, tenant, f"APP#{app}")

    for app, usd in series["apps"].items():
        if app == config.AGENT_APP:
            continue  # don't alert on our own investigations
        s = app_settings(all_settings, app)
        a = assess(usd, wait_minutes=int(s["wait_minutes"]), min_usd_per_min=float(s["min_usd_per_min"]))
        prev = states.get(app, {}).get("status", "normal")
        record = {
            "status": a.status,
            "since_ms": states.get(app, {}).get("since_ms", now_ms) if a.status == prev else now_ms,
            "checked_ms": now_ms,
            "assessment": asdict(a),
            "settings": s,
            # Last hour of spend per minute, for the dashboard chart.
            "minutes": minutes[-60:],
            "usd_per_min": usd[-60:],
        }

        # Infinity (spend from nothing) is not valid JSON; store it as null.
        ratio = a.ratio if math.isfinite(a.ratio) else None
        record["assessment"]["ratio"] = ratio

        if a.status == "spike" and prev != "spike":
            # Save the spike first: if explaining or alerting fails, we must
            # not re-run the (paid) investigation every 30 seconds.
            store.put(store.STATE, tenant, f"APP#{app}", record)
            try:
                announce_spike(tenant, app, a, ratio, minutes, now_ms, record)
            except Exception:
                traceback.print_exc()
        elif a.status != "spike" and prev == "spike":
            clients.alert(tenant, app, "info", "spike_over", f"{app}: spending is back within its expected range.")
            print(f"[{tenant}] spike over in {app}")
        elif prev == "spike":
            record["explanation"] = states.get(app, {}).get("explanation")
        store.put(store.STATE, tenant, f"APP#{app}", record)


def check_releases(tenant: str) -> None:
    """Compares each app's newest version with the one before; alerts once per dearer release."""
    now_ms = int(time.time() * 1000)
    got = clients.cost("/v1/requests", tenant=tenant, from_ms=now_ms - RELEASE_DAYS * 86_400_000, to_ms=now_ms,
                       limit=RELEASE_REQUESTS, newest=True)  # fmt: skip
    known = {k: v for k, v in store.all_items(store.STATE, tenant).items() if k.startswith("REL#")}
    found = {f"REL#{app}": (app, c) for app, c in releases.check_all(got["requests"], now_ms).items() if app != config.AGENT_APP}
    for key in known.keys() - found.keys():
        store.delete(store.STATE, tenant, key)
    save_history(tenant, got["requests"])
    for key, (app, c) in found.items():
        told = known.get(key, {}).get("told_version")
        record = {**c.to_dict(), "reason": releases.reason(c), "confidence": releases.confidence_of(c, now_ms), "checked_ms": now_ms, "told_version": told}
        if releases.dearer(c) and told != c.version:
            record["told_version"] = c.version
            clients.alert(tenant, app, "warning", "release_cost", releases.message(app, c, now_ms), version=c.version, previous=c.previous)
            print(f"[{tenant}] {app} {c.version} is dearer")
        store.put(store.STATE, tenant, key, record)


def save_history(tenant: str, requests: list[dict]) -> None:
    """Each app's releases, side by side for the dashboard. Kept, because the
    calls of an older release drop out of what we read here."""
    saved = {k: v for k, v in store.all_items(store.STATE, tenant).items() if k.startswith("RELS#")}
    found = {f"RELS#{app}": rows for app, rows in releases.by_app(requests).items() if app != config.AGENT_APP}
    for key in saved.keys() - found.keys():
        store.delete(store.STATE, tenant, key)
    for key, rows in found.items():
        history = releases.history(rows, saved.get(key, {}).get("releases", []))
        if history:
            store.put(store.STATE, tenant, key, {"releases": history})


def run() -> None:
    print(f"spike detector started; checking every {config.DETECT_EVERY_S:.0f}s for tenants {config.TENANTS}", flush=True)
    lease = Lease("spike-detector")
    lease.keep()

    def stop(*_) -> None:
        lease.release()
        sys.stdout.flush()
        os._exit(0)  # don't wait for an explanation in progress

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    lease.try_once()
    heartbeat.beat()  # the first round can be long: it fills in the demo's history
    releases_at = 0.0
    while True:
        with_releases = time.monotonic() >= releases_at
        if with_releases:
            releases_at = time.monotonic() + RELEASE_EVERY_S
        for tenant in store.tenants():
            if not lease.held:
                break  # the other copy is doing it
            try:
                if tenant == config.DEMO_TENANT:
                    demo.tick()
                check_tenant(tenant)
            except Exception:
                traceback.print_exc()
            try:
                if with_releases:
                    check_releases(tenant)
            except Exception:
                traceback.print_exc()
        heartbeat.beat()
        time.sleep(config.DETECT_EVERY_S)

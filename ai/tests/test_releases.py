import random

from ai import detector
from ai.releases import check_all, check_app, history, message


def reqs(version, n, cost, start=0, app="shop", **over):
    rng = random.Random(f"{version}{cost}")
    return [
        {"ts_ms": start + i, "app": app, "version": version, "model": "m", "input_tokens": 100, "output_tokens": 50,
         "cost_usd": cost * rng.uniform(0.7, 1.3), "priced": True, "status": 200, "test_id": None, **over}
        for i in range(n)
    ]  # fmt: skip


def test_a_dearer_release_is_found_with_its_reason():
    c = check_app(reqs("v1", 60, 0.001) + reqs("v2", 40, 0.0014, 100, output_tokens=80))
    assert (c.verdict, c.version, c.previous) == ("dearer", "v2", "v1")
    assert c.low_pct < c.change_pct < c.high_pct and 25 < c.change_pct < 55
    assert "answers are 60% longer" in message("shop", c)


def test_more_traffic_at_the_same_price_is_not_a_dearer_release():
    assert check_app(reqs("v1", 30, 0.001) + reqs("v2", 900, 0.001, 100)).verdict == "same"


def test_cheaper_and_too_early():
    assert check_app(reqs("v1", 50, 0.002) + reqs("v2", 50, 0.001, 100)).verdict == "cheaper"
    early = check_app(reqs("v1", 50, 0.001) + reqs("v2", 5, 0.009, 100))
    assert (early.verdict, early.change_pct) == ("learning", None)


def test_copied_failed_and_unpriced_calls_do_not_count():
    junk = reqs("cost-test", 50, 9, 200, test_id="t") + reqs("v3", 50, 0, 300, status=429) + reqs("v4", 50, 0, 400, priced=False)
    assert check_app(reqs("v1", 50, 0.001) + junk) is None


def test_after_a_rollback_there_is_nothing_to_warn_about():
    back = reqs("v1", 50, 0.001) + reqs("v2", 50, 0.002, 100) + reqs("v1", 50, 0.001, 200)
    assert check_app(back) is None
    # A gradual deploy, with both versions answering, is still compared.
    mixed = sorted(reqs("v1", 50, 0.001) + reqs("v2", 50, 0.002, 1) + reqs("v1", 50, 0.001, 2), key=lambda r: r["ts_ms"])
    assert check_app(mixed).verdict == "dearer"


def test_apps_are_kept_apart():
    assert list(check_all(reqs("v1", 30, 1) + reqs("v2", 30, 1, 100) + reqs("v9", 30, 5, 200, app="other"))) == ["shop"]


def test_one_alert_per_release(monkeypatch):
    saved, alerts = {}, []
    rows = reqs("v1", 60, 0.001) + reqs("v2", 60, 0.002, 100)
    monkeypatch.setattr(detector.clients, "cost", lambda *_, **__: {"requests": rows})
    monkeypatch.setattr(detector.clients, "alert", lambda *a, **k: alerts.append((a[1], a[3])))
    monkeypatch.setattr(detector.store, "all_items", lambda *_: dict(saved))
    monkeypatch.setattr(detector.store, "put", lambda _t, _tenant, key, data: saved.__setitem__(key, data))
    monkeypatch.setattr(detector.store, "delete", lambda _t, _tenant, key: saved.pop(key))
    detector.check_releases("dev")
    detector.check_releases("dev")
    assert alerts == [("shop", "release_cost")]
    assert saved["REL#shop"]["verdict"] == "dearer"
    rows.clear()
    detector.check_releases("dev")
    assert saved == {}


HOUR = 3_600_000


def spread(version, n, cost, start_h, hours, **over):
    """n calls over some hours."""
    return [{**r, "ts_ms": int((start_h + hours * i / n) * HOUR)} for i, r in enumerate(reqs(version, n, cost, **over))]


def test_releases_are_compared_over_their_whole_life():
    v2, v1 = history(spread("v1", 200, 0.001, 0, 48) + spread("v2", 200, 0.0014, 48, 30))
    assert (v2["version"], v2["live"], v1["live"], v1["against"]) == ("v2", True, False, None)
    a = v2["against"]
    assert (a["previous"], a["verdict"], a["confidence"]["level"]) == ("v1", "dearer", "good")
    assert a["low_pct"] < a["change_pct"] < a["high_pct"] and 30 < a["change_pct"] < 50


def test_a_new_release_is_not_trusted_yet():
    base = spread("v1", 200, 0.001, 0, 48)
    young = history(base + spread("v2", 60, 0.002, 48, 3))[0]["against"]
    assert young["confidence"]["level"] == "low" and "In use for 3 hours" in young["confidence"]["why"]
    few = history(base + spread("v2", 5, 0.002, 48, 1))[0]["against"]
    assert (few["verdict"], few["change_pct"], few["confidence"]["level"]) == ("learning", None, "early")


def test_an_old_release_is_remembered_when_its_calls_are_gone():
    v1, v2 = spread("v1", 200, 0.001, 0, 48), spread("v2", 200, 0.0014, 48, 30)
    first = history(v1 + v2)
    later = history(v1[-30:] + v2, first)
    assert [(r["version"], r["calls"], r["first_ms"]) for r in later] == [(r["version"], r["calls"], r["first_ms"]) for r in first]
    gone = history(v2, first)
    assert gone[1]["calls"] == 200 and gone[0]["against"]["previous"] == "v1"

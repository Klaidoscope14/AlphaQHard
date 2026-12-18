import random

from ai import detector
from ai.releases import check_all, check_app, message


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

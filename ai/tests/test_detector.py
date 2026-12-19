"""The detector's bookkeeping around the statistics."""

from ai import detector


def test_apps_that_went_silent_are_cleared(monkeypatch):
    states = {"APP#gone": {"status": "spike"}, "APP#quiet": {"status": "normal"}}
    deleted, alerts = [], []
    monkeypatch.setattr(detector.clients, "cost", lambda *_, **__: {"minutes": [], "apps": {}})
    monkeypatch.setattr(detector.clients, "alert", lambda *a, **k: alerts.append((a[1], a[3])))
    monkeypatch.setattr(detector.store, "all_items", lambda table, _: states if table == detector.store.STATE else {})
    monkeypatch.setattr(detector.store, "delete", lambda _table, _tenant, key: deleted.append(key))
    detector.check_tenant("dev")
    assert sorted(deleted) == ["APP#gone", "APP#quiet"]
    assert alerts == [("gone", "spike_over")]


def test_a_spike_alert_is_about_that_app_only(monkeypatch):
    """The other app got cheaper at the same time; that must not be the explanation."""
    from ai import agent
    from ai.changepoint import Assessment

    now = 1_800_000_000_000
    row = lambda app, at, usd: {"ts_ms": at, "app": app, "version": "v1", "model": "m", "end_user": None, "cost_usd": usd,  # noqa: E731
                                "status": 200, "input_tokens": 1, "output_tokens": 1}  # fmt: skip
    rows = [row("orders", now - 55 * 60_000 + i * 60_000, 0.001) for i in range(5)] + [row("orders", now - i * 20_000 - 1, 0.001) for i in range(30)]
    rows += [row("support", now - 60 * 60_000 + i * 30_000, 0.5) for i in range(90)]
    monkeypatch.setattr(agent.clients, "cost", lambda _p, *, from_ms, to_ms, **_: {"requests": [r for r in rows if from_ms <= r["ts_ms"] < to_ms]})
    monkeypatch.setattr(agent.time, "time", lambda: now / 1000)
    monkeypatch.setattr(detector.config, "DEMO_TENANT", "demo")
    sent = []
    monkeypatch.setattr(detector.clients, "alert", lambda *a, **k: sent.append((a[4], k)))
    a = Assessment("spike", 1.0, 10, 0.003, 0.0, 0.0002, 30.0, 110)
    detector.announce_spike("demo", "orders", a, 30.0, [now - (120 - i) * 60_000 for i in range(120)], now, {})
    text, extra = sent[0]
    assert text.startswith("orders is spending 30.0 times its usual amount: $0.18 an hour instead of $0.0060, for 10 minutes now.")
    assert "orders v1 makes more calls" in text and "support" not in text and "%" not in text
    assert extra["reason"].startswith("Main reason: orders v1")

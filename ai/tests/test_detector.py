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

import pytest

from ai import config, demo, detector
from ai.conversations import group
from ai.releases import check_all

START = 29_600_000 // demo.RELEASE_MIN * demo.RELEASE_MIN  # a release boundary


@pytest.fixture(autouse=True)
def tenant(monkeypatch):
    monkeypatch.setattr(config, "DEMO_TENANT", "demo")


def stored(events):
    """As the cost service returns them."""
    price = {demo.BIG: (0.1, 0.35), demo.SMALL: (0.05, 0.17)}
    rows = [
        {**{k: v for k, v in e.items() if k != "conversation"}, "test_id": None, "priced": True,
         "conversation": e["conversation"]["id"], "step": e["conversation"]["step"],
         "cost_usd": (e["input_tokens"] * price[e["model"]][0] + e["output_tokens"] * price[e["model"]][1]) / 1e6}
        for e in events
    ]  # fmt: skip
    return sorted(rows, key=lambda r: r["ts_ms"])


def test_the_same_minute_is_always_the_same():
    a = [e for m in range(START, START + 200) for e in demo.minute_events(m)]
    b = [e for m in range(START, START + 200) for e in demo.minute_events(m)]
    assert a == b and len({e["event_id"] for e in a}) == len(a)
    assert {e["tenant_id"] for e in a} == {"demo"}


def test_the_story_shows_up_in_the_data():
    events = [e for m in range(START - demo.RELEASE_MIN, START + demo.RELEASE_MIN) for e in demo.minute_events(m)]
    assert 500 < len(events) < detector.RELEASE_REQUESTS * 1.5
    assert max(e["loop"]["repeats"] for e in events if "loop" in e) >= 5
    rows = stored(events)
    now = rows[-1]["ts_ms"] + 3_600_000
    check = check_all(rows, now)["support-agent"].conversation
    wasteful_now = demo.support_release(START)[1]
    assert check.verdict == ("dearer" if wasteful_now else "cheaper")
    assert len(group(rows, now)) > 100


def test_tick_sends_each_minute_once_and_catches_up(monkeypatch):
    saved, sent = {}, []
    monkeypatch.setattr(demo, "_setup", lambda: sent.append("setup"))
    monkeypatch.setattr(demo, "_copies", lambda _: [])
    monkeypatch.setattr(demo.store, "all_items", lambda *_: dict(saved))
    monkeypatch.setattr(demo.store, "put", lambda _t, _tenant, key, data: saved.__setitem__(key, data))
    monkeypatch.setattr(demo.clients, "send", lambda _url, body: sent.extend(e["event_id"] for e in body["events"]) or {})
    now = START * 60_000
    assert demo.tick(now) > 1000
    assert demo.tick(now) == 0
    demo.tick(now + 10 * 60_000)
    assert sent[0] == "setup" and sent.count("setup") == 1
    assert len(set(sent)) == len(sent)

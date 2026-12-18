from ai import releases
from ai.conversations import GAP_MS, QUIET_MS, group, summary

NOW = 10**12


def talk(cid, calls, start, cost=0.001, version="v1", app="shop", **over):
    """One conversation: a call every second."""
    return [
        {"ts_ms": start + i * 1000, "app": app, "version": version, "model": "m", "input_tokens": 100, "output_tokens": 50, "cost_usd": cost,
         "priced": True, "status": 200, "test_id": None, "conversation": cid, "step": i, **over}
        for i in range(calls)
    ]  # fmt: skip


def ordered(*runs):
    return sorted((r for run in runs for r in run), key=lambda r: r["ts_ms"])


def test_calls_add_up_per_conversation():
    old = NOW - 3 * GAP_MS
    got = group(ordered(talk("a", 3, old), talk("b", 1, old + 500)), NOW)
    assert [(c.calls, round(c.cost_usd, 6)) for c in got] == [(3, 0.003), (1, 0.001)]


def test_the_same_question_twice_is_two_conversations():
    old = NOW - 3 * GAP_MS
    assert [c.calls for c in group(talk("a", 2, old) + talk("a", 4, old + 60_000), NOW)] == [2, 4]


def test_incomplete_ones_are_left_out():
    old = NOW - 3 * GAP_MS
    going_on = talk("a", 2, NOW - QUIET_MS + 5000)
    start_missing = talk("b", 4, old)[2:]
    unpriced = talk("c", 2, old, priced=False)
    copied = talk("d", 2, old, test_id="t")
    refused = talk("e", 1, old, status=429)
    assert group(ordered(going_on, start_missing, unpriced, copied, refused), NOW) == []


def test_summary_per_app():
    old = NOW - 3 * GAP_MS
    s = summary(ordered(talk("a", 2, old), talk("b", 4, old + 1), talk("c", 1, old + 2, app="faq")), NOW)
    assert s["shop"]["conversations"] == 2 and s["shop"]["avg_calls"] == 3 and s["shop"]["max_calls"] == 4
    assert s["faq"]["conversations"] == 1


def test_more_calls_at_the_same_price_is_a_dearer_release():
    old = NOW - 5 * GAP_MS
    before = [talk(f"a{i}", 3 + i % 2, old + i * 20_000) for i in range(30)]
    after = [talk(f"b{i}", 7 + i % 3, old + 700_000 + i * 20_000, version="v2") for i in range(30)]
    c = releases.check_all(ordered(*before, *after), NOW)["shop"]
    assert c.verdict == "same", "per request nothing changed"
    assert c.conversation.verdict == "dearer" and releases.dearer(c)
    assert "more per conversation" in (text := releases.message("shop", c)) and "8.0 calls per conversation instead of 3.5" in text


def test_too_few_conversations_give_no_verdict():
    old = NOW - 5 * GAP_MS
    c = releases.check_all(ordered(talk("a", 30, old), talk("b", 30, old + 60_000, version="v2")), NOW)["shop"]
    assert c.conversation is None and c.verdict == "same"

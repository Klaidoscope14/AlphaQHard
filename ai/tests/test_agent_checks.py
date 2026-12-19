"""The number check that stops the agent from stating figures not in the data."""

import json

from ai.agent import calculated_summary, unsupported_numbers

TOOL = json.dumps({"change_usd_per_min": 0.004123, "segments": [{"label": "xmas-shop v2.3", "share_of_change_pct": 91.7,
                   "share_low_pct": 80.9, "share_high_pct": 97.2, "current_vs_baseline_ratio": 4.12}]})


def test_numbers_copied_or_rounded_from_tools_pass():
    answer = "Summary: spend rose by $0.0041 per minute. Causes: xmas-shop v2.3 made 92% (81-97%) of it, about 4.1x before."
    assert unsupported_numbers(answer, [TOOL]) == []


def test_invented_numbers_are_caught():
    answer = "xmas-shop v2.3 caused 65% of a $0.0090 rise."
    assert set(unsupported_numbers(answer, [TOOL])) == {"65", "0.0090"}


def test_small_counts_and_list_numbers_are_allowed():
    assert unsupported_numbers("1. Top 3 causes over 2 versions.", [TOOL]) == []


def test_version_labels_count_as_sources():
    assert unsupported_numbers("Version v2.3 of xmas-shop.", [TOOL]) == []


def seg(label, was_n, now_n, was_usd, now_usd, share):
    """Calls per minute and dollars per call, before and now."""
    was, now = was_n * was_usd, now_n * now_usd
    return {"label": label, "change_usd_per_min": now - was, "share_of_change_pct": share, "baseline_requests_per_min": was_n,
            "current_requests_per_min": now_n, "baseline_usd_per_request": was_usd, "current_usd_per_request": now_usd}


def change(was, now, segments, normal=False):
    return {"current_requests": 10, "baseline_requests": 5, "change_usd_per_min": now - was, "baseline_usd_per_min": was,
            "current_usd_per_min": now, "within_normal_variation": normal, "segments": segments}


def test_the_summary_is_in_plain_words():
    text = calculated_summary(change(0.001, 0.003, [seg("shop v2", 0.1, 0.3, 0.01, 0.01, 100)]))
    assert text == ("Spending is 3.0 times what it was: $0.18 an hour now, $0.06 an hour before. "
                    "Main reason: shop v2 makes more calls (18 an hour, before 6).")


def test_a_fall_is_never_explained_by_what_went_up():
    text = calculated_summary(change(0.01, 0.004, [seg("a v1", 1, 0, 0.008, 0, -80), seg("b v1", 0.1, 0.2, 0.01, 0.01, 15)]))
    assert text.startswith("Spending went down 60%") and "a v1 stopped making calls" in text and "b v1" not in text


def test_dearer_calls_and_small_changes():
    dearer = calculated_summary(change(0.01, 0.014, [seg("shop v2", 1, 1, 0.01, 0.014, 100)]))
    assert "shop v2 pays 40% more for each call ($0.014, before $0.010)" in dearer
    same = calculated_summary(change(0.01, 0.0101, [seg("shop v2", 1, 1, 0.01, 0.0101, 100)], normal=True))
    assert same == "Spending is about the same as before: $0.61 an hour now, $0.60 an hour before."


def test_agent_sees_plain_decimals_not_scientific_notation():
    from ai.agent import _round

    out = json.dumps(_round({"x": 5.8e-05, "y": 241.6666, "z": 0.0, "n": 3}))
    assert "e-" not in out and '"0.000058"' in out and '"241.67"' in out

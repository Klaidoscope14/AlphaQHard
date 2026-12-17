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


def test_calculated_summary_reads_the_breakdown():
    c = {"current_requests": 10, "baseline_requests": 5, "change_usd_per_min": 0.002, "change_pct": 100.0,
         "baseline_usd_per_min": 0.002, "current_usd_per_min": 0.004, "change_low_usd_per_min": 0.001,
         "change_high_usd_per_min": 0.003, "within_normal_variation": False,
         "segments": [{"label": "shop v2", "change_usd_per_min": 0.002, "share_of_change_pct": 100.0,
                       "share_low_pct": 100.0, "share_high_pct": 100.0, "baseline_requests_per_min": 0.1,
                       "current_requests_per_min": 0.3, "baseline_usd_per_request": 0.01, "current_usd_per_request": 0.01}]}
    text = calculated_summary(c)
    assert "shop v2: 100.0% of the change" in text and "more requests" in text
    assert unsupported_numbers(text, [json.dumps(c)]) == []


def test_agent_sees_plain_decimals_not_scientific_notation():
    from ai.agent import _round

    out = json.dumps(_round({"x": 5.8e-05, "y": 241.6666, "z": 0.0, "n": 3}))
    assert "e-" not in out and '"0.000058"' in out and '"241.67"' in out

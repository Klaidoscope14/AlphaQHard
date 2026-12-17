"""Cause analysis tests with known answers."""

import pytest

from ai.attribution import compare


def reqs(n: int, cost: float, **labels) -> list[dict]:
    base = {"app": "shop", "version": "v1", "model": "m", "end_user": None}
    return [{**base, **labels, "cost_usd": cost} for _ in range(n)]


def test_finds_the_version_that_caused_the_rise():
    baseline = reqs(60, 0.001, version="v1")
    current = reqs(60, 0.001, version="v1") + reqs(60, 0.003, version="v2")
    c = compare(baseline, current, "version", 60, 60)
    assert c.change_usd_per_min == pytest.approx(0.003)  # 60 * 0.003 / 60 min
    top = c.segments[0]
    assert top.label == "shop v2"
    assert top.share_of_change_pct == pytest.approx(100)
    assert not c.within_normal_variation


def test_splits_more_requests_from_pricier_requests():
    baseline = reqs(30, 0.001)
    current = reqs(30, 0.004)  # same volume, each request 4x the price
    s = compare(baseline, current, "app", 30, 30).segments[0]
    assert s.current_requests_per_min == pytest.approx(s.baseline_requests_per_min)
    assert s.current_usd_per_request == pytest.approx(4 * s.baseline_usd_per_request)


def test_windows_of_different_length_are_compared_per_minute():
    c = compare(reqs(60, 0.001), reqs(10, 0.001), "app", 60, 10)
    assert c.change_usd_per_min == pytest.approx(0.0)


def test_ranges_contain_the_point_estimate():
    baseline = reqs(40, 0.001, end_user="u1") + reqs(40, 0.001, end_user="u2")
    current = reqs(40, 0.001, end_user="u1") + reqs(120, 0.001, end_user="u2")
    for s in compare(baseline, current, "end_user", 60, 60).segments:
        assert s.share_low_pct - 1e-9 <= s.share_of_change_pct <= s.share_high_pct + 1e-9


def test_noise_is_reported_as_normal_variation():
    import numpy as np

    rng = np.random.default_rng(3)
    mk = lambda: [{"app": "a", "version": "v", "model": "m", "end_user": None, "cost_usd": float(c)} for c in rng.lognormal(-7, 0.6, 50)]
    assert compare(mk(), mk(), "app", 60, 60).within_normal_variation


def test_same_data_same_ranges():
    b, c = reqs(20, 0.001), reqs(20, 0.001) + reqs(5, 0.01, model="big")
    assert compare(b, c, "model", 30, 30) == compare(b, c, "model", 30, 30)


def test_rejects_unknown_dimension():
    with pytest.raises(ValueError):
        compare([], [], "colour", 1, 1)


def test_shares_stay_within_100_when_apps_move_in_opposite_directions():
    baseline = reqs(60, 0.002, app="a")
    current = reqs(30, 0.001, app="b")
    segs = compare(baseline, current, "app", 60, 60).segments
    assert all(-100 <= s.share_of_change_pct <= 100 for s in segs)
    assert sum(abs(s.share_of_change_pct) for s in segs) == pytest.approx(100)

"""Spike detector tests on synthetic spend series with known answers."""

import numpy as np

from ai.changepoint import assess

RNG_SEED = 11


def steady(minutes: int, level: float, rng, noise: float = 0.3) -> list[float]:
    """Per-minute spend around `level` with random variation (and some idle minutes)."""
    vals = level * rng.lognormal(0, noise, minutes)
    vals[rng.random(minutes) < 0.1] = 0.0
    return list(vals)


def test_sustained_rise_is_a_spike_with_high_probability():
    rng = np.random.default_rng(RNG_SEED)
    series = steady(80, 0.0002, rng) + steady(10, 0.0012, rng)
    a = assess(series, wait_minutes=5)
    assert a.status == "spike", a
    assert a.change_probability > 0.9
    assert 8 <= a.run_length <= 12  # change found about 10 minutes ago
    assert a.ratio > 3


def test_short_burst_is_not_a_spike_yet():
    rng = np.random.default_rng(RNG_SEED)
    series = steady(85, 0.0002, rng) + steady(2, 0.0015, rng)
    assert assess(series, wait_minutes=5).status == "normal"


def test_noise_alone_never_alerts():
    for seed in range(20):
        rng = np.random.default_rng(seed)
        a = assess(steady(90, 0.0003, rng, noise=0.5), wait_minutes=3)
        assert a.status == "normal", (seed, a)


def test_drop_in_spend_is_not_a_spike():
    rng = np.random.default_rng(RNG_SEED)
    series = steady(80, 0.001, rng) + steady(10, 0.0001, rng)
    assert assess(series, wait_minutes=5).status == "normal"


def test_tiny_apps_do_not_alert():
    rng = np.random.default_rng(RNG_SEED)
    series = steady(80, 0.000001, rng) + steady(10, 0.00001, rng)
    assert assess(series, wait_minutes=5, min_usd_per_min=0.00005).status == "normal"


def test_too_little_history_is_learning():
    assert assess([0.001] * 5).status == "learning"


def test_same_input_same_answer():
    rng = np.random.default_rng(RNG_SEED)
    series = steady(80, 0.0002, rng) + steady(10, 0.0012, rng)
    assert assess(series) == assess(series)


def test_spike_from_idle_app():
    rng = np.random.default_rng(RNG_SEED)
    series = [0.0] * 80 + steady(8, 0.0005, rng, noise=0.2)
    a = assess(series, wait_minutes=5)
    assert a.status == "spike", a


def test_detection_rate_across_many_random_runs():
    caught = sum(
        assess(steady(80, 0.0002, r := np.random.default_rng(s)) + steady(10, 0.0012, r), wait_minutes=5).status == "spike"
        for s in range(30)
    )
    false_alarms = sum(
        assess(steady(85, 0.0002, r := np.random.default_rng(s)) + steady(2, 0.0015, r), wait_minutes=5).status == "spike"
        for s in range(30)
    )
    print(f"sustained rises caught: {caught}/30, short-burst false alarms: {false_alarms}/30")
    assert caught >= 28
    assert false_alarms == 0

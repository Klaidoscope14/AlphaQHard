"""Probabilistic spike detection with Bayesian online change-point detection.

Adams & MacKay (2007): after each minute we keep a probability for every
possible "run length" (minutes since the spending pattern last changed).
A sudden rise in spend makes short run lengths likely, which gives the
probability that the pattern has just changed.

Spend per minute is transformed with log1p (micro-dollars) and scaled by the
baseline's median and spread, then modelled as Gaussian with unknown mean and
variance (Normal-Gamma prior, Student-t predictions).
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

MICRO = 1e6
SMOOTH = 3  # minutes


def _student_t_logpdf(x: float, df: np.ndarray, loc: np.ndarray, scale: np.ndarray) -> np.ndarray:
    z = (x - loc) / scale
    from math import lgamma, log, pi

    lg = np.vectorize(lgamma)
    return lg((df + 1) / 2) - lg(df / 2) - 0.5 * np.log(df * pi) - np.log(scale) - (df + 1) / 2 * np.log1p(z * z / df)


def run_length_posterior(xs: np.ndarray, hazard: float = 1 / 120, kappa0: float = 1.0, alpha0: float = 1.0, beta0: float = 1.0) -> np.ndarray:
    """Returns R where R[t, r] = P(run length = r after seeing xs[:t+1]).

    xs should already be standardised (roughly mean 0, spread 1 when normal).
    """
    n = len(xs)
    R = np.zeros((n + 1, n + 1))
    R[0, 0] = 1.0
    mu = np.array([0.0])
    kappa = np.array([kappa0])
    alpha = np.array([alpha0])
    beta = np.array([beta0])
    for t, x in enumerate(xs):
        scale = np.sqrt(beta * (kappa + 1) / (alpha * kappa))
        pred = np.exp(_student_t_logpdf(x, 2 * alpha, mu, scale))
        prior = R[t, : t + 1]
        growth = prior * pred * (1 - hazard)
        change = np.sum(prior * pred * hazard)
        row = np.concatenate([[change], growth])
        total = row.sum()
        R[t + 1, : t + 2] = row / total if total > 0 else np.eye(1, t + 2, 0)[0]
        # Update each run's posterior with x, and add a fresh run from the prior.
        mu_new = (kappa * mu + x) / (kappa + 1)
        beta_new = beta + kappa * (x - mu) ** 2 / (2 * (kappa + 1))
        mu = np.concatenate([[0.0], mu_new])
        kappa = np.concatenate([[kappa0], kappa + 1])
        alpha = np.concatenate([[alpha0], alpha + 0.5])
        beta = np.concatenate([[beta0], beta_new])
    return R[1:]


@dataclass
class Assessment:
    """What the detector concludes about one app's recent spending."""

    status: str  # "learning" | "normal" | "spike"
    change_probability: float  # P(pattern changed within the lookback)
    run_length: int  # most likely minutes since the last change
    current_usd_per_min: float  # average over the current segment
    expected_low_usd_per_min: float
    expected_high_usd_per_min: float
    ratio: float  # current / expected (baseline median), inf if baseline is 0
    change_minute_index: int | None  # index in the series where the change began
    recent_usd_per_min: float = 0.0  # average over the last `wait_minutes` (what "now" means on screen)


def assess(
    usd_per_min: list[float] | np.ndarray,
    wait_minutes: int = 5,
    min_usd_per_min: float = 0.00005,
    min_history: int = 20,
    lookback: int = 30,
    probability_threshold: float = 0.9,
    min_ratio: float = 1.5,
) -> Assessment:
    """Decides whether the latest minutes are a sustained spike.

    A spike needs all of: the pattern very probably changed within `lookback`
    minutes; the new segment has lasted at least `wait_minutes`; spend in it is
    above the expected range of the segment before; and it is above a minimum
    amount, so tiny apps do not alert.
    """
    y = np.asarray(usd_per_min, dtype=float)
    n = len(y)
    # Trailing 3-minute average: one idle minute inside a spike should not
    # look like a sudden drop to the model.
    smooth = np.convolve(np.clip(y, 0, None), np.ones(SMOOTH) / SMOOTH)[:n] if n else y
    if n >= SMOOTH:
        smooth[: SMOOTH - 1] = np.clip(y[: SMOOTH - 1], 0, None)
    x = np.log1p(smooth * MICRO)
    nothing = Assessment("learning", 0.0, n, float(y[-wait_minutes:].mean()) if n else 0.0, 0.0, 0.0, 1.0, None)
    if n < min_history:
        return nothing

    # Scale by a robust baseline taken from the older part of the series.
    base = x[: max(n - lookback, min_history // 2)]
    med = float(np.median(base))
    mad = float(np.median(np.abs(base - med))) * 1.4826
    spread = max(mad, 0.5)  # floor: stops flat or idle baselines from alerting on noise
    z = (x - med) / spread

    R = run_length_posterior(z)
    last = R[-1]
    run_length = int(np.argmax(last))
    change_probability = float(last[: lookback + 1].sum())
    start = n - run_length if run_length < n else None

    current = y[start:] if start is not None and run_length > 0 else y[-wait_minutes:]
    # Compare like with like: smoothed minutes against the smoothed baseline.
    recent_smooth = smooth[-wait_minutes:]
    current_rate = float(current.mean())
    before = smooth[: start] if start else smooth[:-wait_minutes]
    before_x = np.log1p(before * MICRO) if len(before) else x
    b_med = float(np.median(before_x))
    b_spread = max(float(np.median(np.abs(before_x - b_med))) * 1.4826, 0.5)
    low = float(np.expm1(max(b_med - 2 * b_spread, 0.0)) / MICRO)
    high = float(np.expm1(b_med + 2 * b_spread) / MICRO)
    expected = float(np.expm1(b_med) / MICRO)
    ratio = current_rate / expected if expected > 0 else float("inf")

    # Sustained: most of the last `wait_minutes` are each above the expected
    # range, so one or two expensive minutes cannot make a spike on their own.
    sustained = float(np.median(recent_smooth)) > high and float(np.mean(recent_smooth > high)) >= 0.6

    spike = (
        change_probability >= probability_threshold
        and start is not None
        and run_length >= wait_minutes
        and sustained
        and ratio >= min_ratio
        and current_rate >= min_usd_per_min
    )
    return Assessment(
        "spike" if spike else "normal",
        change_probability,
        run_length,
        current_rate,
        low,
        high,
        ratio,
        start,
        float(y[-wait_minutes:].mean()),
    )

"""Cause analysis: which version, model, user or app explains a change in
spend, with bootstrapped confidence ranges.

Two windows are compared as spend *per minute*, so windows of different
lengths are fair. A segment's share is its change as a part of all movement
(the sum of every segment's absolute change), so shares stay between -100%
and 100% even when one app goes up while another goes down; for a pure rise
it equals the share of the net change. Each share gets a likely range by
resampling the requests in both windows. A total change whose range includes
zero is reported as within normal variation.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import asdict, dataclass

import numpy as np

DIMENSIONS = ("app", "version", "model", "end_user")
BOOTSTRAP = 400
SEED = 7  # fixed, so the same data always gives the same ranges


@dataclass
class Segment:
    label: str
    baseline_usd_per_min: float
    current_usd_per_min: float
    change_usd_per_min: float
    share_of_change_pct: float
    share_low_pct: float
    share_high_pct: float
    # Was it more requests, or more expensive requests?
    baseline_requests_per_min: float
    current_requests_per_min: float
    baseline_usd_per_request: float
    current_usd_per_request: float


@dataclass
class Comparison:
    dimension: str
    baseline_minutes: float
    current_minutes: float
    baseline_usd_per_min: float
    current_usd_per_min: float
    change_usd_per_min: float
    change_pct: float | None
    change_low_usd_per_min: float
    change_high_usd_per_min: float
    within_normal_variation: bool
    segments: list[Segment]
    baseline_requests: int
    current_requests: int

    def to_dict(self) -> dict:
        return asdict(self)


def _label(r: dict, dim: str) -> str:
    if dim == "version":
        return f"{r.get('app', '')} {r.get('version', '')}".strip()
    return r.get(dim) or "(none)"


def _per_label(reqs: list[dict], dim: str, idx: np.ndarray | None = None) -> dict[str, float]:
    out: dict[str, float] = defaultdict(float)
    rows = reqs if idx is None else [reqs[i] for i in idx]
    for r in rows:
        out[_label(r, dim)] += r["cost_usd"]
    return out


def compare(baseline: list[dict], current: list[dict], dimension: str, baseline_minutes: float, current_minutes: float) -> Comparison:
    """Compares spend per minute between two windows, split by `dimension`."""
    if dimension not in DIMENSIONS:
        raise ValueError(f"dimension must be one of {DIMENSIONS}")
    bm, cm = max(baseline_minutes, 1e-9), max(current_minutes, 1e-9)
    b_tot = sum(r["cost_usd"] for r in baseline) / bm
    c_tot = sum(r["cost_usd"] for r in current) / cm
    change = c_tot - b_tot

    b_by, c_by = _per_label(baseline, dimension), _per_label(current, dimension)
    labels = sorted(set(b_by) | set(c_by))
    b_n, c_n = defaultdict(int), defaultdict(int)
    for r in baseline:
        b_n[_label(r, dimension)] += 1
    for r in current:
        c_n[_label(r, dimension)] += 1

    # Bootstrap: resample requests in each window, recompute totals and shares.
    rng = np.random.default_rng(SEED)
    shares = {lab: [] for lab in labels}
    totals = []
    for _ in range(BOOTSTRAP):
        bi = rng.integers(0, len(baseline), len(baseline)) if baseline else np.array([], dtype=int)
        ci = rng.integers(0, len(current), len(current)) if current else np.array([], dtype=int)
        bb, cc = _per_label(baseline, dimension, bi), _per_label(current, dimension, ci)
        d_total = sum(cc.values()) / cm - sum(bb.values()) / bm
        totals.append(d_total)
        ds = {lab: cc.get(lab, 0.0) / cm - bb.get(lab, 0.0) / bm for lab in labels}
        gross = sum(abs(v) for v in ds.values())
        for lab in labels:
            shares[lab].append(100 * ds[lab] / gross if gross > 1e-15 else 0.0)
    lo, hi = (float(v) for v in np.percentile(totals, [5, 95])) if totals else (0.0, 0.0)

    changes = {lab: c_by.get(lab, 0.0) / cm - b_by.get(lab, 0.0) / bm for lab in labels}
    gross = sum(abs(v) for v in changes.values())
    segments = []
    for lab in labels:
        d = changes[lab]
        s_lo, s_hi = (float(v) for v in np.percentile(shares[lab], [5, 95]))
        segments.append(
            Segment(
                label=lab,
                baseline_usd_per_min=b_by.get(lab, 0.0) / bm,
                current_usd_per_min=c_by.get(lab, 0.0) / cm,
                change_usd_per_min=d,
                share_of_change_pct=100 * d / gross if gross > 1e-15 else 0.0,
                share_low_pct=s_lo,
                share_high_pct=s_hi,
                baseline_requests_per_min=b_n[lab] / bm,
                current_requests_per_min=c_n[lab] / cm,
                baseline_usd_per_request=b_by.get(lab, 0.0) / b_n[lab] if b_n[lab] else 0.0,
                current_usd_per_request=c_by.get(lab, 0.0) / c_n[lab] if c_n[lab] else 0.0,
            )
        )
    # Biggest contributors to the change first (by size of their change).
    segments.sort(key=lambda s: abs(s.change_usd_per_min), reverse=True)
    return Comparison(
        dimension=dimension,
        baseline_minutes=baseline_minutes,
        current_minutes=current_minutes,
        baseline_usd_per_min=b_tot,
        current_usd_per_min=c_tot,
        change_usd_per_min=change,
        change_pct=100 * change / b_tot if b_tot > 0 else None,
        change_low_usd_per_min=lo,
        change_high_usd_per_min=hi,
        within_normal_variation=lo <= 0 <= hi,
        segments=segments,
        baseline_requests=len(baseline),
        current_requests=len(current),
    )

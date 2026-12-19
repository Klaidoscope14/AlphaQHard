"""Plain words for a change in spending, for people who read it for the first
time: amounts per hour, "times as much" instead of ratios, and one reason."""

from __future__ import annotations

CLEAR = 1.2  # smaller differences are not worth a word


def money(v: float, cents_from: float = 0.1) -> str:
    """$12.34, and two significant digits for amounts below `cents_from`."""
    a = abs(v)
    if a == 0:
        return "$0.00"
    if a >= 1000:
        return f"${v:,.0f}"
    if a >= cents_from:
        return f"${v:.2f}"
    digits = 1
    while a * 10**digits < 1:
        digits += 1
    return f"${v:.{digits + 1}f}"


def per_hour(usd_per_min: float) -> str:
    return money(usd_per_min * 60, 0.01)


def _count(v: float) -> str:
    text = f"{v:,.0f}" if v >= 10 else f"{v:.1f}"
    return text.removesuffix(".0")


def more(now: float, was: float) -> str:
    """"3.1 times as much", "38% more", "25% less"."""
    r = now / was
    return f"{r:.1f} times as much" if r >= 2 else f"{100 * abs(r - 1):.0f}% {'more' if r > 1 else 'less'}"


def cause(s: dict) -> str:
    """What one app or version did, as the end of a sentence that starts with its name."""
    was_n, now_n = s["baseline_requests_per_min"] * 60, s["current_requests_per_min"] * 60
    was_usd, now_usd = s["baseline_usd_per_request"], s["current_usd_per_request"]
    if was_n == 0 and now_n == 0:
        return "made no calls"
    if was_n == 0:
        return f"made no calls before, and now makes {_count(now_n)} an hour at {money(now_usd)} each"
    if now_n == 0:
        return f"stopped making calls (before: {_count(was_n)} an hour)"
    parts = []
    if now_n >= was_n * CLEAR or now_n * CLEAR <= was_n:
        parts.append(f"makes {'more' if now_n > was_n else 'fewer'} calls ({_count(now_n)} an hour, before {_count(was_n)})")
    if was_usd > 0 and (now_usd >= was_usd * CLEAR or now_usd * CLEAR <= was_usd):
        parts.append(f"pays {more(now_usd, was_usd)} for each call ({money(now_usd)}, before {money(was_usd)})")
    return " and ".join(parts) or "changed only a little"


def headline(c: dict) -> str:
    was, now = c["baseline_usd_per_min"], c["current_usd_per_min"]
    if c["current_requests"] == 0 and c["baseline_requests"] == 0:
        return "There were no AI calls in either period."
    figures = f"{per_hour(now)} an hour now, {per_hour(was)} an hour before"
    if was == 0:
        return f"Spending started: {per_hour(now)} an hour, and nothing before."
    if now == 0:
        return f"Spending stopped. It was {per_hour(was)} an hour before."
    if c["within_normal_variation"]:
        return f"Spending is about the same as before: {figures}."
    if now >= 2 * was:
        return f"Spending is {now / was:.1f} times what it was: {figures}."
    return f"Spending went {'up' if now > was else 'down'} {100 * abs(now / was - 1):.0f}%: {figures}."


def main_causes(c: dict, most: int = 2) -> list[dict]:
    """The parts that moved spending the way the total went, biggest first."""
    if c["within_normal_variation"]:
        return []
    up = c["change_usd_per_min"] > 0
    same_way = [s for s in c["segments"] if (s["change_usd_per_min"] > 0) == up and abs(s["share_of_change_pct"]) >= 10]
    return same_way[:most]


def reason(c: dict) -> str:
    """One or two sentences on what caused it, or nothing."""
    causes = main_causes(c)
    if not causes:
        return ""
    first, *rest = causes
    text = f"Main reason: {first['label']} {cause(first)}."
    return text + "".join(f" Also, {s['label']} {cause(s)}." for s in rest)

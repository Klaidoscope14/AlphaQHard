#!/usr/bin/env python3
"""Compares what we say AI calls cost with what Hive charged.

Hive has no documented billing API, so a person copies its figures into a CSV
with the columns day,model,usd (leave model empty for a figure covering all
models), or gives one total. Exits 1 if any line differs by more than 1%.

    python3 scripts/check-bill.py --from 2026-12-18 --to 2026-12-18 --csv hive.csv
    python3 scripts/check-bill.py --from 2026-12-18 --to 2026-12-18 --total 0.35
    python3 scripts/check-bill.py --self-test    # no network
"""

import argparse
import csv
import datetime as dt
import json
import os
import sys
import urllib.parse
import urllib.request

TOLERANCE = 0.01
HOUR = 3_600_000


def calls(base: str, tenant: str, start_ms: int, end_ms: int) -> list[dict]:
    """Every call we recorded, an hour at a time. Stops rather than miss some."""
    out = []
    for t in range(start_ms, end_ms, HOUR):
        q = urllib.parse.urlencode({"tenant": tenant, "from_ms": t, "to_ms": min(t + HOUR, end_ms) - 1, "limit": 20000})
        req = urllib.request.Request(f"{base}/v1/requests?{q}", headers={"x-api-key": os.environ.get("AQ_API_KEY", "dev-key")})
        with urllib.request.urlopen(req, timeout=60) as r:
            page = json.load(r)
        if page["truncated"]:
            sys.exit("more than 20,000 calls in one hour; this script would miss some")
        out += page["requests"]
    return out


def compare(ours: list[dict], theirs: list[dict], zone: dt.timezone) -> tuple[list[str], bool]:
    day = lambda ms: dt.datetime.fromtimestamp(ms / 1000, zone).date().isoformat()  # noqa: E731
    lines, bad = [], False
    for row in theirs:
        mine = [c for c in ours if (not row["day"] or day(c["ts_ms"]) == row["day"]) and (not row["model"] or c["model"] == row["model"])]
        us, them = sum(c["cost_usd"] for c in mine), float(row["usd"])
        gap = abs(us - them) / them if them else float(us > 0)
        unknown = sum(1 for c in mine if not c["priced"])
        bad |= gap > TOLERANCE
        lines.append(
            f"{row['day'] or 'all days'}  {row['model'] or 'all models'}: ours ${us:.6f}, Hive ${them:.6f}, "
            f"{gap:.2%} apart {'TOO FAR' if gap > TOLERANCE else 'ok'}; {len(mine)} calls, {unknown} without a known cost"
        )
    return lines, bad


def self_test() -> None:
    utc = dt.timezone.utc
    noon = int(dt.datetime(2026, 12, 18, 12, tzinfo=utc).timestamp() * 1000)
    ours = [{"ts_ms": noon, "model": "m", "cost_usd": 0.5, "priced": True}] * 2
    row = lambda usd: [{"day": "2026-12-18", "model": "m", "usd": usd}]  # noqa: E731
    assert not compare(ours, row("1.005"), utc)[1], "half a percent is fine"
    assert compare(ours, row("1.02"), utc)[1], "two percent is reported"
    assert compare([], row("0.10"), utc)[1], "a charge we never saw is reported"
    assert compare(ours, row("0"), utc)[1], "a cost Hive never charged is reported"
    print("self-test: ok")


if __name__ == "__main__":
    if "--self-test" in sys.argv:
        sys.exit(self_test())
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--from", dest="first", type=dt.date.fromisoformat, required=True, help="first day")
    ap.add_argument("--to", dest="last", type=dt.date.fromisoformat, required=True, help="last day, included")
    source = ap.add_mutually_exclusive_group(required=True)
    source.add_argument("--csv", help="file with the columns day,model,usd")
    source.add_argument("--total", help="one figure for the whole period, in USD")
    ap.add_argument("--tenant", default="dev")
    ap.add_argument("--cost-url", default="http://127.0.0.1:8082")
    ap.add_argument("--utc-offset-min", type=int, default=0, help="the time zone of Hive's days, e.g. 330 for India")
    args = ap.parse_args()

    zone = dt.timezone(dt.timedelta(minutes=args.utc_offset_min))
    start = dt.datetime.combine(args.first, dt.time(), zone)
    end = dt.datetime.combine(args.last + dt.timedelta(days=1), dt.time(), zone)
    if args.csv:
        with open(args.csv, newline="") as f:
            theirs = list(csv.DictReader(f))
    else:
        theirs = [{"day": "", "model": "", "usd": args.total}]
    ours = calls(args.cost_url, args.tenant, int(start.timestamp() * 1000), int(end.timestamp() * 1000))
    report, bad = compare(ours, theirs, zone)
    print("\n".join(report))
    sys.exit(bad)

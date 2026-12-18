#!/usr/bin/env python3
"""Compares config/prices.json with Hive's public price page.

Never edits the file: a person checks a difference before customers see new
numbers. Exits 1 if a price differs, a model is gone, or the page cannot be read.

    python3 scripts/check-prices.py              # reads the live page
    python3 scripts/check-prices.py --self-test  # no network
"""

import html
import json
import pathlib
import re
import sys
import urllib.request

PAGE = "https://deploy.com/pricing"
PRICES = pathlib.Path(__file__).resolve().parents[1] / "config" / "prices.json"
LABELS = {"input": "Input Tokens", "output": "Output Tokens", "cached_input": "Cache Read Tokens"}


def published(page: str, model: str) -> dict[str, float]:
    """A model's prices per million tokens on the page. Empty if it is not there."""
    text = re.sub(r"<(script|style)\b.*?</\1>", " ", page, flags=re.S)
    text = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", text)))
    amount = r"\$([\d.]+) ?/ ?1M "
    found = re.search(
        re.escape(model.split("/")[-1]) + " " + " ".join(f"{amount}{label}" for label in LABELS.values()), text, re.I
    )
    return dict(zip(LABELS, map(float, found.groups()))) if found else {}


def problems(page: str, ours: dict[str, dict]) -> list[str]:
    out = []
    for model, price in ours.items():
        theirs = published(page, model)
        if not theirs:
            out.append(f"{model}: not found on the price page")
        for kind, value in theirs.items():
            if price.get(kind) != value:
                out.append(f"{model}: {kind} is ${price.get(kind)} in prices.json, ${value} on the page")
    return out


def self_test() -> None:
    page = "<p>M-1</p><p>About M-1.</p><h3>M-1</h3><b>$0.10</b> / <i>1M Input Tokens</i><b>$0.35</b>/ 1M Output Tokens <b>$0.003</b> / 1M Cache Read Tokens"
    good = {"input": 0.10, "output": 0.35, "cached_input": 0.003}
    assert problems(page, {"lab/m-1": good}) == []
    assert "output" in problems(page, {"lab/m-1": {**good, "output": 1.20}})[0], "a changed price is reported"
    assert "not found" in problems(page, {"lab/m-2": good})[0], "a missing model is reported"
    assert "not found" in problems("<html>redesigned</html>", {"lab/m-1": good})[0], "an unreadable page is reported"
    print("self-test: ok")


if __name__ == "__main__":
    if "--self-test" in sys.argv:
        sys.exit(self_test())
    request = urllib.request.Request(PAGE, headers={"User-Agent": "price-check"})
    with urllib.request.urlopen(request, timeout=40) as r:
        wrong = problems(r.read().decode("utf-8", "replace"), json.loads(PRICES.read_text())["hive"])
    print("\n".join(wrong) or f"prices.json matches {PAGE}")
    sys.exit(bool(wrong))

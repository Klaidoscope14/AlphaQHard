"""Stock sources for market-quant (contracts.md sections 5 to 7).

fetch() fills evidence/data/raw/market-quant/ and downloads only what is missing:
  1. one batched yfinance download (adjusted close) saved as CSV;
  2. SEC submissions JSON for AMZN and the peers (8-K Item 2.02 = earnings);
  3. Google News RSS search feeds, one per large AMZN move day that earnings,
     an 8-K or a market-wide move does not already explain.
All sec.gov traffic goes through pipeline.common.cached_get (SEC rules live there).
"""
from __future__ import annotations

import datetime as dt
import json
import pathlib
import sys
from urllib.parse import quote_plus

import pandas as pd

from pipeline.common import (AMZN_CIK, DATA_RAW, STOCK_END, STOCK_END_EXCLUSIVE, STOCK_START,
                             TICKERS, cache_lookup, cached_get)

AGENT = "market-quant"
RAW = DATA_RAW / AGENT
PRICES_CSV = RAW / f"yfinance_adjclose_{STOCK_START}_{STOCK_END}.csv"

CIKS = {"AMZN": AMZN_CIK, "MSFT": "0000789019", "GOOGL": "0001652044",
        "META": "0001326801", "WMT": "0000104169", "SHOP": "0001594805"}

# Large-move rule: |daily return| >= K_SIGMA x the ticker's daily-return std dev over the window.
K_SIGMA = 2.5
# A move is market-wide when at least MARKET_WIDE_SHARE of peers moved the same way by at least
# half of their own threshold on that day.
MARKET_WIDE_SHARE = 0.6
MAX_RSS = 15


def submissions_url(cik: str) -> str:
    return f"https://data.sec.gov/submissions/CIK{cik}.json"


def rss_url(day: str) -> str:
    d = dt.date.fromisoformat(day)
    after = (d - dt.timedelta(days=1)).isoformat()
    before = (d + dt.timedelta(days=1)).isoformat()
    q = f"Amazon stock AMZN after:{after} before:{before}"
    return f"https://news.google.com/rss/search?q={quote_plus(q)}&hl=en-US&gl=US&ceid=US:en"


# ------------------------------------------------------------------ shared helpers (also used by run())
def load_prices() -> pd.DataFrame:
    """Wide frame: index date, one adjusted-close column per ticker."""
    long = pd.read_csv(PRICES_CSV, parse_dates=["date"])
    wide = long.pivot(index="date", columns="ticker", values="adj_close").sort_index()
    wide = wide.loc[STOCK_START:STOCK_END]
    return wide[TICKERS]


def daily_returns(wide: pd.DataFrame) -> pd.DataFrame:
    return wide.pct_change().iloc[1:]


def thresholds(rets: pd.DataFrame) -> pd.Series:
    return K_SIGMA * rets.std(ddof=1)


def large_moves(rets: pd.DataFrame) -> pd.DataFrame:
    """Rows: date, ticker, daily_return, peer_avg_return, threshold, market_wide."""
    thr = thresholds(rets)
    rows = []
    for t in TICKERS:
        peers = [p for p in TICKERS if p != t]
        hits = rets.index[rets[t].abs() >= thr[t]]
        for d in hits:
            r = rets.at[d, t]
            same = sum(1 for p in peers
                       if (rets.at[d, p] * r > 0) and abs(rets.at[d, p]) >= 0.5 * thr[p])
            rows.append({"date": d.date().isoformat(), "ticker": t, "daily_return": r,
                         "peer_avg_return": rets.loc[d, peers].mean(), "threshold": thr[t],
                         "market_wide": same >= MARKET_WIDE_SHARE * len(peers)})
    return pd.DataFrame(rows)


def load_submissions(ticker: str) -> dict | None:
    p = cache_lookup(AGENT, submissions_url(CIKS[ticker]))
    return json.loads(p.read_text(encoding="utf-8")) if p else None


def eight_ks(sub: dict) -> list[dict]:
    """8-K filings in the window (plus a few days' slack) from the submissions 'recent' block."""
    rec = sub["filings"]["recent"]
    cik = str(int(sub["cik"]))
    out = []
    for i, form in enumerate(rec["form"]):
        if form not in ("8-K", "8-K/A"):
            continue
        fdate = rec["filingDate"][i]
        if not ("2025-11-01" <= fdate <= STOCK_END_EXCLUSIVE):
            continue
        acc = rec["accessionNumber"][i]
        out.append({
            "accession": acc, "filing_date": fdate, "items": rec["items"][i],
            "acceptance": rec["acceptanceDateTime"][i], "form": form,
            "url": (f"https://www.sec.gov/Archives/edgar/data/{cik}/{acc.replace('-', '')}/"
                    f"{rec['primaryDocument'][i]}"),
            "index_url": (f"https://www.sec.gov/Archives/edgar/data/{cik}/{acc.replace('-', '')}/"
                          f"{acc}-index.htm"),
        })
    return out


def _us_dst(d: dt.date) -> bool:
    """US daylight time: second Sunday of March to first Sunday of November."""
    mar = dt.date(d.year, 3, 8)
    start = mar + dt.timedelta(days=(6 - mar.weekday()) % 7)
    nov = dt.date(d.year, 11, 1)
    end = nov + dt.timedelta(days=(6 - nov.weekday()) % 7)
    return start <= d < end


def to_et(acceptance_utc: str) -> dt.datetime:
    """SEC acceptanceDateTime ('...Z') is UTC; convert to US Eastern (naive)."""
    u = dt.datetime.fromisoformat(acceptance_utc.replace("Z", "")[:19])
    et = u - dt.timedelta(hours=5)
    if _us_dst(et.date()):
        et = u - dt.timedelta(hours=4)
    return et


# ------------------------------------------------------------------ fetch
def _fetch_prices() -> pathlib.Path:
    if PRICES_CSV.is_file():
        return PRICES_CSV
    import yfinance as yf

    RAW.mkdir(parents=True, exist_ok=True)
    df = yf.download(TICKERS, start=STOCK_START, end=STOCK_END_EXCLUSIVE, auto_adjust=False,
                     progress=False, group_by="column", threads=False)
    if df is None or df.empty or "Adj Close" not in df:
        raise RuntimeError("yfinance returned no data")
    adj = df["Adj Close"]
    long = (adj.reset_index().melt(id_vars="Date", var_name="ticker", value_name="adj_close")
            .rename(columns={"Date": "date"}).dropna())
    long["date"] = pd.to_datetime(long["date"]).dt.strftime("%Y-%m-%d")
    missing = set(TICKERS) - set(long["ticker"])
    if missing:
        raise RuntimeError(f"yfinance returned no data for {sorted(missing)}")
    for t in TICKERS:  # a partial download must not be cached for good
        days = set(long.loc[long["ticker"] == t, "date"])
        if STOCK_START not in days or STOCK_END not in days:
            raise RuntimeError(f"yfinance data for {t} does not cover {STOCK_START} to {STOCK_END}")
    long.sort_values(["ticker", "date"]).to_csv(PRICES_CSV, index=False)
    return PRICES_CSV


MAX_GAP_DAYS = 4  # a release more than this many calendar days before the next session is not linked


def reaction_day(acceptance_utc: str, trade_days: list[str]) -> str | None:
    """Session that first reacts to a release accepted at acceptance_utc (SEC value is UTC).

    trade_days must be the full price calendar, window start included. Same session if
    released before 16:00 ET on a trading day (pre-market or intraday), else the next session.
    """
    t = to_et(acceptance_utc)
    d = t.date().isoformat()
    after_close = t.hour >= 16
    for day in trade_days:
        if day > d or (day == d and not after_close):
            if (dt.date.fromisoformat(day) - t.date()).days > MAX_GAP_DAYS:
                return None
            return day
    return None


def calendar() -> list[str]:
    """Trading days in the window, window start included."""
    return [d.date().isoformat() for d in load_prices().index]


def linked_filings(rets: pd.DataFrame) -> dict[str, list[dict]]:
    """AMZN 8-Ks keyed by the trading day they first affect, plus the next session."""
    sub = load_submissions("AMZN")
    days = calendar()
    out: dict[str, list[dict]] = {}
    for f in eight_ks(sub) if sub else []:
        r = reaction_day(f["acceptance"], days)
        if r is None or r <= STOCK_START:  # no return exists for the window's first session
            continue
        i = days.index(r)
        for day in days[i:i + 2]:  # within one trading day
            out.setdefault(day, []).append({**f, "reaction_date": r})
    return out


def amzn_large_days() -> list[str]:
    lm = large_moves(daily_returns(load_prices()))
    return list(lm.loc[lm["ticker"] == "AMZN", "date"])


def fetch() -> list[pathlib.Path]:
    paths = [_fetch_prices()]
    failed = []
    for t, cik in CIKS.items():
        try:
            paths.append(cached_get(submissions_url(cik), AGENT, suffix=".json"))
        except Exception as exc:  # noqa: BLE001 - peers optional; AMZN required
            if t == "AMZN":
                raise
            failed.append(f"{t}: {exc}")
    rets = daily_returns(load_prices())
    linked = linked_filings(rets)
    required_failed = []
    for day in amzn_large_days():
        for f in linked.get(day, []):
            try:
                paths.append(cached_get(f["url"], AGENT, suffix=".htm"))
            except Exception as exc:  # noqa: BLE001
                required_failed.append(f"8-K {f['accession']}: {exc}")
    for day in amzn_large_days()[:MAX_RSS]:
        try:
            paths.append(cached_get(rss_url(day), AGENT, suffix=".xml"))
        except Exception as exc:  # noqa: BLE001 - news is best effort
            failed.append(f"rss {day}: {exc}")
    for f in failed + required_failed:
        print(f"[stock] source failed: {f}", file=sys.stderr)
    if required_failed:  # an AMZN large-move 8-K is needed for attribution
        raise RuntimeError(f"{len(required_failed)} AMZN 8-K fetch(es) failed")
    return paths

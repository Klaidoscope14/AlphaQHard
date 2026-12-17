"""Stock analysis for market-quant: reads only evidence/data/raw/market-quant/, writes evidence/workspace/stock/.

Outputs: prices.csv, metrics.csv, earnings_moves.csv, large_moves.csv, amzn_vs_peers.html.
Large-move rule and attribution order are defined in pipeline.sources.stock and below.
"""
from __future__ import annotations

import csv
import math
import pathlib
import re

import feedparser
import pandas as pd
import plotly.graph_objects as go

from pipeline.common import STOCK_END, STOCK_START, TICKERS, WORKSPACE, cache_lookup
from pipeline.sources import stock as src

OUT = WORKSPACE / "stock"
TRADING_DAYS = 252

# dataviz reference palette, categorical slots 1-6 in fixed order (AMZN = slot 1).
COLORS = dict(zip(TICKERS, ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17"]))
TEXT, TEXT2, GRID = "#191919", "#666666", "#e6e6e6"


def _yahoo(t: str) -> str:
    return f"https://finance.yahoo.com/quote/{t}/history/"


def _write(df: pd.DataFrame, name: str) -> pathlib.Path:
    p = OUT / name
    df.to_csv(p, index=False, quoting=csv.QUOTE_MINIMAL, lineterminator="\n")
    return p


def metrics(wide: pd.DataFrame, rets: pd.DataFrame) -> pd.DataFrame:
    rows = []
    for t in TICKERS:
        s = wide[t].dropna()
        dd = s / s.cummax() - 1
        trough = dd.idxmin()
        peak = s.loc[:trough].idxmax()
        rows.append({
            "ticker": t, "start_date": s.index[0].date().isoformat(),
            "end_date": s.index[-1].date().isoformat(),
            "total_return": round(s.iloc[-1] / s.iloc[0] - 1, 4),
            "max_drawdown": round(dd.min(), 4),
            "drawdown_peak_date": peak.date().isoformat(),
            "drawdown_trough_date": trough.date().isoformat(),
            "ann_volatility": round(rets[t].std(ddof=1) * math.sqrt(TRADING_DAYS), 4),
        })
    return pd.DataFrame(rows)


EARN_COLS = ["ticker", "announcement_date", "release_time_et", "reaction_date", "reaction_return",
             "source", "source_url"]
LM_COLS = ["date", "ticker", "daily_return", "peer_avg_return", "threshold", "event", "event_type",
           "event_url", "confidence"]


def earnings(rets: pd.DataFrame) -> pd.DataFrame:
    days = src.calendar()
    rows = []
    for t in TICKERS:
        sub = src.load_submissions(t)
        if not sub:
            continue
        for f in src.eight_ks(sub):
            if "2.02" not in f["items"].split(","):
                continue
            et = src.to_et(f["acceptance"])
            r = src.reaction_day(f["acceptance"], days)
            if r is None or r <= STOCK_START or et.date().isoformat() < STOCK_START:
                continue
            rows.append({
                "ticker": t, "announcement_date": et.date().isoformat(),
                "release_time_et": et.strftime("%H:%M"), "reaction_date": r,
                "reaction_return": round(rets.at[pd.Timestamp(r), t], 4),
                "source": f"SEC 8-K Item 2.02 ({f['accession']}), acceptanceDateTime {f['acceptance']}",
                "source_url": f["url"],
            })
    if not rows:
        return pd.DataFrame(columns=EARN_COLS)
    return pd.DataFrame(rows, columns=EARN_COLS).sort_values(["ticker", "reaction_date"])


def _headline(day: str) -> tuple[str, str] | None:
    """Top same-window Google News RSS headline (cached) for an AMZN move day."""
    p = cache_lookup(src.AGENT, src.rss_url(day))
    if not p:
        return None
    for e in feedparser.parse(str(p)).entries:
        pub = e.get("published_parsed")
        if pub and f"{pub.tm_year:04d}-{pub.tm_mon:02d}-{pub.tm_mday:02d}" == day \
                and "amazon" in e.title.lower():
            return e.title, e.link
    return None


def _filing_note(url: str) -> str:
    """Short description of a cached 8-K's Item 7.01/8.01 content, if recognisable."""
    p = cache_lookup(src.AGENT, url)
    if not p:
        return ""
    text = re.sub(r"\s+", " ", re.sub(r"<[^>]+>|&#?\w+;", " ", p.read_text(encoding="utf-8", errors="replace")))
    if "Letter to Shareholders" in text:
        return " (Letter to Shareholders furnished as Exhibit 99.1)"
    return ""


def attribute(lm: pd.DataFrame, earn: pd.DataFrame, rets: pd.DataFrame) -> pd.DataFrame:
    """Order: earnings, other AMZN 8-K within one trading day, market_wide, news, unexplained."""
    linked = src.linked_filings(rets)
    rows = []
    for _, m in lm.iterrows():
        t, day = m["ticker"], m["date"]
        e = earn[(earn["ticker"] == t) & (earn["reaction_date"] == day)]
        other = [f for f in linked.get(day, []) if "2.02" not in f["items"]] if t == "AMZN" else []
        head = _headline(day) if t == "AMZN" else None
        if len(e):
            r = e.iloc[0]
            ev = (f"{t} quarterly results 8-K (Item 2.02) released {r['announcement_date']} "
                  f"{r['release_time_et']} ET")
            row = (ev, "earnings", r["source_url"], "high")
        elif other:
            f = other[0]
            ev = (f"AMZN 8-K items {f['items']} accepted {src.to_et(f['acceptance']):%Y-%m-%d %H:%M} ET")
            if "7.01" in f["items"]:
                ev += ", Regulation FD disclosure" + _filing_note(f["url"])
            row = (ev, "filing", f["url"], "medium")
        elif m["market_wide"]:
            ev = (f"Market-wide move: most peers moved the same way (peer average "
                  f"{m['peer_avg_return']:+.2%})")
            row = (ev, "market_wide", _yahoo(t), "medium")
        elif head:
            ev = f"News: {head[0]} (news.google.com redirect, publisher URL not resolved)"
            row = (ev, "news", head[1], "low")
        else:
            row = ("No earnings, filing, shared move or cached headline found", "unexplained", "unknown",
                   "low")
        if head and row[1] in ("filing", "market_wide"):
            row = (row[0] + f"; same-day headline: {head[0]}",) + row[1:]
        rows.append({"date": day, "ticker": t, "daily_return": round(m["daily_return"], 4),
                     "peer_avg_return": round(m["peer_avg_return"], 4),
                     "threshold": round(m["threshold"], 4), "event": row[0],
                     "event_type": row[1], "event_url": row[2], "confidence": row[3]})
    if not rows:
        return pd.DataFrame(columns=LM_COLS)
    out = pd.DataFrame(rows, columns=LM_COLS).fillna("unknown")
    out["_a"] = out["ticker"] != "AMZN"
    return out.sort_values(["_a", "ticker", "date"]).drop(columns="_a")


def chart(wide: pd.DataFrame, lm: pd.DataFrame) -> pathlib.Path:
    reb = wide / wide.iloc[0] * 100
    fig = go.Figure()
    for t in TICKERS[1:] + ["AMZN"]:  # AMZN drawn last so it sits on top
        amzn = t == "AMZN"
        fig.add_trace(go.Scatter(
            x=reb.index, y=reb[t].round(2), name=t, mode="lines",
            line={"color": COLORS[t], "width": 3 if amzn else 2},
            opacity=1.0 if amzn else 0.55,
            hovertemplate=f"{t}: %{{y:.1f}}<extra></extra>"))
    for _, m in lm[lm["ticker"] == "AMZN"].iterrows():
        d = pd.Timestamp(m["date"])
        fig.add_annotation(x=d, y=reb.at[d, "AMZN"], text=f"{m['daily_return']:+.1%}<br>{m['event_type']}",
                           showarrow=True, arrowhead=0, arrowwidth=1, arrowcolor=TEXT2,
                           ax=0, ay=-40 if m["daily_return"] > 0 else 40,
                           font={"size": 11, "color": TEXT}, bgcolor="rgba(255,255,255,0.85)")
    fig.add_hline(y=100, line={"color": TEXT2, "width": 1, "dash": "dot"})
    fig.update_layout(
        title={"text": f"AMZN vs peers, adjusted close rebased to 100 on {STOCK_START} "
                       f"(to {STOCK_END}); labels mark large AMZN daily moves",
               "font": {"size": 15, "color": TEXT}},
        template="plotly_white", hovermode="x unified", font={"color": TEXT},
        plot_bgcolor="#ffffff", paper_bgcolor="#ffffff",
        xaxis={"showgrid": False, "linecolor": GRID},
        yaxis={"title": "Rebased price (start = 100)", "gridcolor": GRID, "zeroline": False},
        legend={"orientation": "h", "y": -0.12, "traceorder": "reversed"},
        margin={"t": 70, "r": 30, "b": 60, "l": 60}, height=560)
    p = OUT / "amzn_vs_peers.html"
    fig.write_html(p, include_plotlyjs=True, full_html=True)
    return p


def run() -> list[pathlib.Path]:
    OUT.mkdir(parents=True, exist_ok=True)
    wide = src.load_prices()
    rets = src.daily_returns(wide)
    prices = (wide.round(4).reset_index().melt(id_vars="date", var_name="ticker", value_name="adj_close")
              .dropna())
    prices["date"] = prices["date"].dt.strftime("%Y-%m-%d")
    earn = earnings(rets)
    lm = attribute(src.large_moves(rets), earn, rets)
    paths = [
        _write(prices[["date", "ticker", "adj_close"]], "prices.csv"),
        _write(metrics(wide, rets), "metrics.csv"),
        _write(earn, "earnings_moves.csv"),
        _write(lm, "large_moves.csv"),
        chart(wide, lm),
    ]
    return paths

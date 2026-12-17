import sys
sys.stdout.reconfigure(encoding="utf-8")
import pathlib, json, datetime
import pandas as pd
import yfinance as yf
ROOT = pathlib.Path(__file__).resolve().parents[2]
RAW = ROOT / "evidence/data/raw/fact-checker"
RAW.mkdir(parents=True, exist_ok=True)
T = ["AMZN", "MSFT", "GOOGL", "META", "WMT", "SHOP"]
csv = RAW / "yf_adjclose_2025-12-10_2026-12-10.csv"
if not csv.is_file():
    df = yf.download(T, start="2025-12-10", end="2026-12-11", auto_adjust=False, progress=False)
    adj = df["Adj Close"][T]
    adj.to_csv(csv)
adj = pd.read_csv(csv, index_col=0, parse_dates=True)
print("rows", len(adj), adj.index[0].date(), adj.index[-1].date())
ret = adj.pct_change()
for t in T:
    s = adj[t].dropna()
    tr = s.iloc[-1] / s.iloc[0] - 1
    vol = ret[t].std() * (252 ** 0.5)
    dd = s / s.cummax() - 1
    trough = dd.idxmin(); peak = s.loc[:trough].idxmax()
    print(f"{t} total {tr*100:.2f}% vol {vol*100:.2f}% mdd {dd.min()*100:.2f}% peak {peak.date()} trough {trough.date()} thr2.5sd {2.5*ret[t].std()*100:.2f}%")
peers = [t for t in T if t != "AMZN"]
for d in ["2026-02-06", "2026-04-30", "2026-07-31", "2026-10-30", "2026-04-09", "2026-11-04"]:
    r = ret.loc[d]
    print(d, f"AMZN {r['AMZN']*100:.2f}% peer_avg {r[peers].mean()*100:.2f}%")
big = ret["AMZN"][ret["AMZN"].abs() >= 2.5 * ret["AMZN"].std()]
print("AMZN large moves:", [(d.date().isoformat(), round(v*100, 2)) for d, v in big.items()])

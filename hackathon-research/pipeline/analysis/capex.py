"""Amazon capex, P&E additions by segment, and technology & infrastructure expense.

Reads only the cache written by pipeline.sources.edgar.fetch() and writes:
  evidence/workspace/capex/capex_quarterly.csv
  evidence/workspace/capex/capex_by_segment.html

Concepts (checked against the filings' own line items):
  capex_total  us-gaap:PaymentsToAcquireProductiveAssets (companyfacts), the cash
               flow line "Purchases of property and equipment" (gross of
               "Proceeds from property and equipment sales and incentives").
  pe_additions us-gaap:SegmentExpenditureAdditionToLongLivedAssets (filing
               instances, us-gaap:StatementBusinessSegmentsAxis /
               srt:ConsolidationItemsAxis), the segment note table "Total net
               additions to property and equipment".
  tech_infra   amzn:TechnologyAndInfrastructureExpense (filing instances), the
               income statement line "Technology and infrastructure".

Quarterisation: a three-month fact is `reported`; otherwise Q2/Q3 = YTD minus
the previous YTD (`derived_ytd`) and Q4 = fiscal year minus nine months
(`derived_fy`). Amazon's fiscal year is the calendar year.
"""
from __future__ import annotations

import csv
import datetime as dt
import json
import pathlib
import xml.etree.ElementTree as ET

from pipeline.common import ROOT, WORKSPACE
from pipeline.sources.edgar import CACHE, COMPANYFACTS_URL, MANIFEST, N_QUARTERS, archive_base

OUT = WORKSPACE / "capex"
X = "{http://www.xbrl.org/2003/instance}"
XDI = "{http://xbrl.org/2006/xbrldi}"

SEG_AXIS = "us-gaap:StatementBusinessSegmentsAxis"
CONS_AXIS = "srt:ConsolidationItemsAxis"
SEGMENT_MAP = {
    "amzn:NorthAmericaSegmentMember": "north_america",
    "amzn:InternationalSegmentMember": "international",
    "amzn:AmazonWebServicesSegmentMember": "aws",
}
SEGMENT_ORDER = ["north_america", "international", "aws", "corporate", "other", "total"]
INSTANCE_CONCEPTS = {
    "SegmentExpenditureAdditionToLongLivedAssets": ("pe_additions", "us-gaap"),
    "TechnologyAndInfrastructureExpense": ("tech_infra", "amzn"),
}
CAPEX_CONCEPT = "PaymentsToAcquireProductiveAssets"
COLUMNS = ["fiscal_quarter", "period_start", "period_end", "metric", "segment", "value_usd",
           "basis", "concept", "accession", "source_url"]
# dataviz reference palette, categorical slots 1-5 in fixed order (light mode).
COLORS = {"north_america": "#257de0", "international": "#f47230", "aws": "#00b894",
          "corporate": "#f2a600", "other": "#ee7fac", "total": "#191919"}


def _segment(dims: dict) -> str | None:
    """Map a context's explicit members to a segment, or None to skip it.

    Contexts carrying any other axis (e.g. the finance-lease breakdown) are
    sub-items of a segment figure and are skipped so segments reconcile.
    """
    if not dims:
        return "total"
    extra = set(dims) - {SEG_AXIS, CONS_AXIS}
    if extra:
        return None
    if SEG_AXIS in dims:
        if dims.get(CONS_AXIS, "us-gaap:OperatingSegmentsMember") != "us-gaap:OperatingSegmentsMember":
            return None
        return SEGMENT_MAP.get(dims[SEG_AXIS], "other")
    if dims.get(CONS_AXIS) == "us-gaap:CorporateNonSegmentMember":
        return "corporate"
    return None


def _parse_instance(path: pathlib.Path, filing: dict) -> list[dict]:
    root = ET.parse(path).getroot()
    ctx = {}
    for c in root.iter(X + "context"):
        p = c.find(X + "period")
        s, e = p.find(X + "startDate"), p.find(X + "endDate")
        if s is None or e is None:
            continue
        dims = {m.get("dimension"): m.text.strip() for m in c.iter(XDI + "explicitMember")}
        ctx[c.get("id")] = (s.text.strip(), e.text.strip(), dims)
    facts = []
    for el in root:
        if el.get("contextRef") not in ctx or el.text is None:
            continue
        local = el.tag.split("}", 1)[1]
        if local not in INSTANCE_CONCEPTS:
            continue
        metric, prefix = INSTANCE_CONCEPTS[local]
        start, end, dims = ctx[el.get("contextRef")]
        seg = _segment(dims)
        if seg is None or (metric == "tech_infra" and seg != "total"):
            continue
        facts.append({"metric": metric, "concept": f"{prefix}:{local}", "segment": seg,
                      "start": start, "end": end, "value": round(float(el.text)),
                      "accession": filing["accession"], "filed": filing["filing_date"],
                      "source_url": filing["index_url"]})
    return facts


def _capex_facts() -> list[dict]:
    from pipeline.common import cache_lookup
    p = cache_lookup("capex-analyst", COMPANYFACTS_URL)
    if p is None:
        raise RuntimeError("companyfacts not cached; run pipeline.sources.edgar.fetch() first")
    data = json.loads(p.read_text(encoding="utf-8"))
    units = data["facts"]["us-gaap"][CAPEX_CONCEPT]["units"]["USD"]
    out = []
    for u in units:
        if u.get("form") not in ("10-Q", "10-K") or "start" not in u:
            continue
        out.append({"metric": "capex_total", "concept": f"us-gaap:{CAPEX_CONCEPT}",
                    "segment": "total", "start": u["start"], "end": u["end"],
                    "value": round(float(u["val"])), "accession": u["accn"], "filed": u["filed"],
                    "source_url": archive_base(u["accn"]) + "/"})
    return out


def _pool(facts: list[dict]) -> dict:
    """All facts per (metric, segment, start, end), earliest filing first."""
    pool = {}
    for f in sorted(facts, key=lambda f: (f["filed"], f["accession"])):
        pool.setdefault((f["metric"], f["segment"], f["start"], f["end"]), []).append(f)
    return pool


def _same_filing(curs: list[dict], prevs: list[dict]):
    """Latest filing that reports both periods, so a derived quarter never mixes bases."""
    prev_by_acc = {f["accession"]: f for f in prevs}
    common = [c for c in curs if c["accession"] in prev_by_acc]
    if common:
        c = common[-1]
        return c, prev_by_acc[c["accession"]]
    return (curs[0], prevs[0]) if curs and prevs else (None, None)


def _quarters(latest_end: str, n: int) -> list[tuple[int, int]]:
    d = dt.date.fromisoformat(latest_end)
    y, q = d.year, (d.month - 1) // 3 + 1
    out = []
    for _ in range(n):
        out.append((y, q))
        y, q = (y, q - 1) if q > 1 else (y - 1, 4)
    return sorted(out)


def _qdates(y: int, q: int) -> tuple[str, str]:
    start = dt.date(y, 3 * q - 2, 1)
    end = (dt.date(y + (q == 4), (3 * q) % 12 + 1, 1) - dt.timedelta(days=1))
    return start.isoformat(), end.isoformat()


def _quarterise(pool, metric, seg, y, q):
    start, end = _qdates(y, q)
    fs = pool.get((metric, seg, start, end))
    if fs:
        f = fs[0]
        return f["value"], "reported", f["concept"], f["accession"], f["source_url"]
    ystart = f"{y}-01-01"
    curs = pool.get((metric, seg, ystart, end), [])
    prevs = pool.get((metric, seg, ystart, _qdates(y, q - 1)[1]), []) if q > 1 else []
    cur, prev = _same_filing(curs, prevs)
    if cur and prev:
        basis = "derived_fy" if q == 4 else "derived_ytd"
        acc = cur["accession"] if cur["accession"] == prev["accession"] else \
            f"{cur['accession']};{prev['accession']}"
        return cur["value"] - prev["value"], basis, cur["concept"], acc, cur["source_url"]
    return None


def run() -> list[pathlib.Path]:
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    facts = _capex_facts()
    for m in manifest:
        if m.get("instance_path"):
            facts += _parse_instance(ROOT / m["instance_path"], m)
    pool = _pool(facts)
    quarters = _quarters(manifest[0]["report_date"], N_QUARTERS)
    segs_present = {(f["metric"], f["segment"]) for f in facts}
    rows = []
    for y, q in quarters:
        start, end = _qdates(y, q)
        for metric in ("capex_total", "pe_additions", "tech_infra"):
            for seg in SEGMENT_ORDER:
                if (metric, seg) not in segs_present:
                    continue
                r = _quarterise(pool, metric, seg, y, q)
                if r is None:
                    continue
                val, basis, concept, acc, url = r
                rows.append({"fiscal_quarter": f"{y}Q{q}", "period_start": start, "period_end": end,
                             "metric": metric, "segment": seg, "value_usd": str(val),
                             "basis": basis, "concept": concept, "accession": acc,
                             "source_url": url})
    _check_reconciliation(rows)
    OUT.mkdir(parents=True, exist_ok=True)
    csv_path = OUT / "capex_quarterly.csv"
    with csv_path.open("w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=COLUMNS)
        w.writeheader()
        w.writerows(rows)
    html_path = OUT / "capex_by_segment.html"
    _chart(rows, html_path)
    return [csv_path, html_path]


def _check_reconciliation(rows):
    by_q = {}
    for r in rows:
        if r["metric"] == "pe_additions":
            by_q.setdefault(r["fiscal_quarter"], {})[r["segment"]] = int(r["value_usd"])
    for fq, d in sorted(by_q.items()):
        parts = sum(v for k, v in d.items() if k != "total")
        if "total" in d and parts != d["total"]:
            raise RuntimeError(f"{fq}: segment additions sum {parts} != total {d['total']}")


def _chart(rows, path: pathlib.Path):
    import plotly.graph_objects as go

    pe = [r for r in rows if r["metric"] == "pe_additions"]
    quarters = sorted({r["fiscal_quarter"] for r in pe})
    fig = go.Figure()
    if pe:
        segs = [s for s in SEGMENT_ORDER if any(r["segment"] == s for r in pe)]
        for s in segs:
            vals = {r["fiscal_quarter"]: int(r["value_usd"]) / 1e9 for r in pe if r["segment"] == s}
            y = [vals.get(fq) for fq in quarters]
            if s == "total":
                fig.add_trace(go.Scatter(
                    name="total", x=quarters, y=y, mode="lines+markers+text",
                    line=dict(color=COLORS["total"], width=2), marker=dict(size=8),
                    text=[f"{v:,.1f}" if v is not None else "" for v in y],
                    textposition="top center", textfont=dict(color="#666666", size=11),
                    hovertemplate="total: $%{y:,.3f}B<extra></extra>"))
            else:
                fig.add_trace(go.Bar(
                    name=s, x=quarters, y=y, marker=dict(color=COLORS[s], line=dict(color="#ffffff", width=2)),
                    hovertemplate=s + ": $%{y:,.3f}B<extra></extra>"))
        title = ("Amazon net additions to property and equipment by segment, per quarter "
                 "(USD billions; SEC 10-Q/10-K XBRL)")
    else:
        capex = [r for r in rows if r["metric"] == "capex_total"]
        quarters = sorted({r["fiscal_quarter"] for r in capex})
        fig.add_trace(go.Bar(name="total", x=quarters,
                             y=[int(r["value_usd"]) / 1e9 for r in sorted(capex, key=lambda r: r["fiscal_quarter"])],
                             marker=dict(color=COLORS["north_america"])))
        title = "Amazon capex_total (segment split unavailable), USD billions"
    fig.update_layout(
        title=dict(text=title, font=dict(size=16, color="#191919")),
        barmode="stack", bargap=0.35, template="plotly_white", hovermode="x unified",
        font=dict(color="#191919"), paper_bgcolor="#ffffff", plot_bgcolor="#ffffff",
        legend=dict(orientation="h", y=-0.15, traceorder="normal"),
        yaxis=dict(title="USD billions", gridcolor="#eeeeee", zeroline=False),
        xaxis=dict(title="Fiscal quarter (calendar)"),
        margin=dict(t=80, b=90),
        annotations=[dict(text="Source: Amazon 10-Q/10-K XBRL, us-gaap:SegmentExpenditureAdditionToLongLivedAssets; "
                               "Q4 = fiscal year minus nine months. Data table: capex_quarterly.csv",
                          xref="paper", yref="paper", x=0, y=-0.3, showarrow=False,
                          font=dict(size=10, color="#666666"), xanchor="left")])
    fig.write_html(str(path), include_plotlyjs=True, full_html=True)

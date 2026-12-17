"""SEC EDGAR source for capex-analyst (Amazon, CIK 0001018724).

fetch() caches, under evidence/data/raw/capex-analyst/:
  - the submissions JSON (filing list),
  - the companyfacts JSON (consolidated, non-dimensional XBRL facts),
  - for each 10-Q / 10-K needed for the last 8 fiscal quarters (plus the filing
    that supplies the prior year-to-date base): the filing index.json and the
    extracted XBRL instance (*_htm.xml), which carries dimensional segment facts
    and company-specific concepts.

All sec.gov traffic goes through pipeline.common.cached_get (SEC_USER_AGENT,
<= 3 req/s, 10-minute pause on 403). Cached URLs are never re-requested.
"""
from __future__ import annotations

import json
import pathlib

from pipeline.common import AMZN_CIK, DATA_RAW, ROOT, cached_get, get_json

AGENT = "capex-analyst"
CACHE = DATA_RAW / AGENT
CIK_INT = str(int(AMZN_CIK))
SUBMISSIONS_URL = f"https://data.sec.gov/submissions/CIK{AMZN_CIK}.json"
COMPANYFACTS_URL = f"https://data.sec.gov/api/xbrl/companyfacts/CIK{AMZN_CIK}.json"
AS_OF = "2026-12-11"
N_QUARTERS = 8
# 8 quarters need 8 periodic filings; one extra older filing supplies the
# year-to-date base for differencing the oldest quarter.
N_FILINGS = N_QUARTERS + 1
MANIFEST = CACHE / "filings_manifest.json"


def archive_base(accession: str) -> str:
    return f"https://www.sec.gov/Archives/edgar/data/{CIK_INT}/{accession.replace('-', '')}"


def list_periodic_filings(subs: dict) -> list[dict]:
    """10-Q and 10-K filings filed on or before AS_OF, newest first."""
    r = subs["filings"]["recent"]
    out = []
    for i, form in enumerate(r["form"]):
        if form in ("10-Q", "10-K") and r["filingDate"][i] <= AS_OF:
            out.append({"form": form, "accession": r["accessionNumber"][i],
                        "filing_date": r["filingDate"][i], "report_date": r["reportDate"][i],
                        "primary_document": r["primaryDocument"][i]})
    out.sort(key=lambda f: f["report_date"], reverse=True)
    return out


def _instance_name(index: dict, primary: str) -> str | None:
    items = [it["name"] for it in index.get("directory", {}).get("item", [])]
    want = primary.rsplit(".", 1)[0] + "_htm.xml"
    if want in items:
        return want
    cands = [n for n in items if n.endswith("_htm.xml")]
    return cands[0] if cands else None


def fetch() -> list[pathlib.Path]:
    paths: list[pathlib.Path] = []
    paths.append(cached_get(SUBMISSIONS_URL, AGENT, suffix=".json"))
    paths.append(cached_get(COMPANYFACTS_URL, AGENT, suffix=".json"))
    subs = get_json(SUBMISSIONS_URL, AGENT)
    filings = list_periodic_filings(subs)[:N_FILINGS]
    manifest = []
    for f in filings:
        base = archive_base(f["accession"])
        idx_url = f"{base}/index.json"
        idx_path = cached_get(idx_url, AGENT, suffix=".json")
        paths.append(idx_path)
        index = json.loads(idx_path.read_text(encoding="utf-8"))
        inst = _instance_name(index, f["primary_document"])
        rec = dict(f, index_url=f"{base}/", document_url=f"{base}/{f['primary_document']}",
                   instance_url=None, instance_path=None)
        if inst:
            inst_url = f"{base}/{inst}"
            p = cached_get(inst_url, AGENT, suffix=".xml")
            paths.append(p)
            rec["instance_url"] = inst_url
            rec["instance_path"] = p.relative_to(ROOT).as_posix()
        manifest.append(rec)
    # Primary documents of the latest 10-Q and latest 10-K: used to check each
    # XBRL concept against the filing's own line items and definitions.
    for form in ("10-Q", "10-K"):
        rec = next((m for m in manifest if m["form"] == form), None)
        if rec:
            p = cached_get(rec["document_url"], AGENT, suffix=".htm")
            paths.append(p)
            rec["document_path"] = p.relative_to(ROOT).as_posix()
    CACHE.mkdir(parents=True, exist_ok=True)
    MANIFEST.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    paths.append(MANIFEST)
    return paths

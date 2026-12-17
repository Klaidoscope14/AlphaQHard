"""Rebuild report.md from verdicts.jsonl (latest verdict per claim wins)."""
import sys
sys.stdout.reconfigure(encoding="utf-8")
import json, pathlib, collections
ROOT = pathlib.Path(__file__).resolve().parents[2]
VER = ROOT / "evidence/workspace/verification"
latest = {}
for line in (VER / "verdicts.jsonl").read_text(encoding="utf-8").splitlines():
    if line.strip():
        v = json.loads(line)
        k = v["claim_id"]
        if k not in latest or v["round"] >= latest[k]["round"]:
            latest[k] = v
vs = sorted(latest.values(), key=lambda v: v["claim_id"])
unreach = lambda v: v["verdict"] == "unsupported" and v["note"].startswith("unreachable")
AGENTS = ["product-mapper", "eng-blog-miner", "deals-analyst", "market-quant", "capex-analyst",
          "competitor-analyst", "winners-analyst"]
c = collections.Counter(v["verdict"] for v in vs)
n_unr = sum(unreach(v) for v in vs)
unsup = c["unsupported"] - n_unr
checked = c["confirmed"] + c["corrected"] + c["unsupported"]
denom = checked - n_unr
rounds = sorted({v["round"] for v in vs})
rs = f"{rounds[0]}" if len(rounds) == 1 else f"{rounds[0]}-{rounds[-1]}"
pr = 100 * (c["confirmed"] + c["corrected"]) / denom if denom else 0
L = ["# Verification report", "",
     f"Rounds: {rs} · Checked: {checked} · Confirmed {c['confirmed']} · Corrected {c['corrected']} · Unsupported {unsup} · "
     f"Unreachable {n_unr} · Not checked {c['not_checked']} · Pass rate {pr:.1f}% (confirmed + corrected over checked, unreachable excluded)",
     "", "## Method", "",
     "- Skill: `social-media-skills:content-research-and-sourcing` (FACTS: find the load-bearing claim, ascend to the primary source, check freshness and context, test the citation exists and says the claim, show the source). Fallback rule applied throughout: open the cited page and confirm the figure and date are on it.",
     "- Selection: `build_selection.py` applies contracts section 9 `select()` per agent snapshot in `input/r1/` (numeric, 30% seeded sample, struggle-map `Evidence:` ids, inference bases); written once to `selection.json` (155 ids) and not recomputed in the continue run. `UNVERIFIED:` claims skipped; struggle map `## Insider notes` ignored.",
     "- Page claims: each `evidence_url` opened with WebFetch (grouped by URL), the relevant passages cached as `evidence/data/raw/fact-checker/<NNN>-<slug>.md`, claim and date compared; corrections only where the page itself states the right figure or attribution.",
     "- `market-quant`: independent yfinance download for 2025-12-10 to 2026-12-10 (end 2026-12-11), cached as `evidence/data/raw/fact-checker/yf_adjclose_2025-12-10_2026-12-10.csv`, recomputed by `fc_quant.py` (0.5 pp tolerance, exact dates). SEC filings read only through the cached `pipeline/common.py` GET helper (`fc_sec.py`, `fc_sec_docs.py`).",
     "- `capex-analyst` (round 2, refresh): every figure re-derived by `fc_capex.py`, `fc_capex2.py` and `fc_capex3.py` from the filed XBRL instances and companyfacts (cached_get as fact-checker); derived Q4 values equal filed fiscal-year minus nine-month values; the 10-Q segment note text checked for CX-014. Also cached under `evidence/data/raw/fact-checker/`.",
     "- Round 3 (kind `idea`, Phase 5): `build_selection.py 3 idea` selected 11 evidence ids behind the shortlisted ideas and profiles P1 to P4 with no carried-over verdict (46 carried over). Page claims re-opened with WebFetch, the AgentCore harness page with Playwright (JS page); inference lines (DL-019, DL-022, CA-032, CA-035) judged on their cited bases, whose round 1 verdicts were reviewed; DL-001 (a base of DL-019, never selected) was checked on the Decart page within DL-019's verdict, 6 fetches in total.",
     "- Inference lines: base facts checked; `confirmed` only if the bases hold and the inference is a fair reading of them.",
     "- Round 1 was cut off by a usage limit after 88 verdicts; the continue run (attempt 2, treated as the final permitted continue run) used 17 fetches on numeric and struggle-map claims first; ids it could not reach are `not_checked`.",
     "", "## Per-agent results", "",
     "| agent | checked | confirmed | corrected | unsupported | unreachable | fail rate | rerun needed |",
     "|---|---|---|---|---|---|---|---|"]
for a in AGENTS:
    av = [v for v in vs if v["agent"] == a]
    if not av:
        continue
    cc = collections.Counter(v["verdict"] for v in av)
    u = sum(unreach(v) for v in av)
    ck = cc["confirmed"] + cc["corrected"] + cc["unsupported"]
    d = ck - u
    fr = (cc["unsupported"] - u) / d if d else 0.0
    L.append(f"| {a} | {ck} | {cc['confirmed']} | {cc['corrected']} | {cc['unsupported'] - u} | {u} | {fr:.2f} | {'yes' if fr > 0.20 else 'no'} |")
L += ["", "## Claims", "", "| claim_id | round | reasons | verdict | correction or note | checked_url |", "|---|---|---|---|---|---|"]
esc = lambda s: s.replace("|", "\\|").replace("\n", " ")
for v in vs:
    if v["verdict"] == "not_checked":
        continue
    txt = (v["corrected_claim"] + " — " + v["note"]) if v["verdict"] == "corrected" else v["note"]
    L.append(f"| {v['claim_id']} | {v['round']} | {', '.join(v['reasons'])} | {v['verdict']} | {esc(txt)} | {v['checked_url']} |")
L += ["", "## Unreachable", ""]
ur = [v for v in vs if unreach(v)]
L += [f"- {v['claim_id']}: {v['checked_url']} — {v['note']}" for v in ur] or ["none"]
L += ["", "## Zombie stats and made-up citations", ""]
L += ["No made-up citations found: every cited page that was opened exists and carries the cited figures. No zombie stats (old figures presented as current) found among checked claims.",
      "Near-misses worth knowing (attribution or framing drift, all corrected or removed):",
      "- CA-019: Amazon inserted into a labour-ministry directive Al Jazeera does not tie to Amazon (corrected).",
      "- CA-031: festive (Sept-Oct) fashion share stretched to 'wedding-season' fashion and 'weakest' (unsupported).",
      "- CA-012: top-five complaint list silently skipped the fifth category (corrected).",
      "- EB-027: Prime Video speaker's points attributed to AWS teams (corrected); DL-011: 5 GW Trainium-only capacity widened to include Graviton (corrected).",
      "- CA-011 to CA-014 rest on ClickPost, an aggregator of National Consumer Helpline data; the NCH primary dataset was not opened, so treat these as secondary-sourced."]
L += ["", "## Not checked", ""]
nc = [v for v in vs if v["verdict"] == "not_checked"]
L += [f"- {v['claim_id']} ({v['agent']}; {', '.join(v['reasons'])}): {v['note']}" for v in nc] or ["none"]
(VER / "report.md").write_text("\n".join(L) + "\n", encoding="utf-8")
print("checked", checked, "pass", f"{pr:.1f}", "not_checked", len(nc))

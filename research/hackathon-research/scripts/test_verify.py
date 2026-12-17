"""Self-test for scripts/verify.py using scripts/fixtures/.

    uv run python scripts/test_verify.py

Writes deterministic fixtures to scripts/fixtures/ (good and bad cases), then checks
that every good fixture passes and every bad fixture fails with its expected message.
Also runs a Phase 8 case in a temporary mini-repo with one code agent gapped.
"""
from __future__ import annotations

import json
import os
import pathlib
import sys
import tempfile
import time

sys.stdout.reconfigure(encoding="utf-8")
HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import verify as V  # noqa: E402

FX = HERE / "fixtures"
FAILS = []


def rec(i, claim, cat="launch:cloud", io="external", url="https://aws.amazon.com/blogs/aws/x",
        date="2026-03-02", conf="high", notes=""):
    return {"id": i, "claim": claim, "category": cat, "internal_or_external": io,
            "evidence_url": url, "source_date": date, "confidence": conf, "notes": notes}


def write_jsonl(name, rows):
    p = FX / name
    p.write_text("\n".join(json.dumps(r) for r in rows) + "\n", encoding="utf-8")
    return p


def expect(label, errs, want=None):
    """want None: must pass. Else: must fail with a message containing want."""
    if want is None:
        if errs:
            FAILS.append(f"{label}: expected pass, got {errs[:3]}")
        else:
            print(f"ok   {label}")
    else:
        if not any(want in e for e in errs):
            FAILS.append(f"{label}: expected failure containing {want!r}, got {errs[:3]}")
        else:
            print(f"ok   {label} (fails: {want})")


GOOD_SUMMARY = "## Takeaways\n\n- a\n\n## Gaps\n\n- none\n\n## Failed sources\n\nnone\n\n## Skills invoked\n\n- x — invoked\n"


def findings_cases():
    good = [rec("DL-001", "Amazon invested USD4 billion in X.", "investment:ai", "n/a"),
            rec("DL-002", "Amazon partnered with Y.", "partnership:ai", "n/a"),
            rec("DL-003", "Inference: Amazon is betting on AI models.", "gap_signal:ai", "n/a",
                notes="Inference: from DL-001; DL-002")]
    expect("good findings", V.validate_findings(write_jsonl("good_findings.jsonl", good), "deals-analyst")[0])
    allu = [rec(f"DL-00{k}", "UNVERIFIED: something", "investment:ai", "n/a", url="", date="", conf="low")
            for k in range(1, 4)]
    expect("all-UNVERIFIED findings",
           V.validate_findings(write_jsonl("bad_all_unverified.jsonl", allu), "deals-analyst")[0],
           "lines are UNVERIFIED (max 20%)")
    bad_date = [rec("DL-001", "Amazon invested.", "investment:ai", "n/a", date="2026-02-30")]
    expect("impossible date", V.validate_findings(write_jsonl("bad_date.jsonl", bad_date), "deals-analyst")[0],
           "source_date must be a real")
    no_bases = good[:2] + [rec("DL-003", "Inference: bet.", "investment:ai", "n/a", notes="Inference: because")]
    expect("Inference line without bases",
           V.validate_findings(write_jsonl("bad_inference_no_bases.jsonl", no_bases), "deals-analyst")[0],
           "Inference bases must be existing")
    gs = good[:2] + [rec("DL-003", "A bet.", "gap_signal:ai", "n/a", notes="just a note")]
    expect("gap_signal without Inference",
           V.validate_findings(write_jsonl("bad_gap_signal.jsonl", gs), "deals-analyst")[0],
           "this kind needs notes starting 'Inference: from <ids>'")
    circ = good[:2] + [rec("DL-003", "Inference: a.", "gap_signal:ai", "n/a", notes="Inference: from DL-004"),
                       rec("DL-004", "Inference: b.", "gap_signal:ai", "n/a", notes="Inference: from DL-003")]
    expect("two Inference lines citing each other",
           V.validate_findings(write_jsonl("bad_inference_circular.jsonl", circ), "deals-analyst")[0],
           "Inference bases must be existing")
    onu = [rec("DL-001", "UNVERIFIED: rumour", "investment:ai", "n/a", url="", date="", conf="low")] + \
        [rec(f"DL-00{k}", "Fact.", "partnership:ai", "n/a") for k in range(2, 6)] + \
        [rec("DL-006", "Inference: x.", "gap_signal:ai", "n/a", notes="Inference: from DL-001")]
    expect("Inference based on UNVERIFIED line",
           V.validate_findings(write_jsonl("bad_inference_unverified.jsonl", onu), "deals-analyst")[0],
           "Inference bases must be existing")


def summary_cases():
    p = FX / "good_summary.md"
    p.write_text(GOOD_SUMMARY, encoding="utf-8")
    expect("good summary", V.check_summary(p))
    p = FX / "bad_summary_skills.md"
    p.write_text(GOOD_SUMMARY.replace("- x — invoked", "- dataviz — not invoked\n- deep-research — fallback\n"
                                      "- content-research-and-sourcing — not invoked"), encoding="utf-8")
    expect("summary with skills not invoked", V.check_summary(p, "market-quant"), "not recorded as invoked")
    p = FX / "bad_summary_long.md"
    p.write_text(GOOD_SUMMARY.replace("- a", "- " + "word " * 460), encoding="utf-8")
    expect("summary over 450 words", V.check_summary(p), "words (max 450)")


def panel_text(name, rows, extra=""):
    body = "\n".join(",".join(r) for r in rows)
    return (f"# {name}\n\nShortlist scored: I01, I02, I03\n\n## Scores\n\n```csv\n"
            f"idea_id,criterion,score,reason,evidence_ref,evidence_check\n{body}\n```\n\n"
            "## Top 3\n\n1. I01 — a\n1. I02 — b\n1. I03 — c\n\n## Evidence checks\n\n"
            "- EB-001: opened https://x; holds — ok\n\n" + extra +
            "## Skills invoked\n\n- social-media-skills:content-research-and-sourcing — invoked\n")


SL = ["I01", "I02", "I03"]
PB = {"P1", "P2", "R1", "W01"}


def judge_rows(bad=False):
    rows = []
    for i in SL:
        for c in V.CRITERIA["judge-panelist"]:
            rows.append([i, c, "4", "pattern backs it", "P1;W01", "ok"])
    if bad:
        rows[0] = ["I01", "idea_impact", "4", "no calibration evidence", "none", "ok"]
    return rows


def panel_cases():
    p = FX / "good_panel_judge.md"
    p.write_text(panel_text("judge-panelist", judge_rows()), encoding="utf-8")
    expect("good panel file", V.check_panelist("judge-panelist", p, SL, ["P1", "P2", "P3"], PB))
    p = FX / "bad_panel_judge_none.md"
    p.write_text(panel_text("judge-panelist", judge_rows(bad=True)), encoding="utf-8")
    expect("judge row with none and score 4", V.check_panelist("judge-panelist", p, SL, ["P1", "P2", "P3"], PB),
           "evidence_ref none only with score 3")


def panel_set():
    """Texts for all five panelists over SL with fixed scores."""
    texts = {"judge-panelist": panel_text("judge-panelist", judge_rows())}
    for name in ("amazon-pm-panelist", "aws-architect-panelist", "vc-skeptic-panelist"):
        rows = [[i, c, "3" if c != "overall" else ("5" if i == "I01" and name == "vc-skeptic-panelist" else "3"),
                 "r", "EB-001", "ok"] for i in SL for c in V.CRITERIA[name]]
        texts[name] = panel_text(name, rows)
    rows = [[i, c, "2" if i != "I01" else "1", "P1: r", "EB-001", "ok"]
            for i in SL for c in ["would_use_P1", "would_use_P2", "would_use_P3", "overall"]]
    texts["user-panelist"] = panel_text("user-panelist", rows)
    return texts


def ideas_fixture():
    return {i: {"title": f"Idea {i}", "fields": {"Product": "Amazon Pay (external)", "Profile": "P1",
                                                  "Lens": "own_pain"}} for i in SL}


def scoreboard_cases():
    import csv
    texts = panel_set()
    ideas = ideas_fixture()
    rows = V.compute_scoreboard(SL, ideas, texts)
    p = FX / "good_scoreboard.csv"
    with p.open("w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=V.SB_COLS)
        w.writeheader()
        w.writerows(rows)
    expect("good scoreboard", V.check_scoreboard(p, SL, ideas, texts))
    # Independently computed by hand: judge 5x4=20, PM/arch/VC 9x3=27, target would_use (P1):
    # I01=1, else 2. Overalls I01 [4,3,3,5,1], I02/I03 [4,3,3,3,2].
    want = {"I02": (49, "3.00", 5, 2, 0, "no"), "I03": (49, "3.00", 5, 2, 0, "no"),
            "I01": (48, "3.20", 5, 4, 0, "yes")}
    got = {r["idea_id"]: (r["total"], r["overall_mean"], r["top3_votes"], r["overall_spread"],
                          r["audience_spread"], r["disagreement_flag"]) for r in rows}
    if got != want or [r["idea_id"] for r in rows] != ["I02", "I03", "I01"]:
        FAILS.append(f"scoreboard: expected {want} in order I02,I03,I01, got {got}")
    else:
        print("ok   scoreboard values match hand computation")
    gtexts = {k: v for k, v in texts.items() if k != "vc-skeptic-panelist"}
    g = {r["idea_id"]: r for r in V.compute_scoreboard(SL, ideas, gtexts)}
    if (g["I01"]["total"], g["I01"]["overall_mean"], g["I01"]["vc_so_what"], g["I01"]["overall_vc"]) \
            != (39, "2.75", "", ""):
        FAILS.append(f"scoreboard with vc gapped: got {g['I01']}")
    else:
        print("ok   scoreboard with one panelist gapped")
    bad = FX / "bad_scoreboard_header.csv"
    text = p.read_text(encoding="utf-8").replace("idea_id,title", "id,title", 1)
    bad.write_text(text, encoding="utf-8")
    expect("wrong scoreboard header", V.check_scoreboard(bad, SL, ideas, texts), "wrong header")


def dossier_text(stock_line, capex_gap=False):
    secs = []
    for h in V.DOSSIER_SECTIONS:
        if h == "Stock":
            secs.append(f"## Stock\n\n{stock_line}\n\n### Sources\n\n- https://finance.yahoo.com/quote/AMZN/history/\n")
        elif h == "Capex" and capex_gap:
            secs.append("## Capex\n\nGap: capex-analyst failed twice in Phase 2.\n")
        else:
            secs.append(f"## {h}\n\nSome text.\n\n### Sources\n\n- https://example.com/{h.replace(' ', '')}\n")
    return "# Amazon dossier\n\n" + "\n".join(secs)


MQ_LIVE = {"MQ-001": rec("MQ-001", "AMZN returned 12.3% from 2025-12-10 to 2026-12-10.", "return:finance", "n/a",
                         url="https://finance.yahoo.com/quote/AMZN/history/", date="2026-12-10")}


def dossier_cases():
    good = dossier_text("AMZN returned 12.3% (MQ-001) over the one-year window.", capex_gap=True)
    expect("good dossier (capex gapped)", V.check_dossier(good, MQ_LIVE, [], ["capex-analyst"]))
    (FX / "good_dossier.md").write_text(good, encoding="utf-8")
    bad = dossier_text("AMZN returned 12.3% over the one-year window.", capex_gap=True)
    (FX / "bad_dossier_stock_no_id.md").write_text(bad, encoding="utf-8")
    expect("dossier Stock line with a figure but no id", V.check_dossier(bad, MQ_LIVE, [], ["capex-analyst"]),
           "not followed by its finding id")


def correction_cases():
    live_bad = rec("MQ-001", "AMZN returned 9.9% in the window.", "return:finance", "n/a")
    v = {"claim_id": "MQ-001", "claim_sha": V.claim_sha(live_bad["claim"]), "agent": "market-quant",
         "round": 1, "verdict": "corrected", "corrected_claim": "AMZN returned 7.8% in the window."}
    if V.eligible("MQ-001", {"MQ-001": live_bad}, [v]) or V.citable("MQ-001", {"MQ-001": live_bad}, [v]):
        FAILS.append("pending MQ correction must not be eligible or citable")
    else:
        print("ok   pending MQ correction is not eligible")
    for wrong, corr in (("AMZN fell -19.6% at the trough.", "AMZN fell -9.6% at the trough."),
                        ("AMZN reacted on 2026-04-30 by 3%.", "AMZN reacted on 2026-04-30 by 4%.")):
        lb = dict(live_bad, claim=wrong)
        vv = dict(v, claim_sha=V.claim_sha(wrong), corrected_claim=corr)
        if V.eligible("MQ-001", {"MQ-001": lb}, [vv]):
            FAILS.append(f"substring match must not count as corrected: {wrong!r} vs {corr!r}")
    print("ok   corrected numbers match whole tokens only")
    fixed = dict(live_bad, claim="AMZN returned 7.8% from 2025-12-10 to 2026-12-10.")
    if not V.eligible("MQ-001", {"MQ-001": fixed}, [v]):
        FAILS.append("MQ claim containing the corrected numbers must be eligible")
    else:
        print("ok   refreshed MQ correction is eligible")


def number_rule_cases():
    live = {"MQ-002": rec("MQ-002", "AMZN fell 2% the day after the Q4 2025 release.", "return:finance", "n/a"),
            "MQ-001": MQ_LIVE["MQ-001"]}
    expect("dossier number after a year", V.number_id_rule(
        "After the Q4 2025 release AMZN fell 2% (MQ-002) next day.", live, "Stock"))
    expect("dossier repeated number without id", V.number_id_rule(
        "AMZN returned 12.3% (MQ-001), while consensus had 12.3 too.", live, "Stock"),
        "not followed by its finding id")


def review_me_cases():
    items = "\n".join(f"{k}. {w} (~3 min)" for k, w in enumerate(
        ["opportunities.md", "scoreboard", "disagreements", "winners_playbook.md", "amazon_dossier.md"], 1))
    text = f"## Reading order\n\n{items}\n\n## Open questions for the team\n\n- a\n\n## Template: inputs/chosen_idea.md\n"
    saved = V.ROOT
    with tempfile.TemporaryDirectory() as td:
        V.ROOT = pathlib.Path(td)
        try:
            expect("REVIEW_ME items naming no resolvable file", V.check_review_me(text),
                   "names no file that resolves")
        finally:
            V.ROOT = saved


def stock_rule_cases():
    with tempfile.TemporaryDirectory() as td:
        d = pathlib.Path(td)
        (d / "prices.csv").write_text("date,ticker,adj_close\n2025-12-10,AMZN,100\n2025-12-11,AMZN,101\n"
                                      "2025-12-12,AMZN,102\n2026-12-10,AMZN,103\n", encoding="utf-8")
        (d / "metrics.csv").write_text("ticker,start_date,end_date\nAMZN,2025-12-10,2026-12-10\n", encoding="utf-8")
        (d / "large_moves.csv").write_text("date,ticker,threshold,confidence\n2025-12-11,AMZN,0.5,high\n",
                                           encoding="utf-8")
        (d / "earnings_moves.csv").write_text(
            "ticker,announcement_date,release_time_et,reaction_date\nAMZN,2025-12-11,16:05,2025-12-11\n",
            encoding="utf-8")
        expect("earnings reaction-day rule (after-close release)", V.check_stock_content(d),
               "breaks the reaction-day rule")


def numeric_cases():
    for s in ("9 trillion requests", "38 regions", "40 ms", "USD4 billion", "Rs500 crore"):
        if not V.is_numeric(s):
            FAILS.append(f"is_numeric({s!r}) should be True")
    for s in ("S3", "Graviton4", "re:Invent 2025", "on 26 February 2026", "On Dec 2, 2025"):
        if V.is_numeric(s):
            FAILS.append(f"is_numeric({s!r}) should be False")
    print("ok   is_numeric cases")


def phase8_case():
    """Mini-repo with capex-analyst gapped: phase 8 must pass on stock outputs alone."""
    import openpyxl
    saved = (V.ROOT, V.WS, V.CK, V.VER)
    with tempfile.TemporaryDirectory() as td:
        R = pathlib.Path(td)
        V.ROOT, V.WS, V.CK, V.VER = R, R / "evidence/workspace", R / "evidence/workspace/checkpoints", R / "evidence/workspace/verification"
        try:
            for d in ("evidence/workspace/checkpoints", "evidence/workspace/stock", "evidence/workspace/review", "reading",
                      "evidence/workspace/verification"):
                (R / d).mkdir(parents=True, exist_ok=True)
            (V.CK / "phase-2.done").write_text(json.dumps({"phase": 2, "gapped_agents": ["capex-analyst"]}),
                                               encoding="utf-8")
            (V.CK / "progress.md").write_text("", encoding="utf-8")
            (R / "evidence/workspace/stock/findings.jsonl").write_text(json.dumps(MQ_LIVE["MQ-001"]) + "\n", encoding="utf-8")
            (R / "reading/amazon_dossier.md").write_text(
                dossier_text("AMZN returned 12.3% (MQ-001) over the one-year window.", capex_gap=True),
                encoding="utf-8")
            opp = []
            for k in range(1, 6):
                opp.append(f"## O{k} — Idea (I0{k})\n\n" + "\n".join(f"- {f}: x" for f in V.OPP_FIELDS) + "\n")
            (R / "reading/opportunities.md").write_text(
                "# Opportunities\n\n" + "\n".join(opp) + "\n## Top 3\n\ntext\n\n## Panel disagreements\n\nnone\n",
                encoding="utf-8")
            (R / "evidence/workspace/review/code_review.md").write_text(
                "# Code review\n\n## Review 4: scripts/build_workbook.py\n\n### CR-1 [low] x\n\nfile:1\n\nStatus: fixed\n",
                encoding="utf-8")
            (V.CK / "phase-7.done").write_text("{}", encoding="utf-8")
            old = time.time() - 100
            os.utime(V.CK / "phase-7.done", (old, old))
            wb = openpyxl.Workbook()
            wb.remove(wb.active)
            for s, a in V.SHEETS.items():
                if a == "capex-analyst":
                    continue
                ws = wb.create_sheet(s)
                ws.append(["rank", "in_report", "a"] if s == "opportunities" else ["a", "b"])
                ws.append([1, "yes", 2] if s == "opportunities" else [1, 2])
            wb.save(R / "reading/amazon_research.xlsx")
            chart = "<html>" + "".join(f'{{"name":"{t}"}}' for t in V.TICKERS) + "</html>"
            for f in ("evidence/workspace/stock/amzn_vs_peers.html", "reading/amzn_vs_peers.html"):
                (R / f).write_text(chart, encoding="utf-8")
            (R / "evidence/workspace/stock/metrics.csv").write_text("ticker\nAMZN\n", encoding="utf-8")
            (R / "reading/final_check.md").write_text(
                "# Final check\n\n" + "\n".join(f"## {h}\n\ncontent\n" for h in V.FINAL_HEADINGS), encoding="utf-8")
            errs, _ = V.phase8()
            expect("phase 8 with capex-analyst gapped", errs)
        finally:
            V.ROOT, V.WS, V.CK, V.VER = saved


def main():
    FX.mkdir(parents=True, exist_ok=True)
    findings_cases()
    summary_cases()
    panel_cases()
    scoreboard_cases()
    dossier_cases()
    numeric_cases()
    correction_cases()
    number_rule_cases()
    review_me_cases()
    stock_rule_cases()
    phase8_case()
    if FAILS:
        print("\nFAILED:")
        for f in FAILS:
            print("  - " + f)
        return 1
    print("\nall verify.py self-tests passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())

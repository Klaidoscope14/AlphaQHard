"""Phase 6: build evidence/workspace/panel/scoreboard.csv and disagreements.md (contracts C§12).

Reads the shortlist from evidence/workspace/ideation/idea_bank.md and the five panel files in
evidence/workspace/panel/. A panelist whose file is missing (gapped) leaves its columns blank.
Written independently of verify.py's recomputation so that the phase check is a real check.
"""
import sys

sys.stdout.reconfigure(encoding="utf-8")

import csv
import io
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent.parent
WS = ROOT / "evidence/workspace"
PANEL = WS / "panel"

COLS = ("idea_id,title,product,internal_or_external,profile,lens,"
        "judge_idea_impact,judge_built_on_aws,judge_design_usability,judge_likely_execution,"
        "judge_demo_appeal,pm_problem_real,pm_gap_open,pm_amazon_would_care,"
        "arch_stack_fit,arch_buildable,arch_low_risk,"
        "vc_so_what,vc_differentiation,vc_survives_objection,"
        "user_would_use_P1,user_would_use_P2,user_would_use_P3,user_would_use_P4,"
        "user_would_use_target,overall_judge,overall_pm,overall_arch,overall_vc,overall_user,"
        "total,overall_mean,top3_votes,overall_spread,audience_spread,disagreement_flag").split(",")

# panelist file -> (column prefix, criteria counted in total)
PANELISTS = {
    "judge-panelist": ("judge", ["idea_impact", "built_on_aws", "design_usability",
                                 "likely_execution", "demo_appeal"]),
    "amazon-pm-panelist": ("pm", ["problem_real", "gap_open", "amazon_would_care"]),
    "aws-architect-panelist": ("arch", ["stack_fit", "buildable", "low_risk"]),
    "vc-skeptic-panelist": ("vc", ["so_what", "differentiation", "survives_objection"]),
    "user-panelist": ("user", []),
}
PROFILES = ["P1", "P2", "P3", "P4"]


def section(text, name):
    """Body of '## <name>' up to the next '## ' heading, or None."""
    m = re.search(rf"^## {re.escape(name)}[ \t]*\n(.*?)(?=^## |\Z)", text, re.M | re.S)
    return m.group(1) if m else None


def load_ideas():
    text = (WS / "ideation/idea_bank.md").read_text(encoding="utf-8")
    ideas, cur = {}, None
    for line in text.splitlines():
        m = re.match(r"^### (I\d{2}) — (.+)$", line)
        if m:
            cur = m.group(1)
            ideas[cur] = {"title": m.group(2).strip()}
            continue
        if line.startswith("#"):
            cur = None
            continue
        m = re.match(r"^- ([A-Za-z ()]+): (.*)$", line)
        if cur and m:
            ideas[cur][m.group(1).strip()] = m.group(2).strip()
    shortlist = re.findall(r"\bI\d{2}\b", section(text, "Shortlist for panel") or "")
    if not shortlist:
        sys.exit("no '## Shortlist for panel' ids in idea_bank.md")
    unknown = [i for i in shortlist if i not in ideas]
    if unknown:
        sys.exit(f"shortlist ids with no '### Ixx — ' entry in idea_bank.md: {unknown}")
    return ideas, shortlist


def gapped_panelists():
    """Panelists with a 'gap' line in the run log not cleared by a later 'gap cleared' done line."""
    log = WS / "checkpoints/progress.md"
    state = {}
    if log.is_file():
        for line in log.read_text(encoding="utf-8").split("\n"):
            parts = [x.strip() for x in line.split("|", 3)]
            if len(parts) < 4 or not parts[1].startswith("agent "):
                continue
            name, status, detail = parts[1][6:], parts[2], parts[3].lower()
            if status == "gap":
                state[name] = True
            elif status == "done" and detail.startswith("gap cleared"):
                state.pop(name, None)
    return {n for n in state if n in PANELISTS}


def load_panel(path):
    """-> ({(idea, criterion): (score, reason)}, [top3 ids])"""
    text = path.read_text(encoding="utf-8")
    m = re.search(r"## Scores\s*\n+```csv\s*\n(.*?)\n```", text, re.S)
    if not m:
        sys.exit(f"{path.name}: no csv block under ## Scores")
    scores = {}
    for n, r in enumerate(csv.DictReader(io.StringIO(m.group(1))), 2):
        try:
            scores[(r["idea_id"].strip(), r["criterion"].strip())] = (
                int(r["score"]), " ".join((r.get("reason") or "").split()))
        except (KeyError, ValueError, AttributeError) as e:
            sys.exit(f"{path.name}: bad csv row {n} under ## Scores ({e!r})")
    top3 = re.findall(r"^\s*\d+\.\s*(I\d{2})\b", section(text, "Top 3") or "", re.M)
    return scores, top3


def blank(v):
    return "" if v is None else v


def build():
    ideas, shortlist = load_ideas()
    gaps = gapped_panelists()
    for n in sorted(gaps):
        if (PANEL / f"{n}.md").is_file():
            print(f"warning: {n} is gapped in the run log; its file is ignored")
    panels = {n: load_panel(PANEL / f"{n}.md") for n in PANELISTS
              if n not in gaps and (PANEL / f"{n}.md").is_file()}
    missing = [n for n in PANELISTS if n not in panels]
    rows, reasons = [], {}
    for i in shortlist:
        f = ideas[i]
        prod = f.get("Product", "")
        m = re.match(r"^(.*?)\s*\((internal|external)\)\s*$", prod)
        row = {"idea_id": i, "title": f["title"], "product": m.group(1) if m else prod,
               "internal_or_external": m.group(2) if m else "unknown",
               "profile": f.get("Profile", "").strip(), "lens": f.get("Lens", "").strip()}
        crit, overalls, users = [], [], []
        reasons[i] = {}
        for name, (pre, criteria) in PANELISTS.items():
            sc = panels.get(name, ({}, []))[0]
            for c in criteria:
                v = sc.get((i, c), (None,))[0]
                row[f"{pre}_{c}"] = blank(v)
                if v is not None:
                    crit.append(v)
            ov = sc.get((i, "overall"))
            row[f"overall_{pre}"] = blank(ov[0] if ov else None)
            if ov:
                overalls.append(ov[0])
                reasons[i][pre] = ov
        usc = panels.get("user-panelist", ({}, []))[0]
        for p in PROFILES:
            v = usc.get((i, f"would_use_{p}"), (None,))[0]
            row[f"user_would_use_{p}"] = blank(v)
            if v is not None:
                users.append(v)
        tgt = usc.get((i, f"would_use_{row['profile']}"), (None,))[0]
        row["user_would_use_target"] = blank(tgt)
        if tgt is not None:
            crit.append(tgt)
        row["total"] = sum(crit)
        row["overall_mean"] = f"{sum(overalls) / len(overalls):.2f}" if overalls else ""
        row["top3_votes"] = sum(1 for _, t in panels.values() if i in t)
        spread = max(overalls) - min(overalls) if overalls else None
        row["overall_spread"] = blank(spread)
        row["audience_spread"] = blank(max(users) - min(users) if users else None)
        row["disagreement_flag"] = "yes" if spread is not None and spread >= 3 else "no"
        rows.append(row)
    rows.sort(key=lambda r: (-r["total"], -float(r["overall_mean"] or 0), -r["top3_votes"]))
    return rows, reasons, missing


def write(rows, reasons):
    with open(PANEL / "scoreboard.csv", "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=COLS)
        w.writeheader()
        w.writerows(rows)
    flagged = [r for r in rows if r["disagreement_flag"] == "yes"]
    out = ["No idea had a spread of 3 or more."] if not flagged else ["# Panel disagreements", ""]
    labels = {"judge": "Judge", "pm": "Amazon PM", "arch": "AWS architect",
              "vc": "VC skeptic", "user": "User"}
    for r in flagged:
        out += [f"## {r['idea_id']} — {r['title']}", "",
                f"Overall spread {r['overall_spread']} (mean {r['overall_mean']}).", ""]
        for pre, label in labels.items():
            if pre in reasons[r["idea_id"]]:
                s, why = reasons[r["idea_id"]][pre]
                out.append(f"- {label}: {s} — {why}")
            else:
                out.append(f"- {label}: gapped")
        out.append("")
    (PANEL / "disagreements.md").write_text("\n".join(out).rstrip() + "\n", encoding="utf-8", newline="\n")
    return flagged


def main():
    rows, reasons, missing = build()
    flagged = write(rows, reasons)
    print(f"scoreboard: {len(rows)} ideas; flagged {[r['idea_id'] for r in flagged]}; "
          f"missing panelists {missing or 'none'}")
    for r in rows:
        print(f"  {r['idea_id']} total {r['total']} mean {r['overall_mean']} "
              f"top3 {r['top3_votes']} spread {r['overall_spread']}")


if __name__ == "__main__":
    main()

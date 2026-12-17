"""Verification tool for the Amazon research pipeline (plan 2026-12-11-amazon-research).

Implements docs/plans/2026-12-11-amazon-research/contracts.md. If the contract and
this script disagree, the contract wins and this script is fixed.

    uv run python scripts/verify.py status
    uv run python scripts/verify.py log "<scope>" <status> "<detail>"
    uv run python scripts/verify.py agent <name> [--mark] [--attempt N] [--mode M] [--notes T]
    uv run python scripts/verify.py phase <N> [--mark] [--notes T] [--gapped a,b] [--launch-mode M]

Exit 0 on pass, 1 with reasons on failure.
"""
from __future__ import annotations

import argparse
import csv
import datetime
import hashlib
import io
import json
import math
import os
import pathlib
import random
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
PLAN = ROOT / "docs/plans/2026-12-11-amazon-research"
CK = ROOT / "evidence/workspace/checkpoints"
WS = ROOT / "evidence/workspace"
VER = WS / "verification"

# ---------------------------------------------------------------- C§2 findings
REQUIRED = ("id", "claim", "category", "internal_or_external",
            "evidence_url", "source_date", "confidence", "notes")
ORCHESTRATOR_KEYS = {"verdict", "verdict_ref"}
PREFIX = {"product-mapper": "PM", "eng-blog-miner": "EB", "deals-analyst": "DL",
          "market-quant": "MQ", "capex-analyst": "CX",
          "competitor-analyst": "CA", "winners-analyst": "WA"}
AGENT_OF_PREFIX = {v: k for k, v in PREFIX.items()}
FOLDER = {"product-mapper": "products", "eng-blog-miner": "eng_blogs", "deals-analyst": "deals",
          "market-quant": "stock", "capex-analyst": "capex", "competitor-analyst": "competitors",
          "winners-analyst": "winners"}
RESEARCH = list(PREFIX)
WEB_AGENTS = ["product-mapper", "eng-blog-miner", "deals-analyst", "competitor-analyst",
              "winners-analyst"]
CODE_MODULE = {"market-quant": "stock", "capex-analyst": "capex"}
PANELISTS = ["judge-panelist", "amazon-pm-panelist", "aws-architect-panelist",
             "vc-skeptic-panelist", "user-panelist"]
ALL_AGENTS = RESEARCH + ["fact-checker"] + PANELISTS
KINDS = {
    "product-mapper": {"launch", "expansion", "announcement", "deprecation"},
    "eng-blog-miner": {"pain_point", "scaling_problem", "internal_tool", "practice"},
    "deals-analyst": {"acquisition", "investment", "partnership", "gap_signal"},
    "market-quant": {"return", "drawdown", "earnings_move", "large_move"},
    "capex-analyst": {"capex", "tech_infra", "segment_mix", "trend"},
    "competitor-analyst": {"ahead", "behind", "parity", "white_space", "user_pain"},
    "winners-analyst": {"winner", "pattern", "loss_reason", "rubric"},
}
DOMAINS = {"cloud", "ai", "retail", "logistics", "ads", "devices", "assistants",
           "media", "payments", "health", "devtools", "internal_ops", "finance",
           "hackathon", "other"}
DATE = re.compile(r"\d{4}-\d{2}(-\d{2})?")
BASES = re.compile(r"Inference: from ([A-Z]{2}-\d{3}(?:; ?[A-Z]{2}-\d{3})*)")
INFERENCE_KINDS = {"gap_signal", "white_space", "pattern"}
ID_RE = re.compile(r"\b(PM|EB|DL|MQ|CX|CA|WA)-\d{3}\b")


def valid_date(s):
    if not DATE.fullmatch(s):
        return False
    try:
        datetime.date.fromisoformat(s if len(s) == 10 else s + "-01")
        return True
    except ValueError:
        return False


def base_ids(notes):
    m = BASES.match(notes)
    return re.split(r"; ?", m.group(1)) if m else []


def validate_findings(path, agent):
    """Return (errors, records). Copied from contracts.md section 2."""
    errors, records, seen = [], [], set()
    with open(path, encoding="utf-8") as fh:
        lines = fh.read().splitlines()
    for n, line in enumerate(lines, 1):
        if not line.strip():
            continue
        try:
            rec = json.loads(line)
        except json.JSONDecodeError as exc:
            errors.append(f"line {n}: not JSON ({exc.msg})")
            continue
        if not isinstance(rec, dict):
            errors.append(f"line {n}: not a JSON object")
            continue
        missing = [k for k in REQUIRED if k not in rec]
        extra = set(rec) - set(REQUIRED) - ORCHESTRATOR_KEYS
        if missing or extra:
            errors.append(f"line {n}: missing {missing}, extra {sorted(extra)}")
            continue
        if not all(isinstance(rec[k], str) for k in REQUIRED):
            errors.append(f"line {n}: every value must be a string")
            continue
        rid = rec["id"]
        if not re.fullmatch(rf"{PREFIX[agent]}-\d{{3}}", rid):
            errors.append(f"line {n}: bad id {rid!r}")
        if rid in seen:
            errors.append(f"line {n}: duplicate id {rid}")
        seen.add(rid)
        kind, _, domain = rec["category"].partition(":")
        if kind not in KINDS[agent] or domain not in DOMAINS:
            errors.append(f"{rid}: bad category {rec['category']!r}")
        allowed_io = {"internal", "external"} | ({"n/a"} if agent != "product-mapper" else set())
        if rec["internal_or_external"] not in allowed_io:
            errors.append(f"{rid}: bad internal_or_external")
        if rec["confidence"] not in {"high", "medium", "low"}:
            errors.append(f"{rid}: bad confidence")
        if "verdict" in rec and rec["verdict"] not in {"confirmed", "corrected"}:
            errors.append(f"{rid}: bad verdict")
        if not rec["claim"].strip():
            errors.append(f"{rid}: empty claim")
        if rec["claim"].startswith("UNVERIFIED:"):
            if rec["confidence"] != "low":
                errors.append(f"{rid}: UNVERIFIED claims must have confidence low")
        else:
            if not rec["evidence_url"].startswith(("http://", "https://")):
                errors.append(f"{rid}: evidence_url must be an http(s) URL")
            if not valid_date(rec["source_date"]):
                errors.append(f"{rid}: source_date must be a real YYYY-MM-DD or YYYY-MM")
        records.append(rec)
    by_id = {r["id"]: r for r in records}
    for r in records:
        is_inference = r["notes"].startswith("Inference:")
        if r["category"].partition(":")[0] in INFERENCE_KINDS and not is_inference:
            errors.append(f"{r['id']}: this kind needs notes starting 'Inference: from <ids>'")
        if is_inference:
            bases = base_ids(r["notes"])
            bad = [b for b in bases if b not in by_id or b == r["id"]
                   or by_id[b]["claim"].startswith("UNVERIFIED:")
                   or by_id[b]["notes"].startswith("Inference:")]
            if not bases or bad:
                errors.append(f"{r['id']}: Inference bases must be existing sourced, non-Inference ids")
    unverified = sum(r["claim"].startswith("UNVERIFIED:") for r in records)
    if records and unverified > 0.2 * len(records):
        errors.append(f"{unverified} of {len(records)} lines are UNVERIFIED (max 20%)")
    if not records:
        errors.append("no findings")
    return errors, records


def is_unverified(rec):
    return rec["claim"].startswith("UNVERIFIED:")


# ---------------------------------------------------------------- C§9 selection
MONTH = (r"(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?"
         r"|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?")
STRIP = re.compile(
    r"\b\d{4}-\d{2}(-\d{2})?\b"
    r"|\b\d{1,2}(?:st|nd|rd|th)?\s+" + MONTH + r"(?:,?\s+(?:19|20)\d{2})?\b"
    r"|\b" + MONTH + r"\s+\d{1,2}(?:st|nd|rd|th)?\b(?:,?\s+(?:19|20)\d{2}\b)?"
    r"|\b\d{4}Q[1-4]\b"
    r"|\b(19|20)\d{2}\b"
    r"|\b\d+(\.\d+){2,}\b"
    r"|\b(?!(?:USD|INR|Rs)\d)[A-Za-z][\w+-]*\d[\w.+-]*")
ALWAYS_NUMERIC = {"market-quant", "capex-analyst"}


def is_numeric(claim):
    return re.search(r"\d", STRIP.sub(" ", claim)) is not None


def claim_sha(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:12]


def select(agent, records, struggle_ids):
    live = {r["id"]: r for r in records if not r["claim"].startswith("UNVERIFIED:")}
    numeric = sorted(i for i, r in live.items()
                     if agent in ALWAYS_NUMERIC or is_numeric(r["claim"]))
    pool = sorted(i for i in live if i not in set(numeric))
    sample = sorted(random.Random(f"2026-12-11:{agent}").sample(pool, math.ceil(0.3 * len(pool))))
    struggle = sorted(i for i in struggle_ids if i in live)
    chosen = set(numeric) | set(sample) | set(struggle)
    bases = {b for i in chosen for b in base_ids(live[i]["notes"]) if b in live}
    return {"numeric": numeric, "sample": sample, "struggle_map": struggle,
            "inference_base": sorted(bases - chosen)}


# ---------------------------------------------------------------- helpers
def rel(p):
    return pathlib.Path(p).resolve().relative_to(ROOT).as_posix()


def nonempty(p):
    p = pathlib.Path(p)
    return p.is_file() and p.stat().st_size > 0


def read(p):
    return pathlib.Path(p).read_text(encoding="utf-8")


def words(text):
    return len(text.split())


def h2_headings(text):
    return [line[3:].strip() for line in text.splitlines() if line.startswith("## ")]


def section(text, heading, level=2):
    """Return the body under '<#*level> heading' up to the next heading of same or higher level."""
    marks = "#" * level
    lines = text.splitlines()
    out, on = [], False
    for line in lines:
        m = re.match(r"^(#+) ", line)
        if on and m and len(m.group(1)) <= level:
            break
        if on:
            out.append(line)
        if line.strip() == f"{marks} {heading}":
            on = True
    return "\n".join(out) if on else None


def read_csv(p):
    with open(p, encoding="utf-8", newline="") as fh:
        rows = list(csv.reader(fh))
    if not rows:
        return [], []
    return rows[0], [dict(zip(rows[0], r)) for r in rows[1:] if any(c.strip() for c in r)]


def load_json(p, default=None):
    try:
        return json.loads(read(p))
    except (OSError, json.JSONDecodeError):
        return default


def utc_now():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def progress_lines():
    p = CK / "progress.md"
    if not p.is_file():
        return []
    out = []
    scope_re = re.compile(r"^(session|phase \d|agent [a-z-]+)$")
    for line in read(p).splitlines():
        parts = [x.strip() for x in line.split(" | ")]
        if len(parts) != 4:
            continue
        ts, scope, status, detail = parts
        if not scope_re.match(scope) or status not in LOG_STATUS:
            continue
        out.append({"ts": ts, "scope": scope, "status": status, "detail": detail, "raw": line})
    return out


LOG_STATUS = {"start", "done", "fail", "retry", "gap", "resume", "note"}


def gap_agents(quality=None):
    """Agents with a 'gap' line. quality=True: only quality gaps; False: only non-quality.

    A gap is cleared by a later 'done' line for the same agent whose detail starts with
    'gap cleared' (written only after a user-approved rerun passes and is marked)."""
    state = {}
    for e in progress_lines():
        if not e["scope"].startswith("agent "):
            continue
        name = e["scope"][6:]
        if e["status"] == "gap":
            state[name] = "quality" if e["detail"].lower().startswith("quality") else "plain"
        elif e["status"] == "done" and e["detail"].lower().startswith("gap cleared"):
            state.pop(name, None)
    out = [n for n, kind in state.items()
           if quality is None or (kind == "quality") == quality]
    return sorted(set(out))


def phase2_gapped():
    m = load_json(CK / "phase-2.done", {}) or {}
    return list(m.get("gapped_agents", []))


def phase6_gapped():
    m = load_json(CK / "phase-6.done", {}) or {}
    return list(m.get("gapped_agents", []))


def findings_path(agent):
    return WS / FOLDER[agent] / "findings.jsonl"


def load_live():
    """id -> record for every live finding of every research agent."""
    live = {}
    for a in RESEARCH:
        p = findings_path(a)
        if p.is_file():
            for line in read(p).splitlines():
                if line.strip():
                    try:
                        r = json.loads(line)
                        live[r["id"]] = r
                    except (json.JSONDecodeError, KeyError, TypeError):
                        pass
    return live


def load_verdicts():
    p = VER / "verdicts.jsonl"
    out = []
    if p.is_file():
        for line in read(p).splitlines():
            if line.strip():
                try:
                    v = json.loads(line)
                    v["round"] = int(v.get("round", 0))
                    out.append(v)
                except (json.JSONDecodeError, ValueError, TypeError):
                    pass
    return out


NUM_RE = re.compile(r"(?<![\d.,])\d+(?:[.,]\d+)*(?![\d])")


def has_numbers(claim, corrected):
    """True if every whole number token of `corrected` is a whole number token of `claim`."""
    nums = NUM_RE.findall(corrected)
    toks = set(NUM_RE.findall(claim))
    return bool(nums) and all(n in toks for n in nums)


def verdict_applies(v, claim):
    if v.get("claim_sha") == claim_sha(claim):
        return True
    if v.get("verdict") == "corrected" and v.get("corrected_claim"):
        if claim == v["corrected_claim"]:
            return True
        if v.get("claim_id", "")[:2] in ("MQ", "CX"):
            return has_numbers(claim, v["corrected_claim"])
    return False


def correction_pending(v, claim):
    """MQ/CX corrected verdict that applies only by sha: the code fix and refresh are still due."""
    if not v or v.get("verdict") != "corrected" or v.get("claim_id", "")[:2] not in ("MQ", "CX"):
        return False
    if claim == v.get("corrected_claim"):
        return False
    return not has_numbers(claim, v.get("corrected_claim", ""))


def applicable_verdict(cid, claim, verdicts):
    """Latest applicable verdict (highest round, then latest line) or None."""
    best = None
    for i, v in enumerate(verdicts):
        if v.get("claim_id") != cid or not verdict_applies(v, claim):
            continue
        key = (int(v.get("round", 0)), i)
        if best is None or key >= best[0]:
            best = (key, v)
    return best[1] if best else None


def eligible(cid, live, verdicts):
    r = live.get(cid)
    if r is None or is_unverified(r):
        return False
    v = applicable_verdict(cid, r["claim"], verdicts)
    return (v is not None and v.get("verdict") in ("confirmed", "corrected")
            and not correction_pending(v, r["claim"]))


def citable(cid, live, verdicts):
    """C§13: live, not UNVERIFIED, latest verdict not unsupported/not_checked."""
    r = live.get(cid)
    if r is None or is_unverified(r):
        return False
    v = applicable_verdict(cid, r["claim"], verdicts)
    if correction_pending(v, r["claim"]):
        return False
    return v is None or v.get("verdict") in ("confirmed", "corrected")


def cache_urls(agent):
    """Normalised URLs present in an agent's raw caches (url: lines and _index.jsonl)."""
    urls = set()
    dirs = [ROOT / "evidence/data/raw" / agent]
    if agent in FOLDER:
        dirs.append(WS / FOLDER[agent] / "parts" / "raw")
    for d in dirs:
        if not d.is_dir():
            continue
        for f in d.rglob("*"):
            if not f.is_file():
                continue
            if f.name == "_index.jsonl":
                for line in f.read_text(encoding="utf-8", errors="replace").splitlines():
                    try:
                        urls.add(norm_url(json.loads(line)["url"]))
                    except (json.JSONDecodeError, KeyError, TypeError):
                        pass
            elif f.suffix == ".md":
                with f.open(encoding="utf-8", errors="replace") as fh:
                    for _ in range(3):
                        line = fh.readline()
                        if line.startswith("url:"):
                            urls.add(norm_url(line[4:].strip()))
    return urls


def norm_url(u):
    return u.split("#", 1)[0].rstrip("/")


def strip_scheme(u):
    u = re.sub(r"^https?://", "", u)
    return re.sub(r"^www\.", "", u)


EB_GROUPS = [("architecture_blog", "aws.amazon.com/blogs/architecture/"),
             ("opensource_blog", "aws.amazon.com/blogs/opensource/"),
             ("builders_library", "aws.amazon.com/builders-library/"),
             ("amazon_science", "amazon.science/"),
             ("whats_new", "aws.amazon.com/about-aws/whats-new/"),
             ("reinvent", "reinvent.awsevents.com/")]


def eb_group(rec):
    u = strip_scheme(rec["evidence_url"])
    for g, pre in EB_GROUPS:
        if u.startswith(pre):
            return g
    m = re.search(r"group: ?([a-z_]+)", rec["notes"])
    if m and m.group(1) in dict(EB_GROUPS):
        return m.group(1)
    return None


def plotly_trace_names(html_path):
    text = read(html_path)
    return set(re.findall(r'"name":\s*"([^"]+)"', text))


def run_cli(module):
    env = dict(os.environ, PYTHONIOENCODING="utf-8")
    r = subprocess.run(["uv", "run", "python", "-m", "pipeline.cli", "run", "--only", module],
                       cwd=ROOT, capture_output=True, text=True, encoding="utf-8",
                       errors="replace", env=env)
    return r.returncode, (r.stderr or "")[-800:]


# ---------------------------------------------------------------- C§3 summary
SUMMARY_HEADINGS = ["Takeaways", "Gaps", "Failed sources", "Skills invoked"]


def agent_skills(agent):
    """Skill names listed in the agent definition's '## Skills...' section."""
    p = ROOT / ".claude/agents" / f"{agent}.md"
    if not p.is_file():
        return []
    t = read(p)
    m = re.search(r"^## Skills?[^\n]*\n(.*?)(?=^## )", t, re.S | re.M)
    if not m:
        return []
    names = []
    for line in m.group(1).splitlines():
        mm = re.match(r"^\s*(?:\d+\.|-)\s+`([a-z0-9:-]+)`", line)
        if mm:
            names.append(mm.group(1))
    return names


def check_summary(path, agent=None):
    errs = []
    if not nonempty(path):
        return [f"missing file: {rel(path)}"]
    t = read(path)
    if words(t) > 450:
        errs.append(f"summary has {words(t)} words (max 450)")
    if h2_headings(t) != SUMMARY_HEADINGS:
        errs.append(f"summary headings must be exactly {SUMMARY_HEADINGS}, got {h2_headings(t)}")
        return errs
    if not (section(t, "Failed sources") or "").strip():
        errs.append("summary: '## Failed sources' is empty (list URL and reason, or 'none')")
    sk = section(t, "Skills invoked") or ""
    for name in agent_skills(agent) if agent else []:
        short = name.split(":")[-1]
        ok = re.compile(r"(?<!not )(?<!never )\binvoked\b|\bfallback[.:]\s*\S")
        if not any(short in line and ok.search(line) for line in sk.splitlines()):
            errs.append(f"summary: skill {name} not recorded as invoked or fallback")
    return errs


# ---------------------------------------------------------------- C§6 per agent
def in_window(d, lo="2025-12-11", hi="2026-12-11"):
    if len(d) == 7:
        return lo[:7] <= d <= hi[:7]
    return lo <= d <= hi


def check_research_agent(agent, run_code=True):
    folder = WS / FOLDER[agent]
    errs = []
    fp = folder / "findings.jsonl"
    if not nonempty(fp):
        return [f"missing file: {rel(fp)}"]
    ferrs, recs = validate_findings(fp, agent)
    errs += ferrs
    errs += check_summary(folder / "summary.md", agent)
    ok = [r for r in recs if not is_unverified(r)]
    n = len(ok)

    def need(k):
        if n < k:
            errs.append(f"thin: {n} sourced findings, need {k}")

    if agent in WEB_AGENTS:
        urls = {norm_url(r["evidence_url"]) for r in ok}
        cached = cache_urls(agent)
        hit = sum(1 for u in urls if u in cached)
        if urls and hit < 0.8 * len(urls):
            errs.append(f"cache coverage {hit}/{len(urls)} distinct evidence_url values (need 80%)")
    if agent == "product-mapper":
        need(25)
        ios = {r["internal_or_external"] for r in ok}
        if not {"internal", "external"} <= ios:
            errs.append("thin: need both internal and external findings")
        inw = sum(1 for r in ok if in_window(r["source_date"]))
        if ok and inw < 0.8 * n:
            errs.append(f"only {inw}/{n} source_date values in 2025-12-11..2026-12-11 (need 80%)")
    elif agent == "eng-blog-miner":
        need(20)
        groups = {eb_group(r) for r in ok} - {None}
        if len(groups) < 4:
            errs.append(f"thin: findings from {len(groups)} source groups {sorted(groups)}, need 4")
    elif agent == "deals-analyst":
        need(10)
        if not any(r["category"].startswith("gap_signal:") for r in ok):
            errs.append("thin: need at least one gap_signal")
        if not any(strip_scheme(r["evidence_url"]).split("/")[0].endswith("sec.gov") for r in ok):
            errs.append("thin: need at least one evidence_url on sec.gov")
    elif agent == "market-quant":
        need(8)
        errs += check_stock_files(folder)
        for f in ("pipeline/sources/stock.py", "pipeline/analysis/stock_analysis.py"):
            if not nonempty(ROOT / f):
                errs.append(f"missing file: {f}")
        if run_code and not errs:
            code, tail = run_cli("stock")
            if code != 0:
                errs.append(f"pipeline.cli run --only stock exited {code}: {tail}")
    elif agent == "capex-analyst":
        need(8)
        errs += check_capex_files(folder)
        for f in ("pipeline/sources/edgar.py", "pipeline/analysis/capex.py"):
            if not nonempty(ROOT / f):
                errs.append(f"missing file: {f}")
        if run_code and not errs:
            code, tail = run_cli("capex")
            if code != 0:
                errs.append(f"pipeline.cli run --only capex exited {code}: {tail}")
    elif agent == "competitor-analyst":
        need(24)
        doms = {r["category"].partition(":")[2] for r in ok}
        miss = {"cloud", "retail", "media", "assistants", "devices", "ads"} - doms
        if miss:
            errs.append(f"thin: missing domains {sorted(miss)}")
        seas = [r for r in ok if r["category"].startswith("user_pain:")
                and re.search(r"India: seasonal \((christmas_new_year|wedding_season|fog_cold_north|other_festive)\)", r["notes"])]
        scen = {re.search(r"India: seasonal \((\w+)\)", r["notes"]).group(1) for r in seas}
        if len(seas) < 6 or len(scen & {"christmas_new_year", "wedding_season", "fog_cold_north"}) < 2:
            errs.append(f"thin: {len(seas)} seasonal India lines covering {sorted(scen)}; need 6 covering 2 of the first three scenarios")
        errs += check_matrix(folder / "matrix.csv", {r["id"] for r in recs})
    elif agent == "winners-analyst":
        need(10)
        errs += check_winners(folder)
    return errs


def need_cols(path, cols):
    if not nonempty(path):
        return [f"missing file: {rel(path)}"], []
    header, rows = read_csv(path)
    miss = [c for c in cols if c not in [h.strip() for h in header]]
    if miss:
        return [f"{rel(path)}: missing columns {miss}"], rows
    if not rows:
        return [f"{rel(path)}: no data rows"], rows
    return [], rows


TICKERS = ["AMZN", "MSFT", "GOOGL", "META", "WMT", "SHOP"]


STOCK_START, STOCK_END = "2025-12-10", "2026-12-10"


def empty_cells(path, rows):
    for i, r in enumerate(rows, 2):
        if any((v is None or not str(v).strip()) for v in r.values()):
            return [f"{rel(path)} row {i}: empty cell (use 'unknown')"]
    return []


def expected_reaction(ann, rtime, cal):
    """Same session if released before 16:00 ET on a trading day, else the next session."""
    if ann in cal and rtime < "16:00":
        return ann
    later = [d for d in cal if d > ann]
    return later[0] if later else None


def check_stock_content(folder):
    errs = []
    _, prices = read_csv(folder / "prices.csv")
    _, metrics = read_csv(folder / "metrics.csv")
    _, lm = read_csv(folder / "large_moves.csv")
    _, em = read_csv(folder / "earnings_moves.csv")
    for name, rows in (("prices.csv", prices), ("metrics.csv", metrics), ("large_moves.csv", lm),
                       ("earnings_moves.csv", em)):
        errs += empty_cells(folder / name, rows)
    dates = sorted({r["date"] for r in prices})
    if dates and (dates[0] != STOCK_START or dates[-1] != STOCK_END):
        errs.append(f"prices.csv: window must be {STOCK_START} to {STOCK_END}, got {dates[0]} to {dates[-1]}")
    for r in metrics:
        if r["start_date"] != STOCK_START or r["end_date"] != STOCK_END:
            errs.append(f"metrics.csv {r['ticker']}: window must be {STOCK_START} to {STOCK_END}")
    if {r["confidence"] for r in lm} - {"high", "medium", "low"}:
        errs.append("large_moves.csv: bad confidence values")
    cal = sorted({r["date"] for r in prices if r["ticker"] == "AMZN"})
    for r in em:
        if r["ticker"] != "AMZN":
            continue
        want = expected_reaction(r["announcement_date"], r["release_time_et"], cal)
        if r["reaction_date"] != want:
            errs.append(f"earnings_moves.csv AMZN {r['announcement_date']}: reaction_date "
                        f"{r['reaction_date']} breaks the reaction-day rule (expected {want})")
    amzn = [(d, float(r["adj_close"])) for d, r in sorted((r["date"], r) for r in prices if r["ticker"] == "AMZN")]
    thr = {float(r["threshold"]) for r in lm if r["ticker"] == "AMZN"}
    if thr:
        th = min(thr)
        listed = {r["date"] for r in lm if r["ticker"] == "AMZN"}
        for (d0, p0), (d1, p1) in zip(amzn, amzn[1:]):
            if abs(p1 / p0 - 1) >= th + 5e-4 and d1 not in listed:
                errs.append(f"large_moves.csv: AMZN large move on {d1} not listed")
    h = folder / "amzn_vs_peers.html"
    if h.is_file() and re.search(r"<script[^>]+src=[\"']https?://", read(h)):
        errs.append("amzn_vs_peers.html loads scripts from the web (must open offline)")
    return errs


def check_stock_files(folder):
    errs = []
    e, _ = need_cols(folder / "prices.csv", ["date", "ticker", "adj_close"])
    errs += e
    e, rows = need_cols(folder / "metrics.csv", ["ticker", "start_date", "end_date", "total_return",
                                                 "max_drawdown", "drawdown_peak_date",
                                                 "drawdown_trough_date", "ann_volatility"])
    errs += e
    if not e and not set(TICKERS) <= {r["ticker"] for r in rows}:
        errs.append("metrics.csv: need all six tickers")
    e, rows = need_cols(folder / "large_moves.csv", ["date", "ticker", "daily_return", "peer_avg_return",
                                                     "threshold", "event", "event_type", "event_url",
                                                     "confidence"])
    errs += e
    if not e:
        bad = {r["event_type"] for r in rows} - {"earnings", "filing", "news", "market_wide", "unexplained"}
        if bad:
            errs.append(f"large_moves.csv: bad event_type {sorted(bad)}")
    e, rows = need_cols(folder / "earnings_moves.csv", ["ticker", "announcement_date", "release_time_et",
                                                        "reaction_date", "reaction_return", "source",
                                                        "source_url"])
    errs += e
    if not e and not any(r["ticker"] == "AMZN" for r in rows):
        errs.append("earnings_moves.csv: AMZN rows required")
    h = folder / "amzn_vs_peers.html"
    if not nonempty(h):
        errs.append(f"missing file: {rel(h)}")
    else:
        miss = set(TICKERS) - plotly_trace_names(h)
        if miss:
            errs.append(f"amzn_vs_peers.html: missing traces {sorted(miss)}")
    if not errs:
        errs += check_stock_content(folder)
    return errs


def check_capex_files(folder):
    errs = []
    cols = ["fiscal_quarter", "period_start", "period_end", "metric", "segment", "value_usd",
            "basis", "concept", "accession", "source_url"]
    e, rows = need_cols(folder / "capex_quarterly.csv", cols)
    errs += e
    segs = set()
    if not e:
        qs = set()
        for r in rows:
            if not re.fullmatch(r"\d{4}Q[1-4]", r["fiscal_quarter"]):
                errs.append(f"capex_quarterly.csv: bad fiscal_quarter {r['fiscal_quarter']!r}")
                break
            qs.add(r["fiscal_quarter"])
            if r["metric"] not in {"capex_total", "pe_additions", "tech_infra"}:
                errs.append(f"capex_quarterly.csv: bad metric {r['metric']!r}")
                break
            if r["segment"] not in {"total", "north_america", "international", "aws", "corporate", "other"}:
                errs.append(f"capex_quarterly.csv: bad segment {r['segment']!r}")
                break
            if r["basis"] not in {"reported", "derived_ytd", "derived_fy"}:
                errs.append(f"capex_quarterly.csv: bad basis {r['basis']!r}")
                break
        if len(qs) < 4:
            errs.append(f"capex_quarterly.csv: {len(qs)} fiscal quarters, need 4")
        segs = {r["segment"] for r in rows if r["metric"] == "pe_additions"}
    h = folder / "capex_by_segment.html"
    if not nonempty(h):
        errs.append(f"missing file: {rel(h)}")
    elif not e:
        names = plotly_trace_names(h)
        if segs:
            miss = segs - names
            if miss:
                errs.append(f"capex_by_segment.html: missing traces {sorted(miss)}")
        elif "total" not in names:
            errs.append("capex_by_segment.html: need a 'total' trace when no segment split exists")
    return errs


def check_matrix(path, ids):
    e, rows = need_cols(path, ["category", "dimension", "competitor", "amazon_position", "evidence_ids"])
    if e:
        return e
    errs = []
    for i, r in enumerate(rows, 2):
        if r["category"] not in {"cloud", "retail", "media", "assistants", "devices", "ads"}:
            errs.append(f"matrix.csv row {i}: bad category {r['category']!r}")
        if r["amazon_position"] not in {"ahead", "behind", "parity", "unclear"}:
            errs.append(f"matrix.csv row {i}: bad amazon_position")
        eids = [x.strip() for x in r["evidence_ids"].split(";") if x.strip()]
        if not eids or any(x not in ids for x in eids):
            errs.append(f"matrix.csv row {i}: evidence_ids must be existing CA- ids")
    return errs[:10]


PROJ_COLS = ["project_id", "project_name", "event", "event_date", "source_tier", "placing",
             "idea_one_line", "aws_services", "oss_tools", "aws_centrality", "existing_or_new",
             "existing_product", "ui_polish", "demo_format", "demo_length_sec", "deployment",
             "team_size", "repo_url", "demo_url", "evidence_url", "notes"]
PLAYBOOK_HEADINGS = ["Recurring patterns", "Winners vs honorable mentions", "How much AWS is enough",
                     "First 20 seconds of winning demos", "Why projects lose",
                     "Rubric notes for judge-panelist"]


def check_winners(folder):
    errs = []
    e, rows = need_cols(folder / "projects.csv", PROJ_COLS)
    errs += e
    N = len(rows)
    if not e:
        if not 15 <= N <= 25:
            errs.append(f"projects.csv: {N} rows, need 15 to 25")
        for r in rows:
            pid = r["project_id"]
            if not re.fullmatch(r"W(0[1-9]|1\d|2[0-5])", pid):
                errs.append(f"projects.csv: bad project_id {pid!r}")
            if r["source_tier"] not in {"1", "2", "3"}:
                errs.append(f"{pid}: bad source_tier")
            if r["aws_centrality"] not in {"core", "supporting", "token", "none"}:
                errs.append(f"{pid}: bad aws_centrality")
            if r["existing_or_new"] not in {"existing", "new"}:
                errs.append(f"{pid}: bad existing_or_new")
            if r["ui_polish"] not in {"rough_prototype", "clean", "production_like", "unknown"}:
                errs.append(f"{pid}: bad ui_polish")
            if r["deployment"] not in {"live", "local", "unknown"}:
                errs.append(f"{pid}: bad deployment")
            if not (r["event_date"] == "unknown" or re.fullmatch(r"\d{4}-\d{2}", r["event_date"])):
                errs.append(f"{pid}: bad event_date")
            for c in ("demo_length_sec", "team_size"):
                if not (r[c] == "unknown" or r[c].isdigit()):
                    errs.append(f"{pid}: bad {c}")
            if not r["evidence_url"].startswith(("http://", "https://")):
                errs.append(f"{pid}: evidence_url required")
    pb = folder / "winners_playbook.md"
    if not nonempty(pb):
        errs.append(f"missing file: {rel(pb)}")
        return errs
    errs += check_playbook(read(pb), N)
    return errs


def check_playbook(t, N):
    errs = []
    if words(t) > 700:
        errs.append(f"winners_playbook.md has {words(t)} words (max 700)")
    if h2_headings(t) != PLAYBOOK_HEADINGS:
        errs.append(f"winners_playbook.md headings must be {PLAYBOOK_HEADINGS}")
        return errs
    pats = section(t, "Recurring patterns") or ""
    plines = [l for l in pats.splitlines() if re.match(r"^\s*(?:[-*]|\d+\.)?\s*\**P\d+", l)]
    if not plines:
        errs.append("playbook: no P patterns")
    for l in plines:
        m = re.search(r"\((\d+)/(\d+)\)\W*$", l.strip())
        if not m:
            errs.append(f"playbook pattern must end with (n/N): {l.strip()[:60]}")
        elif int(m.group(2)) != N or int(m.group(1)) < 3:
            errs.append(f"playbook pattern count invalid (n>=3, N={N}): {l.strip()[:60]}")
    rub = section(t, "Rubric notes for judge-panelist") or ""
    rlines = [l for l in rub.splitlines() if re.match(r"^\s*(?:[-*]|\d+\.)?\s*\**R\d+", l)]
    if not 5 <= len(rlines) <= 8:
        errs.append(f"playbook: {len(rlines)} rubric notes, need 5 to 8")
    for l in rlines:
        if not (re.search(r"\(\d+/\d+\)", l) or re.search(r"https?://", l)):
            errs.append(f"rubric note needs (n/N) or a URL: {l.strip()[:60]}")
    return errs


def playbook_ids():
    p = WS / "winners/winners_playbook.md"
    ids = set()
    if p.is_file():
        for l in read(p).splitlines():
            m = re.match(r"^\s*(?:[-*]|\d+\.)?\s*\**([PR]\d+)", l)
            if m:
                ids.add(m.group(1))
    p = WS / "winners/projects.csv"
    if p.is_file():
        _, rows = read_csv(p)
        ids |= {r.get("project_id", "") for r in rows}
    return ids


# ---------------------------------------------------------------- C§8 struggle map
def parse_struggle(text):
    entries = {}
    cur = None
    insider = None
    for line in text.splitlines():
        m = re.match(r"^## (S\d{2}) — (.+)$", line)
        if m:
            cur = m.group(1)
            entries[cur] = {"title": m.group(2).strip(), "fields": {}}
            insider = None
            continue
        if line.startswith("## Insider notes"):
            cur, insider = None, []
            continue
        if line.startswith("## "):
            cur = None
            continue
        if cur:
            m = re.match(r"^- ([A-Za-z ]+): (.*)$", line)
            if m:
                entries[cur]["fields"][m.group(1).strip()] = m.group(2).strip()
        elif insider is not None and line.strip():
            insider.append(line.strip())
    return entries, insider


def struggle_evidence_ids(text):
    entries, _ = parse_struggle(text)
    ids = set()
    for e in entries.values():
        ids |= set(ID_RE_FULL.findall(e["fields"].get("Evidence", "")))
    return ids


ID_RE_FULL = re.compile(r"\b(?:PM|EB|DL|MQ|CX|CA|WA)-\d{3}\b")


def check_struggle(path, live, verdicts=None, after_phase4=False):
    if not nonempty(path):
        return [f"missing file: {rel(path)}"]
    t = read(path)
    errs = []
    entries, insider = parse_struggle(t)
    if len(entries) < 8:
        errs.append(f"struggle map has {len(entries)} entries, need 8")
    for sid, e in entries.items():
        f = e["fields"]
        for k in ("Area", "Struggle", "Evidence", "Amazon addressing", "Confidence"):
            if k not in f:
                errs.append(f"{sid}: missing '{k}:'")
        ids = ID_RE_FULL.findall(f.get("Evidence", ""))
        if not ids:
            errs.append(f"{sid}: no evidence ids")
        for i in ids:
            r = live.get(i)
            if r is None or is_unverified(r):
                errs.append(f"{sid}: evidence {i} is not a live sourced finding")
            elif after_phase4 and not eligible(i, live, verdicts or []):
                errs.append(f"{sid}: evidence {i} is not evidence-eligible")
        if ids and all(live.get(i, {}).get("notes", "").startswith("Inference:") for i in ids):
            errs.append(f"{sid}: rests only on Inference lines")
        if not re.match(r"^(yes|partly|no|unknown)\b", f.get("Amazon addressing", "")):
            errs.append(f"{sid}: 'Amazon addressing:' must start yes|partly|no|unknown")
    if insider is None:
        errs.append("struggle map: missing '## Insider notes'")
    else:
        placeholder = "_No insider notes yet (inputs/chirag_notes.md is empty)._"
        notes_empty = chirag_empty()
        if notes_empty and placeholder not in insider:
            errs.append("struggle map: insider notes placeholder missing")
        if not notes_empty:
            items = [l for l in insider if l.startswith("- ")]
            if not items or any("source: insider (unverified)" not in l for l in items):
                errs.append("struggle map: every insider note must be tagged 'source: insider (unverified)'")
    return errs


def chirag_empty():
    p = ROOT / "inputs/chirag_notes.md"
    if not p.is_file():
        return True
    t = re.sub(r"<!--.*?-->", "", read(p), flags=re.S)
    return not any(l.strip() and not l.lstrip().startswith("#") for l in t.splitlines())


# ---------------------------------------------------------------- C§9 fact-checker
VERDICT_KEYS = ["claim_id", "claim_sha", "agent", "round", "reasons", "verdict", "original_claim",
                "corrected_claim", "checked_url", "checked_source_date", "checked_at", "method", "note"]
REPORT_HEADINGS = ["Method", "Per-agent results", "Claims", "Unreachable",
                   "Zombie stats and made-up citations", "Not checked"]


def snapshot_records(rnd, agent):
    p = VER / "input" / f"r{rnd}" / f"{agent}.jsonl"
    if not p.is_file():
        return None
    return [json.loads(l) for l in read(p).splitlines() if l.strip()]


def round_info():
    """List of rounds from progress lines: [{round, kind, agents}] (from 'start | round N kind ...')."""
    rounds = {}
    for e in progress_lines():
        if e["scope"] == "agent fact-checker" and e["status"] == "start":
            m = re.match(r"round (\d+) (initial|rerun|refresh|idea)", e["detail"])
            if m:
                rounds[int(m.group(1))] = m.group(2)
    return rounds


def parse_ideas(text):
    ideas = {}
    cur = None
    for line in text.splitlines():
        m = re.match(r"^### (I\d{2}) — (.+)$", line)
        if m:
            cur = m.group(1)
            ideas[cur] = {"title": m.group(2).strip(), "fields": {}}
            continue
        if line.startswith("## ") or line.startswith("### "):
            cur = None
            continue
        if cur:
            m = re.match(r"^- ([A-Za-z ()]+): (.*)$", line)
            if m:
                ideas[cur]["fields"][m.group(1).strip()] = m.group(2).strip()
    sl = section(text, "Shortlist for panel") or ""
    shortlist = re.findall(r"\bI\d{2}\b", sl)
    return ideas, shortlist


def parse_profiles(text):
    profs = {}
    cur = None
    for line in text.splitlines():
        m = re.match(r"^## (P[1-4]) — (.+)$", line)
        if m:
            cur = m.group(1)
            profs[cur] = {"label": m.group(2).strip(), "fields": {}}
            continue
        if line.startswith("## "):
            cur = None
            continue
        if cur:
            m = re.match(r"^- ([A-Za-z ]+): (.*)$", line)
            if m:
                profs[cur]["fields"][m.group(1).strip()] = m.group(2).strip()
    return profs


def expand_ids(ev, struggle_entries):
    ids = set(ID_RE_FULL.findall(ev))
    for s in re.findall(r"\bS\d{2}\b", ev):
        if s in struggle_entries:
            ids |= set(ID_RE_FULL.findall(struggle_entries[s]["fields"].get("Evidence", "")))
    return ids


def recompute_selection(rnd, kind, agents):
    """Return {agent: {reason: [ids]}} recomputed from the round's snapshot."""
    snap = VER / "input" / f"r{rnd}"
    sm = snap / "struggle_map.md"
    s_text = read(sm) if sm.is_file() else ""
    out = {}
    if kind == "idea":
        entries, _ = parse_struggle(s_text)
        ids = set()
        ib, up = snap / "idea_bank.md", snap / "user_profiles.md"
        if ib.is_file():
            ideas, shortlist = parse_ideas(read(ib))
            for i in shortlist:
                if i in ideas:
                    ids |= expand_ids(ideas[i]["fields"].get("Evidence", ""), entries)
        if up.is_file():
            for p in parse_profiles(read(up)).values():
                ids |= expand_ids(p["fields"].get("Evidence", ""), entries)
        for i in sorted(ids):
            a = AGENT_OF_PREFIX[i[:2]]
            recs = snapshot_records(rnd, a) or []
            if any(r["id"] == i and not is_unverified(r) for r in recs):
                out.setdefault(a, {"numeric": [], "sample": [], "struggle_map": [],
                                   "inference_base": [], "idea": []})["idea"].append(i)
        return out
    s_ids = struggle_evidence_ids(s_text)
    for a in agents:
        recs = snapshot_records(rnd, a)
        if recs is None:
            continue
        sel = select(a, recs, s_ids)
        sel["idea"] = []
        out[a] = sel
    return out


def snapshot_agents(rnd):
    d = VER / "input" / f"r{rnd}"
    return sorted(p.stem for p in d.glob("*.jsonl") if p.stem in PREFIX) if d.is_dir() else []


def round_coverage(rnd, kind, verdicts, final_ok=True):
    """Errors for selected ids of round rnd lacking a verdict."""
    errs = []
    sel = recompute_selection(rnd, kind, snapshot_agents(rnd))
    for a, reasons in sel.items():
        recs = {r["id"]: r for r in (snapshot_records(rnd, a) or [])}
        ids = sorted({i for v in reasons.values() for i in v})
        for i in ids:
            claim = recs[i]["claim"]
            prior = [v for v in verdicts if v.get("claim_id") == i and int(v.get("round", 0)) <= rnd
                     and verdict_applies(v, claim)]
            if not prior:
                errs.append(f"round {rnd}: {i} selected but has no verdict")
                continue
            latest = max(prior, key=lambda v: int(v.get("round", 0)))
            if latest["verdict"] == "not_checked" and int(latest.get("round", 0)) < rnd:
                errs.append(f"round {rnd}: {i} was not_checked earlier and needs a verdict")
    return errs


def check_fact_checker():
    errs = []
    vp, sp, rp = VER / "verdicts.jsonl", VER / "selection.json", VER / "report.md"
    for p in (vp, sp, rp):
        if not nonempty(p):
            errs.append(f"missing file: {rel(p)}")
    if errs:
        return errs
    verdicts = []
    for n, line in enumerate(read(vp).splitlines(), 1):
        if not line.strip():
            continue
        try:
            v = json.loads(line)
        except json.JSONDecodeError:
            errs.append(f"verdicts.jsonl line {n}: not JSON")
            continue
        miss = [k for k in VERDICT_KEYS if k not in v]
        if miss:
            errs.append(f"verdicts.jsonl line {n}: missing {miss}")
            continue
        if v["verdict"] not in {"confirmed", "corrected", "unsupported", "not_checked"}:
            errs.append(f"verdicts.jsonl line {n}: bad verdict")
        if v["method"] not in {"page", "filing", "api", "search"}:
            errs.append(f"verdicts.jsonl line {n}: bad method")
        if not set(v["reasons"]) <= {"numeric", "sample", "struggle_map", "inference_base", "idea"}:
            errs.append(f"verdicts.jsonl line {n}: bad reasons")
        if v["verdict"] == "corrected" and not (
                v["corrected_claim"] and valid_date(str(v["checked_source_date"]))
                and str(v["checked_url"]).startswith(("http://", "https://"))):
            errs.append(f"verdicts.jsonl line {n}: corrected needs corrected_claim, an http(s) "
                        "checked_url and a real checked_source_date")
        if v["claim_id"][:2] not in AGENT_OF_PREFIX:
            errs.append(f"verdicts.jsonl line {n}: bad claim_id")
            continue
        if v["agent"] != AGENT_OF_PREFIX[v["claim_id"][:2]]:
            errs.append(f"verdicts.jsonl line {n}: agent does not match claim_id")
        if not isinstance(v["round"], int):
            errs.append(f"verdicts.jsonl line {n}: round must be an integer")
            continue
        if v["claim_sha"] != claim_sha(v["original_claim"]):
            errs.append(f"verdicts.jsonl line {n}: claim_sha is not sha256(original_claim)[:12]")
        if v["verdict"] != "corrected" and (v["corrected_claim"] or v["checked_source_date"]):
            errs.append(f"verdicts.jsonl line {n}: corrected_claim/checked_source_date must be '' unless corrected")
        verdicts.append(v)
    cached = cache_urls("fact-checker")
    for v in verdicts:
        if v.get("method") == "page" and norm_url(v.get("checked_url", "")) not in cached:
            errs.append(f"{v['claim_id']}: page verdict checked_url not cached in evidence/data/raw/fact-checker/")
    sel = load_json(sp, {}) or {}
    rounds_sel = {int(r["round"]): r for r in sel.get("rounds", [])}
    rounds = round_info()
    if not rounds:
        errs.append("no fact-check round started in progress.md")
    for rnd, kind in sorted(rounds.items()):
        if rnd not in rounds_sel:
            errs.append(f"selection.json: round {rnd} missing")
            continue
        errs += round_coverage(rnd, kind, verdicts)
    t = read(rp)
    heads = h2_headings(t)
    if heads != REPORT_HEADINGS:
        errs.append(f"report.md headings must be {REPORT_HEADINGS}, got {heads}")
    if not re.search(r"Pass rate", t):
        errs.append("report.md: header line with pass rate missing")
    return errs[:40]


def fail_rates(verdicts, live_snap_by_agent):
    """agent -> (fail_rate, checked) over verdicts applying to its latest snapshot."""
    out = {}
    for a, recs in live_snap_by_agent.items():
        c = u = 0
        for r in recs:
            v = applicable_verdict(r["id"], r["claim"], verdicts)
            if not v or v["verdict"] == "not_checked":
                continue
            if v["verdict"] == "unsupported" and v.get("note", "").startswith("unreachable"):
                continue
            c += 1
            u += v["verdict"] == "unsupported"
        out[a] = (u / c if c else 0.0, c)
    return out


def latest_snapshots():
    """agent -> records from the latest snapshot that covers it (initial/rerun/refresh rounds)."""
    out = {}
    rounds = round_info()
    for rnd in sorted(rounds):
        if rounds[rnd] == "idea":
            continue
        for a in snapshot_agents(rnd):
            out[a] = snapshot_records(rnd, a)
    return out


# ---------------------------------------------------------------- C§11 panelists
CRITERIA = {
    "judge-panelist": ["idea_impact", "built_on_aws", "design_usability", "likely_execution",
                       "demo_appeal", "overall"],
    "amazon-pm-panelist": ["problem_real", "gap_open", "amazon_would_care", "overall"],
    "aws-architect-panelist": ["stack_fit", "buildable", "low_risk", "overall"],
    "vc-skeptic-panelist": ["so_what", "differentiation", "survives_objection", "overall"],
}
PANEL_HEADER = ["idea_id", "criterion", "score", "reason", "evidence_ref", "evidence_check"]


def current_shortlist():
    p = WS / "ideation/idea_bank.md"
    if not p.is_file():
        return {}, []
    return parse_ideas(read(p))


def current_profiles():
    p = WS / "ideation/user_profiles.md"
    return parse_profiles(read(p)) if p.is_file() else {}


def panel_file(name):
    s = WS / "panel/staging" / f"{name}.md"
    return s if s.is_file() else WS / "panel" / f"{name}.md"


def parse_panel(text):
    m = re.search(r"## Scores\s*\n+```csv\s*\n(.*?)\n```", text, re.S)
    if not m:
        return None, []
    rows = list(csv.reader(io.StringIO(m.group(1))))
    return rows[0] if rows else [], [dict(zip(rows[0], r)) for r in rows[1:] if r]


def panel_top3(text):
    t = section(text, "Top 3") or ""
    return re.findall(r"^\s*\d+\.\s*(I\d{2})\b", t, re.M)


def check_panelist(name, path=None, shortlist=None, profiles=None, pb_ids=None):
    path = pathlib.Path(path) if path else panel_file(name)
    if not nonempty(path):
        return [f"missing file: {rel(path)}"]
    t = read(path)
    if shortlist is None:
        _, shortlist = current_shortlist()
    if profiles is None:
        profiles = sorted(current_profiles())
    errs = []
    if not t.startswith(f"# {name}"):
        errs.append(f"panel file must start '# {name}'")
    m = re.search(r"^Shortlist scored: (.+)$", t, re.M)
    if not m or set(re.findall(r"I\d{2}", m.group(1))) != set(shortlist):
        errs.append("'Shortlist scored:' must list exactly the shortlist")
    for h in ("Scores", "Top 3", "Evidence checks", "Skills invoked"):
        if section(t, h) is None:
            errs.append(f"missing section '## {h}'")
    if len(re.findall(r"```csv", t)) != 1:
        errs.append("## Scores needs exactly one fenced csv block")
    header, rows = parse_panel(t)
    if header is None:
        return errs + ["no csv block under ## Scores"]
    if header != PANEL_HEADER:
        errs.append(f"csv header must be {','.join(PANEL_HEADER)}")
        return errs
    crit = CRITERIA.get(name) or [f"would_use_{p}" for p in profiles] + ["overall"]
    got = {}
    for r in rows:
        key = (r.get("idea_id"), r.get("criterion"))
        if key in got:
            errs.append(f"duplicate row {key}")
        got[key] = r
        try:
            sc = int(r.get("score", ""))
            if not 1 <= sc <= 5:
                raise ValueError
        except ValueError:
            errs.append(f"{key}: score must be an integer 1 to 5")
            continue
        if r.get("evidence_check") not in {"ok", "weak", "broken", "not_checked"}:
            errs.append(f"{key}: bad evidence_check")
        if not (r.get("reason") or "").strip():
            errs.append(f"{key}: empty reason")
        if name == "judge-panelist":
            ref = (r.get("evidence_ref") or "").strip()
            if ref == "none":
                if sc != 3 or r.get("reason", "").strip() != "no calibration evidence":
                    errs.append(f"{key}: evidence_ref none only with score 3 and reason 'no calibration evidence'")
            else:
                refs = [x.strip() for x in ref.split(";") if x.strip()]
                known = pb_ids if pb_ids is not None else playbook_ids()
                if not refs or any(x not in known for x in refs):
                    errs.append(f"{key}: evidence_ref must cite existing playbook/project ids")
    want = {(i, c) for i in shortlist for c in crit}
    if set(got) != want:
        miss, extra = want - set(got), set(got) - want
        errs.append(f"rows mismatch: missing {sorted(miss)[:5]}, extra {sorted(extra)[:5]}")
    top = panel_top3(t)
    if len(top) != 3 or not set(top) <= set(shortlist):
        errs.append("## Top 3 must list three shortlisted ids")
    if name == "aws-architect-panelist":
        st = section(t, "Suggested stack") or ""
        for i in shortlist:
            if not re.search(rf"^- {i}: .+risky parts:", st, re.M):
                errs.append(f"## Suggested stack missing '- {i}: <services>; risky parts: ...'")
    if name == "vc-skeptic-panelist":
        st = section(t, "Strongest objection") or ""
        for i in shortlist:
            if not re.search(rf"^- {i}: \S", st, re.M):
                errs.append(f"## Strongest objection missing '- {i}: ...'")
    return errs[:30]


# ---------------------------------------------------------------- C§12 scoreboard
SB_COLS = ("idea_id,title,product,internal_or_external,profile,lens,"
           "judge_idea_impact,judge_built_on_aws,judge_design_usability,judge_likely_execution,judge_demo_appeal,"
           "pm_problem_real,pm_gap_open,pm_amazon_would_care,"
           "arch_stack_fit,arch_buildable,arch_low_risk,"
           "vc_so_what,vc_differentiation,vc_survives_objection,"
           "user_would_use_P1,user_would_use_P2,user_would_use_P3,user_would_use_P4,user_would_use_target,"
           "overall_judge,overall_pm,overall_arch,overall_vc,overall_user,"
           "total,overall_mean,top3_votes,overall_spread,audience_spread,disagreement_flag").split(",")
SB_SHORT = {"judge-panelist": ("judge", "judge"), "amazon-pm-panelist": ("pm", "pm"),
            "aws-architect-panelist": ("arch", "arch"), "vc-skeptic-panelist": ("vc", "vc"),
            "user-panelist": ("user", "user")}


def compute_scoreboard(shortlist, ideas, panel_texts):
    """panel_texts: name -> text (gapped panelists absent). Returns list of row dicts."""
    scores, tops = {}, {}
    for name, text in panel_texts.items():
        _, rows = parse_panel(text)
        for r in rows:
            scores[(name, r["idea_id"], r["criterion"])] = int(r["score"])
        tops[name] = panel_top3(text)
    out = []
    for i in shortlist:
        f = ideas[i]["fields"]
        prod = f.get("Product", "")
        m = re.match(r"^(.*?)\s*\((internal|external)\)\s*$", prod)
        row = {"idea_id": i, "title": ideas[i]["title"], "product": m.group(1) if m else prod,
               "internal_or_external": m.group(2) if m else "unknown",
               "profile": f.get("Profile", "").strip(), "lens": f.get("Lens", "").strip()}
        crit_scores = []
        for name, (pre, _) in SB_SHORT.items():
            if name == "user-panelist":
                continue
            for c in CRITERIA[name][:-1]:
                v = scores.get((name, i, c))
                row[f"{pre}_{c}"] = "" if v is None else v
                if v is not None:
                    crit_scores.append(v)
        users = []
        for k in range(1, 5):
            v = scores.get(("user-panelist", i, f"would_use_P{k}"))
            row[f"user_would_use_P{k}"] = "" if v is None else v
            if v is not None:
                users.append(v)
        tgt = scores.get(("user-panelist", i, f"would_use_{row['profile']}"))
        row["user_would_use_target"] = "" if tgt is None else tgt
        if tgt is not None:
            crit_scores.append(tgt)
        overalls = []
        for name, (pre, _) in SB_SHORT.items():
            v = scores.get((name, i, "overall"))
            row[f"overall_{pre}"] = "" if v is None else v
            if v is not None:
                overalls.append(v)
        row["total"] = sum(crit_scores)
        row["overall_mean"] = f"{sum(overalls) / len(overalls):.2f}" if overalls else ""
        row["top3_votes"] = sum(1 for t in tops.values() if i in t)
        row["overall_spread"] = (max(overalls) - min(overalls)) if overalls else ""
        row["audience_spread"] = (max(users) - min(users)) if users else ""
        row["disagreement_flag"] = "yes" if overalls and max(overalls) - min(overalls) >= 3 else "no"
        out.append(row)
    out.sort(key=lambda r: (-r["total"], -(float(r["overall_mean"]) if r["overall_mean"] else 0),
                            -r["top3_votes"]))
    return out


def check_scoreboard(path, shortlist, ideas, panel_texts):
    if not nonempty(path):
        return [f"missing file: {rel(path)}"]
    with open(path, encoding="utf-8", newline="") as fh:
        rows = list(csv.reader(fh))
    if rows[0] != SB_COLS:
        return ["scoreboard.csv: wrong header"]
    got = [dict(zip(rows[0], r)) for r in rows[1:] if r]
    errs = []
    if sorted(r["idea_id"] for r in got) != sorted(shortlist):
        errs.append("scoreboard.csv: need one row per shortlisted idea")
        return errs
    want = {r["idea_id"]: r for r in compute_scoreboard(shortlist, ideas, panel_texts)}
    for r in got:
        w = want[r["idea_id"]]
        for k in SB_COLS:
            if k in ("title", "product"):
                continue
            if str(r[k]) != str(w[k]):
                errs.append(f"scoreboard {r['idea_id']}: {k} is {r[k]!r}, recomputed {w[k]!r}")
    order = [r["idea_id"] for r in got]
    if order != [r["idea_id"] for r in compute_scoreboard(shortlist, ideas, panel_texts)]:
        errs.append("scoreboard.csv: rows not in rank order")
    return errs


def check_disagreements(path, shortlist, ideas, texts):
    if not nonempty(path):
        return [f"missing file: {rel(path)}"]
    t = read(path)
    flagged = [r["idea_id"] for r in compute_scoreboard(shortlist, ideas, texts)
               if r["disagreement_flag"] == "yes"]
    secs = re.findall(r"^## (I\d{2}) — ", t, re.M)
    if not flagged:
        if "No idea had a spread of 3 or more." not in t or secs:
            return ["disagreements.md: expected the single line 'No idea had a spread of 3 or more.'"]
        return []
    if sorted(secs) != sorted(flagged):
        return [f"disagreements.md: sections {sorted(secs)} do not match flagged ideas {sorted(flagged)}"]
    return []


# ---------------------------------------------------------------- C§14 code review
def review_complete(script_name=None):
    p = WS / "review/code_review.md"
    if not nonempty(p):
        return [f"missing file: {rel(p)}"]
    t = read(p)
    errs = []
    blocks = re.split(r"(?m)^(?=## Review )", t)
    found = False
    for b in blocks:
        if not b.startswith("## Review "):
            continue
        head = b.splitlines()[0]
        if script_name and script_name not in head:
            continue
        found = True
        for item in re.split(r"(?m)^(?=### CR-)", b)[1:]:
            title = item.splitlines()[0]
            if not re.match(r"^### CR-\d+ \[(high|medium|low)\] ", title):
                errs.append(f"bad review item title: {title[:60]}")
            if not re.search(r"(?m)^Status: (fixed|rejected — .+)$", item):
                errs.append(f"review item without valid Status: {title[:60]}")
    if script_name and not found:
        errs.append(f"code_review.md: no review section covering {script_name}")
    return errs


# ---------------------------------------------------------------- C§13 reports
DOSSIER_SECTIONS = ["Products", "Engineering blogs", "Deals", "Stock", "Capex", "Competitors",
                    "Struggle map"]
DOSSIER_AGENT = {"Products": "product-mapper", "Engineering blogs": "eng-blog-miner",
                 "Deals": "deals-analyst", "Stock": "market-quant", "Capex": "capex-analyst",
                 "Competitors": "competitor-analyst"}


def check_dossier(text, live, verdicts, gapped):
    errs = []
    heads = h2_headings(text)
    if heads != DOSSIER_SECTIONS:
        errs.append(f"dossier sections must be {DOSSIER_SECTIONS}, got {heads}")
        return errs
    for h in DOSSIER_SECTIONS:
        body = section(text, h) or ""
        if DOSSIER_AGENT.get(h) in gapped:
            if not re.search(r"^Gap: \S", body, re.M):
                errs.append(f"dossier {h}: gapped agent needs a 'Gap: <reason>' line")
            continue
        src = section(body, "Sources", level=3)
        if src is None or not re.search(r"https?://", src):
            errs.append(f"dossier {h}: needs '### Sources' with at least one URL")
        if h in ("Stock", "Capex"):
            prose = body.split("### Sources")[0]
            for line in prose.splitlines():
                errs += number_id_rule(line, live, h)
    for i in set(ID_RE_FULL.findall(text)):
        if not citable(i, live, verdicts):
            errs.append(f"dossier cites {i}, which is not live/sourced/verified")
    return errs


def _blank(m):
    return " " * len(m.group(0))


def number_id_rule(line, live, h):
    """C§13: every number left after STRIP must be followed by its finding id, and appear in it."""
    clean = re.sub(r"https?://\S+", _blank, line)
    clean = re.sub(r"\]\([^)]*\)", _blank, clean)
    clean = re.sub(r"\b\d{1,2}-[A-Z]\b", _blank, clean)
    stripped = ID_RE_FULL.sub(_blank, clean)
    stripped = STRIP.sub(_blank, stripped)
    assert len(stripped) == len(line)
    errs = []
    for m in re.finditer(r"\d[\d,]*(?:\.\d+)?", stripped):
        num = m.group(0).rstrip(",")
        tail = clean[m.end():m.end() + 40]
        mm = re.match(r"[^()\n]{0,12}?\(((?:[A-Z]{2}-\d{3})(?:[;, ]+[A-Z]{2}-\d{3})*)\)", tail)
        if not mm:
            errs.append(f"dossier {h}: number {num} not followed by its finding id: {line.strip()[:70]}")
            continue
        fid_list = ID_RE_FULL.findall(mm.group(1))
        if not any(num in live.get(f, {}).get("claim", "") for f in fid_list):
            errs.append(f"dossier {h}: number {num} does not appear in the claim of {fid_list}")
    return errs


OPP_FIELDS = ["Product", "Internal or external", "Problem", "Evidence", "Amazon already addressing",
              "Profile", "AWS stack", "Panel scores", "Strongest objection", "Answer"]


def check_opportunities(text, live, verdicts):
    errs = []
    secs = re.findall(r"^## (O\d+) — .+\((I\d{2})\)\s*$", text, re.M)
    if not 5 <= len(secs) <= 8:
        errs.append(f"opportunities.md: {len(secs)} O sections, need 5 to 8")
    for o, _ in secs:
        m = re.search(rf"^## {o} — .*$", text, re.M)
        body = text[m.end():]
        nxt = re.search(r"^## ", body, re.M)
        body = body[:nxt.start()] if nxt else body
        for f in OPP_FIELDS:
            if not re.search(rf"^- {re.escape(f)}: \S", body, re.M):
                errs.append(f"opportunities {o}: missing '- {f}:'")
    for h in ("Top 3", "Panel disagreements"):
        if section(text, h) is None:
            errs.append(f"opportunities.md: missing '## {h}'")
    for i in set(ID_RE_FULL.findall(text)):
        if not citable(i, live, verdicts):
            errs.append(f"opportunities cites {i}, which is not live/sourced/verified")
    return errs


SHEETS = {"products": "product-mapper", "eng_blogs": "eng-blog-miner", "deals": "deals-analyst",
          "stock_findings": "market-quant", "capex_findings": "capex-analyst",
          "competitors": "competitor-analyst", "winners_findings": "winners-analyst",
          "stock_prices": "market-quant", "stock_metrics": "market-quant",
          "large_moves": "market-quant", "earnings_moves": "market-quant",
          "capex_quarterly": "capex-analyst", "competitor_matrix": "competitor-analyst",
          "winners_projects": "winners-analyst", "verification": None, "scoreboard": None,
          "opportunities": None}


def check_workbook(path, gapped):
    if not nonempty(path):
        return [f"missing file: {rel(path)}"]
    import openpyxl
    wb = openpyxl.load_workbook(path, read_only=True)
    errs = []
    for s, a in SHEETS.items():
        if a in gapped:
            continue
        if s not in wb.sheetnames:
            errs.append(f"workbook: missing sheet {s}")
            continue
        ws = wb[s]
        n = 0
        for _ in ws.iter_rows(max_row=2, values_only=True):
            n += 1
        if n < 2:
            errs.append(f"workbook: sheet {s} needs a header and a data row")
    if "opportunities" in wb.sheetnames:
        hdr = next(wb["opportunities"].iter_rows(max_row=1, values_only=True), ())
        if "rank" not in hdr or "in_report" not in hdr:
            errs.append("workbook: opportunities sheet needs rank and in_report columns")
    wb.close()
    return errs


def check_charts(gapped):
    errs = []
    if "market-quant" not in gapped:
        p = ROOT / "reading/amzn_vs_peers.html"
        if not nonempty(p):
            errs.append("missing file: reading/amzn_vs_peers.html")
        elif set(TICKERS) - plotly_trace_names(p):
            errs.append("reading/amzn_vs_peers.html: missing ticker traces")
    if "capex-analyst" not in gapped:
        p = ROOT / "reading/capex_by_segment.html"
        if not nonempty(p):
            errs.append("missing file: reading/capex_by_segment.html")
        else:
            cq = WS / "capex/capex_quarterly.csv"
            segs = set()
            if cq.is_file():
                _, rows = read_csv(cq)
                segs = {r["segment"] for r in rows if r.get("metric") == "pe_additions"}
            names = plotly_trace_names(p)
            if (segs and segs - names) or (not segs and "total" not in names):
                errs.append("reading/capex_by_segment.html: trace names do not match capex segments")
    return errs


FINAL_HEADINGS = ["CLI clean run", "Report check", "Skills invoked and missing", "Failed sources",
                  "Verification pass rate", "Rejected review findings", "Top 3 ideas"]
TEMPLATE_FIELDS = [r"chosen idea", r"why this idea", r"changed from the shortlist",
                   r"user profile", r"must-have", r"out of scope", r"aws services", r"who owns what"]


REF_RE = re.compile(r"`([^`]+)`|((?:[\w.-]+/)*[\w.-]+\.(?:md|csv))")


def item_minutes(item):
    """(minutes, error) for one reading-order item: words/200 of the files or sections it names."""
    refs = [a or b for a, b in REF_RE.findall(item)]
    total, found = 0.0, False
    for ref in refs:
        f, _, sec = ref.partition("#")
        p = ROOT / f
        if not p.is_file():
            cands = list(ROOT.glob(f"reading/{f}")) + list(ROOT.glob(f"evidence/workspace/**/{f}"))
            if len(cands) != 1:
                continue
            p = cands[0]
        body = read(p)
        if sec:
            body = section(body, sec)
            if body is None:
                return 0.0, f"section '{sec}' not found in {f}"
        total += words(body) / 200
        found = True
    if not found:
        return 0.0, "names no file that resolves"
    return total, None


def check_review_me(text):
    errs = []
    heads = h2_headings(text)
    for h in ("Reading order", "Open questions for the team", "Template: inputs/chosen_idea.md"):
        if h not in heads:
            errs.append(f"REVIEW_ME.md: missing '## {h}'")
    ro = section(text, "Reading order") or ""
    items = re.findall(r"^\s*\d+\.\s+(.+)$", ro, re.M)
    if len(items) != 5:
        errs.append(f"reading order: {len(items)} items, need 5")
    order_kw = ["opportunities.md", "scoreboard", "disagree", "winners_playbook.md", "amazon_dossier.md"]
    total = 0.0
    for k, it in enumerate(items[:5]):
        if order_kw[k] not in it:
            errs.append(f"reading order item {k + 1} must name {order_kw[k]}")
        m = re.search(r"\(~(\d+) min\)\s*$", it)
        if not m:
            errs.append(f"reading order item {k + 1} must end '(~N min)'")
        mins, err = item_minutes(it)
        if err:
            errs.append(f"reading order item {k + 1}: {err}")
        elif m and not (math.floor(mins) <= int(m.group(1)) <= math.ceil(mins) + 1):
            errs.append(f"reading order item {k + 1}: states ~{m.group(1)} min, recomputed {mins:.1f}")
        total += mins
    if total > 30:
        errs.append(f"reading order totals {total:.1f} minutes (max 30)")
    oq = section(text, "Open questions for the team") or ""
    qs = re.findall(r"^\s*(?:\d+\.|-)\s+\S", oq, re.M)
    if not 5 <= len(qs) <= 8:
        errs.append(f"open questions: {len(qs)}, need 5 to 8")
    tp = section(text, "Template: inputs/chosen_idea.md") or ""
    m = re.search(r"```markdown\n(.*?)```", tp, re.S)
    if not m:
        errs.append("template: needs a fenced markdown block")
    else:
        low = m.group(1).lower()
        for f in TEMPLATE_FIELDS:
            if f not in low:
                errs.append(f"template: missing field '{f}'")
    return errs


# ---------------------------------------------------------------- phases
def phase1():
    errs = []
    src = PLAN / "agents"
    for f in src.glob("*.md"):
        d = ROOT / ".claude/agents" / f.name
        if not d.is_file() or d.read_bytes() != f.read_bytes():
            errs.append(f"copy differs: .claude/agents/{f.name}")
    if not (ROOT / "CLAUDE.md").is_file() or read(ROOT / "CLAUDE.md") != read(PLAN / "CLAUDE.md.draft"):
        errs.append("CLAUDE.md differs from CLAUDE.md.draft")
    for d in ["pipeline/sources", "pipeline/analysis", "scripts", "inputs", "evidence/data/raw", "reading",
              "evidence/workspace/checkpoints"] + [f"evidence/workspace/{x}" for x in
                                          list(FOLDER.values()) + ["review", "verification", "ideation",
                                                                   "panel", "panel/staging"]]:
        if not (ROOT / d).is_dir():
            errs.append(f"missing folder: {d}")
    if not (ROOT / "inputs/chirag_notes.md").is_file():
        errs.append("missing file: inputs/chirag_notes.md")
    env = ROOT / ".env"
    if not env.is_file() or not re.search(r"^SEC_USER_AGENT=.*@", read(env), re.M):
        errs.append(".env lacks SEC_USER_AGENT with a contact email")
    gi = ROOT / ".gitignore"
    if not gi.is_file() or ".env" not in read(gi).split():
        errs.append(".gitignore must list .env")
    if not any(e["status"] == "note" and e["scope"] == "phase 1" and e["detail"].startswith("smoke test:")
               for e in progress_lines()):
        errs.append("progress.md: no 'phase 1 | note | smoke test: ...' line")
    outs = ["CLAUDE.md", "pipeline/cli.py", "pipeline/common.py", "scripts/verify.py",
            "scripts/test_verify.py", "inputs/chirag_notes.md", "pyproject.toml"]
    return errs, outs


def marked(name):
    return (CK / f"agent-{name}.done").is_file()


def phase2(gapped_arg=None):
    errs, outs = [], []
    gaps = gap_agents(quality=False)
    gaps = [g for g in gaps if g in RESEARCH]
    for a in RESEARCH:
        if a in gaps:
            continue
        e = check_research_agent(a, run_code=False)
        if e:
            errs.append(f"{a}: fails its check ({e[0]})")
        elif not marked(a):
            errs.append(f"{a}: passes but has no marker")
        else:
            outs += [rel(WS / FOLDER[a] / "findings.jsonl"), rel(WS / FOLDER[a] / "summary.md")]
    if gapped_arg is not None and sorted(gapped_arg) != gaps:
        errs.append(f"--gapped {sorted(gapped_arg)} does not match gap lines {gaps}")
    m = load_json(CK / "phase-2.done")
    if m is not None and gapped_arg is None and sorted(m.get("gapped_agents", [])) != gaps:
        errs.append("phase-2.done gapped_agents does not match gap lines")
    if not marked("winners-analyst"):
        errs.append("winners-analyst is not marked (stop rule)")
    if sum(marked(a) for a in RESEARCH) < 5:
        errs.append("fewer than 5 research agents are marked (stop rule)")
    return errs, outs


def phase3():
    errs = []
    gapped = phase2_gapped()
    p = WS / "review/code_review.md"
    if not nonempty(p):
        errs.append("missing file: evidence/workspace/review/code_review.md")
    else:
        t = read(p)
        m1 = re.search(r"(?m)^## Review 1:.*$", t)
        if not m1:
            errs.append("code_review.md: no '## Review 1:'")
        else:
            body = t[m1.end():]
            nxt = re.search(r"(?m)^## ", body)
            r1 = body[:nxt.start()] if nxt else body
            real2 = re.search(r"(?m)^## Review 2: (?!not needed)", t)
            not_needed = re.search(r"(?m)^## Review 2: not needed \(no files changed\)\s*$", t)
            if re.search(r"(?m)^Status: fixed", r1):
                if not real2:
                    errs.append("code_review.md: Review 1 has fixed items, so a real '## Review 2: <files>' is required")
            elif not (real2 or not_needed):
                errs.append("code_review.md: no '## Review 2' (or the 'not needed' line)")
        errs += review_complete()
    for a, mod in CODE_MODULE.items():
        if a in gapped:
            continue
        code, tail = run_cli(mod)
        if code != 0:
            errs.append(f"pipeline.cli run --only {mod} exited {code}: {tail}")
    errs += check_struggle(WS / "struggle_map.md", load_live())
    return errs, ["evidence/workspace/review/code_review.md", "evidence/workspace/struggle_map.md"]


def phase4(gapped_arg=None):
    errs = check_fact_checker()
    verdicts = load_verdicts()
    sel = load_json(VER / "selection.json", {}) or {}
    rounds = round_info()
    for r in sel.get("rounds", []):
        rnd = int(r["round"])
        kind = r.get("kind") or rounds.get(rnd)
        if kind == "idea":
            continue
        want = recompute_selection(rnd, kind, snapshot_agents(rnd))
        got = r.get("selected", {})
        for a, reasons in want.items():
            wids = {i for v in reasons.values() for i in v}
            gids = {i for v in (got.get(a) or {}).values() for i in v}
            recs = {x["id"]: x for x in (snapshot_records(rnd, a) or [])}
            missing = {i for i in wids - gids
                       if not any(int(v.get("round", 0)) < rnd and v["verdict"] != "not_checked"
                                  and verdict_applies(v, recs[i]["claim"])
                                  for v in verdicts if v.get("claim_id") == i)}
            if missing or gids - wids:
                errs.append(f"selection.json round {rnd} {a}: differs from recomputation "
                            f"(missing {sorted(missing)[:5]}, extra {sorted(gids - wids)[:5]})")
    live = load_live()
    for i, r in live.items():
        v = applicable_verdict(i, r["claim"], verdicts)
        if v and v["verdict"] == "unsupported":
            errs.append(f"{i}: live claim has an applicable unsupported verdict")
        if correction_pending(v, r["claim"]):
            errs.append(f"{i}: correction pending (fix code, rerun CLI, refresh agent, rerun apply_verdicts)")
        elif v and v["verdict"] in ("confirmed", "corrected") and r.get("verdict") != v["verdict"]:
            errs.append(f"{i}: missing verdict key {v['verdict']}")
        if "verdict_ref" in r and not re.fullmatch(rf"{re.escape(i)}@\d+", r["verdict_ref"]):
            errs.append(f"{i}: bad verdict_ref {r['verdict_ref']!r}")
    errs += check_struggle(WS / "struggle_map.md", live, verdicts, after_phase4=True)
    qgaps = gap_agents(quality=True)
    rates = fail_rates(verdicts, latest_snapshots())
    for a, (rate, _) in rates.items():
        if rate > 0.20:
            has_rerun = any(k == "rerun" and a in snapshot_agents(n) for n, k in rounds.items())
            if not (has_rerun and a in qgaps):
                errs.append(f"{a}: fail rate {rate:.2f} > 0.20 without a rerun round and quality gap")
    if gapped_arg is not None and sorted(gapped_arg) != sorted(qgaps):
        errs.append(f"--gapped {sorted(gapped_arg)} does not match quality gap lines {qgaps}")
    errs += review_complete("apply_verdicts.py")
    outs = ["evidence/workspace/verification/verdicts.jsonl", "evidence/workspace/verification/selection.json",
            "evidence/workspace/verification/report.md", "scripts/apply_verdicts.py"]
    return errs, outs


LENS_AGENT = {"own_pain": "eng-blog-miner", "competitor_gap": "competitor-analyst",
              "capex_bet": "capex-analyst", "minions_internal_tool": "eng-blog-miner",
              "winter_user_need": "competitor-analyst"}


def phase5():
    errs = []
    live, verdicts = load_live(), load_verdicts()
    gapped = phase2_gapped()
    sp = WS / "struggle_map.md"
    entries, _ = parse_struggle(read(sp)) if sp.is_file() else ({}, None)
    up, ib = WS / "ideation/user_profiles.md", WS / "ideation/idea_bank.md"
    for p in (up, ib):
        if not nonempty(p):
            errs.append(f"missing file: {rel(p)}")
    if errs:
        return errs, []
    profs = parse_profiles(read(up))
    if not 3 <= len(profs) <= 4:
        errs.append(f"user_profiles.md: {len(profs)} profiles, need 3 or 4")
    for pid, p in profs.items():
        for k in ("Scenario", "Who", "Winter or festive job", "Pains", "Amazon touchpoints today",
                  "Evidence"):
            if not p["fields"].get(k):
                errs.append(f"{pid}: missing '{k}:'")
        ev = p["fields"].get("Evidence", "")
        toks = [x.strip() for x in re.split(r"[,;]", ev) if x.strip()]
        if not toks or any(not (re.fullmatch(r"S\d{2}", x) or ID_RE_FULL.fullmatch(x)) for x in toks):
            errs.append(f"{pid}: Evidence must list only finding ids and S ids")
        for i in expand_ids(ev, entries):
            if not eligible(i, live, verdicts):
                errs.append(f"{pid}: evidence {i} is not evidence-eligible")
    ideas, shortlist = parse_ideas(read(ib))
    if len(ideas) < 20:
        errs.append(f"idea_bank.md: {len(ideas)} ideas, need 20")
    lens_count = {}
    for iid, it in ideas.items():
        f = it["fields"]
        for k in ("Product", "Profile", "Lens", "Evidence", "Problem", "Idea", "AWS (first guess)"):
            if not f.get(k):
                errs.append(f"{iid}: missing '{k}:'")
        if not re.search(r"\((internal|external)\)\s*$", f.get("Product", "")):
            errs.append(f"{iid}: Product must end '(internal)' or '(external)'")
        if f.get("Profile") not in profs:
            errs.append(f"{iid}: Profile {f.get('Profile')!r} is not an existing profile")
        if f.get("Lens") not in LENS_AGENT:
            errs.append(f"{iid}: bad Lens {f.get('Lens')!r}")
        lens_count[f.get("Lens")] = lens_count.get(f.get("Lens"), 0) + 1
        ev = f.get("Evidence", "")
        toks = [x.strip() for x in re.split(r"[,;]", ev) if x.strip()]
        for x in toks:
            if re.fullmatch(r"S\d{2}", x):
                if x not in entries:
                    errs.append(f"{iid}: {x} is not a struggle-map entry")
            elif ID_RE_FULL.fullmatch(x):
                r = live.get(x)
                if r is None or is_unverified(r):
                    errs.append(f"{iid}: {x} is not a live sourced finding")
            else:
                errs.append(f"{iid}: bad evidence token {x!r}")
    for lens, a in LENS_AGENT.items():
        if a not in gapped and lens_count.get(lens, 0) < 2:
            errs.append(f"lens {lens}: {lens_count.get(lens, 0)} ideas, need 2")
    if not 8 <= len(shortlist) <= 12 or any(i not in ideas for i in shortlist):
        errs.append(f"shortlist must hold 8 to 12 existing ids, got {shortlist}")
    for i in shortlist:
        if i in ideas:
            for x in expand_ids(ideas[i]["fields"].get("Evidence", ""), entries):
                if not eligible(x, live, verdicts):
                    errs.append(f"shortlisted {i}: evidence {x} is not evidence-eligible")
    if not any(k == "idea" for k in round_info().values()):
        errs.append("no idea fact-check round has run")
    return errs[:40], ["evidence/workspace/ideation/user_profiles.md", "evidence/workspace/ideation/idea_bank.md"]


def phase6(gapped_arg=None):
    errs = []
    gaps = [g for g in gap_agents() if g in PANELISTS]
    for p in PANELISTS:
        if p in gaps:
            continue
        e = check_panelist(p)
        if e:
            errs.append(f"{p}: {e[0]}")
        elif not marked(p):
            errs.append(f"{p}: no marker")
    if "judge-panelist" in gaps:
        errs.append("judge-panelist is gapped (stop rule)")
    if len(gaps) >= 2:
        errs.append("2 or more panelists gapped (stop rule)")
    if gapped_arg is not None and sorted(gapped_arg) != sorted(gaps):
        errs.append(f"--gapped {sorted(gapped_arg)} does not match gap lines {gaps}")
    st = WS / "panel/staging"
    if st.is_dir() and any(p.name != ".gitkeep" for p in st.iterdir()):
        errs.append("evidence/workspace/panel/staging/ is not empty")
    ideas, shortlist = current_shortlist()
    texts = {p: read(WS / "panel" / f"{p}.md") for p in PANELISTS
             if p not in gaps and (WS / "panel" / f"{p}.md").is_file()}
    errs += check_scoreboard(WS / "panel/scoreboard.csv", shortlist, ideas, texts)
    errs += check_disagreements(WS / "panel/disagreements.md", shortlist, ideas, texts)
    errs += review_complete("build_scoreboard.py")
    outs = ["evidence/workspace/panel/scoreboard.csv", "evidence/workspace/panel/disagreements.md"] + \
        [f"evidence/workspace/panel/{p}.md" for p in texts]
    return errs, outs


def phase7():
    errs = []
    gapped = phase2_gapped()
    live, verdicts = load_live(), load_verdicts()
    d = ROOT / "reading/amazon_dossier.md"
    o = ROOT / "reading/opportunities.md"
    if not nonempty(d):
        errs.append("missing file: reading/amazon_dossier.md")
    else:
        errs += check_dossier(read(d), live, verdicts, gapped)
    if not nonempty(o):
        errs.append("missing file: reading/opportunities.md")
    else:
        errs += check_opportunities(read(o), live, verdicts)
    errs += check_workbook(ROOT / "reading/amazon_research.xlsx", gapped)
    errs += check_charts(gapped)
    errs += review_complete("build_workbook.py")
    outs = ["reading/amazon_dossier.md", "reading/opportunities.md", "reading/amazon_research.xlsx"]
    outs += [x for x in ("reading/amzn_vs_peers.html", "reading/capex_by_segment.html")
             if (ROOT / x).is_file()]
    return errs[:40], outs


def phase8(gapped=None):
    errs = []
    gapped = phase2_gapped() if gapped is None else gapped
    fc = ROOT / "reading/final_check.md"
    if not nonempty(fc):
        return ["missing file: reading/final_check.md"], []
    t = read(fc)
    heads = h2_headings(t)
    for h in FINAL_HEADINGS:
        if h not in heads:
            errs.append(f"final_check.md: missing '## {h}'")
        elif not (section(t, h) or "").strip():
            errs.append(f"final_check.md: '## {h}' is empty")
    rej = section(t, "Rejected review findings") or ""
    cr = WS / "review/code_review.md"
    if cr.is_file():
        for item in re.split(r"(?m)^(?=### CR-)", read(cr))[1:]:
            mid = re.match(r"### (CR-\d+)", item).group(1)
            if re.search(r"(?m)^Status: rejected", item) and not re.search(rf"\b{mid}\b", rej):
                errs.append(f"final_check.md: rejected {mid} not listed under '## Rejected review findings'")
    cli = (section(t, "CLI clean run") or "").strip()
    p7 = CK / "phase-7.done"
    if not cli.startswith(("FAILED:", "Skipped:")):
        if not p7.is_file():
            errs.append("phase-7.done missing")
        else:
            t7 = p7.stat().st_mtime
            files = [ROOT / "reading/amazon_research.xlsx"]
            if "market-quant" not in gapped:
                files += [WS / "stock/metrics.csv", WS / "stock/amzn_vs_peers.html"]
            if "capex-analyst" not in gapped:
                files += [WS / "capex/capex_quarterly.csv", WS / "capex/capex_by_segment.html"]
            for f in files:
                if not f.is_file() or f.stat().st_mtime <= t7:
                    errs.append(f"{rel(f)} is not newer than phase-7.done")
    e7, _ = phase7()
    errs += [f"phase 7: {e}" for e in e7]
    return errs, ["reading/final_check.md"]


def phase9():
    p = ROOT / "reading/REVIEW_ME.md"
    if not nonempty(p):
        return ["missing file: reading/REVIEW_ME.md"], []
    return check_review_me(read(p)), ["reading/REVIEW_ME.md"]


# ---------------------------------------------------------------- markers / CLI
def write_marker(path, data):
    for o in data.get("outputs", []):
        if not nonempty(ROOT / o):
            raise SystemExit(f"refusing marker: output {o} missing or empty")
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(data, indent=2), encoding="utf-8")
    tmp.replace(path)


def log_line(scope, status, detail):
    if not re.match(r"^(session|phase \d|agent [a-z-]+)$", scope):
        raise SystemExit(f"bad scope {scope!r}")
    if status not in LOG_STATUS:
        raise SystemExit(f"bad status {status!r}")
    detail = detail.replace("|", "/").replace("\n", " ")
    with (CK / "progress.md").open("a", encoding="utf-8") as fh:
        fh.write(f"{utc_now()} | {scope} | {status} | {detail}\n")


def next_free_ids():
    out = {}
    for a, pre in PREFIX.items():
        mx = 0
        files = [findings_path(a)] + list((VER / "input").glob(f"r*/{a}.jsonl"))
        for f in files:
            if f.is_file():
                for n in re.findall(rf"\b{pre}-(\d{{3}})\b", read(f)):
                    mx = max(mx, int(n))
        for v in load_verdicts():
            m = re.fullmatch(rf"{pre}-(\d{{3}})", v.get("claim_id", ""))
            if m:
                mx = max(mx, int(m.group(1)))
        out[a] = f"{pre}-{mx + 1:03d}"
    return out


def status():
    phases = sorted(int(p.stem.split("-")[1].split(".")[0]) for p in CK.glob("phase-*.done"))
    last = max(phases) if phases else None
    print(f"Last completed phase: {last if last is not None else 'none'}")
    done = [a for a in ALL_AGENTS if marked(a)]
    print("Agents marked: " + (", ".join(done) or "none"))
    print("Agents missing: " + (", ".join(a for a in ALL_AGENTS if a not in done) or "none"))
    rounds = round_info()
    if rounds:
        r = max(rounds)
        print(f"Latest fact-check round: {r} ({rounds[r]}); fact-checker marked: {marked('fact-checker')}")
    else:
        print("Fact-check rounds: none")
    print("Next free ids: " + ", ".join(f"{a}={i}" for a, i in next_free_ids().items()))
    print("Last log lines:")
    lines = read(CK / "progress.md").splitlines() if (CK / "progress.md").is_file() else []
    for l in lines[-5:]:
        print("  " + l)


def agent_cmd(name, args):
    if name in RESEARCH:
        errs = check_research_agent(name)
        outs = [rel(WS / FOLDER[name] / f) for f in ("findings.jsonl", "summary.md")]
        extra = {"market-quant": ["prices.csv", "metrics.csv", "large_moves.csv", "earnings_moves.csv",
                                  "amzn_vs_peers.html"],
                 "capex-analyst": ["capex_quarterly.csv", "capex_by_segment.html"],
                 "competitor-analyst": ["matrix.csv"],
                 "winners-analyst": ["projects.csv", "winners_playbook.md"]}.get(name, [])
        outs += [rel(WS / FOLDER[name] / f) for f in extra]
    elif name == "fact-checker":
        errs = check_fact_checker()
        outs = ["evidence/workspace/verification/verdicts.jsonl", "evidence/workspace/verification/selection.json",
                "evidence/workspace/verification/report.md"]
    elif name in PANELISTS:
        errs = check_panelist(name)
        outs = [rel(panel_file(name))]
    else:
        raise SystemExit(f"unknown agent {name}")
    if errs:
        print(f"agent {name}: FAIL")
        for e in errs:
            print("  - " + e)
        return 1
    print(f"agent {name}: OK")
    if args.mark and not args.mode:
        print("agent --mark needs --mode custom|general-purpose-fallback")
        return 1
    if args.mark:
        attempt = args.attempt or max(1, sum(1 for e in progress_lines()
                                             if e["scope"] == f"agent {name}" and e["status"] == "start"))
        write_marker(CK / f"agent-{name}.done",
                     {"agent": name, "completed_at": utc_now(), "outputs": outs,
                      "notes": args.notes or "", "attempt": attempt,
                      "mode": args.mode})
        print(f"marker written: evidence/workspace/checkpoints/agent-{name}.done")
    return 0


def phase_cmd(n, args):
    gapped = [g for g in (args.gapped or "").split(",") if g] if args.gapped is not None else None
    if gapped is None and n in (2, 4, 6):  # default to the gap lines; never silently write []
        if n == 2:
            gapped = [g for g in gap_agents(quality=False) if g in RESEARCH]
        elif n == 4:
            gapped = gap_agents(quality=True)
        else:
            gapped = [g for g in gap_agents() if g in PANELISTS]
    fn = {1: phase1, 2: lambda: phase2(gapped), 3: phase3, 4: lambda: phase4(gapped), 5: phase5,
          6: lambda: phase6(gapped), 7: phase7, 8: phase8, 9: phase9}.get(n)
    if fn is None:
        raise SystemExit(f"no checks for phase {n}")
    errs, outs = fn()
    if errs:
        print(f"phase {n}: FAIL")
        for e in errs:
            print("  - " + e)
        return 1
    print(f"phase {n}: OK")
    if args.mark:
        m = {"phase": n, "completed_at": utc_now(), "outputs": outs, "notes": args.notes or ""}
        if n in (2, 6):
            m["gapped_agents"] = gapped or []
        if n == 4:
            m["quality_gapped_agents"] = gapped or []
        if n == 1:
            if args.launch_mode not in ("background", "foreground"):
                raise SystemExit("phase 1 --mark needs --launch-mode background|foreground")
            m["phase_launch_mode"] = args.launch_mode
        write_marker(CK / f"phase-{n}.done", m)
        print(f"marker written: evidence/workspace/checkpoints/phase-{n}.done")
    return 0


def main(argv=None):
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(prog="verify.py")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("status")
    lg = sub.add_parser("log")
    lg.add_argument("scope")
    lg.add_argument("status")
    lg.add_argument("detail")
    ag = sub.add_parser("agent")
    ag.add_argument("name")
    ag.add_argument("--mark", action="store_true")
    ag.add_argument("--attempt", type=int)
    ag.add_argument("--mode", choices=["custom", "general-purpose-fallback"])
    ag.add_argument("--notes")
    ph = sub.add_parser("phase")
    ph.add_argument("n", type=int)
    ph.add_argument("--mark", action="store_true")
    ph.add_argument("--notes")
    ph.add_argument("--gapped")
    ph.add_argument("--launch-mode")
    args = ap.parse_args(argv)
    if args.cmd == "status":
        status()
        return 0
    if args.cmd == "log":
        log_line(args.scope, args.status, args.detail)
        return 0
    if args.cmd == "agent":
        return agent_cmd(args.name, args)
    return phase_cmd(args.n, args)


if __name__ == "__main__":
    sys.exit(main())

"""Apply fact-check verdicts to the live findings (contracts.md section 9). Idempotent.

    uv run python scripts/apply_verdicts.py [--dry-run]

For each live finding of each research agent, take the latest applicable verdict
(verify.applicable_verdict) and:
- confirmed: add `verdict` and `verdict_ref` (`<claim_id>@<round>`);
- corrected (not MQ/CX): set claim, evidence_url, source_date from the verdict and add both keys;
- corrected (MQ/CX): leave the text; add the keys only once the claim already contains the
  corrected figures (code fix + CLI rerun + agent refresh); otherwise report it as pending;
- unsupported: remove the line;
- not_checked or no verdict: leave the line unchanged.
"""
from __future__ import annotations

import argparse
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import verify as V  # noqa: E402


def _strip(rec: dict) -> dict:
    """Drop stale verdict keys: they must only describe the claim's current text."""
    return {k: v for k, v in rec.items() if k not in ("verdict", "verdict_ref")}


def valid_correction(v: dict) -> bool:
    return (v.get("checked_url", "").startswith(("http://", "https://"))
            and V.valid_date(v.get("checked_source_date", "")) and bool(v.get("corrected_claim")))


def apply_one(rec: dict, verdicts: list[dict]) -> tuple[dict | None, str]:
    """Return (new record or None to remove, action)."""
    if V.is_unverified(rec):
        return _strip(rec), "unverified"
    v = V.applicable_verdict(rec["id"], rec["claim"], verdicts)
    if v is None:
        return _strip(rec), "none"
    kind = v["verdict"]
    ref = f"{rec['id']}@{int(v['round'])}"
    out = _strip(rec)
    if kind == "unsupported":
        return None, "removed"
    if kind == "not_checked":
        return out, "not_checked"
    if kind == "confirmed":
        out["verdict"], out["verdict_ref"] = "confirmed", ref
        return out, "confirmed"
    # corrected
    if rec["id"][:2] in ("MQ", "CX"):
        if V.correction_pending(v, rec["claim"]):
            return out, "pending"
        out["verdict"], out["verdict_ref"] = "corrected", ref
        return out, "corrected"
    if not valid_correction(v):
        return out, "invalid_correction"
    out["claim"] = v["corrected_claim"]
    out["evidence_url"] = v["checked_url"]
    out["source_date"] = v["checked_source_date"]
    out["verdict"], out["verdict_ref"] = "corrected", ref
    return out, "corrected"


def main(argv=None) -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args(argv)
    verdicts = V.load_verdicts()
    gapped = set(V.phase2_gapped())
    pending = []
    for agent in V.RESEARCH:
        p = V.findings_path(agent)
        if agent in gapped or not p.is_file():
            continue
        recs = [json.loads(line) for line in V.read(p).splitlines() if line.strip()]
        counts: dict[str, int] = {}
        out = []
        for r in recs:
            new, action = apply_one(r, verdicts)
            counts[action] = counts.get(action, 0) + 1
            if action == "pending":
                pending.append(r["id"])
            if action == "invalid_correction":
                print(f"warning: {r['id']}: corrected verdict lacks a valid checked_url/date; not applied")
            if new is not None:
                out.append(new)
        text = "".join(json.dumps(r) + "\n" for r in out)  # ASCII-escaped: no U+2028 line splits
        if not args.dry_run and text != V.read(p):
            tmp = p.with_name(p.name + ".tmp")
            tmp.write_text(text, encoding="utf-8")
            tmp.replace(p)
        print(f"{agent}: " + ", ".join(f"{k} {v}" for k, v in sorted(counts.items())))
    if pending:
        print("MQ/CX corrections pending (fix code, rerun CLI, refresh agent): " + ", ".join(pending))
    return 0


if __name__ == "__main__":
    sys.exit(main())

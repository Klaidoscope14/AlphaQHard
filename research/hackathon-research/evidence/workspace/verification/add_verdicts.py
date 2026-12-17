"""Append verdicts read as JSON lines from stdin: {id, v, url, m, note, cc?, csd?}. Usage: add_verdicts.py <round>"""
import sys
sys.stdout.reconfigure(encoding="utf-8")
import json, pathlib, hashlib, datetime
ROOT = pathlib.Path(__file__).resolve().parents[2]
VER = ROOT / "evidence/workspace/verification"
RND = int(sys.argv[1])
AG = {"PM": "product-mapper", "EB": "eng-blog-miner", "DL": "deals-analyst", "MQ": "market-quant",
      "CX": "capex-analyst", "CA": "competitor-analyst", "WA": "winners-analyst"}
sel = [r for r in json.loads((VER / "selection.json").read_text(encoding="utf-8"))["rounds"] if r["round"] == RND][0]
done = set()
vp = VER / "verdicts.jsonl"
if vp.is_file():
    for line in vp.read_text(encoding="utf-8").splitlines():
        if line.strip():
            v = json.loads(line)
            if v["round"] == RND:
                done.add(v["claim_id"])
out = []
for line in sys.stdin.read().splitlines():
    if not line.strip():
        continue
    x = json.loads(line)
    cid = x["id"]; agent = AG[cid[:2]]
    if cid in done:
        print("skip already decided", cid); continue
    recs = {json.loads(l)["id"]: json.loads(l) for l in (VER / f"input/r{RND}/{agent}.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()}
    claim = recs[cid]["claim"]
    reasons = [k for k, ids in sel["selected"][agent].items() if cid in ids]
    assert reasons, cid
    assert x["v"] in ("confirmed", "corrected", "unsupported", "not_checked")
    if x["v"] == "corrected":
        assert x.get("cc") and x.get("csd"), cid
    rec = {"claim_id": cid, "claim_sha": hashlib.sha256(claim.encode("utf-8")).hexdigest()[:12], "agent": agent,
           "round": RND, "reasons": reasons, "verdict": x["v"], "original_claim": claim,
           "corrected_claim": x.get("cc", "") if x["v"] == "corrected" else "",
           "checked_url": x["url"], "checked_source_date": x.get("csd", "") if x["v"] == "corrected" else "",
           "checked_at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
           "method": x["m"], "note": x.get("note", "")}
    out.append(rec); done.add(cid)
with vp.open("a", encoding="utf-8") as fh:
    for r in out:
        fh.write(json.dumps(r, ensure_ascii=False) + "\n")
print("appended", len(out), "total decided this round", len(done))

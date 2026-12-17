import sys
sys.stdout.reconfigure(encoding="utf-8")
import json, pathlib, collections
ROOT = pathlib.Path(__file__).resolve().parents[2]
sel = json.loads((ROOT / "evidence/workspace/verification/selection.json").read_text(encoding="utf-8"))
rnd = [r for r in sel["rounds"] if r["round"] == int(sys.argv[1])][0]
only = sys.argv[2] if len(sys.argv) > 2 else None
byurl = collections.defaultdict(list)
for a, s in rnd["selected"].items():
    if only and a != only:
        continue
    recs = {}
    for line in (ROOT / f"evidence/workspace/verification/input/r{rnd['round']}/{a}.jsonl").read_text(encoding="utf-8").splitlines():
        if line.strip():
            r = json.loads(line); recs[r["id"]] = r
    reasons = collections.defaultdict(list)
    for k, ids in s.items():
        for i in ids:
            reasons[i].append(k)
    for i, rs in reasons.items():
        r = recs[i]
        byurl[r["evidence_url"]].append((i, rs, r))
for u, items in sorted(byurl.items()):
    print("URL", u)
    for i, rs, r in items:
        print(f"  {i} [{','.join(rs)}] date={r['source_date']} :: {r['claim']}")
        if r["notes"].startswith("Inference"):
            print("     notes:", r["notes"][:200])

import sys
sys.stdout.reconfigure(encoding="utf-8")
import json, pathlib
ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
import verify  # noqa: E402

RND, KIND = int(sys.argv[1]), sys.argv[2]
agents = sys.argv[3].split(",")
sel = verify.recompute_selection(RND, KIND, agents)
# skip ids already carrying an applicable confirmed/corrected/unsupported verdict
verdicts = verify.load_verdicts()
skipped = []
for a, reasons in sel.items():
    recs = {r["id"]: r for r in verify.snapshot_records(RND, a)}
    for k, ids in reasons.items():
        keep = []
        for i in ids:
            v = verify.applicable_verdict(i, recs[i]["claim"], [x for x in verdicts if x["round"] < RND])
            if v and v["verdict"] in ("confirmed", "corrected", "unsupported"):
                skipped.append(i)
            else:
                keep.append(i)
        reasons[k] = keep
p = ROOT / "evidence/workspace/verification/selection.json"
data = json.loads(p.read_text(encoding="utf-8")) if p.is_file() else {"rounds": []}
data["rounds"] = [r for r in data["rounds"] if int(r["round"]) != RND]
data["rounds"].append({"round": RND, "kind": KIND, "selected": sel})
p.write_text(json.dumps(data, indent=1), encoding="utf-8")
ids = {i for s in sel.values() for v in s.values() for i in v}
print(len(ids), "selected; carried over", len(skipped))
for a, s in sel.items():
    print(a, {k: len(v) for k, v in s.items()})

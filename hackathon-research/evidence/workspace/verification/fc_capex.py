import sys
sys.stdout.reconfigure(encoding="utf-8")
import pathlib, json
ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from pipeline.common import cached_get
p = cached_get("https://data.sec.gov/api/xbrl/companyfacts/CIK0001018724.json", "fact-checker")
d = json.loads(p.read_text(encoding="utf-8"))["facts"]
def show(tax, tag, member=None):
    rows = d[tax][tag]["units"]["USD"]
    for r in rows:
        if r["start"] < "2024-09-01": continue
        if member is not None:
            continue
        print(tag, r["start"], r["end"], r["val"], r["form"], r["accn"], r.get("frame"))
for tag in ["PaymentsToAcquireProductiveAssets"]:
    show("us-gaap", tag)
print("TI")
show("amzn","TechnologyAndInfrastructureExpense")
print([k for k in d["us-gaap"] if "SegmentExpenditure" in k])

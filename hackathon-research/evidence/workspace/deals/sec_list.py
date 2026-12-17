import sys
sys.stdout.reconfigure(encoding="utf-8")
from pipeline.common import get_json
d = get_json("https://data.sec.gov/submissions/CIK0001018724.json", "deals-analyst")
r = d["filings"]["recent"]
for i in range(len(r["form"])):
    if r["filingDate"][i] < "2024-12-01": break
    if r["form"][i] in ("8-K", "10-Q", "10-K", "8-K/A"):
        print(r["filingDate"][i], r["form"][i], r["items"][i], r["accessionNumber"][i], r["primaryDocument"][i])

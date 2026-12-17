import sys
sys.stdout.reconfigure(encoding="utf-8")
import pathlib, json, datetime
from zoneinfo import ZoneInfo
ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from pipeline.common import cached_get
p = cached_get("https://data.sec.gov/submissions/CIK0001018724.json", "fact-checker")
d = json.loads(p.read_text(encoding="utf-8"))["filings"]["recent"]
for i, acc in enumerate(d["accessionNumber"]):
    if d["form"][i] in ("8-K", "10-Q", "10-K") and d["filingDate"][i] >= "2026-01-01":
        t = datetime.datetime.fromisoformat(d["acceptanceDateTime"][i].replace("Z", "+00:00")).astimezone(ZoneInfo("America/New_York"))
        print(d["form"][i], acc, d["filingDate"][i], t.strftime("%Y-%m-%d %H:%M ET"), d["items"][i], d["primaryDocument"][i])

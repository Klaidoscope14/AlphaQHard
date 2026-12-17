import sys
sys.stdout.reconfigure(encoding="utf-8")
import pathlib, json, re, html
ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from pipeline.common import cached_get
ACC = {"26-000040":"000101872426000040/amzn-20260930","26-000026":"000101872426000026/amzn-20260630","26-000014":"000101872426000014/amzn-20260331",
"26-000004":"000101872426000004/amzn-20251231","25-000123":"000101872425000123/amzn-20250930","25-000004":"000101872425000004/amzn-20241231","24-000161":"000101872424000161/amzn-20240930"}
out = {}
for k, v in ACC.items():
    url = f"https://www.sec.gov/Archives/edgar/data/1018724/{v}_htm.xml"
    t = cached_get(url, "fact-checker").read_text(encoding="utf-8", errors="replace")
    ctx = {}
    for m in re.finditer(r'<context id="([^"]+)">(.*?)</context>', t, re.S):
        b = m.group(2)
        s = re.search(r"<startDate>([^<]+)", b); e = re.search(r"<endDate>([^<]+)", b)
        if not s: continue
        dims = tuple(sorted(re.findall(r'dimension="([^"]+)">([^<]+)<', b)))
        ctx[m.group(1)] = (s.group(1), e.group(1), dims)
    for tag in ["us-gaap:PaymentsToAcquireProductiveAssets","amzn:TechnologyAndInfrastructureExpense","us-gaap:SegmentExpenditureAdditionToLongLivedAssets"]:
        for m in re.finditer(r'<%s [^>]*contextRef="([^"]+)"[^>]*>([^<]+)<' % re.escape(tag), t):
            c = ctx.get(m.group(1))
            if c: out.setdefault((tag.split(":")[1], c[0], c[1], c[2]), {})[k] = int(float(m.group(2)))
json.dump([[list(map(str,key[:3]))+[[list(x) for x in key[3]]], v] for key, v in out.items()], open(ROOT/"evidence/data/raw/fact-checker/capex_facts_parsed.json","w"))
for key in sorted(out, key=lambda x:(x[0],str(x[3]),x[1],x[2])):
    if key[1] >= "2024-07-01":
        print(key[0][:12], key[1], key[2], [d[1].split(":")[-1] for d in key[3]], out[key])

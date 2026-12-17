import sys, re, html
sys.stdout.reconfigure(encoding="utf-8")
from pipeline.common import get_text
u = "https://www.sec.gov/Archives/edgar/data/1018724/000101872426000004/amzn-20251231.htm"
t = get_text(u, "deals-analyst")
t = html.unescape(re.sub(r"<[^>]+>", " ", t)); t = re.sub(r"\s+", " ", t)
for pat in [r"Acquisition Activity", r"acquired .{0,40}(company|companies)", r"Anthropic — ", r"Project Kuiper|Leo", r"In Q4 2025"]:
    for m in list(re.finditer(pat, t))[:2]:
        print("###", pat, "::", t[max(0,m.start()-200):m.start()+900]); print()

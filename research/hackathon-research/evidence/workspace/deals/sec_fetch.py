import sys, re, html
sys.stdout.reconfigure(encoding="utf-8")
from pipeline.common import get_text
base = "https://www.sec.gov/Archives/edgar/data/1018724/"
docs = {
 "8k_0227": "000110465926021050/tm267374d1_8k.htm",
 "10q_q3": "000101872426000040/amzn-20260930.htm",
}
kw = re.compile(r"(Anthropic|OpenAI|acqui|strategic|convertible note|non-marketable|Rivian|equity investment|warrant)", re.I)
for k, p in docs.items():
    t = get_text(base + p, "deals-analyst")
    t = html.unescape(re.sub(r"<[^>]+>", " ", t)); t = re.sub(r"\s+", " ", t)
    print("=====", k, base + p, len(t))
    if k.startswith("8k"):
        print(t[:6000])
    else:
        seen = 0
        for m in kw.finditer(t):
            if m.start() < seen: continue
            print("...", t[max(0,m.start()-300):m.start()+700]); seen = m.start()+700

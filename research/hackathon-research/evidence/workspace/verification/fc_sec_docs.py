import sys
sys.stdout.reconfigure(encoding="utf-8")
import pathlib, re, html
ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from pipeline.common import cached_get
url = sys.argv[1]
pats = sys.argv[2:]
p = cached_get(url, "fact-checker")
t = p.read_text(encoding="utf-8", errors="replace")
t = re.sub(r"<[^>]+>", " ", t); t = html.unescape(t); t = re.sub(r"\s+", " ", t)
print("chars", len(t))
for pat in pats:
    for m in list(re.finditer(pat, t, re.I))[:6]:
        print(f"[{pat}] ...{t[max(0,m.start()-350):m.end()+350]}...\n")

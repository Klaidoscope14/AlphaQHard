"""Cache a fetched page: cache_page.py <slug> <url> <tool>  (content on stdin). Auto-numbers NNN."""
import sys
sys.stdout.reconfigure(encoding="utf-8")
sys.stdin.reconfigure(encoding="utf-8")
import pathlib, datetime, re
ROOT = pathlib.Path(__file__).resolve().parents[2]
d = ROOT / "evidence/data/raw/fact-checker"; d.mkdir(parents=True, exist_ok=True)
nums = [int(m.group(1)) for f in d.glob("*.md") if (m := re.match(r"(\d{3})-", f.name))]
n = max(nums, default=0) + 1
slug, url, tool = sys.argv[1:4]
p = d / f"{n:03d}-{slug}.md"
now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
p.write_text(f"url: {url}\nfetched_at: {now}\ntool: {tool}\n\n" + sys.stdin.read(), encoding="utf-8")
print(p.name)

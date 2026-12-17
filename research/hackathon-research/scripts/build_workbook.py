"""Phase 7: build reading/amazon_research.xlsx (contracts C§13).

One sheet per findings.jsonl and per research CSV, plus verification, scoreboard and
opportunities. Values only (no formulas), so no recalculation step is needed.
A gapped research agent's sheets are skipped (gaps read from the run log via verify.py).

Type rules (Review 5, CR-25/26): JSONL values keep their JSON types (strings are never
coerced). A CSV column becomes numeric only if every non-empty value in it is a plain number
without leading zeros and with at most 15 significant digits. Every string cell is stored as
text, so a value starting with "=" or "#" is never a formula or an error cell.
"""
import sys

sys.stdout.reconfigure(encoding="utf-8")

import csv
import json
import os
import pathlib
import re

from openpyxl import Workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

ROOT = pathlib.Path(__file__).resolve().parent.parent
WS = ROOT / "evidence/workspace"
OUT = ROOT / "reading" / "amazon_research.xlsx"
MAX_CELL = 32767

# sheet -> (owning agent or None, source path, kind)
SHEETS = [
    ("products", "product-mapper", WS / "products/findings.jsonl", "jsonl"),
    ("eng_blogs", "eng-blog-miner", WS / "eng_blogs/findings.jsonl", "jsonl"),
    ("deals", "deals-analyst", WS / "deals/findings.jsonl", "jsonl"),
    ("stock_findings", "market-quant", WS / "stock/findings.jsonl", "jsonl"),
    ("capex_findings", "capex-analyst", WS / "capex/findings.jsonl", "jsonl"),
    ("competitors", "competitor-analyst", WS / "competitors/findings.jsonl", "jsonl"),
    ("winners_findings", "winners-analyst", WS / "winners/findings.jsonl", "jsonl"),
    ("stock_prices", "market-quant", WS / "stock/prices.csv", "csv"),
    ("stock_metrics", "market-quant", WS / "stock/metrics.csv", "csv"),
    ("large_moves", "market-quant", WS / "stock/large_moves.csv", "csv"),
    ("earnings_moves", "market-quant", WS / "stock/earnings_moves.csv", "csv"),
    ("capex_quarterly", "capex-analyst", WS / "capex/capex_quarterly.csv", "csv"),
    ("competitor_matrix", "competitor-analyst", WS / "competitors/matrix.csv", "csv"),
    ("winners_projects", "winners-analyst", WS / "winners/projects.csv", "csv"),
    ("verification", None, WS / "verification/verdicts.jsonl", "jsonl"),
    ("scoreboard", None, WS / "panel/scoreboard.csv", "csv"),
]

FONT = Font(name="Arial", size=10)
HEAD = Font(name="Arial", size=10, bold=True, color="FFFFFF")
FILL = PatternFill("solid", fgColor="1F3864")
# plain number, no leading zeros (0 and 0.x allowed), no exponent
NUM = re.compile(r"^-?(0|[1-9]\d*)(\.\d+)?$")
SURROGATE = re.compile(r"[\ud800-\udfff]")
truncated = []


def fail(msg):
    # Never leave a stale workbook behind for the checker to accept (CR-27).
    if OUT.exists():
        OUT.unlink()
    sys.exit(f"build_workbook: {msg}")


def gapped_agents():
    sys.path.insert(0, str(ROOT / "scripts"))
    import verify  # noqa: E402  (read-only use: which Phase 2 agents are gapped)
    return set(verify.phase2_gapped())


def clean_text(s, where):
    s = SURROGATE.sub("�", ILLEGAL_CHARACTERS_RE.sub("", s))
    if len(s) > MAX_CELL:
        truncated.append(where)
        s = s[:MAX_CELL - 15] + " [truncated]"
    return s


def json_cell(v):
    """JSONL value -> cell value; strings stay strings."""
    if v is None:
        return ""
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, (int, float)):
        return v
    if isinstance(v, (list, tuple)):
        return "; ".join(str(x) for x in v)
    if isinstance(v, dict):
        return json.dumps(v, ensure_ascii=False)
    return str(v)


def numeric_column(values):
    vals = [v for v in values if v != ""]
    return bool(vals) and all(
        NUM.match(v) and len(v.lstrip("-").replace(".", "").lstrip("0")) <= 15 for v in vals)


def read_jsonl(p):
    rows, keys = [], []
    for n, line in enumerate(p.read_text(encoding="utf-8").split("\n"), 1):
        if not line.strip():
            continue
        try:
            r = json.loads(line)
        except json.JSONDecodeError as e:
            fail(f"{p.relative_to(ROOT)} line {n} is not JSON ({e.msg})")
        rows.append(r)
        for k in r:
            if k not in keys:
                keys.append(k)
    return keys, [[json_cell(r.get(k)) for k in keys] for r in rows]


def read_csv(p):
    with open(p, encoding="utf-8", newline="") as fh:
        rows = [r for r in csv.reader(fh)]
    if not rows:
        fail(f"{p.relative_to(ROOT)} is empty")
    header, body = rows[0], [r for r in rows[1:] if r]
    width = len(header)
    body = [(r + [""] * width)[:width] for r in body]
    numeric = [numeric_column([r[i] for r in body]) for i in range(width)]
    out = []
    for r in body:
        out.append([(float(v) if "." in v else int(v)) if numeric[i] and v != "" else v
                    for i, v in enumerate(r)])
    return header, out


def write_sheet(wb, name, header, rows):
    ws = wb.create_sheet(name)
    ws.append([clean_text(str(h), f"{name}!header") for h in header])
    for r_i, r in enumerate(rows, 2):
        ws.append([clean_text(v, f"{name}!row{r_i}") if isinstance(v, str) else v for v in r])
    for row in ws.iter_rows():
        for c in row:
            if isinstance(c.value, str):
                c.data_type = "s"  # never a formula or error cell (CR-26)
            c.font = FONT
    for c in ws[1]:
        c.font, c.fill = HEAD, FILL
        c.alignment = Alignment(vertical="top", wrap_text=True)
    for i, h in enumerate(header, 1):
        width = max([len(str(h))] + [len(str(r[i - 1])) for r in rows[:200] if i - 1 < len(r)])
        ws.column_dimensions[get_column_letter(i)].width = min(max(width + 2, 8), 60)
    ws.freeze_panes = "A2"
    ws.auto_filter.ref = ws.dimensions
    return ws


def opportunities_rows():
    header, rows = read_csv(WS / "panel/scoreboard.csv")
    text = (ROOT / "reading/opportunities.md").read_text(encoding="utf-8")
    in_report = set(re.findall(r"^## O\d+ — .+\((I\d{2})\)\s*$", text, re.M))
    col = {h: i for i, h in enumerate(header)}
    ids = {r[col["idea_id"]] for r in rows}
    stray = sorted(in_report - ids)
    if stray:
        fail(f"opportunities.md ideas not on the scoreboard: {stray}")

    def key(r):  # C§12 rank keys: total, overall_mean, top3_votes (all descending)
        mean = r[col["overall_mean"]]
        return (-float(r[col["total"]]), -float(mean if mean != "" else 0),
                -float(r[col["top3_votes"]]))

    rows = sorted(rows, key=key)  # stable: ties keep file order for display only
    out, prev, rank = [], None, 0
    for n, r in enumerate(rows, 1):
        if key(r) != prev:  # tied ideas share a rank (CR-28)
            rank, prev = n, key(r)
        out.append([rank, "yes" if r[col["idea_id"]] in in_report else "no"] + r)
    return ["rank", "in_report"] + header, out


def main():
    gaps = gapped_agents()
    wb = Workbook()
    wb.remove(wb.active)
    made = []
    for name, agent, path, kind in SHEETS:
        if agent in gaps:
            print(f"skip {name}: {agent} is gapped")
            continue
        if not path.is_file():
            fail(f"missing input for sheet {name}: {path.relative_to(ROOT)}")
        header, rows = read_jsonl(path) if kind == "jsonl" else read_csv(path)
        if not rows:
            fail(f"no data rows for sheet {name}")
        write_sheet(wb, name, header, rows)
        made.append((name, len(rows)))
    header, rows = opportunities_rows()
    write_sheet(wb, "opportunities", header, rows)
    made.append(("opportunities", len(rows)))
    OUT.parent.mkdir(exist_ok=True)
    tmp = OUT.with_suffix(".tmp.xlsx")
    try:
        wb.save(tmp)
        os.replace(tmp, OUT)
    except Exception as e:  # noqa: BLE001
        tmp.unlink(missing_ok=True)
        fail(f"could not save workbook ({e!r})")
    for w in truncated:
        print(f"warning: a cell in {w} was longer than {MAX_CELL} characters and was truncated")
    print(f"wrote {OUT.relative_to(ROOT)}: " + ", ".join(f"{n} ({k})" for n, k in made))


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception as e:  # noqa: BLE001
        fail(f"unexpected error ({e!r})")

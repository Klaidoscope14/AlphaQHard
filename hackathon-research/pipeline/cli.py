"""Re-run the code-based research.

    uv run python -m pipeline.cli run --all
    uv run python -m pipeline.cli run --only stock|capex

Exit codes: 0 all requested modules succeeded; 1 at least one failed (others still
run); 2 a requested module does not exist (not implemented yet).
"""
from __future__ import annotations

import argparse
import importlib
import sys
import traceback

MODULES = {
    "stock": ("pipeline.sources.stock", "pipeline.analysis.stock_analysis"),
    "capex": ("pipeline.sources.edgar", "pipeline.analysis.capex"),
}
ORDER = ["stock", "capex"]


def _load(name):
    try:
        return importlib.import_module(name)
    except ModuleNotFoundError as exc:
        if exc.name == name:
            return None
        raise


def run_module(key: str) -> int:
    src_name, ana_name = MODULES[key]
    try:
        src, ana = _load(src_name), _load(ana_name)
    except Exception:  # noqa: BLE001 - import-time failure of one module must not stop the other
        print(f"[cli] {key}: FAILED (import error)", file=sys.stderr)
        traceback.print_exc()
        return 1
    if src is None or ana is None or not hasattr(src, "fetch") or not hasattr(ana, "run"):
        print(f"[cli] module '{key}' is not implemented yet", file=sys.stderr)
        return 2
    try:
        fetched = src.fetch()
        print(f"[cli] {key}: fetch ok ({len(fetched or [])} cached files)")
        outputs = ana.run()
        for p in outputs or []:
            print(f"[cli] {key}: wrote {p}")
        return 0
    except Exception:  # noqa: BLE001 - report and continue with the other module
        print(f"[cli] {key}: FAILED", file=sys.stderr)
        traceback.print_exc()
        return 1


def main(argv=None) -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(prog="pipeline.cli", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="cmd", required=True)
    run = sub.add_parser("run", help="run code-based research modules")
    g = run.add_mutually_exclusive_group(required=True)
    g.add_argument("--all", action="store_true", help="run stock then capex")
    g.add_argument("--only", choices=ORDER, help="run one module")
    args = parser.parse_args(argv)
    keys = ORDER if args.all else [args.only]
    codes = [run_module(k) for k in keys]
    if any(c == 2 for c in codes):
        return 2
    return 1 if any(c == 1 for c in codes) else 0


if __name__ == "__main__":
    sys.exit(main())

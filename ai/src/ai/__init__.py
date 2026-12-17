"""AI/ML layer: spike detection, cause analysis and the root-cause agent.

    ai serve    start the HTTP API (port 8086)
    ai detect   start the spike detector loop
"""

import sys


def main() -> None:
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "serve":
        from .server import serve

        serve()
    elif cmd == "detect":
        from .detector import run

        run()
    else:
        print(__doc__.strip())

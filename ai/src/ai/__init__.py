"""AI/ML layer: spike detection, cause analysis and the root-cause agent.

    ai serve    start the HTTP API (port 8086)
    ai detect   start the spike detector loop
    ai healthcheck serve|detect   exit 0 if that one is working (used by ECS)
"""

import sys


def _healthy(role: str) -> bool:
    if role == "detect":
        from .heartbeat import alive

        return alive()
    import os
    import urllib.request

    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{os.environ.get('AI_PORT', '8086')}/ping", timeout=3) as r:
            return r.status == 200
    except OSError:
        return False


def main() -> None:
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "serve":
        from .server import serve

        serve()
    elif cmd == "detect":
        from .detector import run

        run()
    elif cmd == "healthcheck":
        sys.exit(0 if _healthy(sys.argv[2] if len(sys.argv) > 2 else "serve") else 1)
    else:
        print(__doc__.strip())

"""Shows that the detector's loop is still turning. Kept apart and free of heavy
imports: the container health check has 5 seconds on a quarter of a CPU."""

import pathlib
import tempfile
import time

FILE = pathlib.Path(tempfile.gettempdir()) / "aq-detector-heartbeat"
# An explanation can take a minute or two per new spike.
STUCK_AFTER_S = 600


def beat() -> None:
    FILE.touch()


def alive() -> bool:
    try:
        return time.time() - FILE.stat().st_mtime < STUCK_AFTER_S
    except FileNotFoundError:
        return False

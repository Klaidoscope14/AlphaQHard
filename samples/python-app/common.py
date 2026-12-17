"""Shared helpers for the sample apps."""

import json
import os
import pathlib

REPO = pathlib.Path(__file__).resolve().parents[2]
PROXY_URL = os.environ.get("PROXY_URL", "http://127.0.0.1:8080/v1")
MODEL = os.environ.get("HIVE_MODEL", "deepseek-ai/deepseek-v4.1-flash-1017")


def hive_key() -> str:
    """The app's own Hive key, from the environment or the repo's .env file."""
    key = os.environ.get("HIVE_API_KEY")
    env_file = REPO / ".env"
    if not key and env_file.exists():
        for line in env_file.read_text().splitlines():
            if line.startswith("HIVE_API_KEY="):
                key = line.split("=", 1)[1].strip().strip('"')
    if not key:
        raise SystemExit("HIVE_API_KEY not set. Add it to .env in the repo root.")
    return key


def price_per_token(provider: str, model: str) -> tuple[float, float] | None:
    """(input, output) USD per token from config/prices.json, if known."""
    prices = json.loads((REPO / "config" / "prices.json").read_text())
    p = prices.get(provider, {}).get(model)
    return (p["input"] / 1e6, p["output"] / 1e6) if p else None

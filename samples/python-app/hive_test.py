"""Phase 0 check: one small streamed request to Hive's OpenAI-compatible API.

Reads HIVE_API_KEY from the environment or from the repo's .env file.
Prints the answer and the token usage. Never prints the key.
Uses only the Python standard library.
"""

import json
import os
import pathlib
import ssl
import sys
import time
import urllib.request

BASE_URL = os.environ.get("HIVE_BASE_URL", "https://api-cdn.thehive.ai/api/v3")
MODEL = os.environ.get("HIVE_MODEL", "deepseek-ai/deepseek-v4.1-flash-1017")


def load_key() -> str:
    key = os.environ.get("HIVE_API_KEY")
    env_file = pathlib.Path(__file__).resolve().parents[2] / ".env"
    if not key and env_file.exists():
        for line in env_file.read_text().splitlines():
            if line.startswith("HIVE_API_KEY="):
                key = line.split("=", 1)[1].strip().strip('"')
    if not key:
        sys.exit("HIVE_API_KEY not set. Add it to .env in the repo root.")
    return key


def main() -> None:
    body = {
        "model": MODEL,
        "messages": [{"role": "user", "content": "Reply with exactly: Hello from Hive"}],
        "max_tokens": 20,
        "stream": True,
        "stream_options": {"include_usage": True},
    }
    req = urllib.request.Request(
        f"{BASE_URL}/chat/completions",
        data=json.dumps(body).encode(),
        headers={
            "Authorization": f"Bearer {load_key()}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    started = time.monotonic()
    answer, usage = [], None
    # python.org builds on macOS may lack CA certificates; fall back to the
    # system bundle. Certificate checks stay on.
    cafile = "/etc/ssl/cert.pem" if pathlib.Path("/etc/ssl/cert.pem").exists() else None
    ctx = ssl.create_default_context(cafile=cafile)
    with urllib.request.urlopen(req, timeout=60, context=ctx) as resp:
        for raw in resp:
            line = raw.decode().strip()
            if not line.startswith("data:"):
                continue
            data = line[5:].strip()
            if data == "[DONE]":
                break
            chunk = json.loads(data)
            for choice in chunk.get("choices") or []:
                answer.append((choice.get("delta") or {}).get("content") or "")
            usage = chunk.get("usage") or usage
    print("model:  ", MODEL)
    print("answer: ", "".join(answer).strip())
    print("usage:  ", usage)
    print(f"time:    {time.monotonic() - started:.2f}s")


if __name__ == "__main__":
    main()

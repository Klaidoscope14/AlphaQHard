"""Shared helpers for the pipeline (orchestrator-owned; contracts.md section 7).

- Repo paths and the fixed research windows.
- SEC_USER_AGENT from the environment or .env (never printed).
- cached_get(): cached HTTP GET that stores bodies under evidence/data/raw/<agent>/ and
  appends {"url", "path", "fetched_at"} to evidence/data/raw/<agent>/_index.jsonl.
  sec.gov requests send SEC_USER_AGENT, are limited to 3 requests per second per
  process, back off on 429/5xx, and on 403 pause all SEC calls for 10 minutes,
  then retry once.
"""
from __future__ import annotations

import datetime as _dt
import hashlib
import json
import os
import pathlib
import re
import sys
import threading
import time
from urllib.parse import urlparse

import requests

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA_RAW = ROOT / "evidence" / "data" / "raw"
WORKSPACE = ROOT / "evidence/workspace"
REPORTS = ROOT / "reading"

# Stock window: inclusive; yfinance end is exclusive, so use STOCK_END_EXCLUSIVE.
STOCK_START = "2025-12-10"
STOCK_END = "2026-12-10"
STOCK_END_EXCLUSIVE = "2026-12-11"
TICKERS = ["AMZN", "MSFT", "GOOGL", "META", "WMT", "SHOP"]
RESEARCH_START = "2025-12-11"
RESEARCH_END = "2026-12-11"
AMZN_CIK = "0001018724"

SEC_HOSTS = ("sec.gov", "www.sec.gov", "data.sec.gov", "efts.sec.gov")
SEC_MIN_INTERVAL = 1.0 / 3.0  # at most 3 requests per second per process
SEC_403_PAUSE = 600  # seconds
DEFAULT_UA = "AmazonResearchPipeline/0.1 (research; python-requests)"

_sec_lock = threading.Lock()
_sec_last = [0.0]
_sec_paused_until = [0.0]


def utc_now() -> str:
    return _dt.datetime.now(_dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _read_env_file() -> dict:
    env = {}
    p = ROOT / ".env"
    if p.is_file():
        for line in p.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, _, v = line.partition("=")
            env[k.strip()] = v.strip().strip('"').strip("'")
    return env


def sec_user_agent() -> str:
    """Return the SEC User-Agent. Raises RuntimeError if missing. Never print it."""
    ua = (os.environ.get("SEC_USER_AGENT") or _read_env_file().get("SEC_USER_AGENT", "")).strip()
    if "@" not in ua:
        raise RuntimeError("SEC_USER_AGENT is missing from the environment and .env")
    if any(ord(c) < 32 or ord(c) == 127 for c in ua):
        raise RuntimeError("SEC_USER_AGENT contains control characters (value not shown)")
    return ua


def is_sec(url: str) -> bool:
    host = (urlparse(url).hostname or "").lower()
    return host in SEC_HOSTS or host.endswith(".sec.gov")


def normalize_url(url: str) -> str:
    u = url.split("#", 1)[0]
    return u.rstrip("/")


def _slug(url: str, n: int = 60) -> str:
    s = re.sub(r"[^A-Za-z0-9]+", "-", normalize_url(url).split("://", 1)[-1]).strip("-")
    return s[:n] or "page"


def _index_path(agent: str) -> pathlib.Path:
    return DATA_RAW / agent / "_index.jsonl"


def cache_lookup(agent: str, url: str) -> pathlib.Path | None:
    idx = _index_path(agent)
    if not idx.is_file():
        return None
    key = normalize_url(url)
    hit = None
    for line in idx.read_text(encoding="utf-8").splitlines():
        try:
            rec = json.loads(line)
        except json.JSONDecodeError:
            continue
        if normalize_url(rec.get("url", "")) == key:
            p = ROOT / rec["path"]
            if p.is_file():
                hit = p
    return hit


def _sec_wait():
    with _sec_lock:
        now = time.monotonic()
        if _sec_paused_until[0] > now:
            time.sleep(_sec_paused_until[0] - now)
            now = time.monotonic()
        gap = now - _sec_last[0]
        if gap < SEC_MIN_INTERVAL:
            time.sleep(SEC_MIN_INTERVAL - gap)
        _sec_last[0] = time.monotonic()


def _http_get(url: str, headers: dict, timeout: float) -> requests.Response:
    sec = is_sec(url)
    retried_403 = False
    backoff = 2.0
    for attempt in range(6):
        if sec:
            _sec_wait()
        try:
            resp = requests.get(url, headers=headers, timeout=timeout)
        except requests.exceptions.InvalidHeader:
            raise RuntimeError("invalid request header (value not shown)") from None
        except (requests.ConnectionError, requests.Timeout):
            if attempt == 5:
                raise
            time.sleep(backoff)
            backoff *= 2
            continue
        if resp.status_code == 403 and sec:
            if retried_403:
                return resp
            print(f"[common] SEC returned 403 (throttled); pausing all SEC calls for "
                  f"{SEC_403_PAUSE // 60} minutes", file=sys.stderr)
            with _sec_lock:
                _sec_paused_until[0] = time.monotonic() + SEC_403_PAUSE
            retried_403 = True
            continue
        if resp.status_code == 429 or resp.status_code >= 500:
            if attempt == 5:
                return resp
            time.sleep(backoff)
            backoff *= 2
            continue
        return resp
    return resp


def cached_get(url: str, agent: str, *, suffix: str | None = None, headers: dict | None = None,
               timeout: float = 30.0, refresh: bool = False) -> pathlib.Path:
    """GET url, caching the body under evidence/data/raw/<agent>/. Returns the cached file path.

    Raises requests.HTTPError on a non-2xx final response.
    """
    if not refresh:
        hit = cache_lookup(agent, url)
        if hit is not None:
            return hit
    h = {"User-Agent": DEFAULT_UA, "Accept-Encoding": "gzip, deflate"}
    if is_sec(url):
        h["User-Agent"] = sec_user_agent()
    if headers:
        h.update(headers)
    resp = _http_get(url, h, timeout)
    resp.raise_for_status()
    folder = DATA_RAW / agent
    folder.mkdir(parents=True, exist_ok=True)
    if suffix is None:
        ctype = resp.headers.get("Content-Type", "")
        suffix = (".json" if "json" in ctype else ".xml" if "xml" in ctype
                  else ".html" if "html" in ctype else ".txt")
    digest = hashlib.sha256(normalize_url(url).encode("utf-8")).hexdigest()[:10]
    path = folder / f"{_slug(url)}-{digest}{suffix}"
    path.write_bytes(resp.content)
    rel = path.relative_to(ROOT).as_posix()
    with _index_path(agent).open("a", encoding="utf-8") as fh:
        fh.write(json.dumps({"url": url, "path": rel, "fetched_at": utc_now()}) + "\n")
    return path


def get_json(url: str, agent: str, **kw):
    p = cached_get(url, agent, suffix=".json", **kw)
    return json.loads(p.read_text(encoding="utf-8"))


def get_text(url: str, agent: str, **kw) -> str:
    return cached_get(url, agent, **kw).read_text(encoding="utf-8", errors="replace")

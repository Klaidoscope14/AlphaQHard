"""Small HTTP clients for our other services (internal API key added)."""

from __future__ import annotations

import httpx

from . import config

_http = httpx.Client(timeout=10.0, headers={"x-api-key": config.API_KEY})


def cost(path: str, **params) -> dict:
    r = _http.get(f"{config.COST_URL}{path}", params=params)
    r.raise_for_status()
    return r.json()


def limit(path: str, **params) -> dict:
    r = _http.get(f"{config.LIMIT_URL}{path}", params=params)
    r.raise_for_status()
    return r.json()


def send(url: str, body: dict, **headers: str) -> dict:
    r = _http.post(url, json=body, headers=headers)
    r.raise_for_status()
    return r.json()


def put(url: str, body: dict, **headers: str) -> dict:
    r = _http.put(url, json=body, headers=headers)
    r.raise_for_status()
    return r.json()


def alert(tenant: str, app: str, level: str, kind: str, message: str, **extra) -> None:
    body = {"tenant": tenant, "app": app, "level": level, "kind": kind, "message": message, **extra}
    try:
        _http.post(f"{config.NOTIFY_URL}/internal/alerts", json=body).raise_for_status()
    except httpx.HTTPError as e:  # alerts are best-effort
        print(f"alert not sent: {e}")

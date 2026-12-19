"""HTTP API of the AI layer, built on Bedrock AgentCore's app so the same
code can run on AgentCore Runtime (POST /invocations) after the AWS deploy.

Extra routes for the dashboard:
  POST /v1/explain              root-cause explanation
  GET  /v1/anomaly?tenant=dev   latest spike assessment per app
  GET  /v1/releases?tenant=dev  cost of each app's newest version, compared with the one before
  GET  /v1/conversations?tenant=dev  cost per conversation, last 24 hours
  GET/PUT /v1/detection/settings
"""

from __future__ import annotations

import math
import time

import httpx
import uvicorn
from bedrock_agentcore.runtime import BedrockAgentCoreApp
from starlette.concurrency import run_in_threadpool
from starlette.requests import Request
from starlette.responses import JSONResponse

from . import clients, config, conversations, store
from .agent import explain

app = BedrockAgentCoreApp()


@app.entrypoint
def invoke(payload: dict) -> dict:
    """AgentCore Runtime entry point."""
    return explain(
        tenant=payload.get("tenant", "dev"),
        current_minutes=payload.get("current_minutes", 60),
        baseline_minutes=payload.get("baseline_minutes", 60),
        question=payload.get("prompt") or payload.get("question") or "Why did AI spend change?",
        **_about(payload),
    )


def _about(body: dict) -> dict:
    """Which app, and up to when. Anything else is ignored: the answer is then about all apps, until now."""
    out = {}
    if isinstance(body.get("app"), str):
        out["app"] = body["app"][:200]
    end = body.get("end_ms")
    if isinstance(end, (int, float)) and not isinstance(end, bool) and 0 < end <= time.time() * 1000:
        out["end_ms"] = int(end)
    return out


def _authed(request: Request) -> bool:
    return request.headers.get("x-api-key") == config.API_KEY


async def explain_route(request: Request) -> JSONResponse:
    if not _authed(request):
        return JSONResponse({"error": "bad api key"}, status_code=401)
    body = await request.json()
    try:
        result = await run_in_threadpool(
            explain,
            tenant=body.get("tenant", "dev"),
            current_minutes=body.get("current_minutes", 60),
            baseline_minutes=body.get("baseline_minutes", 60),
            use_ai=body.get("use_ai", True),
            **_about(body),
        )
    except Exception as e:
        return JSONResponse({"error": f"could not analyse: {type(e).__name__}"}, status_code=503)
    return JSONResponse(result)


async def anomaly_route(request: Request) -> JSONResponse:
    if not _authed(request):
        return JSONResponse({"error": "bad api key"}, status_code=401)
    tenant = request.query_params.get("tenant", "dev")
    items = await run_in_threadpool(store.all_items, store.STATE, tenant)
    return JSONResponse({"apps": {k.removeprefix("APP#"): v for k, v in items.items() if k.startswith("APP#")}})


async def releases_route(request: Request) -> JSONResponse:
    if not _authed(request):
        return JSONResponse({"error": "bad api key"}, status_code=401)
    tenant = request.query_params.get("tenant", "dev")
    items = await run_in_threadpool(store.all_items, store.STATE, tenant)
    return JSONResponse({"apps": {k.removeprefix("REL#"): v for k, v in items.items() if k.startswith("REL#")},
                         "history": {k.removeprefix("RELS#"): v["releases"] for k, v in items.items() if k.startswith("RELS#")}})


def _conversations(tenant: str) -> dict:
    now_ms = int(time.time() * 1000)
    got = clients.cost("/v1/requests", tenant=tenant, from_ms=now_ms - 86_400_000, to_ms=now_ms, limit=5000, newest=True)
    return {"apps": conversations.summary(got["requests"], now_ms), "period_hours": 24}


async def conversations_route(request: Request) -> JSONResponse:
    if not _authed(request):
        return JSONResponse({"error": "bad api key"}, status_code=401)
    try:
        return JSONResponse(await run_in_threadpool(_conversations, request.query_params.get("tenant", "dev")))
    except httpx.HTTPError:
        return JSONResponse({"error": "cost data unavailable"}, status_code=503)


async def settings_route(request: Request) -> JSONResponse:
    if not _authed(request):
        return JSONResponse({"error": "bad api key"}, status_code=401)
    if request.method == "GET":
        tenant = request.query_params.get("tenant", "dev")
        items = await run_in_threadpool(store.all_items, store.SETTINGS, tenant)
        return JSONResponse({
            "defaults": {"wait_minutes": config.DEFAULT_WAIT_MINUTES, "min_usd_per_min": config.DEFAULT_MIN_USD_PER_MIN},
            "apps": {k.removeprefix("APP#"): v for k, v in items.items()},
        })
    body = await request.json()
    app_name = str(body.get("app", "")).strip()
    try:
        wait = int(body["wait_minutes"])
        min_usd = float(body.get("min_usd_per_min", config.DEFAULT_MIN_USD_PER_MIN))
    except (KeyError, TypeError, ValueError, OverflowError):
        return JSONResponse({"error": "wait_minutes (whole minutes) is required"}, status_code=400)
    # JSON from Python may carry NaN or Infinity, which no spending ever passes.
    if not app_name or not 1 <= wait <= 60 or not math.isfinite(min_usd) or min_usd < 0:
        return JSONResponse({"error": "app is required; wait_minutes must be 1-60, min_usd_per_min 0 or more"}, status_code=400)
    data = {"wait_minutes": wait, "min_usd_per_min": min_usd}
    await run_in_threadpool(store.put, store.SETTINGS, body.get("tenant", "dev"), f"APP#{app_name}", data)
    return JSONResponse({"ok": True, "app": app_name, **data})


app.add_route("/v1/explain", explain_route, methods=["POST"])
app.add_route("/v1/anomaly", anomaly_route, methods=["GET"])
app.add_route("/v1/conversations", conversations_route, methods=["GET"])
app.add_route("/v1/releases", releases_route, methods=["GET"])
app.add_route("/v1/detection/settings", settings_route, methods=["GET", "PUT"])


def serve() -> None:
    uvicorn.run(app, host=config.AI_HOST, port=config.AI_PORT, log_level="info")


if __name__ == "__main__":
    serve()

#!/usr/bin/env python3
"""End-to-end test of the whole platform on this machine, with a fake AI
provider, so it costs nothing and needs no AWS.

Starts its own in-memory DynamoDB and every service (two copies of limit,
control and cost) on their own ports, then checks:

  1. a request through the proxy is priced and counted once
  2. a customer's key cannot report, or read rules, for another customer
  3. budget reached -> hold -> Continue lets the waiting request through
  4. a Continue that is too small asks again
  5. nobody answers -> the owner's default applies, once
  6. an agent stuck in a loop is reported, and stopped only when told to
  7. a cost test copies the right number of calls and compares them
  8. changes are written down and can be undone
  9. the 80% warning and the Optimise page give the same advice, and neither
     calls a switch that raises the bill a saving
 10. a switch's real result is compared with what we said it would save
 11. a customer added to the database is served without a restart, at their own prices
 12. the active copy of each service is killed -> the other takes over

Build first (`make e2e` does): cargo build, go build into .dev/bin.
"""

import hashlib
import json
import os
import pathlib
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

REPO = pathlib.Path(__file__).resolve().parents[2]
KEY, ACME_KEY = "e2e-internal-key", "aqk_e2e_acme"
MODEL, CHEAP = "deepseek-ai/deepseek-v4.1-flash-1017", "zai-org/glm-5.3-flash"
PRICES = json.loads((REPO / "config" / "prices.json").read_text())["hive"]
TOKENS = {"prompt_tokens": 1000, "completion_tokens": 1000}
COST = (1000 * PRICES[MODEL]["input"] + 1000 * PRICES[MODEL]["output"]) / 1e6  # a request on MODEL
CHEAP_COST = (1000 * PRICES[CHEAP]["input"] + 1000 * PRICES[CHEAP]["output"]) / 1e6
# An agent whose long prompts are mostly cached, as Hive reports it.
CACHED = {"prompt_tokens": 10_000, "completion_tokens": 100, "prompt_tokens_details": {"cached_tokens": 9_500}, "completion_tokens_details": {"reasoning_tokens": 60}}


def price(model: str, usage: dict) -> float:
    p, cached = PRICES[model], usage.get("prompt_tokens_details", {}).get("cached_tokens", 0)
    return ((usage["prompt_tokens"] - cached) * p["input"] + cached * p["cached_input"] + usage["completion_tokens"] * p["output"]) / 1e6


procs: dict[str, subprocess.Popen] = {}
logs = pathlib.Path(tempfile.mkdtemp(prefix="aq-e2e-"))
provider_calls = 0
provider_cost = 0.0  # what those calls should come to


class Provider(BaseHTTPRequestHandler):
    def do_POST(self):
        global provider_calls, provider_cost
        asked = json.loads(self.rfile.read(int(self.headers["content-length"])))
        provider_calls += 1
        kind = next((m["content"] for m in asked["messages"] if m["role"] == "system"), "")
        usage = CACHED if kind == "cached" else TOKENS
        answer = {"choices": [{"message": {"content": "hi"}, "finish_reason": "stop"}], "usage": usage}
        if kind == "silent":
            del answer["usage"]  # works, but never says what it used
        else:
            provider_cost += price(asked["model"], usage)
        body = json.dumps(answer).encode()
        self.send_response(200)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


class Balancer(BaseHTTPRequestHandler):
    """Stands in for the load balancer: sends each call to a healthy copy, in turn."""

    targets: list[int] = []
    turn = 0

    def relay(self):
        cls = type(self)
        body = self.rfile.read(int(self.headers.get("content-length") or 0))
        cls.turn += 1
        n = cls.turn % len(cls.targets)
        for port in cls.targets[n:] + cls.targets[:n]:
            req = urllib.request.Request(f"http://127.0.0.1:{port}{self.path}", data=body or None, method=self.command)
            for k in ("x-api-key", "content-type", "x-aq-user", "x-aq-roles"):
                if self.headers.get(k):
                    req.add_header(k, self.headers[k])
            try:
                with urllib.request.urlopen(req, timeout=30) as r:
                    status, out = r.status, r.read()
            except urllib.error.HTTPError as e:
                status, out = e.code, e.read()
            except OSError:
                continue  # that copy is down
            self.send_response(status)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(out)))
            self.end_headers()
            self.wfile.write(out)
            return
        self.send_error(503)

    do_GET = do_POST = do_PUT = do_DELETE = relay

    def log_message(self, *_):
        pass


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def serve(handler) -> int:
    srv = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv.server_port


def start(name: str, cmd: list[str], env: dict) -> None:
    out = open(logs / f"{name}.log", "w")
    procs[name] = subprocess.Popen(cmd, cwd=REPO, env={"PATH": os.environ["PATH"], "RUST_LOG": "info", **env}, stdout=out, stderr=out)


def call(method: str, url: str, body=None, key=KEY, timeout=40, **headers):
    req = urllib.request.Request(url, method=method, data=json.dumps(body).encode() if body is not None else None)
    req.add_header("content-type", "application/json")
    req.add_header("x-api-key", key)
    for k, v in headers.items():
        req.add_header(k.replace("_", "-"), v)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, json.loads(r.read() or b"null")
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            return e.code, json.loads(raw)
        except ValueError:
            return e.code, raw.decode()


def wait(what: str, check, seconds: float = 30):
    end = time.time() + seconds
    last = None
    while time.time() < end:
        try:
            last = check()
            if last:
                return last
        except (OSError, LookupError, TypeError, StopIteration) as e:
            last = e
        time.sleep(0.2)
    raise AssertionError(f"timed out waiting for: {what} (last: {last!r})")


def check(ok, what: str) -> None:
    if not ok:
        raise AssertionError(what)
    print(f"  ok  {what}", flush=True)


def main() -> None:
    ddb_port = free_port()
    ddb = f"http://127.0.0.1:{ddb_port}"
    name = f"aq-e2e-{os.getpid()}"
    subprocess.run(
        ["docker", "run", "-d", "--rm", "--name", name, "-p", f"127.0.0.1:{ddb_port}:8000", "amazon/dynamodb-local:3.3.2",
         "-jar", "DynamoDBLocal.jar", "-sharedDb", "-inMemory"],
        check=True, stdout=subprocess.DEVNULL,
    )  # fmt: skip
    try:
        run(ddb)
    except BaseException:
        print(f"\nservice logs: {logs}", file=sys.stderr)
        for f in sorted(logs.glob("*.log")):
            print(f"--- {f.name}\n" + "\n".join(f.read_text().splitlines()[-8:]), file=sys.stderr)
        raise
    finally:
        for p in procs.values():
            p.kill()
        subprocess.run(["docker", "kill", name], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def run(ddb: str) -> None:
    aws = {"DYNAMODB_ENDPOINT": ddb, "AWS_ACCESS_KEY_ID": "local", "AWS_SECRET_ACCESS_KEY": "local", "AWS_REGION": "ap-south-1"}
    subprocess.run(["scripts/create-tables.sh"], cwd=REPO, env={**os.environ, **aws}, check=True, stdout=subprocess.DEVNULL)

    base = {**aws, "AQ_API_KEY": KEY, "TENANTS": "acme,other"}
    provider = serve(Provider)
    bal = {s: type(f"B_{s}", (Balancer,), {"targets": []}) for s in ("cost", "limit", "control")}
    url = {s: f"http://127.0.0.1:{serve(h)}" for s, h in bal.items()}
    ports = {s: free_port() for s in ("ingestion", "notification", "optimisation", "proxy", "cost-a", "cost-b", "limit-a", "limit-b", "control-a", "control-b")}
    url |= {s: f"http://127.0.0.1:{ports[s]}" for s in ("ingestion", "notification", "optimisation", "proxy")}
    at = lambda s: f"127.0.0.1:{ports[s]}"  # noqa: E731

    start("ingestion", ["target/debug/ingestion"], {**base, "INGEST_LISTEN": at("ingestion")})
    start("notification", [".dev/bin/notification"], {**base, "NOTIFY_LISTEN": at("notification")})
    start("optimisation", [".dev/bin/optimisation"], {**base, "OPTIMISE_LISTEN": at("optimisation"), "COST_URL": url["cost"], "LIMIT_URL": url["limit"]})
    for c in ("a", "b"):
        start(f"cost-{c}", ["target/debug/cost"], {**base, "COST_LISTEN": at(f"cost-{c}")})
        start(f"limit-{c}", ["target/debug/limit"], {**base, "LIMIT_LISTEN": at(f"limit-{c}"), "LIMIT_TICK_MS": "400",
              "COST_URL": url["cost"], "CONTROL_URL": url["control"], "NOTIFY_URL": url["notification"]})  # fmt: skip
        start(f"control-{c}", [".dev/bin/control"], {**base, "CONTROL_LISTEN": at(f"control-{c}"), "LIMIT_URL": url["limit"], "NOTIFY_URL": url["notification"]})
        for s in bal:
            bal[s].targets.append(ports[f"{s}-{c}"])
    # The proxy holds a customer key, as it does in a customer's account.
    key_item = {"pk": {"S": "KEY#" + hashlib.sha256(ACME_KEY.encode()).hexdigest()}, "sk": {"S": "KEY"}, "tenant": {"S": "acme"}}
    subprocess.run(["aws", "dynamodb", "put-item", "--endpoint-url", ddb, "--table-name", "api_keys", "--item", json.dumps(key_item)],
                   env={**os.environ, **aws}, check=True)  # fmt: skip
    start("proxy", ["target/debug/proxy"], {
        "PROXY_LISTEN": at("proxy"), "UPSTREAM_BASE_URL": f"http://127.0.0.1:{provider}", "TENANT_ID": "acme", "AQ_API_KEY": ACME_KEY,
        "INGEST_URL": url["ingestion"] + "/v1/events", "RULES_URL": url["limit"] + "/v1/rules", "FLUSH_INTERVAL_MS": "200", "RULES_INTERVAL_MS": "200",
    })  # fmt: skip
    for s, p in ports.items():
        wait(f"{s} to start", lambda p=p: urllib.request.urlopen(f"http://127.0.0.1:{p}/healthz", timeout=2).status == 200)

    def ask(app="bot", timeout=60, kind=None):
        messages = [{"role": "system", "content": kind}] if kind else []
        return call("POST", url["proxy"] + "/v1/chat/completions", {"model": MODEL, "messages": messages}, timeout=timeout, x_aq_app=app)

    def spent():
        return call("GET", url["cost"] + "/v1/costs?tenant=acme")[1]["today"]

    def app_state(app="bot"):
        return next(a for a in call("GET", url["limit"] + "/v1/state?tenant=acme")[1]["apps"] if a["app"] == app)

    def decisions():
        return call("GET", url["control"] + "/v1/decisions?tenant=acme")[1]["decisions"]

    def alerts(kind):
        return [a for a in call("GET", url["notification"] + "/v1/alerts?tenant=acme&limit=100")[1]["alerts"] if a["kind"] == kind]

    admin = {"x_aq_user": "asha", "x_aq_roles": "admin"}

    print("1. counting")
    check(ask()[0] == 200, "request goes through the proxy")
    wait("the cost to arrive", lambda: spent()["requests"] == 1)
    check(abs(spent()["cost_usd"] - COST) < 1e-9, f"priced at ${COST}")

    print("2. customers are kept apart")
    ev = {"event_id": "x1", "tenant_id": "other", "app": "a", "version": "v", "provider": "hive", "model": MODEL, "input_tokens": 9, "output_tokens": 9,
          "latency_ms": 1, "status": 200, "streamed": False, "ts_ms": int(time.time() * 1000)}  # fmt: skip
    status, r = call("POST", url["ingestion"] + "/v1/events", {"events": [ev]}, key=ACME_KEY)
    check((status, r["accepted"], r["rejected"]) == (200, 0, 1), "acme's key cannot report usage for another customer")
    check(call("GET", url["limit"] + "/v1/rules?tenant=other", key=ACME_KEY)[0] == 401, "acme's key cannot read another customer's rules")
    check(call("GET", url["limit"] + "/v1/rules?tenant=acme", key=ACME_KEY)[0] == 200, "but can read its own")
    held = lambda t: call("POST", url["limit"] + "/v1/held", {"tenant": t, "instance": "i", "apps": {"x": 1}}, key=ACME_KEY)[0]  # noqa: E731
    check((held("other"), held("acme")) == (401, 200), "nor report waiting calls for another customer")
    check(call("GET", url["limit"] + "/v1/state?tenant=acme", key=ACME_KEY)[0] == 401, "customer keys cannot use our internal API")
    check(call("GET", url["cost"] + "/v1/costs?tenant=acme", key=ACME_KEY)[0] == 401, "nor read cost data")
    check(call("POST", url["ingestion"] + "/v1/events", {"events": []}, key="guess")[0] == 401, "unknown keys are refused")

    print("3. hold and Continue")
    budget = {"app": "bot", "period": "day", "limit_nusd": int(COST * 1e9), "warn_pct": 80, "at_limit": "hold", "hold_timeout_s": 3600, "on_timeout": "stop"}
    put = lambda b, **who: call("PUT", url["limit"] + "/v1/budgets", {"tenant": "acme", "budget": b}, **who)  # noqa: E731
    check(put(budget, x_aq_user="ravi", x_aq_roles="viewer")[0] == 403, "a viewer cannot set a budget")
    check(put(budget, **admin)[0] == 200, "an admin can")
    wait("the hold", lambda: app_state()["mode"] == "holding")
    d = wait("one open decision", lambda: [d for d in decisions() if d["status"] == "waiting"])[0]
    time.sleep(1)  # let the proxy fetch the rule
    before, answer = provider_calls, []
    waiting = threading.Thread(target=lambda: answer.append(ask()))
    waiting.start()
    time.sleep(1.5)
    check(not answer and provider_calls == before, "a new request waits; the provider is not called")
    wait("the waiting call to be counted", lambda: app_state()["waiting_calls"] == 1)
    check(True, "the dashboard sees 1 waiting call")
    resolve = lambda did, action, usd=0.0, **who: call("POST", url["control"] + "/v1/decisions/resolve", {"tenant": "acme", "decision_id": did, "action": action, "add_usd": usd}, **who)  # noqa: E731, E501
    check(resolve(d["decision_id"], "continue", 1, x_aq_user="ravi", x_aq_roles="viewer")[0] == 403, "a viewer cannot answer")
    status, _ = resolve(d["decision_id"], "continue", COST * 1.5, **admin)
    check(status == 200, "the admin presses Continue")
    waiting.join(20)
    check(answer and answer[0][0] == 200, "the waiting request goes through")
    check(app_state()["waiting_calls"] == 0, "and no call is waiting any more")
    check(resolve(d["decision_id"], "stop", **admin)[0] == 409, "a decision cannot be made twice")
    limit = app_state()["limit_nusd"]
    check(limit == int(COST * 1e9) + int(COST * 1.5 * 1e9), "the limit was raised exactly once")

    print("4. a raise that is too small asks again")
    ask()
    d2 = wait("the next hold", lambda: [x for x in decisions() if x["status"] == "waiting"])[0]
    check(resolve(d2["decision_id"], "continue", 0.00001, **admin)[0] == 200, "Continue with a tiny raise")
    d3 = wait("a new question", lambda: [x for x in decisions() if x["status"] == "waiting"])[0]
    check(d3["decision_id"] != d2["decision_id"], "a new decision is open, so nobody waits forever")

    print("5. nobody answers")
    call("POST", url["control"] + "/v1/decisions/resolve", {"tenant": "acme", "decision_id": d3["decision_id"], "action": "continue", "add_usd": 1}, **admin)
    wait("the release", lambda: app_state()["mode"] in ("normal", "warning"))
    put({**budget, "app": "quiet-bot", "hold_timeout_s": 10}, **admin)
    ask("quiet-bot")
    wait("the hold", lambda: app_state("quiet-bot")["mode"] == "holding")
    wait("the default (stop) to apply", lambda: app_state("quiet-bot")["mode"] == "stopped", 25)
    time.sleep(1)
    check(ask("quiet-bot")[0] == 429, "new requests are refused")
    check(len([a for a in alerts("decision") if a["app"] == "quiet-bot"]) == 1, "two copies of control, one decision alert")
    check(len([a for a in alerts("limit_hold") if a["app"] == "quiet-bot"]) == 1, "two copies of limit, one hold alert")

    print("6. a looping agent")

    def stuck(times):
        m = [{"role": "user", "content": "where is my order?"}]
        for i in range(times):
            m += [{"role": "assistant", "tool_calls": [{"id": f"c{i}", "type": "function", "function": {"name": "find_order", "arguments": "{}"}}]},
                  {"role": "tool", "tool_call_id": f"c{i}", "content": "not found"}]  # fmt: skip
        return call("POST", url["proxy"] + "/v1/chat/completions", {"model": MODEL, "messages": m}, x_aq_app="agent")

    for i in range(1, 7):
        check(stuck(i)[0] == 200, f"repeat {i} goes through") if i in (1, 6) else stuck(i)
    told = wait("the loop alert", lambda: alerts("loop"))
    loop = next(x for x in call("GET", url["limit"] + "/v1/loops?tenant=acme")[1]["loops"] if x["app"] == "agent")
    wait("its cost to add up", lambda: abs(call("GET", url["limit"] + "/v1/loops?tenant=acme")[1]["loops"][0]["cost_usd"] - 5 * COST) < 1e-9)
    check(told[0]["extra"]["loop_id"] == loop["id"], "the owner is asked, with what the repeats cost")
    stop = lambda **who: call("POST", url["limit"] + "/v1/loops/stop", {"tenant": "acme", "id": loop["id"]}, **who)[0]  # noqa: E731
    check(stop(x_aq_user="ravi", x_aq_roles="viewer") == 403, "a viewer cannot stop it")
    check(stop(**admin) == 200, "an admin can")
    check(len(wait("the answer to be announced", lambda: alerts("loop_stopped"))) == 1, "everyone sees it was stopped")
    status, r = wait("the proxy to learn", lambda: (lambda a: a if a[0] == 400 else None)(stuck(7)))
    check(r["error"]["code"] == "aq_loop_stopped", "the stuck agent is refused")
    check(stuck(1)[0] == 200, "the same agent works again once it is not stuck")
    check(len(alerts("loop")) == 1, "two copies of limit, one loop alert")

    print("7. a cost test")
    start_test = lambda **kw: call("POST", url["limit"] + "/v1/tests", {"tenant": "acme", "app": "shop", "from": MODEL, "to": CHEAP, "calls": 10, "cap_usd": 1, **kw}, **admin)  # noqa: E731, E501
    check(start_test(to="unknown/model")[0] == 409, "refused without a price, as the cap could not be kept")
    status, r = start_test()
    check(status == 200, "a test starts")
    check(start_test()[0] == 409, "only one at a time for an app")
    time.sleep(1)  # let the proxy fetch the rule
    many = [threading.Thread(target=ask, args=("shop",)) for _ in range(25)]
    [t.start() for t in many]
    [t.join(30) for t in many]
    done = wait("the test to finish", lambda: next(t for t in call("GET", url["limit"] + "/v1/tests?tenant=acme")[1]["tests"] if t["status"] == "done"))
    check((done["claimed"], done["finished"]) == (10, 10), "25 calls at once, exactly 10 copied")
    check(abs(done["spent_usd"] - 10 * CHEAP_COST) < 1e-9, "the test's own spending is right")
    # A copy can be counted before the call it is compared with has arrived.
    result_of = lambda t: call("GET", url["cost"] + f"/v1/test-result?tenant=acme&test={t['id']}&from_ms={t['created_ms']}&to_ms={int(time.time() * 1000)}")[1]  # noqa: E731, E501
    all_pairs = lambda t: wait("all 10 pairs", lambda: (lambda o: o if o["pairs"] == 10 else None)(result_of(t)))  # noqa: E731
    res = all_pairs(done)
    check(res["pairs"] == 10 and abs(res["saving_pct"] - (1 - CHEAP_COST / COST) * 100) < 1e-6, f"measured saving: {res['saving_pct']:.0f}%")

    print("8. history and undo")
    switch = lambda to: call("POST", url["control"] + "/v1/manage", {"tenant": "acme", "app": "shop", "action": "switch_model", "from": MODEL, "to": to}, **admin)  # noqa: E731, E501
    check(switch(CHEAP)[0] == 200 and app_state("shop")["model_switch"] == {MODEL: CHEAP}, "switched to the tested model")
    changes = call("GET", url["limit"] + "/v1/changes?tenant=acme")[1]["changes"]
    check(changes[0]["user"] == "asha" and CHEAP in changes[0]["summary"], "written down, with who did it")
    undo = lambda id, **who: call("POST", url["limit"] + "/v1/changes/undo", {"tenant": "acme", "id": id}, **who)[0]  # noqa: E731, A002
    check(undo(changes[0]["id"], x_aq_user="ravi", x_aq_roles="viewer") == 403, "a viewer cannot undo")
    check(undo(changes[0]["id"], **admin) == 200 and app_state("shop")["model_switch"] == {}, "undone")
    check(undo(changes[0]["id"], **admin) == 409, "an old change cannot be undone over a newer one")

    print("9. one answer about savings")
    for _ in range(12):
        ask("adviser")
        ask("cached-agent", kind="cached")
    get = lambda s, path: call("GET", url[s] + path)[1]  # noqa: E731
    group = lambda app: next(g for g in get("cost", "/v1/savings?tenant=acme")["groups"] if g["app"] == app)  # noqa: E731
    wait("the calls to be counted", lambda: group("adviser")["calls"] == 12 and group("cached-agent")["calls"] == 12)
    g, ds, glm = group("cached-agent"), price(MODEL, CACHED), price(CHEAP, CACHED)
    same = next(a for a in g["alternatives"] if a["model"] == CHEAP)
    check(abs(g["cost_usd"] - 12 * ds) < 1e-9 and abs(same["same_length_usd"] - 12 * glm) < 1e-9 and glm > ds, f"cached agent: {CHEAP} would cost {glm / ds - 1:.0%} more")
    recs = lambda app: {r["kind"]: r for r in get("optimisation", "/v1/recommendations?tenant=acme")["recommendations"] if r["app"] == app}  # noqa: E731
    check(not {"cheaper_model", "worth_testing"} & set(recs("cached-agent")), "so the Optimise page does not mention it")
    r = recs("adviser")
    check(r["worth_testing"]["to"] == CHEAP and all(x["saving_usd"] is None for x in r.values()), "an untested model is worth testing, with no saving claimed")
    check(start_test(app="adviser")[0] == 200, "so we test it")
    time.sleep(1)  # let the proxy fetch the test
    for _ in range(10):
        ask("adviser")
    wait("the test's result", lambda: group("adviser")["calls"] == 22 and (group("adviser")["best"] or {}).get("measured"))
    almost = lambda app, total: put({**budget, "app": app, "limit_nusd": int(total / 0.86 * 1e9)}, **admin)  # past 80%  # noqa: E731
    almost("cached-agent", 12 * ds), almost("adviser", 22 * COST + 10 * CHEAP_COST)
    warned = lambda app: next((a for a in alerts("budget_warning") if a["app"] == app), None)  # noqa: E731
    a = wait("the cached agent's warning", lambda: warned("cached-agent"))
    check(a["extra"]["suggestion"] is None, "and its 80% warning suggests nothing")
    a = wait("the adviser's warning", lambda: warned("adviser"))
    f4, f8, saved = a["extra"]["suggestion"], recs("adviser")["cheaper_model"], 22 * (COST - CHEAP_COST)
    check(f4["to"] == f8["to"] == CHEAP and abs(f4["known"]["measured"]["saving_usd"] - f8["saving_usd"]) < 1e-12, "the warning and the Optimise page agree on model and dollars")
    check(abs(f8["saving_usd"] - saved) < 1e-9 and f"${saved:.6f}" in a["message"], f"the saving is the measured one, and the alert says it: {a['message']}")
    check(f8["monthly_saving_usd"] is None, "no monthly figure from a few seconds of calls")
    before = spent()
    ask("quiet", kind="silent")
    wait("the silent call", lambda: spent()["requests"] == before["requests"] + 1)
    check((spent()["unmeasured_requests"], spent()["cost_usd"]) == (1, before["cost_usd"]), "a call without token counts is shown as not measured")

    print("10. what a switch really saved")
    manage = lambda to: call("POST", url["control"] + "/v1/manage", {"tenant": "acme", "app": "adviser", "action": "switch_model", "from": MODEL, "to": to}, **admin)[0]  # noqa: E731, E501
    check(manage(CHEAP) == 200, "switched")
    time.sleep(1)  # let the proxy fetch the rule
    for _ in range(12):
        ask("adviser")
    s = next(s for s in reversed(get("limit", "/v1/switches?tenant=acme")["switches"]) if s["app"] == "adviser")
    expected = (1 - CHEAP_COST / COST) * 100
    check(abs(s["predicted"]["saving_pct"] - expected) < 1e-6, f"the test had said {expected:.0f}% less")
    result = lambda: get("cost", f"/v1/switch-result?tenant=acme&app=adviser&from={MODEL}&to={CHEAP}&at_ms={s['at_ms']}&until_ms=0")  # noqa: E731
    r = wait("the calls since", lambda: (lambda r: r if r["calls_after"] == 12 else None)(result()))
    check(abs(r["saving_pct"] - expected) < 1e-6 and abs(r["saved_usd"] - 12 * (COST - CHEAP_COST)) < 1e-9, f"it saved {r['saving_pct']:.0f}% (${r['saved_usd']:.6f})")
    check(not [r for r in recs("adviser").values() if r["model"] == MODEL], "the old model is no longer something to save on")
    check(start_test(app="twin", to=MODEL)[0] == 200, "a model can be tested against itself")
    time.sleep(1)
    for _ in range(12):
        ask("twin")
    t = wait("that test to finish", lambda: next(t for t in get("limit", "/v1/tests?tenant=acme")["tests"] if t["app"] == "twin" and t["status"] == "done"))
    res = all_pairs(t)
    check((res["pairs"], res["saving_pct"], res["verdict"]) == (10, 0, "unclear"), "which shows no clear difference")

    print("11. a new customer")
    for table, row in (("tenants", {"pk": {"S": "TENANT"}, "sk": {"S": "newco"}, "data": {"S": "{}"}}),):
        subprocess.run(["aws", "dynamodb", "put-item", "--endpoint-url", ddb, "--table-name", table, "--item", json.dumps(row)],
                       env={**os.environ, **aws}, check=True)  # fmt: skip
    set_price = lambda p, **who: call("PUT", url["limit"] + "/v1/prices", {"tenant": "newco", "provider": "hive", "model": MODEL, "price": p}, **who)[0]  # noqa: E731, E501
    check(set_price({"input": 1, "output": 1}, x_aq_user="ravi", x_aq_roles="viewer") == 403, "a viewer cannot set prices")
    check(set_price({"input": -1, "output": 1}, **admin) == 409, "a negative price is refused")
    check(set_price({"input": 1, "output": 2}, **admin) == 200, "an admin can")
    newco = {"tenant": "newco", "budget": {**budget, "app": "bot", "limit_nusd": 1}}
    check(call("PUT", url["limit"] + "/v1/budgets", newco, **admin)[0] == 200, "and a budget")
    time.sleep(16)  # services remember the customer list and prices for 15 s
    now = int(time.time() * 1000)
    evs = [{**ev, "event_id": f"n{i}", "tenant_id": "newco", "app": "bot", "model": MODEL, "input_tokens": 1000, "output_tokens": 1000, "ts_ms": now + i,
            "conversation": {"id": "c1", "step": i}, "switched_from": CHEAP} for i in range(3)]  # fmt: skip
    check(call("POST", url["ingestion"] + "/v1/events", {"events": evs})[1]["accepted"] == 3, "its calls are accepted")
    costs = lambda: call("GET", url["cost"] + "/v1/costs?tenant=newco")[1]["today"]  # noqa: E731
    wait("the costs", lambda: costs()["requests"] == 3)
    check(abs(costs()["cost_usd"] - 3 * 0.003) < 1e-9, "counted at its own price")
    state = lambda t: call("GET", url["limit"] + f"/v1/state?tenant={t}")[1]["apps"]  # noqa: E731
    wait("its budget to hold", lambda: any(a["mode"] == "holding" for a in state("newco")))
    check(not any(a["app"] == "bot" and a["mode"] == "holding" for a in state("acme")), "another customer's app of the same name is not touched")
    check(get("cost", "/v1/switch-counts?tenant=newco")["total"]["switched_calls"] == 3, "calls on a switched model are counted")
    g = next(g for g in get("cost", "/v1/savings?tenant=newco")["groups"] if g["app"] == "bot")
    check(abs(g["cost_usd"] - 3 * 0.003) < 1e-9, "and savings are worked out at its own price too")
    own = call("GET", url["cost"] + f"/v1/requests?tenant=newco&from_ms={now - 1000}&to_ms={now + 1000}")[1]["requests"]
    check([(r["conversation"], r["step"]) for r in own] == [("c1", 0), ("c1", 1), ("c1", 2)], "calls keep their conversation")

    print("12. the active copies die")
    active = {s: next(c for c in "ab" if "this copy is now active" in (logs / f"{s}-{c}.log").read_text()) for s in ("cost", "limit")}
    # Paid requests so far. (Refused ones are listed too, at no cost.)
    counted = lambda: abs(spent()["cost_usd"] - provider_cost) < 1e-9  # noqa: E731
    wait("counting to catch up", counted)
    for s, c in active.items():
        procs[f"{s}-{c}"].kill()
    t = time.time()
    check(ask()[0] == 200, "requests still go through")
    wait("the other copy to count it", counted, 30)
    took = time.time() - t
    heir = (logs / f"cost-{'b' if active['cost'] == 'a' else 'a'}.log").read_text()
    check("continuing from the saved position" in heir, "the new copy continued where the old one stopped")
    put({**budget, "app": "late-bot"}, **admin)
    ask("late-bot")
    wait("the other limit copy to hold a new app", lambda: app_state("late-bot")["mode"] == "holding", 30)
    check(took < 25, f"cost counting took over after {took:.0f} s, nothing counted twice")
    wait("counting to catch up", counted)
    time.sleep(2)
    check(counted(), "every provider call was counted exactly once")
    print("\nend-to-end: all good")


if __name__ == "__main__":
    main()

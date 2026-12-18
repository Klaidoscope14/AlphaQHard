#!/usr/bin/env python3
"""Synthetic customers and load spikes against a local platform (`make dev`).

No AI model is called and nothing touches AWS. See docs/testing/synthetic-load.md.

    python tests/load/run.py plan   --tenants 20
    python tests/load/run.py events --tenants 20 --history 110 --minutes 10 \\
        --scenario spike:factor=10,at=-8 --scenario burst:factor=20,at=3,for=2
    python tests/load/run.py proxy  --seconds 90 --rps 20 --scenario spike:factor=10,at=30,for=30
    python tests/load/run.py verify .dev/load/<run>.json
    python tests/load/run.py forget

In `events`, scenario times are minutes from now (negative = history).
In `proxy`, they are seconds from the start of the run.
"""

from __future__ import annotations

import argparse
import concurrent.futures as cf
import json
import os
import pathlib
import random
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import population as P  # noqa: E402
import scenarios as S  # noqa: E402
import edge as EDGE  # noqa: E402
import seed as SEED  # noqa: E402

OUT = P.REPO / ".dev" / "load"
DUPES = 50  # edge calls sent a second time by the seed
LOCAL = {"127.0.0.1", "localhost", "::1"}


# ---------- small helpers ----------


def http(method: str, url: str, body=None, key: str = "", timeout: float = 30, headers: dict | None = None):
    """(status, parsed body or text, seconds, response headers)."""
    req = urllib.request.Request(url, method=method, data=json.dumps(body).encode() if body is not None else None)
    req.add_header("content-type", "application/json")
    if key:
        req.add_header("x-api-key", key)
    for k, v in (headers or {}).items():
        req.add_header(k, v)
    t = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw, status, hdrs = r.read(), r.status, dict(r.headers)
    except urllib.error.HTTPError as e:
        raw, status, hdrs = e.read(), e.code, dict(e.headers or {})
    took = time.perf_counter() - t
    try:
        return status, json.loads(raw or b"null"), took, hdrs
    except ValueError:
        return status, raw.decode(errors="replace"), took, hdrs


def pct(values: list[float], p: float) -> float:
    if not values:
        return float("nan")
    s = sorted(values)
    return s[min(len(s) - 1, round((len(s) - 1) * p))]


def guard(urls: list[str], allow_remote: bool) -> None:
    far = [u for u in urls if urllib.parse.urlparse(u).hostname not in LOCAL]
    if far and not allow_remote:
        raise SystemExit(f"refusing to load a platform that is not on this machine: {', '.join(far)}\n"
                         "That would be a real bill. Pass --allow-remote if you mean it.")  # fmt: skip


class Ddb:
    """Just enough of DynamoDB Local's API to list synthetic customers. DynamoDB
    Local does not check signatures, so a placeholder one is enough."""

    def __init__(self, url: str):
        self.url = url

    def call(self, op: str, body: dict) -> dict:
        now = time.strftime("%Y%m%dT%H%M%SZ", time.gmtime())
        h = {
            "content-type": "application/x-amz-json-1.0",
            "x-amz-target": f"DynamoDB_20120810.{op}",
            "x-amz-date": now,
            "authorization": f"AWS4-HMAC-SHA256 Credential=local/{now[:8]}/ap-south-1/dynamodb/aws4_request, SignedHeaders=host;x-amz-date, Signature=0",
        }
        req = urllib.request.Request(self.url, data=json.dumps(body).encode(), headers=h, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return json.loads(r.read() or b"{}")
        except urllib.error.HTTPError as e:
            raise SystemExit(f"DynamoDB Local {op} failed: {e.code} {e.read()[:300]!r}") from None

    def register(self, ids: list[str]) -> None:
        now = int(time.time() * 1000)
        for t in ids:
            data = json.dumps({"added_ms": now, "synthetic": True})
            self.call("PutItem", {"TableName": "tenants", "Item": {"pk": {"S": "TENANT"}, "sk": {"S": t}, "data": {"S": data}}})

    def forget(self, prefix: str) -> list[str]:
        r = self.call("Query", {"TableName": "tenants", "KeyConditionExpression": "pk = :p AND begins_with(sk, :s)",
                                "ExpressionAttributeValues": {":p": {"S": "TENANT"}, ":s": {"S": prefix + "-"}}})  # fmt: skip
        ids = [i["sk"]["S"] for i in r.get("Items", [])]
        for t in ids:
            self.call("DeleteItem", {"TableName": "tenants", "Key": {"pk": {"S": "TENANT"}, "sk": {"S": t}}})
        return ids


def check_unused(pop: list[P.Tenant], cost_url: str, key: str, first: int, force: bool) -> None:
    """Counts are checked minute by minute, so they are only meaningful if nothing
    else reported usage for these customers in the same minutes."""
    now_min = int(time.time()) // 60
    busy = []
    for t in pop:
        status, s, _, _ = http("GET", f"{cost_url}/v1/series?tenant={t.id}&minutes={min(24 * 60, now_min - first + 2)}", key=key)
        if status != 200:
            raise SystemExit(f"cannot read the cost service ({cost_url}): {status} {str(s)[:200]}. Is `make dev` running?")
        if any(any(r) for r in s["requests"].values()):
            busy.append(t.id)
    if busy and not force:
        raise SystemExit(f"{len(busy)} of these customers already have usage in this window ({', '.join(busy[:5])}...), so the "
                         "counts could not be checked. Use another --prefix, wait it out, or pass --force.")  # fmt: skip


# ---------- plan ----------


def cmd_plan(a) -> None:
    pop = P.build(a.tenants, a.seed, a.prefix)
    effects = [S.parse(s, pop) for s in a.scenario]
    t0 = int(time.time()) // 60
    calls, cost = 0, 0
    print(f"{'customer':<12} {'size':<7} {'users':>6} {'tz':>4}  apps (conversations/min at peak, model)")
    for t in pop:
        apps = ", ".join(f"{x.name} {x.rate:.1f} {x.model.split('/')[1][:12]}" for x in t.apps)
        print(f"{t.id:<12} {t.tier:<7} {t.users:>6} {t.tz_hours:>+4}  {apps}")
    for m in range(t0 - a.history, t0 + a.minutes):
        for t in pop:
            for k, (n, c) in S.totals(S.minute_events(t, effects, "plan", m, t0, a.seed)).items():
                calls, cost = calls + n, cost + c
    span = a.history + a.minutes
    print(f"\n{span} minutes: {calls} calls (~{calls / span / 60:.1f}/s on average), ${cost / 1e9:.4f} of pretend spend")
    for e in effects:
        print(f"  {e}")
    for x in S.expectations(effects, a.minutes - 1, a.wait_minutes):
        print(f"  expect {'an alert' if x['alert'] else 'no alert'} for {x['tenant']}/{x['app']}: {x['why']}")


# ---------- events: straight to ingestion ----------


class Sender:
    """Posts batches to ingestion from a pool of threads and keeps score."""

    def __init__(self, url: str, key: str, workers: int):
        self.url, self.key = url, key
        self.pool = cf.ThreadPoolExecutor(workers)
        self.lock = threading.Lock()
        self.score = Counter()
        self.batch_s: list[float] = []
        self.lag_s: list[float] = []  # live events only: from the call happening to it being stored
        self.futures: list[cf.Future] = []

    def send(self, events: list[dict], live: bool) -> None:
        self.futures.append(self.pool.submit(self._send, events, live))

    def _send(self, events: list[dict], live: bool) -> None:
        for attempt in range(6):
            try:
                status, r, took, _ = http("POST", self.url, {"events": events}, self.key)
            except OSError as e:
                status, r, took = 0, str(e), 0.0
            if status == 200:
                done = time.time() * 1000
                with self.lock:
                    self.batch_s.append(took)
                    self.score.update(accepted=r["accepted"], duplicates=r["duplicates"], rejected=r["rejected"], batches=1)
                    if live:
                        self.lag_s.append((done - min(e["ts_ms"] for e in events)) / 1000)
                return
            with self.lock:
                self.score[f"retry_{status}"] += 1
            time.sleep(min(8, 0.25 * 2**attempt))
        with self.lock:
            self.score["lost_batches"] += 1
            self.score["lost_events"] += len(events)
        print(f"\n  gave up on a batch of {len(events)}: {status} {str(r)[:200]}", file=sys.stderr)

    def drain(self) -> None:
        for f in self.futures:
            f.result()
        self.futures.clear()


def cmd_events(a) -> None:
    guard([a.ingest, a.cost, a.notify, a.ddb], a.allow_remote)
    pop = P.build(a.tenants, a.seed, a.prefix)
    effects = [S.parse(s, pop) for s in a.scenario]
    t0 = int(time.time()) // 60
    run = f"{a.prefix}-{a.seed}-{t0}"
    check_unused(pop, a.cost, a.key, t0 - a.history, a.force)
    manifest = {"mode": "events", "run": run, "seed": a.seed, "prefix": a.prefix, "tenants": a.tenants, "scenario": a.scenario,
                "t0": t0, "first": t0 - a.history, "last": t0 + a.minutes - 1, "wait_minutes": a.wait_minutes,
                "cost": a.cost, "notify": a.notify, "started_ms": int(time.time() * 1000)}  # fmt: skip
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / f"{run}-{t0}.json"
    path.write_text(json.dumps(manifest, indent=2))
    print(f"run {run}: {len(pop)} customers, manifest {path.relative_to(P.REPO)}")
    if not a.no_register:
        Ddb(a.ddb).register([t.id for t in pop])
        print("  customers added to the tenants table; services notice within 15 s")

    sender = Sender(a.ingest, a.key, a.workers)

    def flush(events: list[dict], live: bool) -> None:
        for i in range(0, len(events), a.batch):
            sender.send(events[i : i + a.batch], live)

    # History, as fast as ingestion takes it: this is the throughput figure.
    t = time.time()
    hist: list[dict] = []
    for m in range(t0 - a.history, t0):
        for ten in pop:
            hist += S.minute_events(ten, effects, run, m, t0, a.seed)
    flush(hist, live=False)
    sender.drain()
    took = time.time() - t
    print(f"  history: {len(hist)} events for {a.history} min in {took:.1f} s = {len(hist) / max(took, 1e-9):.0f} events/s  {dict(sender.score)}")

    # Live: each call is sent once its moment has passed, in small batches every second.
    pending: list[dict] = []
    next_min = t0
    end_s = (t0 + a.minutes) * 60 + 1
    live_count = 0
    while time.time() < end_s or pending:
        now = time.time()
        while next_min < t0 + a.minutes and next_min * 60 <= now:
            for ten in pop:
                pending += S.minute_events(ten, effects, run, next_min, t0, a.seed)
            pending.sort(key=lambda e: e["ts_ms"])
            next_min += 1
        due = 0
        while due < len(pending) and pending[due]["ts_ms"] <= now * 1000:
            due += 1
        if due:
            flush(pending[:due], live=True)
            live_count += due
            del pending[:due]
        mult = max(S.multiplier(effects, x.id, y.name, next_min - 1 - t0) for x in pop for y in x.apps)
        print(f"\r  live: minute {next_min - t0}/{a.minutes}  sent {live_count}  waiting {len(pending)}  x{mult:g}  "
              f"lag p95 {pct(sender.lag_s[-200:], 0.95):.2f} s   ", end="", flush=True)  # fmt: skip
        time.sleep(1)
    sender.drain()
    print()
    sc = sender.score
    print(f"ingestion: {sc['accepted']} stored, {sc['duplicates']} already there, {sc['rejected']} refused, "
          f"{sc['lost_events']} lost after retries; retries {', '.join(f'{k}={v}' for k, v in sc.items() if k.startswith('retry_')) or 'none'}")  # fmt: skip
    print(f"  batch time  p50 {pct(sender.batch_s, .5) * 1000:.0f} ms  p95 {pct(sender.batch_s, .95) * 1000:.0f} ms  p99 {pct(sender.batch_s, .99) * 1000:.0f} ms")
    if sender.lag_s:
        print(f"  call -> stored (live, incl. 1 s batching)  p50 {pct(sender.lag_s, .5):.2f} s  p95 {pct(sender.lag_s, .95):.2f} s  max {max(sender.lag_s):.2f} s")
    manifest["ingestion"] = dict(sc) | {"batch_p95_ms": pct(sender.batch_s, .95) * 1000, "lag_p95_s": pct(sender.lag_s, .95) if sender.lag_s else None}
    path.write_text(json.dumps(manifest, indent=2))
    ok = verify(manifest, a.key, a.settle, a.alert_wait, a.strict)
    raise SystemExit(0 if ok and sc["lost_events"] == 0 and sc["rejected"] == 0 else 1)


# ---------- seed: a production-like test environment ----------


def cmd_seed(a) -> None:
    pop = P.build(a.tenants, a.seed, a.prefix)
    scen = SEED.history_scenarios(pop)
    effects = [S.parse(s, pop) for s in scen]
    t0 = int(time.time()) // 60
    first = t0 - int(a.hours * 60)
    day_start = (t0 // 1440) * 1440  # UTC midnight; the cost service may use another zone
    run = f"{a.prefix}-{a.seed}-seed-{t0}"

    t = time.time()
    events: list[dict] = []
    for m in range(first, t0):
        for ten in pop:
            events += S.minute_events(ten, effects, run, m, t0, a.seed)
    today: dict[tuple[str, str], int] = Counter()
    for (ten, app, m), (_, nusd) in S.totals(events).items():
        if m >= day_start:
            today[(ten, app)] += nusd
    ops = [op | {"expect": 200, "role": "admin"} for op in SEED.plan(pop, a.seed, today)]
    edge_ok, edge_bad, edge_notes = EDGE.events(a.prefix, run, t0)
    edge_ids = list(EDGE.ids(a.prefix).values())
    ops += EDGE.settings(a.prefix)
    usd = sum(v[1] for v in S.totals(events).values()) / 1e9
    print(f"seed {run}: {len(pop)} customers, {a.hours:g} h of history = {len(events)} calls (${usd:.2f} pretend), "
          f"{len(ops)} settings; worked out in {time.time() - t:.1f} s")  # fmt: skip
    for s in scen:
        print(f"  history includes {s}")
    print(f"  edge cases: {len(edge_ok)} odd but valid calls, {len(edge_bad)} that must be refused, {DUPES} duplicates, "
          f"customers {', '.join(edge_ids)}")  # fmt: skip
    if a.dry_run:
        for why, n in Counter(why for _, why in edge_notes).items():
            print(f"  edge   {why}" + (f" (x{n})" if n > 1 else ""))
        for e in edge_bad:
            print(f"  refuse {e['event_id'][:16]:<16} app={e['app'][:20]!r} model={e['model']!r} ts={e['ts_ms']} tokens={e['input_tokens']}")
        for op in ops:
            print(f"  {op['service']:<8} {op['method']:<4} {op['path']:<24} {op['body']['tenant']}: {op['why']}"
                  + (f"  (expect {op['expect']}{' as ' + op['role'] if op['role'] != 'admin' else ''})" if op["expect"] != 200 else ""))
        return

    guard([a.ingest, a.cost, a.limit, a.control, a.ai, a.ddb], a.allow_remote)
    check_unused(pop, a.cost, a.key, first, a.force)
    if not a.no_register:
        Ddb(a.ddb).register([x.id for x in pop] + edge_ids)
        print("  customers added to the tenants table; waiting 16 s for services to notice")
        time.sleep(16)
    sender = Sender(a.ingest, a.key, a.workers)
    for i in range(0, len(events), a.batch):
        sender.send(events[i : i + a.batch], live=False)
    for i in range(0, len(edge_ok), a.batch):
        sender.send(edge_ok[i : i + a.batch], live=False)
    sender.send(edge_bad, live=False)
    sender.drain()
    sender.send(edge_ok[:DUPES], live=False)  # sent again: must be ignored
    sender.drain()
    sc = sender.score
    print(f"  history: {sc['accepted']} stored, {sc['duplicates']} already there, {sc['rejected']} refused, {sc['lost_events']} lost "
          f"in {time.time() - t:.0f} s")  # fmt: skip

    base = {"limit": a.limit, "control": a.control, "ai": a.ai}
    edge_ingest_ok = sc["rejected"] == len(edge_bad) and sc["duplicates"] == DUPES
    print(f"  edge: {'ok  ' if edge_ingest_ok else 'MISS'} {len(edge_bad)} refused expected, got {sc['rejected']}; "
          f"{DUPES} duplicates expected, got {sc['duplicates']}")  # fmt: skip
    failed = 0
    for op in ops:
        who = {"x-aq-user": "seed-setup", "x-aq-roles": op["role"]}
        status, r, _, _ = http(op["method"], base[op["service"]] + op["path"], op["body"], a.key, headers=who)
        if op["expect"] is None:
            print(f"  edge: note {op['body']['tenant']} {op['why']}: answered {status} {str(r)[:120]}")
        elif status != op["expect"]:
            failed += 1
            print(f"  MISS {op['service']} {op['path']} for {op['body']['tenant']} ({op['why']}): expected {op['expect']}, got {status} {str(r)[:200]}")
        elif op["expect"] != 200:
            print(f"  edge: ok   {op['body']['tenant']} {op['why']}: {status}")
    print(f"  settings: {len(ops) - failed} as expected, {failed} not")

    manifest = {"mode": "events", "run": run, "seed": a.seed, "prefix": a.prefix, "tenants": a.tenants, "scenario": scen, "t0": t0,
                "first": first, "last": t0 - 1, "wait_minutes": 5, "cost": a.cost, "notify": a.notify,
                "started_ms": int(time.time() * 1000), "seeded_settings": ops, "edge": True}  # fmt: skip
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / f"{run}.json"
    path.write_text(json.dumps(manifest, indent=2))
    print(f"  manifest {path.relative_to(P.REPO)}")
    ok = verify(manifest, a.key, a.settle, 0, False)
    raise SystemExit(0 if ok and not failed and not sc["lost_events"] and edge_ingest_ok else 1)


# ---------- verify ----------


def expected_from(m: dict) -> dict[str, dict[tuple[str, int], list[int]]]:
    pop = P.build(m["tenants"], m["seed"], m["prefix"])
    effects = [S.parse(s, pop) for s in m["scenario"]]
    out: dict[str, dict[tuple[str, int], list[int]]] = defaultdict(dict)
    for minute in range(m["first"], m["last"] + 1):
        for t in pop:
            for (ten, app, mm), v in S.totals(S.minute_events(t, effects, m["run"], minute, m["t0"], m["seed"])).items():
                row = out[ten].setdefault((app, mm), [0, 0])
                row[0] += v[0]
                row[1] += v[1]
    if m.get("edge"):
        for tid in EDGE.ids(m["prefix"]).values():
            out.setdefault(tid, {})  # the quiet customer must show nothing at all
        valid, _, _ = EDGE.events(m["prefix"], m["run"], m["t0"])
        for (ten, app, mm), v in S.totals(valid).items():
            if m["first"] <= mm <= m["last"]:
                row = out[ten].setdefault((app, mm), [0, 0])
                row[0] += v[0]
                row[1] += v[1]
    return out


def compare(tenant: str, want: dict[tuple[str, int], list[int]], cost_url: str, key: str, first: int, last: int) -> list[str]:
    now_min = int(time.time()) // 60
    span = now_min - first + 1
    if span > 24 * 60:
        return [f"{tenant}: run is older than the cost service's 24 h series; cannot check"]
    status, s, _, _ = http("GET", f"{cost_url}/v1/series?tenant={tenant}&minutes={span}", key=key)
    if status != 200:
        return [f"{tenant}: cost series answered {status}: {str(s)[:200]}"]
    index = {mm // 60_000: i for i, mm in enumerate(s["minutes"])}
    got: dict[tuple[str, int], list[float]] = {}
    for app, usd in s["apps"].items():
        reqs = s["requests"][app]
        for mm, i in index.items():
            if first <= mm <= last and (reqs[i] or usd[i]):
                got[(app, mm)] = [reqs[i], usd[i]]
    problems = []
    for k in sorted(set(want) | set(got)):
        w, g = want.get(k, [0, 0]), got.get(k, [0, 0.0])
        if w[0] != g[0] or abs(w[1] / 1e9 - g[1]) > 1e-8 + 1e-9 * max(w[0], 1):
            problems.append(f"{tenant}/{k[0]} minute {k[1] - first}: sent {w[0]} calls ${w[1] / 1e9:.9f}, counted {g[0]} ${g[1]:.9f}")
    return problems


def verify(m: dict, key: str, settle: float, alert_wait: float, strict: bool) -> bool:
    print("checking what the platform counted...")
    want = expected_from(m)
    deadline = time.time() + settle
    while True:
        problems = [p for t in sorted(want) for p in compare(t, want[t], m["cost"], key, m["first"], m["last"])]
        if not problems or time.time() > deadline:
            break
        print(f"\r  {len(problems)} minute(s) not counted yet, waiting...", end="", flush=True)
        time.sleep(3)
    calls = sum(v[0] for t in want.values() for v in t.values())
    usd = sum(v[1] for t in want.values() for v in t.values()) / 1e9
    if problems:
        print(f"\nMUST  counted exactly: FAILED, {len(problems)} minute(s) differ")
        for p in problems[:15]:
            print("   ", p)
    else:
        print(f"\nMUST  counted exactly: ok, {calls} calls, ${usd:.6f} across {len(want)} customers")

    pop = P.build(m["tenants"], m["seed"], m["prefix"])
    effects = [S.parse(s, pop) for s in m["scenario"]]
    expect = S.expectations(effects, m["last"] - m["t0"], m["wait_minutes"])
    misses = []
    if expect:
        print(f"EXPECT spike alerts (waiting up to {alert_wait:.0f} s for the detector):")
        deadline = time.time() + alert_wait
        pending = list(expect)
        while True:
            seen = {}
            for x in expect:
                status, r, _, _ = http("GET", f"{m['notify']}/v1/alerts?tenant={x['tenant']}&limit=100", key=key)
                alerts = r.get("alerts", []) if status == 200 and isinstance(r, dict) else []
                hit = [a for a in alerts if a["kind"] == "spike" and a["ts_ms"] >= m["started_ms"] and x["app"] in ("*", a["app"])]
                seen[id(x)] = hit
            pending = [x for x in expect if x["alert"] and not seen[id(x)]]
            if not pending or time.time() > deadline:
                break
            time.sleep(5)
        for x in expect:
            hit = seen[id(x)]
            good = bool(hit) == x["alert"]
            what = f"{'alert' if x['alert'] else 'no alert'} for {x['tenant']}/{x['app']} ({x['why']})"
            print(f"  {'ok  ' if good else 'MISS'} {what}" + (f": {hit[0]['message'][:120]}" if hit else ""))
            if not good:
                misses.append(what)
    return not problems and (not strict or not misses)


def cmd_verify(a) -> None:
    m = json.loads(pathlib.Path(a.manifest).read_text())
    if m["mode"] != "events":
        raise SystemExit("only events runs can be verified again; a proxy run checks itself as it ends")
    raise SystemExit(0 if verify(m, a.key, a.settle, a.alert_wait, a.strict) else 1)


def cmd_forget(a) -> None:
    guard([a.ddb], a.allow_remote)
    ids = Ddb(a.ddb).forget(a.prefix)
    print(f"removed {len(ids)} synthetic customers from the tenants table. Their usage stays in DynamoDB Local "
          "until it is reset (`make dev-down`, then `docker volume rm` the dynamodb-data volume).")  # fmt: skip


# ---------- proxy: real requests, fake provider ----------


class Provider(BaseHTTPRequestHandler):
    """A pretend AI provider: answers after `delay_ms`, usage from the request's size."""

    delay_ms, jitter_ms, error_rate = 200, 100, 0.0
    calls = 0
    lock = threading.Lock()

    def do_POST(self):
        cls = type(self)
        asked = json.loads(self.rfile.read(int(self.headers["content-length"])))
        with cls.lock:
            cls.calls += 1
        time.sleep(max(0, cls.delay_ms + random.uniform(-cls.jitter_ms, cls.jitter_ms)) / 1000)
        if random.random() < cls.error_rate:
            body, status = json.dumps({"error": {"message": "overloaded", "type": "server_error"}}).encode(), 503
        else:
            chars = sum(len(str(x.get("content", ""))) for x in asked.get("messages", []))
            usage = {"prompt_tokens": max(1, chars // 4), "completion_tokens": int(asked.get("max_tokens") or 100)}
            body = json.dumps({"id": "synth", "object": "chat.completion", "model": asked["model"],
                               "choices": [{"index": 0, "message": {"role": "assistant", "content": "ok"}, "finish_reason": "stop"}],
                               "usage": usage}).encode()  # fmt: skip
            status = 200
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def cmd_proxy(a) -> None:
    guard([a.ingest, a.limit, a.cost, a.ddb], a.allow_remote)
    pop = P.build(a.tenants, a.seed, a.prefix)
    t = next((x for x in pop if x.id == a.tenant), pop[0])
    effects = [S.parse(s, pop) for s in a.scenario]
    for e in effects:
        if e.tenant not in ("*", t.id):
            e.tenant = t.id  # one proxy serves one customer
    check_unused([t], a.cost, a.key, int(time.time()) // 60 - 1, a.force)
    if not a.no_register:
        Ddb(a.ddb).register([t.id])

    Provider.delay_ms, Provider.jitter_ms, Provider.error_rate = a.provider_ms, a.provider_ms / 2, a.provider_errors
    srv = ThreadingHTTPServer(("127.0.0.1", 0), Provider)
    srv.daemon_threads = True
    srv.request_queue_size = 1024
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    exe = pathlib.Path(a.proxy_bin) if a.proxy_bin else P.REPO / "target" / "debug" / ("proxy.exe" if os.name == "nt" else "proxy")
    if not exe.exists():
        raise SystemExit(f"{exe} not found; build it first: cargo build -p proxy")
    port = free_port()
    OUT.mkdir(parents=True, exist_ok=True)
    log = open(OUT / "proxy.log", "w")
    env = {**os.environ, "PROXY_LISTEN": f"127.0.0.1:{port}", "UPSTREAM_BASE_URL": f"http://127.0.0.1:{srv.server_port}/v1",
           "TENANT_ID": t.id, "AQ_API_KEY": a.key, "INGEST_URL": a.ingest, "RULES_URL": f"{a.limit}/v1/rules",
           "FLUSH_INTERVAL_MS": "500", "RULES_INTERVAL_MS": "1000", "RUST_LOG": "warn"}  # fmt: skip
    proc = subprocess.Popen([str(exe)], env=env, stdout=log, stderr=log)
    base = f"http://127.0.0.1:{port}"
    try:
        for _ in range(100):
            try:
                if urllib.request.urlopen(base + "/healthz", timeout=1).status == 200:
                    break
            except OSError:
                time.sleep(0.1)
        else:
            raise SystemExit(f"the proxy did not start; see {OUT / 'proxy.log'}")
        drive_proxy(a, t, effects, base)
    finally:
        proc.terminate()
        srv.shutdown()


def drive_proxy(a, t: P.Tenant, effects: list[S.Effect], base: str) -> None:
    rng = random.Random(a.seed)
    t.user(rng)  # builds the user table now, not from many threads at once
    weights = [x.rate for x in t.apps]
    # Open loop: every request has a scheduled time, decided up front.
    schedule: list[tuple[float, P.App, bool]] = []
    for sec in range(a.seconds):
        for app in t.apps:
            mult = S.multiplier(effects, t.id, app.name, sec)
            lam = a.rps * mult * app.rate / sum(weights)
            for _ in range(P.poisson(rng, lam)):
                schedule.append((sec + rng.random(), app, mult > 1))
    schedule.sort(key=lambda x: x[0])
    print(f"proxy run for {t.id}: {len(schedule)} requests over {a.seconds} s (base {a.rps}/s), provider ~{a.provider_ms} ms")

    results: list[tuple[bool, int, float, float]] = []  # (in effect, status, seconds from schedule, proxy overhead ms)
    tally: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    lock = threading.Lock()
    pool = cf.ThreadPoolExecutor(a.concurrency)
    start = time.time() + 0.5
    started_ms = int(start * 1000)

    def one(when: float, app: P.App, hot: bool) -> None:
        arch = P.ARCHETYPES[app.kind]
        inp, out = max(50, int(rng.gauss(arch["inp"], arch["inp"] * 0.15))), max(10, int(rng.gauss(arch["out"], arch["out"] * 0.2)))
        body = {"model": app.model, "max_tokens": out, "messages": [{"role": "user", "content": "w" * (inp * 4)}]}
        hdr = {"x-aq-app": app.name, "x-aq-version": app.version, "x-aq-user": t.user(rng)}
        try:
            status, r, _, h = http("POST", base + "/v1/chat/completions", body, timeout=a.timeout, headers=hdr)
        except OSError:
            status, r, h = 0, None, {}
        took = time.time() - when  # from when it should have gone out: queueing counts
        over = float(h.get("x-aq-overhead-us") or h.get("X-Aq-Overhead-Us") or "nan") / 1000
        with lock:
            results.append((hot, status, took, over))
            if status == 200 and isinstance(r, dict):
                u = r["usage"]
                row = tally[app.name]
                row[0] += 1
                row[1] += P.cost_nusd(r["model"], u["prompt_tokens"], u["completion_tokens"])

    for off, app, hot in schedule:
        delay = start + off - time.time()
        if delay > 0:
            time.sleep(delay)
        pool.submit(one, start + off, app, hot)
        if len(results) % 50 == 0:
            print(f"\r  t={time.time() - start:5.1f}s  done {len(results)}/{len(schedule)}", end="", flush=True)
    pool.shutdown(wait=True)
    print()

    codes = Counter(s for _, s, _, _ in results)
    print(f"status codes: {dict(sorted(codes.items()))}   provider saw {Provider.calls} calls")
    for name, hot in (("normal", False), ("during scenario", True)):
        lat = [x for h, s, x, _ in results if h == hot and s == 200]
        over = [o for h, s, _, o in results if h == hot and s == 200 and o == o]
        if lat:
            print(f"  {name:<16} n={len(lat):<5} latency p50 {pct(lat, .5) * 1000:6.0f} ms  p95 {pct(lat, .95) * 1000:6.0f} ms  "
                  f"p99 {pct(lat, .99) * 1000:6.0f} ms   proxy adds p50 {pct(over, .5):.2f} ms p99 {pct(over, .99):.2f} ms")  # fmt: skip

    # Everything that got an answer must be counted once, at the price the proxy saw.
    print("checking what the platform counted...")
    first = started_ms // 60_000
    deadline = time.time() + a.settle
    while True:
        now_min = int(time.time()) // 60
        status, s, _, _ = http("GET", f"{a.cost}/v1/series?tenant={t.id}&minutes={now_min - first + 1}", key=a.key)
        got = {}
        if status == 200:
            for app, usd in s["apps"].items():
                got[app] = [sum(s["requests"][app]), sum(usd)]
        diff = [app for app in set(tally) | set(got)
                if tally.get(app, [0, 0])[0] != got.get(app, [0, 0])[0]
                or abs(tally.get(app, [0, 0])[1] / 1e9 - got.get(app, [0, 0.0])[1]) > 1e-6]  # fmt: skip
        if not diff or time.time() > deadline:
            break
        time.sleep(3)
    for app in sorted(set(tally) | set(got)):
        w, g = tally.get(app, [0, 0]), got.get(app, [0, 0.0])
        print(f"  {'ok  ' if app not in diff else 'DIFF'} {app:<14} answered {w[0]:>6} ${w[1] / 1e9:.6f}   counted {g[0]:>6} ${g[1]:.6f}")
    raise SystemExit(1 if diff or codes.get(0) else 0)


# ---------- command line ----------


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)

    def common(p, needs_platform=True):
        p.add_argument("--tenants", type=int, default=20, help="how many made-up customers")
        p.add_argument("--seed", type=int, default=1)
        p.add_argument("--prefix", default="synth", help="customer ids start with this")
        p.add_argument("--scenario", action="append", default=[], help="see the top of scenarios.py; repeatable")
        p.add_argument("--wait-minutes", type=int, default=5, help="the detector's wait time (SPIKE_WAIT_MINUTES)")
        if needs_platform:
            p.add_argument("--key", default=os.environ.get("AQ_API_KEY", "dev-key"), help="the platform's internal key")
            p.add_argument("--ingest", default="http://127.0.0.1:8081/v1/events")
            p.add_argument("--cost", default="http://127.0.0.1:8082")
            p.add_argument("--limit", default="http://127.0.0.1:8083")
            p.add_argument("--notify", default="http://127.0.0.1:8085")
            p.add_argument("--ddb", default=os.environ.get("DYNAMODB_ENDPOINT", "http://127.0.0.1:8000"))
            p.add_argument("--no-register", action="store_true", help="do not add the customers to the tenants table")
            p.add_argument("--allow-remote", action="store_true", help="allow addresses that are not on this machine")
            p.add_argument("--settle", type=float, default=90, help="seconds to wait for the counts to catch up")
            p.add_argument("--force", action="store_true", help="go on even if these customers already have usage in the window")

    p = sub.add_parser("plan", help="show the customers and how much traffic a run makes; sends nothing")
    common(p, needs_platform=False)
    p.add_argument("--history", type=int, default=110)
    p.add_argument("--minutes", type=int, default=10)
    p.set_defaults(fn=cmd_plan)

    p = sub.add_parser("events", help="usage events straight to ingestion: history, then live")
    common(p)
    p.add_argument("--history", type=int, default=110, help="minutes of past traffic sent first (the detector looks at 120)")
    p.add_argument("--minutes", type=int, default=10, help="minutes of live traffic")
    p.add_argument("--workers", type=int, default=8)
    p.add_argument("--batch", type=int, default=100)
    p.add_argument("--alert-wait", type=float, default=120)
    p.add_argument("--strict", action="store_true", help="also fail when the detector does not do what was expected")
    p.set_defaults(fn=cmd_events)

    p = sub.add_parser("proxy", help="chat requests through a proxy we start, to a fake provider")
    common(p)
    p.add_argument("--tenant", default="", help="which made-up customer the proxy serves (default: the first)")
    p.add_argument("--seconds", type=int, default=90)
    p.add_argument("--rps", type=float, default=20, help="requests a second before any scenario")
    p.add_argument("--concurrency", type=int, default=256)
    p.add_argument("--timeout", type=float, default=60)
    p.add_argument("--provider-ms", type=float, default=200)
    p.add_argument("--provider-errors", type=float, default=0.0, help="share of provider answers that are 503")
    p.add_argument("--proxy-bin", default="")
    p.set_defaults(fn=cmd_proxy)

    p = sub.add_parser("seed", help="a production-like test environment: a day of history, budgets, settings, model switches")
    common(p)
    p.add_argument("--hours", type=float, default=23, help="hours of history (the cost series reaches back 24)")
    p.add_argument("--control", default="http://127.0.0.1:8084")
    p.add_argument("--ai", default="http://127.0.0.1:8086")
    p.add_argument("--workers", type=int, default=8)
    p.add_argument("--batch", type=int, default=100)
    p.add_argument("--dry-run", action="store_true", help="show what would be seeded; send nothing")
    p.set_defaults(fn=cmd_seed)

    p = sub.add_parser("verify", help="check an earlier events run again")
    p.add_argument("manifest")
    p.add_argument("--key", default=os.environ.get("AQ_API_KEY", "dev-key"))
    p.add_argument("--settle", type=float, default=30)
    p.add_argument("--alert-wait", type=float, default=0)
    p.add_argument("--strict", action="store_true")
    p.set_defaults(fn=cmd_verify)

    p = sub.add_parser("forget", help="remove the made-up customers from the tenants table")
    p.add_argument("--prefix", default="synth")
    p.add_argument("--ddb", default=os.environ.get("DYNAMODB_ENDPOINT", "http://127.0.0.1:8000"))
    p.add_argument("--allow-remote", action="store_true")
    p.set_defaults(fn=cmd_forget)

    a = ap.parse_args()
    a.fn(a)


if __name__ == "__main__":
    main()

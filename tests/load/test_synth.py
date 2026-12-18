"""Tests for the synthetic load tool. Standard library only, no platform needed:

    python -m unittest discover -s tests/load -v
"""

from __future__ import annotations

import json
import pathlib
import subprocess
import sys
import threading
import time
import unittest
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import population as P  # noqa: E402
import scenarios as S  # noqa: E402


class Population(unittest.TestCase):
    def test_same_seed_same_customers(self):
        a, b = P.build(30, 4), P.build(30, 4)
        self.assertEqual([(t.id, t.tier, t.users, [x.__dict__ for x in t.apps]) for t in a],
                         [(t.id, t.tier, t.users, [x.__dict__ for x in t.apps]) for t in b])  # fmt: skip
        self.assertNotEqual([t.users for t in a], [t.users for t in P.build(30, 5)])

    def test_first_customer_is_large_with_an_agent(self):
        for seed in range(20):
            t = P.build(3, seed)[0]
            self.assertEqual(t.tier, "large")
            self.assertIn("support-agent", [a.name for a in t.apps])

    def test_heavy_users_dominate(self):
        import random

        t = P.build(1, 1)[0]
        rng = random.Random(0)
        picks = [t.user(rng) for _ in range(20_000)]
        top = picks.count("u00001") / len(picks)
        self.assertGreater(top, 0.05)  # Zipf: the first user is far above 1/users
        self.assertGreater(len(set(picks)), t.users // 4)  # and there is a long tail

    def test_cached_and_unpriced(self):
        self.assertEqual(P.cost_nusd(P.BIG, 10_000, 0, 8_000), 2_000 * 100 + 8_000 * 3)
        self.assertEqual(P.cost_nusd(P.BIG, 1000, 0, 5000), 1000 * 3, "cache capped at input")
        self.assertEqual(P.cost_nusd("nobody/knows", 1000, 1000), 0)

    def test_cost_matches_the_cost_service(self):
        # Same numbers as tests/e2e/run.py: 1000 in + 1000 out on the big model.
        self.assertEqual(P.cost_nusd(P.BIG, 1000, 1000), 450_000)
        self.assertEqual(P.cost_nusd(P.SMALL, 1000, 1000), 220_000)

    def test_day_curve(self):
        lows = [P.day_curve(m, 0) for m in range(0, 24 * 60, 30)]
        self.assertAlmostEqual(min(lows), 0.35, places=2)
        self.assertAlmostEqual(max(lows), 1.0, places=2)


class Scenarios(unittest.TestCase):
    pop = P.build(6, 1)

    def events(self, effects, minute, t0=1_000_000):
        return [e for t in self.pop for e in S.minute_events(t, effects, "r", minute, t0, 1)]

    def test_minute_is_repeatable_and_valid(self):
        a, b = self.events([], 1_000_000), self.events([], 1_000_000)
        self.assertEqual(a, b)
        self.assertEqual(len({e["event_id"] for e in a}), len(a))
        for e in a:
            self.assertEqual(e["ts_ms"] // 60_000, 1_000_000, "every call stays in its minute")
            for k in ("tenant_id", "app", "version", "model"):
                self.assertTrue(e[k] and "#" not in e[k] and len(e[k]) <= 200)
            self.assertLessEqual(len(e["conversation"]["id"]), 64)

    def test_spike_multiplies_traffic(self):
        t = self.pop[0]
        spike = S.parse("spike:factor=10,at=0,for=60", self.pop)
        self.assertEqual((spike.tenant, spike.app), (t.id, max(t.apps, key=lambda a: a.rate).name))
        calls = lambda eff: sum(len([e for e in S.minute_events(t, eff, "r", m, 1_000_000, 1) if e["app"] == spike.app])  # noqa: E731
                                for m in range(1_000_000, 1_000_060))  # fmt: skip
        ratio = calls([spike]) / calls([])
        self.assertTrue(7 < ratio < 13, ratio)

    def test_only_the_target_changes(self):
        spike = S.parse("spike:factor=10,at=0", self.pop)
        before, after = self.events([], 1_000_005), self.events([spike], 1_000_005)
        others = lambda ev: [e for e in ev if (e["tenant_id"], e["app"]) != (spike.tenant, spike.app)]  # noqa: E731
        self.assertEqual(others(before), others(after))

    def test_burst_hits_everyone_and_loop_marks_repeats(self):
        burst = S.parse("burst:factor=5,at=0,for=2", self.pop)
        self.assertEqual((burst.tenant, burst.app), ("*", "*"))
        loop = S.parse("loop:at=0,for=3", self.pop)
        ev = [e for e in self.events([loop], 1_000_001) if "loop" in e]
        self.assertTrue(ev and all(e["loop"]["tool"] == "find_order" for e in ev))

    def test_release_adds_steps(self):
        rel = S.parse("release:factor=3,at=0", self.pop)
        steps = lambda eff: sum(len([e for e in S.minute_events(self.pop[0], eff, "r", m, 1_000_000, 1) if e["app"] == rel.app])  # noqa: E731
                                for m in range(1_000_000, 1_000_030))  # fmt: skip
        self.assertGreater(steps([rel]), 1.8 * steps([]))
        self.assertTrue(all(e["version"].endswith("-next") for e in S.minute_events(self.pop[0], [rel], "r", 1_000_000, 1_000_000, 1) if e["app"] == rel.app))

    def test_bad_input(self):
        with self.assertRaises(ValueError):
            S.parse("tsunami", self.pop)
        with self.assertRaises(ValueError):
            S.parse("spike:speed=3", self.pop)
        with self.assertRaises(ValueError):
            S.parse("spike:app=nope", self.pop)

    def test_expectations(self):
        spike, burst = S.parse("spike:factor=10,at=-8", self.pop), S.parse("burst:factor=20,at=3,for=2", self.pop)
        x = S.expectations([spike, burst], end_rel=9, wait_minutes=5)
        self.assertEqual([(e["alert"], e["tenant"]) for e in x], [(True, spike.tenant), (False, "*")])
        short = S.parse("spike:factor=10,at=8", self.pop)
        self.assertEqual(S.expectations([short], end_rel=9, wait_minutes=5), [])


def refused(e: dict) -> bool:
    """Ingestion's rules (services/rust/ingestion/src/lib.rs `problem`), lengths in bytes."""
    labels = [e["tenant_id"], e["app"], e["version"], e["model"]]
    odd = lambda v, mx: not v or len(v.encode()) > mx or "#" in v  # noqa: E731
    return (not e["event_id"] or len(e["event_id"]) > 64 or not all(labels)
            or any(len(v.encode()) > 200 or "#" in v for v in labels)
            or max(e["input_tokens"], e["output_tokens"]) > 50_000_000
            or ("loop" in e and odd(e["loop"]["id"], 64)) or ("conversation" in e and odd(e["conversation"]["id"], 64))
            or e["ts_ms"] == 0 or e["ts_ms"] > time.time() * 1000 + 120_000
            or e["ts_ms"] < time.time() * 1000 - 90 * 86_400_000)  # fmt: skip


class FakePlatform(BaseHTTPRequestHandler):
    """Ingestion, the cost series and alerts, kept in memory. `drop` loses every
    n-th new event to prove the checker notices; the first batch gets a 503."""

    events: dict[str, dict] = {}
    ops: list = []
    drop = 0
    seen = 0
    failed_once = False
    lock = threading.Lock()

    def reply(self, body, status=200):
        raw = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_PUT(self):
        cls = type(self)
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        role = self.headers.get("x-aq-roles")
        with cls.lock:
            cls.ops.append((self.command, self.path, body, role))
        # The real services' answers for the cases the seed tries.
        if role != "admin" and self.path != "/v1/detection/settings":
            return self.reply({"error": "not allowed"}, 403)
        if self.path == "/v1/detection/settings" and (not body.get("app") or not 1 <= body["wait_minutes"] <= 60):
            return self.reply({"error": "bad"}, 400)
        if self.path == "/v1/prices" and min(body["price"].values()) < 0:
            return self.reply({"error": "negative"}, 409)
        if self.path == "/v1/budgets" and body["budget"]["limit_nusd"] == 0:
            return self.reply({"error": "the limit must be more than $0"}, 400)
        if self.path == "/v1/loops/settings" and not 3 <= body["setting"]["repeats"] <= 50:
            return self.reply({"error": "repeats must be between 3 and 50"}, 409)
        if self.path == "/v1/manage" and body.get("to") not in P.PRICES[P.PROVIDER]:
            return self.reply({"error": "no price"}, 403)
        self.reply({"ok": True})

    def do_POST(self):
        if self.path != "/v1/events":
            return self.do_PUT()
        cls = type(self)
        batch = json.loads(self.rfile.read(int(self.headers["content-length"])))["events"]
        with cls.lock:
            if not cls.failed_once:
                cls.failed_once = True
                return self.reply({"error": "try again"}, 503)
            r = {"accepted": 0, "duplicates": 0, "rejected": 0}
            for e in batch:
                if refused(e):
                    r["rejected"] += 1
                    continue
                if e["event_id"] in cls.events:
                    r["duplicates"] += 1
                    continue
                cls.seen += 1
                r["accepted"] += 1
                if not (cls.drop and cls.seen % cls.drop == 0):
                    cls.events[e["event_id"]] = e
        self.reply(r)

    def do_GET(self):
        url = urllib.parse.urlparse(self.path)
        q = dict(urllib.parse.parse_qsl(url.query))
        if url.path == "/v1/alerts":
            return self.reply({"alerts": []})
        now_min = int(time.time()) // 60
        n = int(q["minutes"])
        first = now_min - n + 1
        apps, reqs = {}, {}
        with type(self).lock:
            for e in type(self).events.values():
                i = e["ts_ms"] // 60_000 - first
                if e["tenant_id"] == q["tenant"] and 0 <= i < n:
                    apps.setdefault(e["app"], [0.0] * n)[i] += P.cost_nusd(e["model"], e["input_tokens"], e["output_tokens"], e.get("cached_tokens", 0)) / 1e9
                    reqs.setdefault(e["app"], [0] * n)[i] += 1
        self.reply({"minutes": [(first + i) * 60_000 for i in range(n)], "apps": apps, "requests": reqs})

    def log_message(self, *_):
        pass


class AgainstFakePlatform(unittest.TestCase):
    def run_events(self, drop: int, prefix: str, cmd: tuple = ("events", "--history", "6", "--minutes", "0", "--scenario", "spike:factor=10,at=-3",
                                                               "--alert-wait", "0")) -> subprocess.CompletedProcess:
        self.handler = handler = type("H", (FakePlatform,), {"events": {}, "ops": [], "drop": drop, "seen": 0, "failed_once": False, "lock": threading.Lock()})
        srv = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        url = f"http://127.0.0.1:{srv.server_port}"
        try:
            return subprocess.run(
                [sys.executable, str(HERE / "run.py"), *cmd, "--tenants", "4", "--prefix", prefix, "--no-register", "--settle", "4",
                 "--ingest", url + "/v1/events", "--cost", url, "--notify", url, "--ddb", url, "--limit", url]
                + (["--control", url, "--ai", url] if cmd[0] == "seed" else []),
                capture_output=True, text=True, timeout=120,
            )  # fmt: skip
        finally:
            srv.shutdown()

    def test_everything_counted(self):
        r = self.run_events(drop=0, prefix="selftest")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("counted exactly: ok", r.stdout)
        self.assertIn("retry_503=1", r.stdout)

    def test_lost_events_are_caught(self):
        r = self.run_events(drop=7, prefix="selflost")
        self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
        self.assertIn("counted exactly: FAILED", r.stdout)

    def test_seed(self):
        r = self.run_events(drop=0, prefix="selfseed", cmd=("seed", "--hours", "0.2"))
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn(", 0 not", r.stdout)
        self.assertIn("edge: ok   10 refused expected, got 10; 50 duplicates expected, got 50", r.stdout)
        self.assertIn("counted exactly: ok", r.stdout)
        ops = self.handler.ops
        roles = [role for *_, role in ops]
        self.assertEqual(roles.count("viewer"), 1, "one change is tried as a viewer, to check it is refused")
        self.assertTrue(all(r in ("admin", "viewer") for r in roles))
        paths = {p for _, p, _, _ in ops}
        self.assertTrue({"/v1/budgets", "/v1/detection/settings"} <= paths, paths)
        held = [b for _, p, b, _ in ops if p == "/v1/budgets" and b["tenant"] == "selfseed-002" and b["budget"]["period"] == "day"]
        spent = sum(P.cost_nusd(e["model"], e["input_tokens"], e["output_tokens"]) for e in self.handler.events.values()
                    if e["tenant_id"] == "selfseed-002" and e["app"] == (held[0]["budget"]["app"] if held else ""))
        if held and spent and int(time.time()) // 60 % 1440 > 15:  # history all from today
            self.assertLess(held[0]["budget"]["limit_nusd"], spent, "the third customer starts out held")

    def test_refuses_remote_platform(self):
        r = subprocess.run([sys.executable, str(HERE / "run.py"), "events", "--ingest", "https://api.example.com/v1/events"],
                           capture_output=True, text=True, timeout=30)  # fmt: skip
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("refusing", r.stderr)


if __name__ == "__main__":
    unittest.main()

# Synthetic users and load spikes

Post-MVP test plan. Goal: show, with made-up but realistic customers, that the
platform counts every call exactly once and behaves correctly when traffic
jumps, at more customers and higher rates than the demo shop or `make traffic`
produce. Nothing calls a real AI model and nothing touches AWS.

## What exists already

| Piece | Covers | Gap |
|---|---|---|
| `tests/e2e/run.py` | Every feature once, one customer, fake provider | No volume, no spikes |
| `proxy/examples/load.rs` | Proxy overhead at 50 req/s | Platform stubbed out; flat rate |
| `samples/python-app/traffic.py` | Real Hive traffic, capped at $0.02 | Costs money; tiny |
| `ai/src/ai/demo.py` | One made-up shop, through the real services | One customer, fixed shape |

## What we add: `tests/load/`

Standard-library Python, like the end-to-end test, so it runs anywhere.

1. **Population** (`population.py`). A seeded, repeatable set of customers
   (`synth-000`, `synth-001`, ...). Each gets a size (small 60%, medium 30%,
   large 10%), 1 to 4 apps drawn from archetypes (chat, support agent, RAG
   search, batch summariser) with their own models, prompt sizes, steps per
   conversation and versions, and a set of end users whose activity follows a
   Zipf curve (a few heavy users, a long tail). Traffic follows a day curve in
   each customer's own time zone.
2. **Scenarios** (`scenarios.py`). Changes laid over normal traffic, timed in
   minutes from now (negative = already happened, sent as history):
   - `spike`: one app ×N from a minute on. Expect a spike alert for that app.
   - `ramp`: one app grows steadily to ×N.
   - `burst`: every customer ×N for a short time (thundering herd). Tests
     ingestion capacity; shorter than the wait time, so expect **no** alert.
   - `noisy`: one customer ×N. Others must be counted exactly as before.
   - `release`: a new version that takes ×N steps per conversation.
   - `loop`: an agent stuck calling the same tool.
3. **Two ways to drive it** (`run.py`):
   - `events`: invented usage events straight to ingestion, history first (so
     the detector has a baseline) and then live, minute by minute. Exercises
     ingestion, cost, limit and detection at volume.
   - `proxy`: real chat requests through a proxy we start ourselves, pointed at
     a fake provider in this process. Open loop (requests go out on schedule
     whether or not earlier ones have answered), so slow answers show up as
     latency instead of hiding. Reports latency by phase and status codes.
4. **Checks** (`run.py verify`, also run at the end of each drive):
   - *must*: per customer, app and minute, the cost service's request count
     equals what was sent, and cost matches to the nano-dollar. Duplicates
     from a rerun are ignored by ingestion and do not change the totals.
   - *expect*: spike alerts arrive for spiked apps, and none for bursts
     shorter than the wait time. Reported, and fail the run only with
     `--strict` (the detector is probabilistic).
   - *measure*: events per second accepted, batch latency p50/p95/p99, and the
     worst lag between an event happening and ingestion accepting it.

## Safety

- Every address must be on this machine (`127.0.0.1`/`localhost`) unless
  `--allow-remote` is given; the deployed platform is a real bill.
- Customers are added to the `tenants` table of DynamoDB Local only.
  `run.py forget` removes them again.
- Event ids are derived from the seed, so sending the same run twice stores
  nothing new.

## Order of work

1. Population + scenarios + unit tests (deterministic, no network).
2. `events` drive + verify, tested against an in-process fake platform.
3. `proxy` drive with fake provider.
4. `make load-synth` / `make load-spike`, README section.
5. Run against `make dev` and record baseline numbers here.
6. Later: a CI job (Linux, `docker` available) running a 5-minute `spike`
   scenario after the end-to-end test; AWS run against a staging stack with
   `--allow-remote` once it exists.

## Results

_To be filled in after the first run against a local stack._

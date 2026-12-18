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

## A production-like test environment (`run.py seed`)

`make seed-testenv` (or `run.py seed --tenants 20 --hours 23`) fills an empty
platform so it looks like one in use, for demos, dashboard work and manual
testing. Everything goes through the platform's own APIs as an admin, so every
rule is checked as it would be for a person:

- 23 hours of history for each customer (the cost series reaches back 24),
  including a spike yesterday that ended, a release that doubled the steps of
  one app, and a stuck agent.
- A monthly budget for every app, and a daily budget on each customer's
  busiest app worked out from what it spent today: the third customer starts
  out **held**, the fourth at 88% (**warned**), the rest far from their limits.
- Spike wait times of 3, 5 or 10 minutes per app; loop settings (ask or stop
  after 5 repeats) for agent-like apps; and approved switches to the cheaper
  model for about half the simple apps still on the dearer one.
- `--dry-run` lists every setting without sending anything. The run's
  manifest in `.dev/load/` records what was set, and the history is checked
  as for any other run.

Against a deployed staging stack, the internal service addresses and key are
needed (not the public API) and `--allow-remote`. Add customers there with
`scripts/add-user.sh` and pass `--no-register`. Never point it at production:
it changes budgets and switches models.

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

## Edge cases in the seed

`run.py seed` adds three customers next to the normal ones (`tests/load/edge.py`):
`-edge` (odd but valid calls, calls that must be refused, duplicates), `-tiny`
(one call) and `-quiet` (no calls). Each case says what should happen, and the
seed checks it:

- Valid, counted exactly: 200-character app names, Unicode, spaces, an app
  literally named `*`, a model with no price (cost 0, marked unpriced), cached
  tokens (also more cached than input), zero tokens, 429/500/400 answers, a
  call at the 50M-token limit, reasoning tokens, unusual finish reasons, the
  first and last millisecond of a minute, a 60-step conversation, a loop the
  guard cut, a switch to a dearer model, a 64-character event id, 300 calls
  in one millisecond, a 3-day-old call, a call 1 minute ahead.
- Refused by ingestion: `#` in a label, no model, no timestamp, 50M + 1
  tokens, 65-character ids, a 201-character label, bad conversation and loop
  ids, a call 30 minutes in the future, a call older than 90 days.
- Settings: a $0 budget (400), a viewer setting a budget (403), spike waits of
  0 and 61 minutes or no app (400), loops stopped after 0 repeats (409), a
  negative price (409), a switch to a model with no price (403).

## Results

Local platform on Windows 11 (services in WSL Ubuntu, DynamoDB Local in
Docker), 19 Dec 2026. Seed of 10 customers, 2.5 h of history (~9,700 calls)
plus the edge cases.

| | Before | After |
|---|---|---|
| Ingestion | ~80 events/s alone, ~54/s with counting running | ~62/s (16 writes at once per batch; DynamoDB Local's single writer is now the limit) |
| Cost counting | 1 event per transaction: ~9/s while ingesting, ~50/s idle; 25 min to catch up after the seed | ~48 events per transaction (up to 96): keeps up while sending, done about a minute after |
| Counted exactly | yes | yes, edge cases included |
| Future-dated call | stored, counted in a minute still to come | refused (more than 2 min ahead) |
| Switch to an unpriced model | allowed: the app's spend looked like $0 | refused, as cost tests already were |
| $0 budget | allowed: held every app at once | refused, like the dashboard ("use Stop") |

The end-to-end test (`make e2e`), including takeover when the active cost
copy is killed, passes with the batched counting. Real DynamoDB takes many
writers at once, so ingestion on AWS should not be limited the way DynamoDB
Local is; measure it there before relying on a number.

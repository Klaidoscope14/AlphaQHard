# What this branch changes: cost and savings figures you can check

Branch `cost-truth`, started from `master` at `e5faf64` on 18 Dec 2026, with `master` at `aa07215` merged in on 19 Dec. See [Merging with master](#merging-with-master).

When we say "this costs $X" or "this saves $X", would the provider's bill agree? The basic sum (tokens × price) was right. The savings figures built on it could be badly wrong, and some calls were missing or shown as free.

**The main finding:** a cheaper price list does not mean a cheaper bill. On real calls to Hive, GLM's prices promised 51% less. Its answers to short questions were 4 times as long, and those calls cost 91% **more**. So we no longer show any saving until a cost test has measured it on the app's own calls.

**Checked against Hive's own account page:** on a clean run of 130 calls, our requests and token counts equal Hive's exactly, and our prices match its published list. The account balance also fell as expected, but it shows only whole cents, so the dollars actually charged are confirmed to about 3%. See [Proof](#proof).

## What was wrong, by size

Monthly figures are for 1,000 calls a day at today's Hive prices. Each row was reproduced on the old code unless it says otherwise.

| # | Promise | What was wrong | Why | Dollars off | Evidence |
|---|---|---|---|---|---|
| 1 | F8 savings ideas | Cached tokens were ignored, so a price rise was shown as a saving | Savings used the list price of input for every token | Agent with 10,000 tokens in (9,500 cached) and 100 out: the bill goes **up** from $3.40 to $4.11; we said it **saves $15.54** | Worked example, now a test |
| 2 | F8, F4 | Savings assumed the other model writes answers of the same length | No measurements | Live on Hive: short questions predicted 51% cheaper, really 91% dearer; long answers 51% cheaper, really 20% dearer | Live calls, 18 Dec |
| 3 | F8 savings ideas | Ideas overlapped: the same dollars were promised twice | Each idea was worked out alone; 25% and 50% were guesses | Two ideas of $16.80 and $5.82 on one $33.00 bill | Worked example |
| 4 | F8 savings ideas | Half-cached prompts | As 1 | Real saving $4.74; we said $8.16 | Worked example |
| 5 | F4 warning at 80% | Suggested a model that costs more, with no dollars. F4 and F8 chose separately | Chose by output price only | A 95% cached call goes from $0.0001135 to $0.000137 (+21%) | Worked example, now a test |
| 6 | F7 cost test | A copy without token counts counted as free | Missing counts were stored as zero | Showed a 100% saving, range 100% to 100% | Test on the old code |
| 7 | F7 cost test | Failed copies were left out | Only pairs that worked were compared | 2 of 12 copies failing still showed 50% | Test on the old code |
| 8 | F1 cost | Calls without token counts were shown as $0 | As 6 | The whole cost of each such call | Test on the old code |
| 9 | F1 cost | A non-streamed call the app gave up on was never recorded | The record was written in the app's own connection | The whole cost of each such call | Test on the old code: 0 records |
| 10 | F8 savings ideas | Only the oldest 5,000 calls of one day were read, then multiplied by 30 | Page limit | Depends on traffic | From reading the code |
| 11 | F9 self-host | The user guessed the number of GPUs; a full month of GPU was compared with a calendar-month forecast | No speed data | Any answer was possible | From reading the code |
| 12 | Success metric | Nothing compared a switch's prediction with its result | Not built | Unknown | From reading the code |

Earlier on 18 Dec the DeepSeek price was corrected from $0.30/$1.20 to $0.10/$0.35. Figures before that were about 3 times too high. Nothing would have caught it, hence the daily price check.

## What changes

### Cost

| Change | Before → after | Files | Test |
|---|---|---|---|
| Calls without token counts are "not measured" | $0 → left out of spend, counted and shown | `aq-types`, `aq-store`, `proxy/src/{lib,trial}.rs`, `cost/src/{batch,consumer,api,analytics}.rs`, Overview and Requests pages | `unpriced_unmeasured_and_switched_are_counted_apart`, `unknown_usage_is_marked_and_refusals_are_free` |
| A call the app gives up on is still recorded, once. One given up during a hold is never sent | 0 records → 1 | `proxy/src/lib.rs` | `a_call_the_app_gave_up_on_is_still_counted`, `a_call_abandoned_during_a_hold_is_never_sent` |
| GLM's hidden reasoning is read. Hive reports it in another place than for DeepSeek, and can report more of it than the whole answer | $0 of reasoning → the real amount, never above the answer | `aq-types/src/lib.rs` | `reads_glm_usage`, from a real reply |
| Prices carry `source` and `checked`; compared daily with Hive's price page | By hand → `make prices` and a daily CI run | `config/prices.json`, `scripts/check-prices.py`, `.github/workflows/prices.yml` | `--self-test` |
| A script compares our totals with Hive's | Nothing → 1% tolerance, by day and model | `scripts/check-bill.py` | `--self-test` with a planted gap |

Hive does not publish when a price started, so prices have no start date.

### Recommendation

| Change | Before → after | Files | Test |
|---|---|---|---|
| One place works out savings, `/v1/savings`. It prices every call of the last 7 days again on each other model of the same provider | Averages in Go, another rule in Rust → one answer | `cost/src/savings.rs`, `aq-types/src/savings.rs` | 9 tests there, including the cached agent and 12,000 calls |
| A model is "worth testing" if it could be cheaper with nothing cached. Dollars appear only after a cost test measured them, and vanish if it found none. A monthly figure needs a day of calls | "saves $15.54" → nothing, or "worth testing" | as above | `an_untested_model_is_only_worth_testing`, `dollars_come_from_the_cost_test`, `a_saving_that_needs_caching_is_not_suggested` |
| The warning and the Optimise page show the same model and dollars | Percent of list price → "a cost test measured 51% less: $0.005060 of the $0.009900 its last 22 calls cost" | `limit/src/engine.rs`, `optimisation/recs.go`, dashboard | End-to-end step 9 |
| Long answers, caching and cut-off answers are notes, without a saving. Unused Flex rule deleted | Guessed 25% and 50% → what they really cost | `optimisation/recs.go` | `TestOnlyACheaperModelCarriesASaving` |
| Self-hosting: break-even from real calls and a published speed test; otherwise no verdict | User's guess → calls a month to break even | `optimisation/selfhost.go`, `config/gpu-benchmarks.json` | `TestSelfHostNeedsASpeedTestAndAPrice` |
| Suggested budget, accepted with one click | Not built → 1.5 × the busiest of the last 7 full days, after 3 full days | `cost/src/savings.rs`, Control page | `a_budget_needs_three_full_days` |

### Optimisation

| Change | Before → after | Files | Test |
|---|---|---|---|
| A failed copy counts as its own cost plus the original's. Unknown costs are left out and reported | 10 calls at half price, 2 failed: 50% → 40% | `cost/src/trials.rs` | `a_failed_copy_saves_nothing`, `an_unknown_cost_is_not_a_saving` |
| "Cheaper", and the Switch button, only if the whole likely range is a saving. A model can be tested against itself | Any positive number → "no clear difference" | `cost/src/trials.rs`, `limit/src/guard.rs`, `CostTests.tsx` | `a_model_against_itself_is_no_clear_difference` |
| The copies are a sample over about an hour, or the next calls if chosen | Always the next calls | `limit/src/guard.rs`, `proxy/src/trial.rs` | `a_spread_sample_takes_about_an_hour`, `the_sample_is_spread_out` |
| Each switch keeps what its cost test said (nothing if there was none) and shows what it did, losses included | Nothing → cost per call before and after, with a range | `cost/src/savings.rs`, `limit/src/guard.rs`, `SwitchResults.tsx` | `a_switch_that_cost_more_shows_as_a_loss`, end-to-end step 10 |

Wording: "for the same answers" became "on the same calls". We measure cost and never judge answers.

## Data and services

- **Usage events** have two new optional fields, `usage_missing` and `switched_from`. Old events and old proxies still work. Minute totals have a new counter, `unmeasured`.
- **Cost tests** have `one_in`, their copies have `test.from`, and **changes** have `predicted`. All are optional. Tests run before this commit do not count as measured.
- **New addresses:** Cost `/v1/savings`, `/v1/switch-result`, `/v1/suggested-budgets`, `/v1/switch-counts`; Limit `/v1/switches`.
- **Deploy order:** Cost first, because Limit and Optimisation now ask it for savings. If it cannot answer, the 80% warning still goes out, without a suggestion.
- **To undo:** revert the merge of this branch. The new fields are ignored by the old code, but unmeasured calls would count as $0 again.

## Merging with master

`master` gained a new dashboard, customers with their own prices, faster counting in batches, and a savings figure while this branch was open. Everything of theirs is kept except one figure:

| What | Before the merge | Now |
|---|---|---|
| "Saved this month" in dollars (`master`) | The new model's tokens at the old model's price, minus what was paid. A model that writes longer answers looked like a bigger saving: switching short questions to GLM would show $0.070 saved per 1,000 calls, when they really cost $0.031 more | Removed. "Savings from your switches" compares real cost per call before and after. The calls switched and the stuck-agent calls refused are still counted, at `/v1/switch-counts` |
| `/v1/savings` | Both sides had one, with different answers | This branch's. `saved_nusd` in the minute totals is no longer written; old values are ignored |
| Savings and switch results | Shared price list | The customer's own prices, if they set any |
| Cheaper model in the new switch window, app page, Alerts and Control | "About 75% cheaper on input tokens", with a Switch button | What a cost test measured. If none did, the button is "Try it on a few calls" |
| 80% warning | A banner with a Switch button (this branch) | On the app's card and in Alerts, as `master`'s new design has it |
| Counting in batches (`master`) | Did not know calls without token counts | Counts them apart, as "not measured" |
| Sample data for the demo view | Savings from guesses | The same kinds of ideas the real service gives |

## What every promise is now

| Promise | State |
|---|---|
| F1 cost of each call | Works; on a clean run, equal to Hive's token counts at its list prices |
| Accuracy within 1% of the bill | Token counts: exact. Dollars charged: agree to about 3%, the limit of a whole-cent balance. Calls cut off before their token counts arrive are missing from our total |
| F4 dollars at the 80% warning | Works, after a cost test |
| F4 switching automatically by rule | Planned |
| F7 cost test | Works; checked live on Hive |
| F8 cheaper model | Works: worth testing, then measured |
| F8 easy requests, Flex, Batch | Planned |
| F9 self-host comparison | Built; gives a verdict where the service can read AWS prices |
| F9 GPU launch | Works: one small server, tested on AWS on 19 Dec (`testing/gpu-launch.md`) |
| F9 Spot prices | Planned |
| 6.2 suggested budget | Works |
| Savings metric | Works |
| Recommendation agent | Planned, for wording only |
| Bedrock and Anthropic request formats | Planned; the proxy reads the OpenAI format |

Places where the documents promised more than the code did: diagrams 04 (bill check through Cost Explorer, which does not cover Hive), 08 (replaying 50 saved requests), 09 (benchmark runner, Flex prices), 11 and 20 (recommendation agent), 17 (launch, Spot), 02 (Bedrock and Anthropic formats). All are corrected or marked planned.

## Proof

All live calls used synthetic prompts and went through our whole platform to Hive on 18 and 19 Dec 2026. They cost about $0.45 in total.

| Check | Result |
|---|---|
| Price list against Hive's public price page | Matches |
| Our cost against the token counts in Hive's own replies, about 560 calls from our test apps | Equal, on both models. Both sides use our price list |
| Our cost against Hive's **account page** | Clean run: requests and tokens equal. Balance: fell $0.32, we expected $0.3195. Details below |
| Old rule (same-length estimate) on later calls | **Failed**: see the first table |
| New rule (cost test, then switch) on later calls | Held: see the second table |
| DeepSeek tested against itself, 30 calls | Likely range -50% to +2%: includes 0%, "no clear difference". Only just, so 30 short calls are noisy |
| Self-host verdict | Paying per call is cheaper. AWS's public list has the 8 x B200 server at $160.65 an hour in Mumbai ($113.93 in Virginia and Oregon); at the published test speed, a full server handles at most about $43 an hour of DeepSeek calls at Hive's prices. Run through our code as a test, not yet seen on the page with a live AWS sign-in |

**Old rule**, estimated from 24 calls, then 16 later calls on each model:

| Calls | Estimate | Really | GLM's answer length |
|---|---|---|---|
| Short questions | 51% less | **91% more** | 4.4 × |
| Long answers | 51% less | **20% more** | 2.5 × |
| Short, then long | 51% less | 14% less | 1.8 × |
| Agent with a cached prompt | 25% less (not suggested) | 36% more | 0.8 × |

**New rule**, 30 copied calls, then a real switch and 24 later calls:

| Calls | Cost test (likely range) | We advised | After the switch |
|---|---|---|---|
| Reading a long document, one-word answer | 51.3% less (51.1 to 51.5) | Switch | 51.2% less |
| Short questions | 55% more (32 to 81 more) | Nothing | 67% more |
| Long answers | 16% less (38 less to 18 more) | Nothing | 13% less, unclear |
| Agent with a cached prompt | 9% less (50 less to 61 more) | Nothing | 34% less (6 to 54) |

The last row is a saving we missed: its cost depends on when Hive's cache happens to hit, and 30 calls were too few to tell. We prefer missing a saving to promising one that is not there.

**What Hive sends:** a stream carries token counts only in its last message, so a stream the app gives up on is "not measured". A refused call (400) carries none.

**Hive counts calls that are cut off.** When our test was stopped, 14 plain calls were in progress. Hive counted them all, and four of them appear to have run on to their full 4,000-token limit. So "not measured" calls are probably not free: these 14 cost about $0.020 of a $0.287 run. We did not check this for streams.

**Hive's account page, 18 Dec (India time), before and after one run:**

| | Hive counted | We recorded | Left over |
|---|---|---|---|
| Requests | 170 | 156 | 14, cut off when the run was stopped |
| DeepSeek 1214: input / cached / output | 2,224,399 / 361,984 / 41,371 | 2,067,323 / 336,128 / 36,852 | 157,076 / 25,856 / 4,519 |
| GLM 5.3 Flash: input / cached / output | 826,853 / 106,496 / 38,307 | 826,735 / 106,496 / 22,307 | 118 / 0 / 16,000 |

The left-over input matches 14 calls of the sizes the test was sending: on DeepSeek 6 long documents, 1 cached agent call and 3 essays; on GLM 4 essays. That is worked out from the sizes, as the calls themselves were lost with the test.

**Balance:** $104.80 before, $104.48 after. We expected $0.2869 for that run (at Hive's token counts) and $0.0326 for the clean run below: $0.3195. Rounding allows a real fall of $0.31 to $0.33.

**Clean run, 19 Dec 00:00:59 to 00:04:06 India time**, the only use of the key that day:

| DeepSeek 1214 | Requests | Input | Cached | Output |
|---|---|---|---|---|
| Hive's usage page | 130 | 226,537 | 215,040 | 26,598 |
| Stored by us | 130 | 226,537 | 215,040 | 26,598 |

At Hive's list prices that is **$0.032608**, the cost we stored. It covers plain and streamed calls, cached prompts, and short and long answers.

**Earlier runs on 18 Dec** cannot be compared: other people used the same key. Hive showed $0.0587 for GLM and $0.1015 for DeepSeek 1017 (its tokens at list price); ours were $0.0570 and $0.0732.

Run on 19 Dec 2026 after merging `master`, all passing: 106 Rust, 47 Python, 10 dashboard and 17 load-tool tests, the Go tests, linters, and all 12 end-to-end steps. The proxy adds 0.7 ms typically and 0.8 ms at p99. The pages were checked in a browser with sample data. The live calls to Hive above were made before the merge; the merge does not change how the proxy reads tokens or how a call is priced.

The end-to-end test runs the whole platform with a fake provider that keeps its own tally, and our total equals that tally.

## Small choices, easy to change

- Savings look back 7 days; a suggested budget is 1.5 × the busiest day.
- The likely range needs 10 calls on each side.
- On Hive today a switch to GLM pays mainly for long, changing inputs with short answers. For the demo, use such an app.
- The cost service's savings answer is reused for 60 seconds, but an alert always asks again.
- Savings read raw events each time. Past about a million calls a week, keep hourly totals instead.
- A switch is compared with the week before it. If users' questions changed at the same time, part of the difference is theirs; the page says so.

## Found, not changed

- GLM thinks hard by default (`max` effort on Hive), which is most of its extra length. Lowering the effort with a switch might turn losses into savings; we only change the model.
- The same prompt is a different number of tokens on each model (48 on DeepSeek, 29 on GLM).
- Copies in a cost test count against the customer's Hive rate limit (5 requests a second by default).
- The proxy drops usage records if our platform stays unreachable for more than 10,000 calls.
- Cost per end user is stored, but the Overview page has no table for it.
- DeepSeek 1214 is on Hive's price page but not in its API documentation.

## Supporting files

- `Makefile` and `ci.yml` run the two scripts' self-tests; `make e2e` also builds the Optimisation service.
- `tests/e2e/run.py` gained steps 9 and 10, and a fake provider that can send cached tokens or no token counts.
- `ingestion/src/lib.rs` refuses a bad `switched_from`. `aq-types/src/pricing.rs` lost the old "cheapest by output price" rule.
- The dashboard gained routes for `/api/switches`, `/api/switches/result` and `/api/limits/suggested`, and new wording in the alert bar and switch dialogs.
- `docs/PRD.md`, `README.md` and diagrams 02, 04, 05, 08, 09, 11, 14, 16, 17 and 20 match the code.

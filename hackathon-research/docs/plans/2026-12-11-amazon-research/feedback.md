# Plan review feedback

## Active Feedback

### PLAN_REVIEW round 3 (2026-12-11, final)

Scope: check each F39–F52 resolution in the files and look for regressions. Only blockers, majors, and minors that would make a phase's verify step fail or mislead are reported. The orchestrator decisions on F41, F43, F44, F51 and F52 are respected.

Checks run:

- C§2 validator: a `gap_signal` without `Inference:`, two Inference lines citing each other, and an Inference resting on an `UNVERIFIED:` line are all rejected; a valid inference and a `pattern` resting on `winner` lines pass. F45 is fixed.
- C§9 `is_numeric`: all ten cases at plan.md:161 behave as specified, including "USD4 billion" and "Rs500 crore" (numeric) and "on 26 February 2026" and "On Dec 2, 2025" (not numeric). F46 is fixed.
- Every agent body's tool list matches its frontmatter, and the fallback launch includes the frontmatter (plan.md:93, CLAUDE.md.draft:39). F43 is fixed.
- The other fixes are present as their resolutions state:
  - F39: plan.md:486 and :503;
  - F40: C§9 round kinds, plan.md:354 and :384, fact-checker.md:17-27;
  - F41: plan.md:234-242;
  - F42: C§9 carry-over, fact-checker.md:27;
  - F44: plan.md:115 and :398;
  - F47: C§2;
  - F48: C§11, plan.md:422;
  - F49: C§14, plan.md:313 and :332;
  - F51: C§12;
  - F52: C§1, C§15, plan.md:111 and :360.

Counts for this round: 0 blocker, 1 major, 0 minor.

#### F53 major: The dossier number rule fails on the SEC source URLs that the Capex section must list

- Where: contracts.md:560 (Stock and Capex rule: "a digit sequence left on the line after the C§9 `STRIP`"; each section "ends with `### Sources` listing at least one URL"); plan.md:466; capex-analyst.md:71 (CX `evidence_url` is the filing index or document on sec.gov); market-quant.md (event URLs for earnings are SEC 8-Ks).
- Problem: I ran `STRIP` on realistic dossier lines.
  - `- [Amazon 10-Q for Q3 2026](https://www.sec.gov/Archives/edgar/data/1018724/000101872426000012/amzn-20260930.htm)` leaves `10`, `1018724` and `000101872426000012`.
  - A `browse-edgar` URL leaves `0001018724` and `8`.
  - The prose "per the 10-Q" leaves `10`.
  None of these can be "followed by its finding id", and the Capex section's sources are necessarily sec.gov filing URLs, so `verify.py phase 7` can never pass on an honest dossier. The Stock section fails the same way when it cites an 8-K. The contract says the contract wins over the script, so Phase 7 and Phase 8 (which reruns the phase-7 check) deadlock.
- Fix: Apply the rule only to prose lines above `### Sources`. Before counting digits, strip URLs (`https?://\S+` and markdown link targets) and SEC form names (`\b\d{1,2}-[A-Z]\b`, for example `10-Q`, `10-K`, `8-K`). Add a good fixture whose Capex section ends with a sec.gov accession URL and mentions "10-Q" in prose, and check that it passes.
- Resolution (orchestrator, after round 3): contracts.md C§13 dossier rule now applies only to prose above `### Sources`, and removes URLs, markdown link targets and SEC form names before counting. Tested: the reviewer's sec.gov link line and a '10-Q'/'8-K' prose line yield no numbers; '$35.1 billion (CX-004)' still yields 35.1. Add these as phase-7 fixtures in `test_verify.py`.

## Resolved Feedback

### PLAN_REVIEW round 2 (2026-12-11), resolved by planner revision 2

Re-reviewed `plan.md`, `contracts.md`, `CLAUDE.md.draft` and all 13 `agents/*.md` against the F01–F38 resolutions below. The orchestrator decisions on F01, F14, F15, F22 and F34 are accepted; items below about them concern only defects in the fix itself.

Checks run:

- Phase 0 snippet, run in a sandbox copy: with no `.env` it fails on `missing or empty: .env` and writes no marker; with `.env` it writes the marker, and the re-check passes. F09 is fixed.
- C§2 validator: an all-UNVERIFIED file, `2026-13-45`, `2026-02-30` and `2026-00` are all rejected. F07 is fixed.
- C§9 `is_numeric`: all the plan's fixture cases behave as specified.
- C§9 `select()`: runs.
- Frontmatter: all 13 parse as YAML with names matching the files.
- Cross-references C§1 to C§15 resolve.

Verified as fixed: F02, F03 (with F42 below), F05, F06 (with F40 and F47), F07, F08, F09, F10, F11, F12, F16–F21, F23–F33, F35–F38. F04, F13 and F14 are fixed only in part (F45, F46, F41).

Counts for this round: 0 blocker, 4 major, 10 minor.

#### F39 major: Phase 8's check still deadlocks when a code agent is gapped (F01 residual)

- Where: plan.md:495 ("the stock and capex outputs, both report charts and the workbook are newer than `phase-7.done`"); contracts.md:11 (waivers apply only "where stated"); plan.md:477-478 (steps 1 and 2 already skip the gapped module).
- Problem: With `market-quant` or `capex-analyst` gapped, a path the plan allows, steps 1 and 2 run only the other module. The Phase 8 check still requires both modules' outputs and both charts to be newer than `phase-7.done`. The gapped agent's files don't exist, and the CLI didn't fail, so the `FAILED:` escape doesn't apply. C§1 waives a rule only "where stated", and this rule states no waiver, so `phase-8.done` can't be written. If both code agents are gapped, the check is undefined.
- Fix: Change the Phase 8 check to "the outputs and chart of each non-gapped code agent, and the workbook, are newer than `phase-7.done`", and state that with both code agents gapped the CLI step is skipped and `## CLI clean run` says `Skipped: both code agents gapped`. Add a gapped-code-agent fixture to `test_verify.py`.
- Resolution: Phase 8 checks only non-gapped code agents' outputs and charts plus the workbook; with both gapped the CLI step is skipped and `## CLI clean run` says `Skipped: both code agents gapped`; `test_verify.py` gets a gapped-code-agent fixture.

#### F40 major: An MQ or CX correction in Phase 4 makes `verify.py phase 4` unpassable

- Where: plan.md:346; contracts.md:391 and :401; plan.md:365 ("every selected id has an applicable verdict"); contracts.md:330 (round kinds `initial`, `rerun` and `idea` only).
- Problem: A `corrected` MQ or CX verdict leads to a code fix, a CLI rerun and an agent refresh. A code fix such as drawdown math or YTD differencing changes the numbers in many other MQ or CX claims too. Their text changes, so their `claim_sha` no longer matches, and their round-1 `confirmed` verdicts stop applying. The phase-4 check then fails on those ids, and they stop being evidence-eligible. No round kind exists to re-check refreshed claims, because `rerun` is only for a fail rate above 0.20. The Phase 4 code change is also never reviewed, since Phase 3's reviews are already done.
- Fix: After any MQ or CX refresh in Phase 4, open a round for that agent (a new kind `refresh`, or `rerun` with a stated trigger) covering every id whose `claim_sha` changed. Run that fact-check round, then `apply_verdicts.py`. Add a `## Review <n>` reviewer pass on the code diff before re-marking the agent. Document the trigger in the C§9 round list and the Phase 4 resume rule.
- Resolution: New C§9 round kind `refresh`: after an MQ or CX code fix the diff gets a `## Review <n>` pass, the agent is refreshed and re-marked, and every changed claim is re-checked before `apply_verdicts.py`; Phase 4 resume and fact-checker.md updated.

#### F41 major: The smoke test doesn't test the tools every agent depends on (F14 fix incomplete)

- Where: plan.md:231-234; plan.md:31.
- Problem: The probe checks Skill, WebFetch, WebSearch, Playwright and `Bash(echo ok)`, and "must write nothing". Every Phase 2 agent's main action is Write, and the code agents and fact-checker also need `uv run` (and Edit for the code agents). A background agent auto-denies tools that weren't pre-approved, and Bash approvals are per command prefix, so a passing `echo` says nothing about `uv run python ...`. The test can return `background` and then all seven agents fail on Write or `uv run`, burning their one retry each and tripping the stop rule. The plan also says "if Playwright is unavailable in both modes", but only background mode is ever tested.
- Fix: Have the probe Write one file in a throwaway folder (for example `evidence/data/raw/_smoke/ok.txt`; the orchestrator deletes it afterwards), Edit it, and run `uv run python -c "print('ok')"` instead of `echo`. Choose `background` only if all of Skill, WebFetch, WebSearch, Playwright, Write, Edit and `uv run` succeed. Define what "unavailable in both modes" means: either run the probe once more in the foreground when Playwright fails in the background, or drop that phrase.
- Resolution: Probe now also Writes and Edits `evidence/data/raw/_smoke/ok.txt` (deleted afterwards) and runs `uv run python -c "print('ok')"`; background only if all seven pass; a background Playwright failure triggers one foreground re-probe.

#### F42 major: `not_checked` ids are carried over and never re-checked in the `idea` round

- Where: contracts.md:373 (an id with an applicable verdict is carried over), contracts.md:384, :391 and :393; fact-checker.md:27 and :53; plan.md:389-390 and :398.
- Problem: A `not_checked` verdict carries the claim's `claim_sha`, so it "applies" and the `idea` round skips the id. The ids most likely to be `not_checked` after Phase 4 are the lowest-priority `sample` ids, which ideas will cite. Those ids can never become evidence-eligible. Phase 5 must then drop or re-evidence those ideas instead of checking them, which defeats the purpose of the `idea` round. F44 (no exit after the extra round) can turn this into a stall.
- Fix: Carry over only `confirmed`, `corrected` and `unsupported` verdicts; a `not_checked` id is selected again in the next round. State this in C§9, in `fact-checker.md:27`, and in the `verify.py` recomputation of selection.
- Resolution: Only `confirmed`, `corrected` and `unsupported` verdicts are carried over; `not_checked` ids are selected again (C§9, fact-checker.md; `verify.py` follows C§9).

#### F43 minor: Research and fact-checker bodies no longer list their tools, so fallback launches lose the restriction

- Where: product-mapper.md:50, eng-blog-miner.md:61, deals-analyst.md:49, market-quant.md:81, capex-analyst.md:80, competitor-analyst.md:52, winners-analyst.md:57 and fact-checker.md:67 ("Use only the tools in your definition"); plan.md:92 (fallback launches with "the full body").
- Problem: In round 1 each body repeated its tool list, so that a `general-purpose` fallback launch still honoured it. That list is gone, and the panelists keep theirs. Fallback is the expected mode this session, and there "your definition" means nothing unless the frontmatter is part of the prompt. `market-quant` and `capex-analyst` would then have WebFetch and WebSearch, which the spec's table withholds, and `product-mapper` would have Bash.
- Fix: Restore the explicit tool list in each body, or define the fallback prompt as the whole file including frontmatter, and say so in plan.md:92 and `CLAUDE.md.draft`.
- Resolution: Fallback prompt is the launch header plus the whole agent file, frontmatter included (plan.md, CLAUDE.md.draft), and every body again lists its tools in one line.

#### F44 minor: Phase 5 has no exit if the shortlist is still under 8 after the extra `idea` round

- Where: plan.md:390 and :398.
- Fix: After the one extra round, if fewer than 8 shortlisted ideas have evidence-eligible support, stop and ask the user (proceed with fewer, or re-brief an agent), as the other stop rules do.
- Resolution: After the extra `idea` round, fewer than 8 supported ideas stops the run and asks the user (Phase 5 step, stop rules, Assumptions).

#### F45 minor: The validator doesn't require `Inference:` on inference kinds (F04 partly unfixed)

- Where: contracts.md:62 and :172-176; the resolution of F04 says the "validator enforces".
- Problem: I ran it. A `gap_signal` line with notes `bet on AI` (no `Inference:`) passes. The fact-checker then treats it as a sourced fact, and the struggle-map rule "may not rest only on `Inference:` lines" can't detect it. Two inferences citing each other (`DL-001` from `DL-002`, `DL-002` from `DL-001`) also pass, as does an inference whose base is an `UNVERIFIED:` line.
- Fix: In `validate_findings`, require `notes` to start with `Inference: from` for every `gap_signal`, `white_space` and `pattern` line. Require each base to be a non-`UNVERIFIED`, non-`Inference` line. Add `test_verify.py` fixtures for all three cases.
- Resolution: `validate_findings` requires `Inference: from` on `gap_signal`, `white_space` and `pattern` lines and rejects bases that are missing, `UNVERIFIED:` or themselves Inference; three new bad fixtures (all checked against the snippet).

#### F46 minor: `is_numeric` counts prose dates as figures and misses currency-prefixed amounts

- Where: contracts.md:340-350; plan.md:158; fact-checker.md:66; plan.md:342.
- Problem: I ran it.
  - "announced ... on 26 February 2026" and "On Dec 2, 2025, ..." are numeric. On a realistic 30-line `product-mapper` snapshot, where every claim names "when" as its brief requires, 20 of 30 lines were numeric, so the 30% sample is nearly meaningless and the ~60-fetch budget is overrun.
  - "USD4 billion" and "Rs500 crore" are not numeric, because the letter-led strip removes them, yet deal amounts are exactly the figures the spec wants checked.
  - The budget for continue runs is unstated (a fresh ~60 each, or what is left).
- Fix: Add prose-date patterns to `STRIP`: day plus month name, month name plus day, with an optional ordinal and year. Exempt currency prefixes (`USD`, `US$`, `INR`, `Rs`, `Rs.`) from the letter-led rule. Add these strings as fixtures, and state the continue-run budget in fact-checker.md:66.
- Resolution: `STRIP` now removes day-month and month-day prose dates and exempts `USD`, `INR` and `Rs` prefixes; the reviewer's strings are fixtures (all pass); continue runs get 15 more fetches.

#### F47 minor: Nothing says how the "next free id" is computed

- Where: plan.md:99 and :265; contracts.md:63.
- Problem: A removed id must never be reused, but `apply_verdicts.py` deletes `unsupported` lines from the live file. A next free id computed from the live file alone can therefore reuse a removed id, and verdicts or snapshots for that id would attach to the new claim.
- Fix: Define the next free id as 1 plus the highest number for that prefix across the live file, every `input/r<N>/` snapshot and `verdicts.jsonl`. Have `verify.py status` print it per agent.
- Resolution: Next free id = 1 + the highest number for the prefix across the live file, all `input/r<N>/` snapshots and `verdicts.jsonl` (C§2); `verify.py status` prints it.

#### F48 minor: Panelist markers point at staging files that the orchestrator later moves

- Where: contracts.md:487; plan.md:413-414; contracts.md:565 and :578.
- Problem: A panelist marker is written while the file is in `evidence/workspace/panel/staging/`, and the file is then moved to `evidence/workspace/panel/`. The marker's `outputs` then name a missing file, which breaks the rule that a marker never claims work not on disk. Nothing says which path `verify.py agent <panelist>` checks before and after the move.
- Fix: Write the final path in `outputs`, or re-mark after the move. Specify that `verify.py agent <panelist>` checks staging until `phase-6.done` exists and the final path afterwards.
- Resolution: Panelists are re-marked with the final path after the move; `verify.py agent <panelist>` checks staging if present, else the final file.

#### F49 minor: `## Review 2` is required even when Review 1 changed nothing

- Where: plan.md:305 and :324.
- Fix: Let `code_review.md` record `## Review 2: not needed (no files changed)` when Review 1 has no `fixed` items, and have `verify.py` accept that line.
- Resolution: `## Review 2: not needed (no files changed)` is allowed when Review 1 has no `fixed` items (C§14, Phase 3 step and check).

#### F50 minor: The dossier's number-to-id rule doesn't define "number"

- Where: contracts.md:548; plan.md:458.
- Problem: "Every number is followed by its finding id" would also catch "12 months", "6 tickers", "2026-12-10" and "Q3". One `verify.py` will fail honest prose; another will skip real figures.
- Fix: Define a number for this rule as a token that `is_numeric` keeps after its strip (with the F46 date fix), and add a dossier fixture.
- Resolution: A number for the dossier rule is a digit left after the C§9 `STRIP`; counts and durations are written in words; a dossier fixture is added.

#### F51 minor: The `would_use` spread will flag most shortlisted ideas

- Where: contracts.md:541; plan.md:14.
- Problem: The profiles cover different scenarios by design. An idea aimed at the wedding-season profile will score near 5 for that profile and 1–2 for the fog-commuter profile, which is a spread of 3 or more. The spread measures how broad the audience is, not panel disagreement, so `disagreements.md` would list most of the shortlist instead of the "worth a team discussion" subset the spec asks for. The rule works as code but defeats its purpose.
- Fix (within the orchestrator's decision): flag on `would_use` only when the idea's own target profile is not the top score, or report the `would_use` spread in its own column (`audience_spread`) and keep `disagreement_flag` for the `overall` spread. Note the choice in "Assumptions for the user".
- Resolution: Scoreboard has `overall_spread` and `audience_spread`; `disagreement_flag` uses `overall_spread >= 3` only; Assumptions item updated.

#### F52 minor: A quality gap in Phase 4 triggers waivers that throw away verified output

- Where: contracts.md:11 ("any phase marker's `gapped_agents`") and :573; plan.md:352 and :110.
- Problem: An agent gapped for quality in Phase 4 still keeps its confirmed and corrected lines. If it is listed in `phase-4.done`'s `gapped_agents`, the C§1 waivers apply anyway: its dossier section becomes `Gap:`, its sheets are dropped, its CLI module is skipped and its lens minimum is waived, so verified findings go unused. The plan doesn't say whether it is listed.
- Fix: Record quality gaps in a separate `quality_gapped_agents` field that triggers no waivers, or state that waivers apply only to Phase 2 gaps.
- Resolution: Waivers come only from `phase-2.done`'s `gapped_agents`; Phase 4 quality gaps are recorded in `quality_gapped_agents`, which waives nothing (C§1, C§15, plan Gaps, Phase 4, Assumptions).

### PLAN_REVIEW round 1 (2026-12-11), resolved by planner revision 1

Reviewed: `plan.md`, `contracts.md`, `CLAUDE.md.draft`, all 13 `agents/*.md`, against `source-prompt.md`, `intake.md`, `evidence/workspace/skill_inventory.md`. Checks I ran: all 13 frontmatters parse as YAML with `name` equal to the file stem (OK); the C§2 validator and the C§9 regex were run against test inputs (results quoted below); the scoreboard header has 32 columns, 15 of them criteria (OK). All skill names used appear in the inventory (OK).

Counts: 1 blocker, 14 major, 23 minor.

#### F01 blocker: Phase 2 allows agent gaps, but Phases 3, 5, 7 and 8 can't pass when one exists

- Where: plan.md:259, plan.md:273 (gaps allowed, 5 of 7 is enough); plan.md:299 and :302 (Phase 3 requires `pipeline.cli run --all` to exit 0); plan.md:356 and contracts.md:398 (at least 2 ideas per lens); plan.md:409 and contracts.md:462-465 (seven dossier sections with URLs, both charts, every workbook sheet with a data row); plan.md:435 (Phase 8 needs refreshed stock and capex outputs); plan.md:382 (Phase 6 needs `judge-panelist`, and no action is given when it is missing).
- Problem: If `market-quant` or `capex-analyst` is gapped, its module is missing or broken, so the CLI exits 2 or 1 and `phase-3.done` can never be written. If any web agent is gapped, its dossier section, its workbook sheet and (for capex or competitor) its lens minimum can't be met. Phases 7 to 9 then can't be marked, and the plan gives no instruction. The run deadlocks on a path the plan explicitly allows.
- Fix: Record gaps as data in `phase-2.done` (a `"gapped_agents": [...]` field, not just free-text notes). Every later `verify.py` check reads that field and relaxes the matching requirement:
  - the CLI runs only non-gapped modules (for example a `--skip` flag, or exit 0 when the only failures are gapped modules);
  - a gapped agent's dossier section says `Gap: <reason>` and is exempt from the URL rule;
  - its workbook sheets are omitted and its chart isn't required;
  - the per-lens minimum is waived for a lens whose evidence agent is gapped.
  Also define what happens when Phase 6 loses `judge-panelist` or a second panelist (stop and ask the user, as in Phase 2), and what happens when `fact-checker` itself fails twice in Phase 4.
- Resolution: Phase 2/4/6 markers carry `gapped_agents`; C§1, C§7, C§10 and C§13 waive the CLI module, dossier sources (`Gap:` line), sheets, charts and lens minimum of a gapped agent; plan "Gaps and stop rules" stops and asks the user if `winners-analyst`, `fact-checker` (two contract failures) or `judge-panelist` is gapped, fewer than 5 research agents finish, or 2+ panelists are gapped.

#### F02 major: The stock window ends on a session that hasn't closed, so "reproducible" is false

- Where: plan.md:224, plan.md:423, contracts.md:204, market-quant.md:22, fact-checker.md:35.
- Problem: 2026-12-11 is a Friday, and the US session closes at 02:30 IST on 12 Dec. A Phase 2 run today gets either no bar or a partial intraday bar for 12-11. The Phase 8 `--fresh` run gets the final close, so every 12-month return, drawdown and dependent finding shifts. Yahoo also re-adjusts `adj_close` after each dividend (MSFT, GOOGL, META and WMT pay dividends), so the fact-checker's later download can differ by more than its 0.5 pp tolerance. yfinance's `end` argument is exclusive, which is another off-by-one trap.
- Fix: End the window at the last fully closed session before Phase 2 (2026-12-10) in `common.py`, contracts §6 and the agent bodies. Note that yfinance `end` is exclusive. Tell the fact-checker that a mismatch explained only by dividend re-adjustment is `confirmed` with a note. Phase 8 should then expect zero differences.
- Resolution: Stock window is 2025-12-10 to 2026-12-10 (yfinance `end` 2026-12-11) in C§6, C§7, `market-quant` and `fact-checker`; dividend re-adjustment is `confirmed` with a note; Phase 8 expects no differences beyond dividends and news attributions.

#### F03 major: The spec requirement to check "the claims the ideas rely on" is dropped

- Where: source-prompt.md:61 (`fact-checker` "verifies every number and the claims that the ideas rely on"); plan.md:310-320 (Phase 4 runs before any idea exists); plan.md:319 (struggle-map entries are re-evidenced after verification); plan.md:344 and plan.md:475 (`[orchestrator-search]` lines are checked only by the panel).
- Problem: Phase 5 ideas cite finding ids that were outside the 30% sample. The orchestrator also re-evidences dropped struggle-map entries with ids nobody checked. None of this passes through the independent checker.
- Fix: Add a Phase 5 step after the shortlist:
  - collect every evidence id behind the shortlisted ideas (expanding `S` ids to their findings) plus every `[orchestrator-search]` profile line;
  - run `fact-checker` in a new round (`reasons: ["idea"]`) on those that have no verdict yet, then apply the verdicts;
  - drop or re-evidence any idea that loses its support;
  - make `verify.py phase 5` require a confirmed or corrected verdict behind every shortlisted idea.
  In Phase 4, allow re-evidencing only with ids that already have a verdict.
- Resolution: Phase 5 runs an `idea` fact-check round on all evidence behind the shortlist (S ids expanded) and the profiles; `verify.py phase 5` requires all of it evidence-eligible; Phase 4 re-evidences only with verdicted ids.

#### F04 major: `Inference:` lines are sampled and judged as if they were sourced facts

- Where: contracts.md:43; deals-analyst.md:68 (every `gap_signal` is an inference); competitor-analyst.md:75 (`white_space`); winners `pattern` lines; contracts.md:305-313 (`select()` takes every non-UNVERIFIED line); fact-checker.md:64 ("When unsure, the verdict is `unsupported`"); plan.md:291 (the struggle map is built from `gap_signal` and competitor lines).
- Problem: No page states an inference, so the fact-checker will mark many of them `unsupported`. That pushes per-agent fail rates past 0.20, triggers reruns (which then hit F06) and strips struggle-map evidence.
- Fix: Define the check for inferences: the verdict covers the base facts the inference cites, and it is `confirmed` if those hold and the inference is a fair reading of them. Require every `Inference:` line, in every agent, to name its base ids in `notes`, and have `select()` add those base ids to the selection. The alternative is to exclude `Inference:` lines from the sample and forbid them as the only evidence for a struggle-map entry.
- Resolution: Every Inference line must start `Inference: from <ids>` (validator enforces); `select()` adds the bases as `inference_base`; the inference verdict rule is in C§9 and `fact-checker`; struggle-map entries may not rest only on inferences.

#### F05 major: The fact-checker can't open pages that needed Playwright, and the rule for unreachable pages is ambiguous

- Where: fact-checker.md:4 (no Playwright tools), fact-checker.md:52 and :64; contracts.md:361 (`## Not checked` covers "budget, source down"); plan.md:330 (every selected id must have a verdict); eng-blog-miner.md:40 (Builders' Library "often needs Playwright").
- Problem: Two kinds of claim will be marked `unsupported` and deleted even when they are true:
  - claims sourced from JS-only pages, which the fact-checker can't render;
  - claims on sec.gov pages it opens with WebFetch, because SEC returns 403 to clients without a declared User-Agent.
  The agent also can't tell whether an unreachable page is `unsupported` or "Not checked", while `verify.py` requires a verdict for every id.
- Fix: Give `fact-checker` the same Playwright tools as `product-mapper`, as a declared deviation like the WebSearch addition. Require every sec.gov access to go through the cached helper. Then fix one rule and have `verify.py` enforce it: a page that no tool can reach gets `unsupported` with `note: unreachable`, is listed separately in `report.md`, and is excluded from the fail-rate denominator.
- Resolution: `fact-checker` gets the Playwright tools (declared in Assumptions); sec.gov only through the helper; unreachable pages are `unsupported` with `note: unreachable`, listed in their own report section and excluded from the fail rate.

#### F06 major: Finding ids change on reruns, so verdicts and references land on the wrong claims

- Where: every research agent's retry section ("Rewrite `findings.jsonl` ... from scratch"), for example product-mapper.md:85; eng-blog-miner.md:52 ("renumber ids"); plan.md:277 and plan.md:320; contracts.md:332 (the highest round wins, keyed only by `claim_id`); plan.md:319 (`apply_verdicts.py` keys on id).
- Problem: The Phase 4 fail-rate rerun happens after the struggle map exists, and the agent renumbers its findings. Round-1 verdicts for ids not re-selected in round 2 are then applied to different claims: `corrected` overwrites an unrelated claim with `corrected_claim`, and `unsupported` deletes an unrelated line. Struggle-map `Evidence:` ids also point at new claims while still passing the "id is live" check.
- Fix: Make ids stable. On any rerun or refresh, keep the id of every retained claim, never reuse a removed id, and number new claims after the previous maximum. Store a hash of `original_claim` in each verdict, and have `apply_verdicts.py` act only when the live claim matches that hash (or already equals `corrected_claim`). Have `verify.py phase 4` check that every struggle-map id still points to the claim text it had at snapshot time.
- Resolution: Stable-id rule in C§2 and every agent ("Next free id" in the launch header); verdicts carry `claim_sha`; `apply_verdicts.py` acts only on matching text; struggle-map ids must have a text-matched applicable verdict after Phase 4.

#### F07 major: Contract minimums count `UNVERIFIED` lines, so an all-UNVERIFIED file passes

- Where: contracts.md:99-149 (validator), contracts.md:190-200 (minimums), contracts.md:96 (`DATE`).
- Problem: I ran the C§2 snippet on 25 `product-mapper` lines, all `UNVERIFIED:` with empty URL and date. It returned no errors, so "25 findings, both internal and external" is met with zero sourced claims and the agent would get a marker. A `source_date` of `2026-13-45` also passes. Nothing checks that an `evidence_url` was ever fetched.
- Fix:
  - Count only non-UNVERIFIED lines toward each minimum, and cap UNVERIFIED lines at about 20% of the file.
  - Parse dates with `datetime.date.fromisoformat`, or bound-check year and month for `YYYY-MM`.
  - For web agents, require at least about 80% of distinct `evidence_url` values to appear as a `url:` line in the agent's own cache (`evidence/data/raw/<agent>/` or `parts/raw/`).
  - For `fact-checker`, require every `method: page` verdict's `checked_url` to appear in `evidence/data/raw/fact-checker/`.
- Resolution: Validator caps UNVERIFIED at 20% and parses real dates; minimums count sourced lines only; web agents need 80% `evidence_url` cache coverage; `fact-checker` page URLs must be in its cache.

#### F08 major: The gate script is written by the orchestrator and never independently checked

- Where: plan.md:122, plan.md:140-147, plan.md:225, plan.md:237, plan.md:288; contracts.md:3.
- Problem: Every marker depends on `scripts/verify.py`, but `forge:reviewer` only reviews `pipeline/`. `apply_verdicts.py`, `build_scoreboard.py` and `build_workbook.py` are never reviewed either, and the phase-6 check recomputes spreads with logic from the same author as `build_scoreboard.py`. The gate itself breaks the rule that the checker is never the producer. The only negative test (`! verify.py agent product-mapper`) also passes if `verify.py` crashes with an import or syntax error.
- Fix: In Phase 1, add `scripts/test_verify.py` with good and bad fixtures (findings, summary, panel file, scoreboard). Each bad fixture must fail with its specific message and each good one must pass; the Phase 1 negative check should assert the expected message, not just a non-zero exit. Add `scripts/*.py` to the Phase 3 reviewer brief. Have later scripts reviewed by a fresh reviewer before their outputs are marked.
- Resolution: Phase 1 adds `scripts/test_verify.py` with good and bad fixtures and expected messages, and the negative check greps the expected message; `forge:reviewer` reviews `verify.py` and `test_verify.py` in Phase 3 and each later script before its phase is marked (C§14).

#### F09 major: The Phase 0 marker is written before its outputs are checked

- Where: plan.md:163-182 (the snippet writes the marker without checks), plan.md:184-205 (the checks run afterwards and require the marker), plan.md:174 (the `agents` directory is listed in `outputs`).
- Problem: The spec says to write a marker "only after checking that the phase's ... outputs exist and are not empty". This snippet asserts nothing. A directory in `outputs` also breaks any generic non-empty check, because `st_size` of a directory is 0 on Windows.
- Fix: Move the file, frontmatter and `.env` assertions into the marker snippet, before `tmp.write_text`. List the 13 agent files individually in `outputs`. Keep the Verify block as a re-check.
- Resolution: Phase 0 snippet checks the files, frontmatter and `.env` before writing the marker (`MARK=1`), lists the 13 agent files individually, and re-checks without `MARK`.

#### F10 major: The thin-retry policy is set up to miss its own minimums

- Where: plan.md:258 (retry with "about half the sources or categories", at most 15 fetches); every agent's retry section ("rewrite from scratch"); contracts.md:194-200 (minimums unchanged, for example all six competitor domains and 4 of 6 eng-blog groups).
- Problem: A `competitor-analyst` run with 20 findings over 5 domains is thin. The retry halves its categories and rewrites from scratch, so it can't reach 24 findings over 6 domains. The agent ends as a gap when the first run nearly passed.
- Fix: On retry, keep every passing line (stable ids, F06) and target only the deficit named in the retry feedback (missing domains or source groups, missing count), within the 15 extra fetches. "Tighter scope" should mean narrowing to the deficit. Change the agents' retry text to "repair and extend; rewrite only on a full restart with no valid prior output".
- Resolution: Retries are repair-and-extend (keep passing lines and ids, fix only the named deficit, 15 new fetches at most); rewrite only on a full restart with no valid prior output (plan Phase 2 and every agent).

#### F11 major: The judge's "no calibration evidence" rule contradicts the citation rule `verify.py` enforces

- Where: contracts.md:430, judge-panelist.md:43-44, plan.md:382.
- Problem: A row scored 3 with `no calibration evidence` has nothing to cite, yet every judge row must cite existing `P`, `R` or `W` ids. Honest output fails the check, `judge-panelist` is relaunched and then gapped, and Phase 6 can't pass without it (F01).
- Fix: Allow `evidence_ref` = `none` only together with score 3 and reason `no calibration evidence`, and have `verify.py` accept exactly that combination. If more than half of the judge's rows are uncalibrated, say so in `REVIEW_ME.md`.
- Resolution: Judge `evidence_ref` `none` is allowed only with score 3 and `no calibration evidence` (C§11, judge agent, test fixture); `REVIEW_ME.md` flags weak calibration.

#### F12 major: Phase 4 round 2 can't be resumed and has no exit

- Where: plan.md:318 (continue-mode relaunch with no cap), plan.md:320 (deletes the research agent's marker but leaves `agent-fact-checker.done` from round 1), plan.md:334 (resume relaunches the fact-checker only if its marker is missing).
- Problem: If the session stops during round 2, the round-1 fact-checker marker is still there, so resume doesn't relaunch it. `verify.py phase 4` then fails ("every selected id has a verdict, latest round") with no next step. A research agent whose marker was deleted is covered by neither the Phase 2 nor the Phase 4 resume rules. Continue-mode relaunches have no limit.
- Fix:
  - Delete `agent-fact-checker.done` before any round-2 launch, re-mark it afterwards, and log the start of round 2.
  - Add a Phase 4 resume rule: read the latest round from `selection.json` and `progress.md`, relaunch the research agent if its marker is missing, then the fact-checker for the open round.
  - Cap continue relaunches at 2. Ids still unchecked go under `## Not checked` and may not be used as evidence downstream.
- Resolution: Fact-checker marker is deleted before every round and re-marked after, with the round logged; continue relaunches are capped at 2 (the final one records `not_checked`); the Phase 4 resume rule reads the open round and relaunches the rerun agent, then the fact-checker.

#### F13 major: "Every numeric figure" isn't enforced, and the regex misses common figures

- Where: contracts.md:294-301 and contracts.md:316; source-prompt.md:166.
- Problem: In my test, "processed 9 trillion requests", "AWS has 38 regions", "launched in 15 countries" and "cut p99 latency by 40 ms" all fail to match: the regex has no `trillion`, no unit words and no bare counts. The fact-checker "may" check more, but `verify.py` only checks the regex floor, so the spec's "every numeric figure" isn't enforced.
- Fix: Count as numeric any claim with a digit left after removing ISO dates, four-digit years, quarter labels (`Q1` to `Q4`) and product version numbers. Add `trillion|tn`. Make `select()` the only definition and drop the "may also check" clause.
- Resolution: Numeric means a digit left after stripping dates, years, `2026Q3`, dotted versions and letter-led tokens (C§9 `is_numeric`, tested on the reviewer's examples); the "may also check" clause is removed.

#### F14 major: Background launch may silently deny tool calls and Playwright in Phase 2

- Where: plan.md:255 (launch in background), plan.md:96; skill_inventory.md:38-40; product-mapper.md:47-49, eng-blog-miner.md:58, winners-analyst.md:51.
- Problem: Claude Code's subagent docs say background subagents auto-deny tool calls that weren't pre-approved at launch, and that MCP tools aren't available to them. That can hit Bash (`uv run`), Write to new paths, WebFetch and the Playwright MCP tools for all seven agents at once, using up each agent's single retry. The plan has no pre-approval step and no smoke test.
- Fix: In Phase 1, add the needed allow rules to `.claude/settings.json`: `Bash(uv run:*)`, WebFetch, WebSearch, the Playwright MCP tools, and Write under `evidence/workspace/` and `evidence/data/raw/`. Then launch one throwaway background general-purpose agent that reports which of Skill, WebFetch, WebSearch, Playwright and Bash it can call, and log the result. If Playwright isn't available in the background, either launch the three Playwright agents in the foreground (still together in one message) or drop Playwright from their briefs up front and record it as a known gap.
- Resolution: Per orchestrator decision: Phase 1 smoke-tests a background `general-purpose` agent on Skill, WebFetch, WebSearch, Playwright and Bash; agents launch in the foreground, still in one message, if tools are denied; no settings edits; the user is told they may pre-approve tools.

#### F15 major: The `winter_user_need` lens has no agent producing its evidence

- Where: plan.md:344-345, plan.md:356, plan.md:475; contracts.md:398; source-prompt.md:47 ("Leave the source-level research to the subagents"), source-prompt.md:184.
- Problem: No research agent covers Indian winter or festive user needs, yet `verify.py` requires at least 2 `winter_user_need` ideas whose evidence ids resolve to findings or `S` entries. The orchestrator will either stretch unrelated findings to fit or run its own source-level searches, which goes against the spec's division of labour. Those `[orchestrator-search]` lines are never fact-checked (F03).
- Fix: Give this ground explicitly to one existing agent, so there is still no 8th agent. For example, extend `competitor-analyst`'s `user_pain` scope to "winter and festive pain for Indian users of Amazon and its competitors (Christmas to New Year, wedding season, fog and cold in the north)", with a minimum count and `India:` in `notes`. Alternatively, let this lens cite profile ids `P1` to `P4`, with the profiles' URL evidence going through the F03 fact-check round.
- Resolution: Per orchestrator decision: `competitor-analyst` covers winter and festive pain of Indian users (6+ `India: seasonal (...)` lines over 2+ scenarios); Phase 5 has no orchestrator searches; profiles cite ids only and go through the `idea` round.

#### F16 minor: The contract cites a script that nothing creates

- Where: contracts.md:69 (`uv run python validate_findings.py ...`); the repo layout at plan.md:47-50 has no such file.
- Fix: Either create `scripts/validate_findings.py` in Phase 1 and add it to the layout, or change the usage line to `uv run python scripts/verify.py agent <name>`.
- Resolution: Usage line now points to `uv run python scripts/verify.py agent <name>`.

#### F17 minor: Windows console encoding crashes scripts that print `₹`

- Where: plan.md:225 (`verify.py`), fact-checker.md:28 and :35 (its scripts), contracts.md:295 (`₹` is expected in claims).
- Problem: I reproduced this on this machine. With stdout piped, as in the Bash tool, Python writes cp1252, and printing `₹500 crore` raised `UnicodeEncodeError`. A crash while printing will look like a failed check.
- Fix: Call `sys.stdout.reconfigure(encoding="utf-8")` at the top of every script and in `pipeline/cli.py`, and add this to the reviewer's checklist.
- Resolution: C§1 and `CLAUDE.md.draft` require `sys.stdout.reconfigure(encoding="utf-8")` in every entry point; repeated in agent briefs and the Phase 3 reviewer checklist.

#### F18 minor: The earnings reaction-day rule is wrong for pre-market reporters, and peer scope isn't stated

- Where: market-quant.md:43, contracts.md:211.
- Problem: WMT reports before the US open, so its reaction day is the announcement day. "Earnings are usually released after the close" invites a one-day shift. `earnings_moves.csv` has a `ticker` column, but nothing says whether the peers' earnings are required.
- Fix: Take release timing from the 8-K `acceptanceDateTime` in the submissions API: before 09:30 ET means the same session, after 16:00 ET means the next session. In both files, say that AMZN earnings are required and peers' are optional.
- Resolution: Reaction day comes from the 8-K `acceptanceDateTime` (before 09:30 ET or intraday: same session; after 16:00 ET: next); new `release_time_et` column; AMZN required, peers optional.

#### F19 minor: yfinance and Google News RSS don't fit the cache contract or the rerun

- Where: contracts.md:184 ("unmodified response body ... through `pipeline/common.py`"), market-quant.md:38 and :44.
- Problem: yfinance doesn't expose response bodies and doesn't go through `common.py`. Google News RSS results change over time, so Phase 8's `--fresh` run can change event attributions. Its links are `news.google.com` redirects, not publisher URLs.
- Fix: Allow the yfinance download to be cached as a CSV under `evidence/data/raw/market-quant/`. Fetch RSS once and reuse it even under `--fresh`, or exclude it from the Phase 8 comparison. Resolve redirects to the publisher URL, or keep confidence `low` and note the redirect.
- Resolution: yfinance download cached as CSV; RSS cached; Google News redirects resolved or kept at low confidence with a note; Phase 8 treats news-attribution differences as expected.

#### F20 minor: The SEC rate limit is per process, not per IP, and throttling isn't handled

- Where: plan.md:98, contracts.md:259, deals-analyst.md:42-43.
- Problem: Three agents call SEC in parallel at up to 5 requests per second each, which is up to 15 per second from one IP against SEC's 10. `curl` in `deals-analyst` also bypasses the limiter. SEC signals throttling with HTTP 403, which the helper doesn't back off on (it retries only 429 and 5xx).
- Fix: Limit each process to 3 per second, or share a file lock across processes. Allow sec.gov access only through the helper, with no `curl`. Treat SEC 403 as throttling: pause SEC calls for 10 minutes and log it, rather than retrying quickly.
- Resolution: SEC limit is 3 requests per second per process, sec.gov only through the helper (no `curl`, no WebFetch), HTTP 403 means a 10-minute pause; in C§7, `CLAUDE.md.draft` and every SEC-using agent.

#### F21 minor: The capex segment contract can't reconcile to the total

- Where: contracts.md:216, capex-analyst.md:46 and :52.
- Problem: Amazon's segment note also reports a Corporate line for net property and equipment additions, and the `segment` enum has no slot for it, so the segments won't sum to `total`. Segment additions in 10-Qs are year-to-date, but the quarterisation rule only mentions cash-flow figures.
- Fix: Add `corporate` (or `other`) to the enum and take segment members from the filing. State that every year-to-date fact, segment additions included, is quarterised by differencing.
- Resolution: Segment enum adds `corporate` and `other`; every year-to-date fact, segment additions included, is differenced (C§6, `capex-analyst`).

#### F22 minor: Two research agents drop `deep-research`, and "not used" isn't a valid value

- Where: market-quant.md:31, capex-analyst.md:31; source-prompt.md:28 ("Each research agent"); contracts.md:166.
- Problem: The spec maps `deep-research` to every research agent. The plan drops it for the two code agents, and their summaries would record "not used", which C§3 doesn't allow (only `invoked` or `fallback`).
- Fix: Either have both agents invoke it for its method (event attribution for `market-quant`; checking concept choices against filing text for `capex-analyst`), or record `fallback: not applicable (no web tools)` and name this deviation when presenting the plan at Phase 0.
- Resolution: Per orchestrator decision: both code agents invoke `deep-research` for its method (event attribution; concept choice against filing text).

#### F23 minor: Three of `competitor-analyst`'s skills have no fallback

- Where: competitor-analyst.md:33-35; plan.md:97.
- Problem: plan.md:97 says a missing skill triggers the fallback written in the agent's definition, but `market-landscape-scan`, `competitive-research-snapshot` and `voice-of-customer-miner` have none. Six skill loads in one agent also cost context.
- Fix: Mark these three as "invoke if available; otherwise record `fallback: skipped`", or give each a one-line fallback.
- Resolution: `market-landscape-scan`, `competitive-research-snapshot` and `voice-of-customer-miner` are invoke-if-available with `fallback: skipped`, loaded only at the step that needs them.

#### F24 minor: Subagents will also read CLAUDE.md's resume procedure

- Where: CLAUDE.md.draft:10-19 (also the "Launching agents" and "Stop point" sections).
- Problem: Subagents normally load the project `CLAUDE.md`. "Before anything else" is written as an order with no stated audience, so a research agent or the fact-checker, which has Bash, may run `verify.py status` or report on phases.
- Fix: Head these sections "Orchestrator (main session) only. Subagents skip this section and follow their agent definition."
- Resolution: `CLAUDE.md.draft` resume and orchestration sections are headed "Orchestrator (main session) only. Subagents skip this section and follow their agent definition."

#### F25 minor: `product-mapper` and `eng-blog-miner` both fetch AWS What's New

- Where: product-mapper.md:41, eng-blog-miner.md:42-43, plan.md:61.
- Problem: The boundary by claim kind is stated, but both agents spend their 25-fetch budgets on the same feed in parallel. "The problem a launch post says it solves" is launch copy, not engineering pain.
- Fix: The spec gives What's New to `eng-blog-miner`, so keep it there, for Amazon-stated problems only. `product-mapper` takes AWS launches from the AWS News Blog and the re:Invent recap instead. `eng-blog-miner` uses re:Invent only for sessions where Amazon teams describe their own systems.
- Resolution: What's New belongs to `eng-blog-miner` (Amazon-stated problems only); `product-mapper` uses the AWS News Blog and re:Invent recaps; `eng-blog-miner` uses re:Invent only for sessions on Amazon's own systems.

#### F26 minor: The "4 of 6 source groups" minimum has no machine rule

- Where: contracts.md:195, eng-blog-miner.md:36-43.
- Problem: `verify.py` has to map evidence URLs to groups, and re:Invent evidence can sit on youtube.com, reinvent.awsevents.com or AWS blog recaps. Two implementations will disagree.
- Fix: Put a URL-prefix table for the six groups in contracts §6, and have the agent write `group: <name>` in `notes` when the URL is ambiguous.
- Resolution: C§6 has a URL-prefix table for the six groups plus a `group: <name>` tag for ambiguous URLs, mirrored in `eng-blog-miner`.

#### F27 minor: Phase 7 checks pass on empty or ungrounded reports

- Where: plan.md:409, contracts.md:462-465.
- Problem: A Plotly HTML file with no traces is still several MB and passes "exists and non-empty". Nothing checks that ids cited in the dossier are live, or that its numbers match the data.
- Fix: Require 6 ticker traces in the stock chart and the segment (or consolidated) series in the capex chart. Require every `XX-NNN` id in the dossier and `opportunities.md` to be live and not UNVERIFIED. Check that numbers in the Stock and Capex sections appear in `metrics.csv` and `capex_quarterly.csv`.
- Resolution: Chart trace names are fixed (6 tickers; capex segment values) and checked; every cited id in the dossier and opportunities must be live and eligible; Stock and Capex numbers carry their finding id and must appear in its claim.

#### F28 minor: Phase 8 doesn't use a clean cache and leaves outputs stale

- Where: plan.md:423-425 and plan.md:435; source-prompt.md:222 and :224.
- Problem: `--fresh` ignores cache reads but leaves old files in `evidence/data/raw/`, so analysis code that globs the cache can pass on stale files. The workbook and dossier aren't rebuilt after the refresh. The spec's closing summary is written to `final_check.md` but never shown to the user.
- Fix: Move `evidence/data/raw/market-quant/` and `evidence/data/raw/capex-analyst/` aside (restoring them on failure), run `run --all`, rebuild the workbook, record any differences, and show the summary from `final_check.md` to the user.
- Resolution: Phase 8 moves the code caches aside (restore on failure, one retry), diffs the CSVs, rebuilds the workbook and charts, and shows the `final_check.md` summary to the user; `--fresh` removed.

#### F29 minor: The 30-minute reading budget isn't planned or checked

- Where: source-prompt.md:234, contracts.md:467, plan.md:461.
- Fix: Give each reading-order item an estimated reading time (word count at about 200 words per minute) and require the total to be 30 minutes or less. Name specific dossier sections rather than "as needed" if the total is tight.
- Resolution: Reading-order items carry `(~N min)`; `verify.py` recomputes words / 200 and requires 30 minutes or less; dossier sections are named.

#### F30 minor: A shortlist of 1 makes the 5 to 8 opportunities impossible

- Where: contracts.md:398 versus contracts.md:463.
- Fix: Require a shortlist of 8 to 12 ideas, or at least 5, and enforce it in `verify.py phase 5`.
- Resolution: Shortlist must hold 8 to 12 ideas (C§10, `verify.py phase 5`); if it falls below 8 after the `idea` round, the next ideas are promoted and checked.

#### F31 minor: Phase 3 allows `wontfix`, but the spec says fix whatever the reviewer flags

- Where: plan.md:289; source-prompt.md:160.
- Problem: The spec says to fix whatever the reviewer flags, so `wontfix` is a deviation. The fixes themselves are never reviewed.
- Fix: Allow `wontfix` only for a finding shown to be wrong, with evidence, and list each one in `final_check.md`. Re-review the changed files once.
- Resolution: Findings may be `rejected` only with evidence; a second review pass covers the changed files; rejected items are listed in `final_check.md`.

#### F32 minor: `apply_verdicts.py` leaves corrected claims pointing at the wrong source

- Where: plan.md:319, contracts.md:59.
- Problem: A correction often comes from a different primary URL, but only `claim` is replaced, so `evidence_url` and `source_date` still point to the page that didn't support it. Corrected MQ and CX numbers also leave the CSVs, charts and workbook on the old values.
- Fix: On `corrected`, also set `evidence_url` to `checked_url`, and add a `checked_source_date` field to verdicts so `source_date` can be updated. For MQ and CX, fix the code and regenerate the outputs rather than patching the claim text.
- Resolution: `corrected` also updates `evidence_url` and `source_date` (new `checked_source_date`); MQ and CX corrections fix the code, rerun and refresh instead of patching text.

#### F33 minor: Panel independence is enforced only by the prompt

- Where: plan.md:371; judge-panelist.md:24 (the same line appears in each panelist file).
- Problem: Panelists have Glob and Grep over the whole repo, so a panelist relaunched after the others finished can read their files. In general-purpose fallback mode they also have every tool.
- Fix: Before relaunching a single panelist, move the finished panel files outside `evidence/workspace/` and restore them afterwards. Alternatively, have panelists write to `evidence/workspace/panel/staging/`, and move files into place only once all five are done.
- Resolution: Panelists write to `evidence/workspace/panel/staging/`, moved into place when all are done; before a single relaunch the other staged files go to `data/panel_hold/`; panelists may not read `data/`.

#### F34 minor: The disagreement rule is an interpretation the user hasn't seen

- Where: contracts.md:455; source-prompt.md:202.
- Problem: The spec flags "a spread of 3 or more on any criterion", but each panelist scores different criteria. The plan adds an `overall` criterion and an `impact` group that compares unlike questions ("would Amazon care" against "would I use it"), which will flag ideas for reasons the spec didn't ask about.
- Fix: Present the rule as an explicit assumption at Phase 0 approval. Offer the reading that gives a true same-criterion spread: `user-panelist` scores `would_use` for each of P1 to P4, and an idea is flagged on a spread of 3 or more within `overall` or within `would_use`.
- Resolution: Per orchestrator decision: `user-panelist` scores `would_use_P1` to `would_use_P4`; flag on a spread of 3+ within `overall` or within `would_use`; plan.md opens with "Assumptions for the user" listing this and the other interpretations.

#### F35 minor: The progress-log description doesn't match the file on disk

- Where: plan.md:108 and :111; evidence/workspace/checkpoints/progress.md:1-3.
- Problem: There are already three legacy lines, in a 3-field format, not two, and `verify.py status` must parse them. The `helper <agent>/<slice>` scope can never be written, because only the orchestrator writes the log and it never sees helpers.
- Fix: Say that lines before the first 4-field line are legacy and skipped by the parser. Drop the helper scope; the parent agent reports helper outcomes under `## Gaps` instead.
- Resolution: Lines whose scope or status don't match the format are legacy and skipped; the helper scope is dropped (parents report helpers under `## Gaps`).

#### F36 minor: Profile evidence is only checked for being non-empty

- Where: plan.md:356, contracts.md:370.
- Fix: Require each `Evidence:` item to be a live, non-UNVERIFIED finding id, an `S` id, or `URL (YYYY-MM-DD)`, and have `verify.py` check the pattern.
- Resolution: Profile `Evidence:` must be finding ids or `S` ids, evidence-eligible after the `idea` round; `verify.py` checks the pattern.

#### F37 minor: Code agents can't get `common.py` changes during Phase 2

- Where: contracts.md:259, market-quant.md:38, capex-analyst.md:38.
- Problem: If the shared helper can't do what an agent needs (XML content, caching yfinance), the agent can only note it under `## Gaps` and fail, which uses up its retry.
- Fix: Let code agents put a private helper in their own module when needed, still sending `SEC_USER_AGENT` and keeping the rate limit. The orchestrator moves it into `common.py` in Phase 3.
- Resolution: Code agents may write a private helper in their own module (same SEC rules); the orchestrator moves it into `common.py` in Phase 3.

#### F38 minor: Nesting will almost always take the fallback path

- Where: eng-blog-miner.md:4 and :45-53, competitor-analyst.md:4 and :43-51, winners-analyst.md:4 and :38-46; skill_inventory.md:39.
- Problem: Claude Code subagents normally can't spawn subagents, so `Agent` in these tool lists is inert and the helper sections are text the agents read for nothing. If helpers ever do run as general-purpose agents, they get every tool, so "write only to `parts/`" is prompt-only.
- Fix: Open each helper section with "If you have no Agent tool (expected), do the slices in sequence", keep it short, and size budgets and the timeline for sequential work.
- Resolution: Helper sections open with "If you have no Agent tool (expected), do the slices yourself in sequence" and are shortened; plan notes that budgets and dates assume sequential work.

## Verdict

Verdict: REVISE (round 3: F53 only). F53 resolved by the orchestrator after the 3-round cap; not re-reviewed.

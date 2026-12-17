# Code review

Reviews by forge:reviewer (contracts.md section 14). The orchestrator adds a Status line under each item.

## Review 1: pipeline/**/*.py, scripts/verify.py, scripts/test_verify.py

### CR-1 [high] Uncorrected MQ and CX figures pass every gate once a corrected verdict exists

scripts/verify.py:1579 — For MQ and CX, a `corrected` verdict still applies to the original, wrong text through `claim_sha` (`verdict_applies`, line 331). `phase4` skips the verdict-key check for every MQ/CX `corrected` verdict (`if not (i[:2] in ("MQ", "CX") and v["verdict"] == "corrected")`), and `eligible()`/`citable()` (lines 354-368) count the claim as eligible evidence. I reproduced it: live claim "AMZN returned 9.9% …" with `corrected_claim` "… 7.8% …" gives applicable verdict `corrected` and `eligible() == True`. So Phase 4 can be marked before the code fix and refresh required by C§9. The wrong number can then reach the struggle map, the ideas and the dossier. `number_id_rule` only checks that the number appears in the claim, which is still wrong, so it passes too. Suggested fix: for MQ/CX `corrected` verdicts, tell apart "applies by sha only" (correction pending) from "claim contains every corrected number". In `phase4`, report pending ones as errors ("correction pending: fix code, rerun CLI, refresh agent"). Require the `verdict` key once the numbers match. Make `eligible()` and `citable()` return False while a correction is pending. Add a fixture for both states to test_verify.py.

Status: fixed

### CR-2 [medium] phase --mark without --gapped writes an empty gap list even when gap lines exist

scripts/verify.py:1876 — `phase2(None)` compares the gap lines only with an existing `phase-2.done` (lines 1515-1519). With no marker yet it passes, and `phase_cmd` writes `"gapped_agents": gapped or []`, which is `[]`. I reproduced this on a copy of `evidence/workspace/checkpoints/` without `phase-2.done`: `phase2(None)` returned no errors even though capex-analyst has a `gap` line. Phase 4 (`quality_gapped_agents`, line 1878 and check at 1589) and Phase 6 (line 1687) have no comparison at all when `--gapped` is omitted. `phase-2.done`'s list drives every C§1 waiver. A re-mark after deleting the marker would silently drop the capex waivers. Relatedly, `agent --mark` without `--mode` (line 1855) records `general-purpose-fallback` instead of the real mode. Suggested fix: for N in 2, 4 and 6, if `--gapped` is omitted, either default to `gap_agents(quality=...)` or refuse when gap lines exist. Always check that the list written matches the gap lines. Make `--mode` required with `--mark`.

Status: fixed

### CR-3 [medium] number_id_rule checks the wrong occurrence of a number

scripts/verify.py:1317 — Each number is found in `stripped`, but its position is then looked up with `clean.find(num)`. That returns the first occurrence anywhere on the line, including inside years, dates, ids and product names that STRIP removed. I reproduced both failure modes. "After the Q4 2025 release AMZN fell 2% (MQ-002) next day." fails with "number 2 not followed by its finding id", because `find("2")` lands in "2025". "AMZN returned 7.8% (MQ-001), while consensus had 7.8 too." passes, although the second 7.8 has no id. The Phase 7 C§13 Stock/Capex rule will therefore give both false failures and false passes. Suggested fix: replace URLs, form names, ids and STRIP matches with blanks of the same length (`STRIP.sub(lambda m: " " * len(m.group()), …)`) so positions in `stripped` match `clean` one to one. Then read the tail at each match's `m.end()`. Add both lines above as cases in test_verify.py.

Status: fixed

### CR-4 [medium] REVIEW_ME 30-minute reading check can be bypassed

scripts/verify.py:1439 — Minutes are counted only for backtick-quoted references that resolve to a file under the repo root. A plain reference, or one that doesn't resolve (`opportunities.md` alone), adds 0. The `(~N min)` the author wrote is never compared with the recomputed value. I reproduced it: five numbered items without backticks, each ending `(~N min)`, return no errors at all. C§13 requires verify.py to recompute N per item and cap the total at 30. Suggested fix: require each item to name a file that resolves (and, for `file#Section`, a section that exists), and fail otherwise. Compute words/200 per item, compare it with the stated N (allowing rounding), and sum the recomputed values for the 30-minute limit.

Status: fixed

### CR-5 [medium] One module's import error stops the CLI from running the other module

pipeline/cli.py:34 — `_load()` runs outside the `try` in `run_module`. An import-time failure in one module propagates out of `main`. Examples: a SyntaxError, an ImportError, or a ModuleNotFoundError for a dependency rather than the module itself. With `--all`, the other module then never runs. The process exits 1 with Python's own traceback and no `[cli] <key>: FAILED` line. C§7 says exit 1 when at least one module fails, and the other modules must still run. Suggested fix: move both `_load` calls inside the `try`. Keep returning 2 only when the module itself is missing or lacks `fetch`/`run`, and return 1 for any other import exception.

Status: fixed

### CR-6 [medium] verify.py does not check the C§6 stock content rules

scripts/verify.py:556 — `check_stock_files` checks only: columns, the six tickers, `event_type` values, that AMZN earnings rows exist, and trace names. It does not check:

- the earnings reaction-day rule: `reaction_date` equals `announcement_date` when `release_time_et` is before 16:00, otherwise the next session in prices.csv;
- "every AMZN large move listed": every AMZN day in prices.csv whose absolute return is at least the `threshold` in large_moves.csv must appear;
- the fixed window: metrics `start_date` 2025-12-10 and `end_date` 2026-12-10, and the date range of prices.csv;
- `confidence` values;
- that the chart opens offline (no CDN `<script src>`).

The contract says verify.py implements these checks. Suggested fix: add these checks, using the dates in prices.csv as the trading calendar, with one bad fixture for the reaction-day rule.

Status: fixed

### CR-7 [medium] Phase 3 accepts "Review 2: not needed" after fixes, and rejected findings are never checked in final_check

scripts/verify.py:1537 — `"## Review 2" in t` passes for either a real second review or the `## Review 2: not needed (no files changed)` line. So C§14's condition (the "not needed" line is allowed only when Review 1 has no `fixed` items) is not enforced. In addition, `"## Review 1" in t` also matches `## Review 10`. `phase8` (line 1727) never checks C§14's rule that every `Status: rejected` item is listed under `## Rejected review findings`. Suggested fix: parse Review 1's items. If any has `Status: fixed`, require a `## Review 2: <files>` heading, not the "not needed" line. Match headings with an anchored regex (`^## Review 1:`). In `phase8`, require every rejected `CR-<n>` id to appear in that section of final_check.md.

Status: fixed

### CR-8 [low] reaction_day maps filings and releases from before the window to the first return day

pipeline/sources/stock.py:149 — `trade_days` come from `rets.index`, which starts on 2025-12-11, because 2025-12-10 is only the base price. `reaction_day` returns the first later day with no upper bound. As a result, every AMZN 8-K accepted from 2025-11-01 to 2025-12-10 is linked to 2025-12-11 and 2025-12-12 by `linked_filings` (line 163). I reproduced this: the 2025-11-20 Item 8.01 8-K is keyed to both days. A release on 2025-12-10 before the close would also get `reaction_date` 2025-12-11 instead of 2025-12-10 (stock_analysis.py:69 filters only dates before 2025-12-10). The current outputs are not affected, because AMZN had no large move on those days, but a different K_SIGMA would misattribute moves. Suggested fix: use the full list of price dates, 2025-12-10 included, as the calendar. Drop filings whose reaction day is 2025-12-10 or earlier. Return None when the next session is more than about 4 calendar days after the release.

Status: fixed

### CR-9 [low] large_moves.csv writes a blank event_url instead of unknown

pipeline/analysis/stock_analysis.py:133 — C§1 says missing CSV values are `unknown`. The 13 current `unexplained` rows have an empty `event_url` cell, and the blank will also reach the Phase 7 workbook. Suggested fix: write `unknown` for the URL of `unexplained` rows, and fill any NaN before writing. Have verify.py flag empty cells in the C§6 CSVs.

Status: fixed

### CR-10 [low] Empty-data paths crash with bare KeyErrors, and a partial price download is cached for good

pipeline/sources/stock.py:138 — On a network failure yfinance returns an empty frame instead of raising, so `df["Adj Close"]` raises a bare `KeyError`. A partial download (for example, a missing first or last session) passes the ticker-only check at line 142. It is then cached for good, because `_fetch_prices` never downloads again once the CSV exists. In stock_analysis.py, `earnings()` (line 78, `pd.DataFrame([]).sort_values(...)`) and `attribute()` (line 141, `out["ticker"]` on an empty frame) both raise `KeyError` when they have no rows. Suggested fix: raise `RuntimeError("yfinance returned no data")` when `df.empty`. Before writing the CSV, assert that every ticker has rows on 2025-12-10 and 2026-12-10. Build empty DataFrames with explicit columns.

Status: fixed

### CR-11 [low] Network errors are not retried, and failed stock sources still exit 0

pipeline/common.py:131 — A `requests.ConnectionError` or `Timeout` propagates on the first attempt with no backoff, so one transient reset fails the whole module. In the other direction, stock.py:193-204 only prints failed 8-K and RSS fetches to stdout. The module exits 0, and `run()` then silently labels those AMZN moves `unexplained`. Suggested fix: retry `ConnectionError` and `Timeout` with the existing backoff, still calling `_sec_wait` for SEC. Print source failures to stderr. Make the CLI exit 1 when an 8-K for an AMZN large-move day could not be fetched. RSS may stay best-effort, but its failures should still be reported.

Status: fixed

### CR-12 [low] The SEC_USER_AGENT environment value is not sanitised, and a malformed value is echoed in a traceback

pipeline/common.py:69 — The `.env` value is stripped, but `os.environ["SEC_USER_AGENT"]` is used as-is. A trailing CR or LF makes requests raise `InvalidHeader`, and its message includes the full header value. I confirmed this with a fake value: "…in header value: 'Label fake@example.invalid\n'". cli.py:47 then prints the traceback, and verify.py's `run_cli` copies the stderr tail into its own output. The contact email would be printed. Suggested fix: `.strip()` the environment value too. Reject control characters with a message that does not echo the value. Catch `requests.exceptions.InvalidHeader` in `cached_get` and re-raise without the value.

Status: fixed

### CR-13 [low] The C§3 summary content rules are not checked

scripts/verify.py:443 — `check_summary` checks only the word count and the headings. Two C§3 rules are unchecked:

- `## Skills invoked` must list every skill named in the agent definition (`## Skills` list in `.claude/agents/<name>.md`) with `invoked` or `fallback: …`.
- `## Failed sources` must hold URL plus reason, or `none`.

An empty section passes. Suggested fix: parse the backticked skill names from the agent definition and require each to appear with `invoked` or `fallback:`. Require `## Failed sources` to be non-empty. Add one bad fixture.

Status: fixed

### CR-14 [low] C§2, C§9 and C§12 details are not validated

scripts/verify.py:963 — The verdict-line checks miss several C§9 rules:

- for verdicts other than `corrected`, `corrected_claim` and `checked_source_date` must be `""`;
- `agent` must match the claim_id prefix;
- `claim_sha` must equal `claim_sha(original_claim)`;
- `round` must be an integer; a non-integer makes `int(v.get("round"))` crash with a traceback at lines 943/948 instead of a clean failure.

For C§2, `verdict_ref` (`<claim_id>@<round>`) is never validated (line 124). For C§12, `check_scoreboard` (line 1235) compares only the six aggregate columns: the per-criterion columns, `user_would_use_target`, `profile` and `lens` are not compared with the recomputation. Phase 6 (line 1696) checks only that disagreements.md exists, not that it holds one `## I05 — ` section per flagged idea or the single "No idea had a spread of 3 or more." line. Suggested fix: add these checks, and catch `ValueError` on `round`.

Status: fixed

### CR-15 [low] The scoreboard self-test compares the function with itself and has a no-op assertion

scripts/test_verify.py:165 — The "good scoreboard" fixture is generated by `V.compute_scoreboard` and then checked against `V.compute_scoreboard`. So `total`, `overall_mean`, `top3_votes`, the spreads and the rank order are never compared with independently known values. Lines 165-166 are `if …: pass`, an assertion that can never fail. A wrong total formula would pass, for example one that adds `overall_*` or omits `user_would_use_target`. Suggested fix: hard-code the expected totals, means, flags and rank order for the fixture and assert them. Add a case with one panelist gapped.

Status: fixed

### CR-16 [low] Capex YTD and Q4 differences can mix figures from different filings

pipeline/analysis/capex.py:127 — `_pool` keeps the earliest filing for each (metric, segment, start, end), so `cur` and `prev` in `_quarterise` (line 158) can come from different filings. In the current CSV, 2024Q4 `pe_additions` is FY2024 from the 2024 10-K (0001018724-25-000004) minus nine months of 2024 from the comparative column of the 2025 Q3 10-Q (0001018724-25-000123). If a later filing recast those comparatives, the derived quarter would silently mix bases. Also, a reconciliation mismatch is only printed (line 208) and does not fail the run. This only matters for capex, which is gapped. Suggested fix: when both are available, take `cur` and `prev` from the same filing (the later filing's figures for both periods), otherwise fall back and note it. Make `_check_reconciliation` raise, or flag the rows, when the segment figures don't sum to the total.

Status: fixed

## Review 2: pipeline/cli.py, pipeline/common.py, pipeline/sources/stock.py, pipeline/analysis/stock_analysis.py, pipeline/analysis/capex.py, scripts/verify.py, scripts/test_verify.py

### CR-17 [medium] An uncorrected MQ or CX figure still counts as corrected when the corrected number is a substring of other digits in the claim

scripts/verify.py:351 — `correction_pending` checks each number in `corrected_claim` with `n in claim`. That is a substring test, and `verdict_applies` (line 340) uses the same test. So CR-1 remains open whenever the corrected figure appears inside other digits of the wrong claim, including the dates that almost every MQ claim carries. I reproduced two cases. First, live claim "AMZN had 3 large-move days in the window; the last was 2026-11-04." with `corrected_claim` "… 4 large-move days …": "4" is found inside "04". Second, live claim "… maximum drawdown was -19.6% …" with `corrected_claim` "… -9.6% …": "9.6" is found inside "19.6". Both return `correction_pending == False`, `eligible == True` and `citable == True`. As a result, Phase 4 does not report either as pending. It reports only a missing verdict key, and an apply_verdicts that uses the same rule would add that key. The wrong figure can then reach the struggle map, the ideas and the dossier. Suggested fix: compare whole numeric tokens in one helper shared by both functions, for example `Counter(NUM_RE.findall(corrected_claim)) <= Counter(NUM_RE.findall(claim))`. Add both claims above to `correction_cases` in test_verify.py as cases that must be pending.

Status: fixed

### CR-18 [low] The C§3 skills check accepts "not invoked"

scripts/verify.py:490 — A skill passes if any line names it and matches `invoked|fallback`. So "- dataviz: not invoked", or a bare "fallback" with nothing after it, satisfies the check. C§3 requires `invoked` or `fallback: <what was done instead>`. I reproduced it: a market-quant summary whose three skill lines all say "not invoked" returns no errors. The bad fixture that CR-13 asked for was also not added to test_verify.py. Suggested fix: reject lines where "invoked" is negated ("not invoked", "never invoked"), and require text after "fallback" (for example `fallback\W+\S`, which still accepts the current eng_blogs line "fallback. The skill's …"). Add a bad summary fixture with an empty `## Failed sources` and one "not invoked" skill, and check it with `agent="market-quant"`.

Status: fixed

## Review 3: scripts/apply_verdicts.py

### CR-19 [medium] Stale verdict keys stay on lines that no verdict applies to

scripts/apply_verdicts.py:30 — When no verdict applies to the current text (line 30), when the latest applicable verdict is `not_checked` (line 37), or when the line is now `UNVERIFIED:` (line 27), `apply_one` returns the record unchanged. Any `verdict` and `verdict_ref` the line already carries are therefore kept. Only the MQ/CX pending branch (lines 45-46) removes them. I reproduced two cases on temp copies. First, PM-001 was confirmed in round 1 and applied; its claim was then rewritten with the same id, as a rerun or refresh agent that keeps ids does. Second, a round-2 `not_checked` verdict for the same text was added. In both cases the line kept `"verdict": "confirmed", "verdict_ref": "PM-001@1"`, while `verify.eligible` returned False. `verify.py phase 4` (verify.py:1743-1752) compares keys only when a confirmed or corrected verdict applies, so it does not flag this. The workbook and readers then see "confirmed" on text that was never checked or is not evidence-eligible. Suggested fix: in the `unverified`, `none` and `not_checked` branches, return a copy with `verdict` and `verdict_ref` removed, as the pending branch does. Add a phase 4 check that a line carrying the keys has an applicable confirmed or corrected verdict whose kind and round match `verdict` and `verdict_ref`.

Status: fixed

### CR-20 [medium] ensure_ascii=False writes U+2028, U+2029 and U+0085 unescaped, and splitlines() then breaks the line

scripts/apply_verdicts.py:79 — `json.dumps(r, ensure_ascii=False)` writes U+2028, U+2029 and U+0085 as raw characters. `str.splitlines()`, used here at line 69 and by `verify.read(...).splitlines()` in `validate_findings` and `load_live`, treats each of them as a line break. A finding that an agent wrote with the default escaped `\u2028` is valid before the run. After one run it is split across two lines. I reproduced this on a temp copy by putting U+2028 (and, separately, U+0085) into PM-006 `notes`. After run 1, `validate_findings` reported "line 6: not JSON" and "line 7: not JSON", and `load_live()` silently dropped PM-006. Run 2 crashed with `JSONDecodeError`, so the script is no longer idempotent. A `corrected_claim` copied from a web page can bring these characters in the same way. The current files contain none. Suggested fix: escape these three characters after dumping (`.replace("\u2028", "\\u2028").replace("\u2029", "\\u2029").replace("\x85", "\\u0085")`), or use `ensure_ascii=True`. Split on `"\n"` rather than `splitlines()` at line 69.

Status: fixed

### CR-21 [low] A corrected verdict can overwrite a valid evidence_url or source_date with an invalid value

scripts/apply_verdicts.py:50 — For a non-MQ/CX `corrected` verdict, lines 50-52 copy `corrected_claim`, `checked_url` and `checked_source_date` into the finding without checking them. The fact-checker gate (verify.py:1086) requires only that `corrected_claim` and `checked_source_date` are non-empty. It does not check `checked_url` for non-`page` methods, or the date format. I reproduced it on a temp copy with two `method: search` corrected verdicts. One had `checked_url: ""`, and apply replaced PM-001's valid `evidence_url` with `""`. The other had `checked_source_date: "Oct 2, 2026"`, which was copied as is. `validate_findings` then failed both lines. `verify.py phase 4` does not re-validate findings, so the broken lines pass the gate, and the original URL survives only in the round snapshot. A verdict that lacks these keys raises `KeyError` midway, after earlier agents' files were already replaced. Suggested fix: in `apply_one`, skip and report a corrected verdict unless `corrected_claim` is non-empty, `checked_url` starts with `http://` or `https://`, and `V.valid_date(checked_source_date)` holds. Before `tmp.replace(p)`, run `V.validate_findings` on the temp file, and keep the original if the run adds errors that were not there before. This also catches CR-20.

Status: fixed

## Review 4: scripts/build_scoreboard.py

### CR-22 [medium] A gapped panelist whose file is still in evidence/workspace/panel/ is scored, and a malformed one crashes the script

scripts/build_scoreboard.py:88 — The script decides that a panelist is gapped only because `evidence/workspace/panel/<name>.md` does not exist. `verify.py phase 6` decides it from the `gap` lines in `progress.md` (`gap_agents()`), and then leaves that panelist out of the recomputation even if its file exists. The two disagree whenever a gapped panelist has a file in `evidence/workspace/panel/`. That is a likely case: the plan allows one relaunch and then a gap, `staging/` must be empty for the phase check, and step 3 says to move the staged files, so a failed panelist's staged file can easily be moved along. I reproduced it on a temp copy of the repo. I appended a `gap` line for `aws-architect-panelist` and kept its file. The script scored it (`missing panelists none`, I03 total 52), and `verify.py phase 6` then reported `scoreboard I06: overall_arch is '3', recomputed ''`, `total is '45', recomputed 36`, `overall_mean is '2.80', recomputed '2.75'`, `rows not in rank order` and `disagreements.md: sections ['I03', 'I14'] do not match flagged ideas ['I14']`. With the file removed instead, both agree (total 45, mean 3.50 for I08). If the leftover file is a failed one, line 77 crashes: with a score of `four` the script ends in a raw `ValueError: invalid literal for int()`. A shortlist id with no `### I99 — ` entry gives a bare `KeyError: 'I99'` at line 92 in the same way, and the output files are left stale. Suggested fix: do not import verify.py, but read the `gap` lines from `evidence/workspace/checkpoints/progress.md` with a small parser of its own (scope `agent <name>`, status `gap`, cleared by a later `done` line whose detail starts with `gap cleared`), or accept `--gapped a,b`. Skip those panelists and print a warning that names the ignored file. Also wrap `load_panel` so a bad row ends with a one-line `sys.exit` that names the file and the row, and write both outputs only after all parsing has succeeded.

Status: fixed

### CR-23 [low] disagreements.md is written with CRLF on Windows and, when nothing is flagged, holds a heading plus the line instead of the single line

scripts/build_scoreboard.py:155 — `Path.write_text` without `newline=` translates `\n` to `\r\n` on Windows. I checked the bytes: `disagreements.md` has 21 CRLF and 0 bare LF, while `idea_bank.md`, `struggle_map.md` and the panelist files are all LF. The same script run on Linux would write LF, so the output depends on the platform. `verify.py` normalises line endings when it reads, so nothing fails today, but later steps that copy or diff the file (the `## Panel disagreements` section of `opportunities.md`, `final_check.md`) will see mixed endings. C§12 also says the file holds "the single line `No idea had a spread of 3 or more.`" when no idea is flagged. Lines 140-142 write `# Panel disagreements`, a blank line and then that sentence. The checker only searches for the sentence, so it accepts this. Suggested fix: write with `open(..., "w", encoding="utf-8", newline="\n")`. In the no-flag branch write only the sentence, or confirm with the orchestrator that the heading is intended and note that in C§12.

Status: fixed

### CR-24 [low] A multi-line reason breaks the one-line bullet, and an embedded "## " line makes section() cut the csv block short

scripts/build_scoreboard.py:43 — `section()` ends the body at any line that starts with `## `, even inside a fenced csv block, and `load_panel` (line 72) then searches for the fence in that truncated body. `verify.parse_panel` searches the whole text, so it accepts the same file. I reproduced it on a temp copy: a quoted `reason` for `I14,overall` that holds a newline followed by a line `## I05 — injected` makes the script stop with `judge-panelist.md: no csv block under ## Scores`, while `verify.py phase 6` reports nothing for that file. A reason with a plain newline (no `## `) is written unchanged at line 151, so `disagreements.md` shows `- Judge: 3 — Technically sound.` and a second line `Second line; misses ...` outside the bullet. C§12 asks for "each panelist's one-line reason", and nothing in C§11 or `check_panelist` forbids a newline in `reason`. Suggested fix: find the csv fence with the same pattern as the checker (`## Scores\s*\n+```csv\s*\n(.*?)\n```` over the whole text) instead of going through `section()`, and collapse whitespace when writing the bullet (`" ".join(why.split())`, line 151).

Status: fixed

## Review 5: scripts/build_workbook.py

### CR-25 [medium] cell() turns text into numbers in JSONL and in id-like columns, and loses leading zeros after a minus sign, trailing zeros and digits beyond 15

scripts/build_workbook.py:69 — `cell()` applies `NUM` (line 47) to every string, in JSONL as well as CSV, and `NUM` is neither ASCII-only nor tied to a column. The current output round-trips correctly (I compared every CSV cell with the sheet, and the types of every sheet: only the `adj_close` and `overall_mean` decimals changed form, for example `231.0` to 231 and `4.00` to 4). The coercion is wrong for values that later runs can bring in. I reproduced these on a temp copy. (1) `claim_sha` is the first 12 hex characters of a SHA-256 (verify.py:179). A sha made only of digits and not starting with 0, for example `123456789012`, becomes the integer 123456789012 in the `verification` sheet. One that starts with 0 stays text, so one column then holds both types. Each claim has about a 0.3% chance, so a refresh round that adds a hundred claims has a real chance of hitting it. (2) `-007` becomes -7, because the leading-zero guard at line 69 only looks at `s.startswith("0")`. `00.5` becomes 0.5 and `-0` becomes 0. (3) `3.10` becomes 3.1, so a version-like text is changed. (4) `12345678901234567` is written as 1.234567890123457E+16, and openpyxl rounds `9007199254740993` to ...992. Excel keeps only 15 significant digits, so any integer id or count longer than 15 digits loses its tail. A JSON integer such as 12345678901234567890 has the same problem. (5) `\d` also matches non-ASCII digits, and `$` matches before a trailing newline, so `"١٢٣\n"` becomes 123. Suggested fix: do not coerce strings from JSONL at all, since JSON already carries the type. For CSV, decide per column: convert a column only when every non-empty value fullmatches `-?(0|[1-9]\d*)(\.\d+)?` with `re.ASCII`, has at most 15 significant digits, and none has a trailing zero after the point (or set `number_format` from the decimals seen). Otherwise keep the whole column as text, so that a column never mixes types. Also write ints and floats outside +/-1e15 as text.

Status: fixed

### CR-26 [medium] Strings that start with "=" become live formulas and "#N/A"-style strings become error cells, although the workbook is meant to hold values only

scripts/build_workbook.py:95 — `ws.append(r)` passes strings to openpyxl, which treats a string starting with `=` as a formula (`data_type "f"`) and a string equal to an error literal such as `#N/A` or `#DIV/0!` as an error cell (`"e"`). I put `=1+1` in a verdict `note`, `=HYPERLINK("http://x","y")` in `checked_url` and `#N/A` in a note, and `=1+1` in a CSV cell. All four were saved as formula or error cells, and Excel will evaluate them when the file is opened (`+cmd|...` and `@SUM(A1)` stayed text). Claims, notes and `corrected_claim` text are copied from public web pages by agents, so this is a way to get live formulas into a file the user opens in Excel, and it breaks the "values only, no recalculation" statement in the docstring. No current cell starts with `=` or is an error literal. Suggested fix: after `ws.append`, set `c.data_type = "s"` for every cell whose value is a `str` (header cells too). Also print a count of cells that were forced to text.

Status: fixed

### CR-27 [low] A control character or lone surrogate ends the run with a traceback, long cells are cut without notice, and a failed run leaves the old workbook in place

scripts/build_workbook.py:95 — Three related robustness gaps. (1) A control character such as U+000B in a finding (`json.dumps` escapes it, `json.loads` brings it back, and a web page can contain it) makes openpyxl raise `IllegalCharacterError` and the script ends with a raw traceback. A lone surrogate (`"\ud83d"`) also ends the run with a traceback and a `PermissionError` while openpyxl removes its temp file. Neither the sheet nor the row is named. (2) openpyxl cuts a string longer than 32,767 characters to that length without warning: I put 40,000 characters in a `claim` and the sheet held exactly 32,767. No current cell is longer than 505 characters, but the only copy of the rest would then be the findings file. (3) `main()` writes `OUT` only at line 141, and a failure before that, or a `sys.exit` for a missing input, leaves the previous `reading/amazon_research.xlsx` in place. `verify.py phase 7` (`check_workbook`) only reads headers and the first data row, so it passes on that stale file. A header-only or empty CSV also ends in a bare `IndexError` at line 90 (`rows[0]`), and a bad JSONL line in a bare `JSONDecodeError` without the file or line number. Suggested fix: in `cell()`, strip characters matched by `openpyxl.cell.cell.ILLEGAL_CHARACTERS_RE` and surrogates; if a value is longer than 32,767 characters, stop with a message that names the sheet and row. Delete `OUT` at the start (or write to a temp file and `replace`). Wrap the readers so a bad file ends with `sys.exit(f"{path}: line {n}: ...")`.

Status: fixed

### CR-28 [low] rank is the row number in scoreboard.csv: tied ideas get different ranks, the order is never checked, and in_report cannot show an O section that has no scoreboard row

scripts/build_workbook.py:117 — `enumerate(rows, 1)` gives rank by file order. In the current scoreboard I09 and I03 tie on every sort key of C§12 (`total` 52, `overall_mean` 3.20, `top3_votes` 1), yet the sheet shows ranks 5 and 6. I swapped the two rows on a temp copy and the ranks swapped too (I03 rank 5, I09 rank 6) without a message, so the rank carries no information that the panel did not give. The script also does not check that the file is in C§12 order, and phase 7 does not recheck it (`check_workbook` only looks for the two header names). `in_report` is built from the `## O<n> — ... (I<nn>)` headings with the same regex as `check_opportunities`, so it is correct today (six `yes` for I16, I08, I07, I19, I09, I03, four `no`). However, an O section whose id is not on the scoreboard simply disappears from the workbook, and nothing compares the `yes` count with the number of O sections. Suggested fix: compute rank from the sort keys (`total`, `overall_mean`, `top3_votes`) and give equal keys the same rank (competition ranking), or document the tie-break (for example `idea_id`) in C§12. Stop if the file is not in that order. After building `in_report`, stop if it holds an id that is not in the scoreboard. Add a `check_workbook` test that the `yes` count equals the O section count and that `rank` is 1..N.

Status: fixed

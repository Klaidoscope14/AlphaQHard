# Plan: Amazon research and ideation pipeline

Plan id `2026-12-11-amazon-research` · written 2026-12-11 · must be finished before Winter Hacks starts on 2026-12-17.

Scope: build and run the research and ideation pipeline (Phases 0 to 9), then stop for human review. Do not build the hackathon product, choose the team's idea or write product code. The user's spec is `source-prompt.md` in this folder; where this plan and the spec disagree, the spec wins.

Companion files: `contracts.md` (all output formats and check rules, cited as `C§n`), `agents/*.md` (13 agent definitions, copied verbatim to `.claude/agents/` in Phase 1), `CLAUDE.md.draft` (shared rules, copied to `CLAUDE.md` in Phase 1).

## Assumptions for the user

These are interpretations of the spec, shown at Phase 0 approval. Each can be changed before approval.

1. Time windows: research covers 2025-12-11 to 2026-12-11 (deals: 2024-12-11 onward). The stock window is 2025-12-10 to 2026-12-10, because 10 Dec is the last fully closed US trading session before Phase 2. This keeps reruns reproducible.
1. Disagreement rule: every panelist also gives an `overall` score, and `user-panelist` scores "would I use it" separately for each profile P1 to P4. An idea is flagged for team discussion when `overall` across the 5 panelists spreads by 3 or more. The spread of `would_use` across profiles is reported separately as `audience_spread` (how broad the audience is) and never sets the flag. Different panelists' criteria are never compared with each other.
1. Scoreboard total: judge (5 criteria) + Amazon PM (3) + architect (3) + VC (3) + the target profile's `would_use` (1) = 15 scores, maximum 75. The judge therefore weighs most. `overall` is used for spread and tie-breaks only.
1. Dependencies: `openpyxl` is added to the spec's list, because the Excel workbook needs it.
1. Tool lists beyond the spec's table:
   - read-only `Glob` and `Grep` for every agent;
   - `WebSearch` and Playwright for `fact-checker` (tracing corrections, opening JS-only pages);
   - panelists get `Skill`, `Read`, `Glob`, `Grep`, `WebFetch`, `Write`;
   - the two code agents use `deep-research` for its method only (they have no web search).
1. No 8th agent. `competitor-analyst` also covers winter and festive pain of Indian users (Christmas to New Year, wedding season, fog and cold in the north). In Phase 5 the orchestrator does no source-level searching.
1. `fact-checker` runs again in Phase 5, on every claim behind the shortlisted ideas and the user profiles. This covers the spec's "claims that the ideas rely on".
1. Fact-check rules:
   - An analysis ("Inference") line is judged on the facts it cites.
   - A page no tool can open counts as unsupported, and the claim is removed, but it does not count toward the agent's 20% fail rate.
   - Deal amounts come only from filings or the company's own announcement.
1. Gaps:
   - A research agent that fails twice in Phase 2 is recorded as a gap, and later checks waive what depended on it: its dossier section says "Gap", its sheets and chart are skipped, the CLI runs the other module, and its idea lens minimum is dropped.
   - An agent that still fails the fact-check in Phase 4 keeps only its verified lines and is recorded as a quality gap, with no waivers.
   - The run stops and asks you if `winners-analyst`, `fact-checker` or `judge-panelist` is gapped, if fewer than 5 research agents finish, if 2 or more panelists are gapped, or if fewer than 8 shortlisted ideas keep verified evidence.
1. Launch mode: Phase 1 smoke-tests whether background agents can use their tools. If not, the agents run in the foreground (still in parallel). The orchestrator never changes permission settings; you may pre-approve tools yourself if you want background runs.
1. SEC access is limited to 3 requests per second per process, because three agents may call SEC at once and SEC allows 10 per IP.
1. Code-review findings are all fixed, except ones shown to be wrong with evidence; those are listed in the final check.

## Phase overview

| Phase | Who | Main outputs | Marker | Target date |
|---|---|---|---|---|
| 0 Plan | orchestrator, `forge:planner`, `forge:plan-reviewer` | plan files, `.env` | `phase-0.done` (human-approved) | 11 Dec |
| 1 Scaffold | orchestrator | uv project, `CLAUDE.md`, `.claude/agents/`, `pipeline/`, `scripts/verify.py`, smoke test | `phase-1.done` | 11 Dec |
| 2 Research | 7 research agents in parallel | `evidence/workspace/<agent folder>/` | `agent-<name>.done`, `phase-2.done` | 11 to 12 Dec |
| 3 Review and struggle map | orchestrator, `forge:reviewer` | `evidence/workspace/review/code_review.md`, `evidence/workspace/struggle_map.md` | `phase-3.done` | 12 Dec |
| 4 Verification | `fact-checker` | `evidence/workspace/verification/` | `agent-fact-checker.done`, `phase-4.done` | 12 Dec |
| 5 Ideation | orchestrator, `fact-checker` (idea round) | `evidence/workspace/ideation/` | `phase-5.done` | 13 Dec |
| 6 Panel | 5 panelists in parallel | `evidence/workspace/panel/` | `agent-<panelist>.done`, `phase-6.done` | 13 Dec |
| 7 Synthesis | orchestrator | `reading/` | `phase-7.done` | 14 Dec |
| 8 Final check | orchestrator | `reading/final_check.md` | `phase-8.done` | 14 Dec |
| 9 Stop | orchestrator | `reading/REVIEW_ME.md` | `phase-9.done` | 14 Dec |

15 and 16 Dec are buffer.

## Repository layout after Phase 1

```text
CLAUDE.md, .env, .gitignore, pyproject.toml, uv.lock
.claude/agents/*.md            13 files, byte-identical to agents/
pipeline/__init__.py, cli.py, common.py           orchestrator
pipeline/sources/__init__.py, stock.py, edgar.py  stock.py: market-quant, edgar.py: capex-analyst
pipeline/analysis/__init__.py, stock_analysis.py, capex.py
scripts/verify.py, scripts/test_verify.py, scripts/fixtures/   orchestrator (Phase 1)
scripts/apply_verdicts.py      Phase 4
scripts/build_scoreboard.py    Phase 6
scripts/build_workbook.py      Phase 7
inputs/chirag_notes.md         template; the team fills it in
evidence/data/raw/<agent>/              raw response cache per agent
evidence/workspace/checkpoints/         progress.md, *.done
evidence/workspace/products/ eng_blogs/ deals/ stock/ capex/ competitors/ winners/
evidence/workspace/review/ verification/ ideation/ panel/ panel/staging/
reading/
```

## Agents and boundaries

No two research agents cover the same ground. Boundaries are by claim kind (C§2); a source belongs to one agent where stated.

| Agent | Owns | Does not cover (owner) |
|---|---|---|
| `product-mapper` | Launches, expansions, announcements, retirements Dec 2025 to Dec 2026, with dates, availability (incl. India), internal/external label. AWS launches come from the AWS News Blog and the re:Invent recap, not What's New | why it was built (`eng-blog-miner`); comparisons (`competitor-analyst`); deals (`deals-analyst`) |
| `eng-blog-miner` | Problems Amazon engineers state about their own systems: pain points, scaling problems, internal tools, practices. Sole user of AWS What's New (Amazon-stated problems only); uses re:Invent only for sessions where Amazon teams describe their own systems | launch facts (`product-mapper`) |
| `deals-analyst` | Acquisitions, investments and partnerships Dec 2024 to Dec 2026, and the gap or bet each reveals | resulting launches (`product-mapper`) |
| `market-quant` | AMZN vs MSFT, GOOGL, META, WMT, SHOP prices: returns, drawdowns, earnings reactions, event behind each large AMZN move | financials and capex (`capex-analyst`) |
| `capex-analyst` | Capex and P&E additions by segment, technology and infrastructure spend, last 4 to 8 quarters, from SEC XBRL | prices, deal amounts |
| `competitor-analyst` | Relative position in cloud, retail (incl. India), media, assistants, devices, ads; white space; user pain, including winter and festive pain of Indian users | Amazon's launch list and internal engineering pain |
| `winners-analyst` | 15 to 25 winning hackathon projects and what judges reward | anything about Amazon |
| `fact-checker` | Independent checks of others' claims (Phases 4 and 5) | producing findings |
| 5 panelists | One viewpoint each on the shortlist (Phase 6) | each other's files |

Write boundaries and raw caches: C§1. The checker is never the producer: `forge:plan-reviewer` checks the plan, `forge:reviewer` the code and scripts, `fact-checker` the findings, the panel the ideas.

## Execution modes and fallbacks

1. Launch: call the `Agent` tool with `subagent_type: <name>`. If the type is unknown (agents written this session are often not registered until a new session), launch `general-purpose` with the launch header followed by the whole of `.claude/agents/<name>.md`, frontmatter included (each body also repeats its tool list). Record the mode in the agent marker.
1. Background or foreground: use `phase_launch_mode` from `phase-1.done`. Either way, launch a phase's agents together in one message so they run in parallel.
1. Launch header, prepended to every launch:

   ```text
   You are <name>. Plan 2026-12-11-amazon-research. Today is 2026-12-11. Attempt <n>.
   Follow your agent definition. Contracts: docs/plans/2026-12-11-amazon-research/contracts.md.
   Next free id: <PREFIX-NNN or n/a>. Round: <n/a | N, kind, agents, continue yes|no, final continue yes|no>.
   Retry feedback: <none | failed checks and the deficit to repair>.
   Reply only with at most 5 bullets plus file paths.
   ```

1. Nesting: subagents normally lack the `Agent` tool, so agents do their slices in sequence within their budget (budgets and dates above assume this). If nesting does work, the helper rules in the agent files apply.
1. Missing tools or skills inside a subagent: use the fallback in the agent definition and record it in `summary.md`. The orchestrator has no WebFetch and does no source-level research.
1. SEC: `.env` holds `SEC_USER_AGENT="<label> <contact email>"`; all sec.gov access goes through `pipeline/common.py` rules (C§7).

## Gaps and stop rules

- An agent that fails its contract after one repair retry is gapped: log `gap`, no marker, and list it in the phase marker's `gapped_agents` (Phases 2 and 6). Only Phase 2 gaps waive what depended on them (C§1, C§7, C§10, C§13). Phase 4 quality gaps go in `quality_gapped_agents` and waive nothing.
- Stop and ask the user, logging `gap` and offering retry, proceed without, or narrower scope, when:
  - `winners-analyst` is gapped, or fewer than 5 of the 7 research agents are marked (Phase 2);
  - `fact-checker` fails its contract twice in a round (Phases 4 and 5);
  - fewer than 8 shortlisted ideas keep evidence-eligible support after the extra `idea` round (Phase 5);
  - `judge-panelist` is gapped, or 2 or more panelists are gapped (Phase 6).

## Progress log format

`evidence/workspace/checkpoints/progress.md`, appended one line per event:

```text
<UTC timestamp YYYY-MM-DDTHH:MM:SSZ> | <scope> | <status> | <detail>
```

- `scope`: `session`, `phase <N>`, or `agent <name>`. Helper outcomes are reported by the parent in its `## Gaps`, not logged.
- `status`: `start`, `done`, `fail`, `retry`, `gap`, `resume`, `note`.
- `detail`: one line, no `|`. Say why for `fail`, `retry`, `gap`.
- From Phase 1, append with `uv run python scripts/verify.py log "<scope>" <status> "<detail>"`. A line whose scope or status does not match is legacy (the first lines of the current file are) and is skipped by the parser.

## Checkpoints

Markers (C§15) are written only by the orchestrator, only by `uv run python scripts/verify.py phase <N> --mark` or `... agent <name> --mark`, which run the checks first and refuse on failure. Phase 0 uses the inline snippet below. Agents never write markers.

## Resume protocol

At the start of every session, before anything else (also in `CLAUDE.md`):

1. If `evidence/workspace/checkpoints/` exists, read `progress.md` and every `*.done`. From Phase 1 on, `uv run python scripts/verify.py status` prints the last completed phase, agents marked, agents missing, the open fact-check round, each agent's next free id (C§2), and the last 5 log lines.
1. Tell the user the last completed phase, the agents that finished and the agents still missing.
1. Log `session | resume | resuming at phase <N>` and rebuild the visible task list (one item per phase, per Phase 2 agent and per panelist).
1. Resume at the first phase without a marker, following its Resume line below. In Phases 2 and 6, relaunch only agents without a marker.
1. Reuse everything cached in `evidence/data/raw/` and `parts/raw/`.
1. Never redo a phase with a marker unless the user asks (they delete the marker to force it). Never ask again for Phase 0 approval once `phase-0.done` has `"approved_by_human": true`.

## Verification tool

`scripts/verify.py` (Phase 1, stdlib plus `openpyxl`):

- `status` prints the resume summary.
- `log <scope> <status> <detail>` appends a progress line.
- `agent <name> [--mark]` checks C§2, C§3 and C§6 for research agents, C§9 for `fact-checker` and C§11 for panelists. A missing file is reported as `missing file: <path>`.
- `phase <N> [--mark] [--notes TEXT] [--gapped a,b] [--launch-mode M]` runs the checks under phase N's Verify; `--gapped` fills `gapped_agents` (Phases 2 and 6) or `quality_gapped_agents` (Phase 4), `--launch-mode` fills `phase_launch_mode` (Phase 1).
- It exits 0 on pass and 1 with reasons on failure.

`scripts/test_verify.py` runs `verify.py`'s checks on `scripts/fixtures/`:

- one good fixture for findings, summary, panel file and scoreboard, each of which must pass;
- bad fixtures, each of which must fail with its own expected message: all-UNVERIFIED findings, an impossible date, an Inference line without bases, a `gap_signal` without `Inference:`, two Inference lines citing each other, an Inference based on an `UNVERIFIED:` line, a summary over 450 words, a judge row with `none` and score 4, a wrong scoreboard header, a dossier Stock line with a figure but no id;
- a Phase 8 case with one code agent gapped, which must pass on the other module's outputs alone;
- the C§9 `is_numeric` cases ("9 trillion requests", "38 regions", "40 ms", "USD4 billion", "Rs500 crore" numeric; "S3", "Graviton4", "re:Invent 2025", "on 26 February 2026", "On Dec 2, 2025" not).

`forge:reviewer` reviews `verify.py` and `test_verify.py` in Phase 3. Each script written later (`apply_verdicts.py`, `build_scoreboard.py`, `build_workbook.py`) gets a fresh `forge:reviewer` pass, recorded in `evidence/workspace/review/code_review.md` (C§14), before its phase is marked.

---

## Phase 0: Plan (human gate)

Goal: an approved plan, inventory, agent definitions and contracts.

Inputs: `source-prompt.md`, `intake.md`, `evidence/workspace/skill_inventory.md`.

Steps:

1. Skill inventory written to `evidence/workspace/skill_inventory.md` (done).
1. In plan mode, `forge:planner` writes the plan files in this folder.
1. Create `feedback.md` (empty `## Active Feedback`, `## Resolved Feedback`), run `forge:plan-reviewer`, fix every item, re-run until clean (3 rounds at most; anything left is shown to the user as open).
1. Show the user the plan (starting with "Assumptions for the user"), the skill inventory, the agent definitions and the contracts. Ask once for the SEC contact email. Stop until the user approves.
1. On approval: write `.env` with `SEC_USER_AGENT="AmazonResearch <email>"`, run the snippet below with `MARK=1`, log `phase 0 | done | approved by user`.

Verify and mark (with `MARK=1` it checks, then writes the marker; without it, it re-checks):

```bash
MARK=1 uv run --no-project python - <<'EOF'
import datetime, json, os, pathlib, re
d = pathlib.Path("docs/plans/2026-12-11-amazon-research")
names = ["product-mapper", "eng-blog-miner", "deals-analyst", "market-quant", "capex-analyst",
         "competitor-analyst", "winners-analyst", "fact-checker", "judge-panelist",
         "amazon-pm-panelist", "aws-architect-panelist", "vc-skeptic-panelist", "user-panelist"]
files = [d / "plan.md", d / "contracts.md", d / "CLAUDE.md.draft",
         pathlib.Path("evidence/workspace/skill_inventory.md"), pathlib.Path(".env")]
files += [d / "agents" / f"{n}.md" for n in names]
for f in files:
    assert f.is_file() and f.stat().st_size > 0, f"missing or empty: {f}"
for n in names:
    fm = (d / "agents" / f"{n}.md").read_text(encoding="utf-8").split("---")[1]
    assert re.search(rf"^name: {n}\s*$", fm, re.M), f"{n}: name"
    assert re.search(r"^description: \S", fm, re.M) and re.search(r"^tools: \S", fm, re.M), f"{n}: fields"
assert re.search(r"^SEC_USER_AGENT=.*@", pathlib.Path(".env").read_text(encoding="utf-8"), re.M), ".env"
p = pathlib.Path("evidence/workspace/checkpoints/phase-0.done")
if os.environ.get("MARK") == "1":
    m = {"phase": 0,
         "completed_at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
         "outputs": [f.as_posix() for f in files], "notes": "approved by user in chat",
         "approved_by_human": True}
    tmp = p.with_name(p.name + ".tmp")
    tmp.write_text(json.dumps(m, indent=2), encoding="utf-8")
    tmp.replace(p)
m = json.loads(p.read_text(encoding="utf-8"))
assert m["phase"] == 0 and m["approved_by_human"] is True, "marker"
print("phase 0 OK")
EOF
```

Marker: `phase-0.done` with `"approved_by_human": true`.

Resume: marker present → Phase 1. Plan files present but no marker → show the four items again and wait.

## Phase 1: Scaffold (orchestrator, in sequence)

Goal: a working uv project, shared rules, agent files, a runnable empty CLI, a tested verification tool, and a known launch mode.

Inputs: Phase 0 outputs, `.env`.

Steps:

1. `uv init --bare`; set `requires-python = ">=3.11"`; `uv add requests feedparser pandas yfinance plotly beautifulsoup4 openpyxl`. No other dependencies, now or later.
1. Copy `CLAUDE.md.draft` to `CLAUDE.md` and `agents/*.md` to `.claude/agents/`, unchanged.
1. Create the folders in the layout above.
1. `inputs/chirag_notes.md`: an HTML-comment instruction and empty sections `## Where Amazon struggles`, `## Internal tools and workflows`, `## Other notes`. Never overwrite it if it has content.
1. `.gitignore`: `.env`, `.venv/`, `evidence/data/raw/`, `__pycache__/`.
1. `pipeline/` package files, `common.py` and `cli.py` per C§7 (UTF-8 stdout, stock window constants, SEC rules, cache index).
1. `scripts/verify.py`, `scripts/test_verify.py` and `scripts/fixtures/` as described above.
1. Smoke test: launch one throwaway `general-purpose` agent in the background. It tries one harmless call each of:
   - `Skill` (load `dataviz`), WebFetch (`https://example.com`), WebSearch, Playwright (navigate to `https://example.com`);
   - Write `evidence/data/raw/_smoke/ok.txt`, then Edit it;
   - Bash `uv run python -c "print('ok')"`.

   It replies ok, denied or unavailable per tool. The orchestrator deletes `evidence/data/raw/_smoke/` and logs `phase 1 | note | smoke test: ...`.
   - If all seven work: launch mode is `background`.
   - Otherwise: launch mode is `foreground`. Log the deviation, and tell the user they may pre-approve those tools in their own settings if they want background runs. Never edit settings or permissions.
   - If Playwright failed in the background, run the probe once more in the foreground. If it fails there too, the Playwright agents log it as a gap.

Verify:

```bash
uv run python -c "import requests, feedparser, pandas, yfinance, plotly, bs4, openpyxl; print('deps OK')"
diff -r docs/plans/2026-12-11-amazon-research/agents .claude/agents && cmp CLAUDE.md docs/plans/2026-12-11-amazon-research/CLAUDE.md.draft && echo "copies OK"
uv run python -m pipeline.cli --help >/dev/null && echo "cli help OK"
uv run python -m pipeline.cli run --only stock; test $? -eq 2 && echo "cli not-implemented exit OK"
uv run python scripts/test_verify.py && echo "verify self-test OK"
uv run python scripts/verify.py agent product-mapper | grep -q "missing file: evidence/workspace/products/findings.jsonl" && echo "verify rejects empty agent OK"
uv run python scripts/verify.py phase 1
```

`verify.py phase 1` checks: the copies are byte-identical; all folders exist; `inputs/chirag_notes.md` exists; `.env` has `SEC_USER_AGENT` with `@`; `.gitignore` lists `.env`; a `smoke test:` note is in `progress.md`.

Marker: `uv run python scripts/verify.py phase 1 --mark --launch-mode <background|foreground> --notes "<smoke result>"`.

Resume: redo only steps whose check fails. Never overwrite `.env` or a `chirag_notes.md` with content.

## Phase 2: Research fan-out (parallel)

Goal: seven contract-passing research outputs, or recorded gaps.

Inputs: `.claude/agents/` (7 research agents), `CLAUDE.md`, `contracts.md`, `.env`, `phase_launch_mode`.

Steps:

1. Log `phase 2 | start`. In one message, launch every research agent without `agent-<name>.done`, in the launch mode from `phase-1.done`. Log each start with its mode.
1. While they run, do not do their work.
1. As each returns: `uv run python scripts/verify.py agent <name>`; pass → `--mark` and log `done`.
1. Fail or thin (C§6): log `retry` with the failed checks and relaunch once in repair mode. The retry feedback names the deficit (for example "missing domain devices; 4 more findings"), gives the next free id, and allows at most 15 new fetches. The agent keeps every passing line and its id and fixes or adds only what the deficit needs.
1. Second failure: log `gap`; no marker.
1. Apply the stop rules. Then `uv run python scripts/verify.py phase 2 --mark --gapped <list>`.

Outputs: for each agent, `findings.jsonl` and `summary.md` in its folder, plus the C§6 extra files and the four code files.

Verify:

```bash
for a in product-mapper eng-blog-miner deals-analyst market-quant capex-analyst competitor-analyst winners-analyst; do
  uv run python scripts/verify.py agent "$a" || grep -q "| agent $a | gap |" evidence/workspace/checkpoints/progress.md || echo "UNRESOLVED: $a"
done
uv run python scripts/verify.py phase 2
```

`verify.py phase 2` checks: every agent passes its agent check or is gapped; `gapped_agents` matches the `gap` lines; `winners-analyst` is marked; at least 5 are marked.

Resume: relaunch only agents without a marker, attempt number from `progress.md`. An agent with valid prior output repairs and extends it. It rewrites from scratch only when there is no valid prior output.

## Phase 3: Code review and struggle map (orchestrator)

Goal: reviewed and fixed code and gate scripts, and the struggle map every later phase relies on.

Inputs: `pipeline/`, `scripts/`, all live `findings.jsonl`, `inputs/chirag_notes.md`.

Steps:

1. Create `evidence/workspace/review/code_review.md` with a title (`forge:reviewer` can edit but not create files).
1. Launch `forge:reviewer` (fallback: `general-purpose` told to be a strict code reviewer) for `## Review 1`. Files: `pipeline/**/*.py`, `scripts/verify.py`, `scripts/test_verify.py`. Criteria: C§6, C§7 and C§15. Check:
   - return, drawdown and earnings reaction-day logic;
   - year-to-date differencing and Q4 derivation;
   - units;
   - SEC `User-Agent`, 3 requests per second and the 403 pause;
   - cache and index;
   - empty-data and network errors;
   - UTF-8 stdout and Windows paths;
   - no secrets printed;
   - that `verify.py` implements every contract rule.
   Findings use the C§14 format. The reviewer does not edit code.
1. Fix every finding. `Status: rejected` is allowed only with evidence that the finding is wrong. Move any private helpers the code agents wrote into `common.py`.
1. Run `forge:reviewer` once more (`## Review 2`) on the changed files only, and fix what it flags. If Review 1 had no `fixed` items, write `## Review 2: not needed (no files changed)` instead.
1. Run the CLI for every non-gapped code module. If a fix changed any number, relaunch the owning agent in refresh mode (no new requests; same ids; findings rewritten from current outputs) and re-mark it.
1. Write `evidence/workspace/struggle_map.md` per C§8 from:
   - eng-blog pain points;
   - competitor `behind` and `user_pain` lines;
   - deal `gap_signal` lines (with their base facts);
   - unexplained or negative large moves;
   - capex bets.
   "Amazon addressing" cites `product-mapper` launches.
1. Merge `inputs/chirag_notes.md` under `## Insider notes`, each item tagged `source: insider (unverified)`, or write the placeholder.

Verify:

```bash
uv run python scripts/verify.py phase 3
```

`verify.py phase 3` checks:

- `code_review.md` has `## Review 1` and `## Review 2` (or the "not needed" line), and every `### CR-` has a valid `Status:`;
- `pipeline.cli run --only <module>` exits 0 for each non-gapped code module;
- the struggle map passes C§8.

Marker: `phase-3.done`.

Resume: do not rerun a review whose section already exists; continue fixing items without `Status:`. Rebuild the struggle map only if its check fails.

## Phase 4: Verification (independent)

Goal: every number, a 30% sample of other claims, inference bases and every struggle-map claim checked by an agent that produced none of them; failures removed or fixed.

Inputs: live findings, `evidence/workspace/struggle_map.md`.

Steps:

1. For every fact-check round (here and in Phase 5): delete `agent-fact-checker.done` if present, write the round snapshot (C§9), and log `agent fact-checker | start | round <N> <kind>`. Round 1 is `initial` over all non-gapped agents.
1. Launch `fact-checker` with the round in the launch header. As it returns, run `uv run python scripts/verify.py agent fact-checker`.
   - Coverage incomplete: relaunch it in continue mode, at most 2 times per round. The second continue run is the "final continue": it records anything left as `not_checked`.
   - Contract failure twice: stop and ask the user.
   - Pass: `--mark`.
1. Write `scripts/apply_verdicts.py` per C§9. Have it reviewed (`## Review <n>`), fix what is flagged, then run it.
1. MQ and CX corrections: fix the code, have the diff reviewed (`## Review <n>`), rerun the CLI, refresh the owning agent and re-mark it. Then run a `refresh` round for that agent (C§9: every changed claim is re-checked) and rerun `apply_verdicts.py`.
1. Struggle map: drop or re-evidence every entry left without evidence-eligible ids. Re-evidence only with ids that already have a confirmed or corrected verdict.
1. Any agent with fail rate above 0.20 (C§9):
   - log `retry`, delete its marker, and relaunch it once in repair mode, with its unsupported claims as feedback and its next free id;
   - re-check and re-mark it;
   - run a `rerun` round for that agent, then apply.
   - If it is still above 0.20: log `gap` (quality), remove its lines that lack a confirmed or corrected verdict, and list it in `phase-4.done`'s `quality_gapped_agents` (no waivers).

Outputs: `evidence/workspace/verification/{input/r<N>/, selection.json, verdicts.jsonl, report.md}`, `scripts/apply_verdicts.py`, updated findings and struggle map.

Verify:

```bash
uv run python scripts/verify.py agent fact-checker && uv run python scripts/verify.py phase 4
```

`verify.py phase 4` checks:

- `selection.json` matches a recomputation from each round's snapshot;
- every selected id has an applicable verdict, or `not_checked` from a final continue run;
- every `method: page` URL is in `evidence/data/raw/fact-checker/`;
- no live claim has an applicable `unsupported` verdict;
- confirmed and corrected claims carry the matching `verdict` key;
- every struggle-map evidence id is evidence-eligible, and no entry rests only on Inference lines;
- each agent's fail rate is at most 0.20, or it has a `rerun` round and a `gap` line;
- the `apply_verdicts.py` review is complete;
- `report.md` has the C§9 headings.

Marker: `phase-4.done` with `quality_gapped_agents`, notes with the pass rate and per-agent fail rates.

Resume: take the open round from `selection.json` and `progress.md`. Relaunch a research agent under `rerun` or `refresh` if its marker is missing. Then relaunch `fact-checker` in continue mode for the open round (respecting the cap), then rerun `apply_verdicts.py` (idempotent).

## Phase 5: Broad ideation (orchestrator)

Goal: grounded profiles and a wide idea bank, cut to a shortlist of 8 to 12 whose evidence has been independently checked.

Inputs: live findings, struggle map, `evidence/workspace/verification/report.md`, `evidence/workspace/winners/winners_playbook.md`.

Steps:

1. Invoke `social-media-skills:audience-research`, `seasonal-and-moment-marketing` and `jobs-to-be-done`. Write `evidence/workspace/ideation/user_profiles.md` per C§10: 3 or 4 profiles covering Christmas to New Year, wedding season, and fog and cold in north India. Evidence is finding ids and `S` ids only, mainly `competitor-analyst`'s seasonal India lines. `voice-of-customer-miner` may be applied to evidence on disk. No source-level searching.
1. Invoke `social-media-skills:idea-generation-and-ideation`. Write `evidence/workspace/ideation/idea_bank.md` per C§10: at least 20 ideas, at least 2 per lens (waived for a gapped lens agent). Each idea names a specific Amazon product, a profile and evidence ids.
1. Merge near-duplicates and shortlist 8 to 12 ideas.
1. Run an `idea` fact-check round (Phase 4 step 1 and 2 rules) on the evidence behind the shortlist and the profiles, then run `apply_verdicts.py`.
1. Drop or re-evidence any idea or profile line that lost support, using only evidence-eligible ids. If the shortlist falls below 8, promote the next ideas and run one more `idea` round. If fewer than 8 still have support, stop and ask the user (proceed with fewer, or re-brief an agent).

Verify:

```bash
uv run python scripts/verify.py agent fact-checker && uv run python scripts/verify.py phase 5
```

Checks C§10: 3 or 4 profiles with all fields and only id evidence; 20+ ideas with all fields; lens and profile values valid; per-lens minimum met or waived; shortlist of 8 to 12; every evidence id behind the shortlist and the profiles is evidence-eligible.

Marker: `phase-5.done`.

Resume: keep files that pass their checks; extend the idea bank rather than restarting; an open `idea` round resumes as in Phase 4.

## Phase 6: Persona review panel (parallel, independent)

Goal: five independent scorings of the shortlist and a scoreboard with disagreements flagged.

Inputs: `idea_bank.md`, `user_profiles.md`, the evidence files listed in each panelist's definition.

Steps:

1. In one message, launch every panelist without a marker (launch mode from `phase-1.done`). Each writes to `evidence/workspace/panel/staging/`. Before relaunching a single panelist, move the other staged files to `data/panel_hold/` (outside `evidence/workspace/`) and restore them afterwards.
1. As each returns: `uv run python scripts/verify.py agent <panelist>`; pass → `--mark`; one relaunch, then `gap`. Apply the stop rules.
1. When every panelist is marked or gapped, move the staged files to `evidence/workspace/panel/` and re-mark each panelist so its marker names the final path.
1. Write `scripts/build_scoreboard.py` (C§12), have it reviewed, fix, run it.

Verify:

```bash
uv run python scripts/build_scoreboard.py && uv run python scripts/verify.py phase 6
```

`verify.py phase 6` checks:

- each panelist passes C§11 or is gapped;
- `judge-panelist` is marked and at most one panelist is gapped;
- `evidence/workspace/panel/staging/` is empty;
- `scoreboard.csv` has the C§12 header and one row per shortlisted idea;
- totals and flags match a recomputation;
- `disagreements.md` exists;
- the script review is complete.

Marker: `phase-6.done` with `gapped_agents`.

Resume: relaunch only panelists without a marker (moving staged files aside first); rerun the scoreboard script.

## Phase 7: Synthesis and outputs (orchestrator)

Goal: the dossier, the opportunities report, the workbook and the charts.

Inputs: all workspace outputs.

Steps:

1. Write `reading/amazon_dossier.md` per C§13, from evidence-eligible or live non-UNVERIFIED findings, with `Gap:` sections for gapped agents.
1. Invoke `dataviz`; review both charts; if a change is needed, edit the analysis code, rerun the CLI and re-review. Copy the charts to `reading/`.
1. Write `reading/opportunities.md` per C§13: top 5 to 8 in C§12 rank order, the architect's stack, the skeptic's objection with an answer, `## Top 3`, `## Panel disagreements`. Optionally invoke `press-release` for the top 3.
1. Invoke `anthropic-skills:xlsx`; write `scripts/build_workbook.py`, have it reviewed, fix, run it to produce `reading/amazon_research.xlsx`.

Verify:

```bash
uv run python scripts/verify.py phase 7
```

Checks C§13:

- dossier sections, sources or `Gap:` lines, and the Stock and Capex number-to-id rule;
- every cited `XX-NNN` id is live and eligible;
- `opportunities.md` structure (5 to 8 ideas, all ten fields);
- every workbook sheet present with a data row (gapped agents' sheets omitted);
- chart trace names: six tickers, and the capex segment values;
- the script review is complete.

Marker: `phase-7.done`.

Resume: rebuild only outputs whose check fails.

## Phase 8: Final check

Goal: prove the code reruns from a clean cache and every report holds up; summarise the run for the user.

Inputs: Phase 7 outputs, `pipeline/`, `evidence/workspace/skill_inventory.md`, every `summary.md`, `evidence/workspace/verification/report.md`, `evidence/workspace/review/code_review.md`, `evidence/workspace/panel/scoreboard.csv`.

Steps:

1. Copy `evidence/workspace/stock/*.csv` and `evidence/workspace/capex/*.csv` to `evidence/data/raw/_pre_phase8/outputs/`. Move `evidence/data/raw/market-quant/` and `evidence/data/raw/capex-analyst/` to `evidence/data/raw/_pre_phase8/` (non-gapped agents only).
1. Run the CLI (`--all`, or `--only` the non-gapped module). If both code agents are gapped, skip steps 1 to 3 and write `Skipped: both code agents gapped` under `## CLI clean run`.
   - On failure: restore the moved caches, log `fail`, retry once.
   - If it still fails: write `FAILED: <reason>` under `## CLI clean run` and continue.
1. Compare the new CSVs with the saved ones. Expected differences: none, except dividend re-adjustments and `news` attributions; record any others.
1. Copy the charts to `reading/` again, rerun `scripts/build_workbook.py`, and rerun `uv run python scripts/verify.py phase 7`.
1. Open each report and confirm by reading that every section has content and sources.
1. Write `reading/final_check.md` (C§13): CLI result and differences, report check, skills invoked and missing, failed sources, verification pass rate, rejected review findings, top 3 ideas.
1. Show the user the summary from `final_check.md`.

Verify:

```bash
uv run python scripts/verify.py phase 8
```

Checks:

- the outputs and chart of each non-gapped code agent, and the workbook, are newer than `phase-7.done`, or `## CLI clean run` starts with `FAILED:` or `Skipped:`;
- `verify.py phase 7` passes;
- `final_check.md` has its seven headings, each non-empty.

Marker: `phase-8.done`; then delete `evidence/data/raw/_pre_phase8/`.

Resume: if `evidence/data/raw/_pre_phase8/` exists, a run was interrupted. If the CLI outputs are newer than the backup, continue from step 3; otherwise restore the backup and start again from step 1.

## Phase 9: Stop for human review

Goal: a review pack readable in under 30 minutes, then a full stop.

Inputs: `reading/opportunities.md`, `reading/amazon_dossier.md`, `evidence/workspace/panel/scoreboard.csv`, `evidence/workspace/panel/disagreements.md`, `evidence/workspace/winners/winners_playbook.md`, the insider notes in `evidence/workspace/struggle_map.md`, the judge's file.

Steps:

1. Invoke `assumption-mapping` on the top ideas.
1. Write `reading/REVIEW_ME.md` per C§13:
   - reading order, with minutes per item and a total of 30 or less, naming specific dossier sections;
   - 5 to 8 open questions (risky assumptions, disagreed ideas, where insider notes could change the ranking, judge calibration if weak);
   - the blank `inputs/chosen_idea.md` template.
1. Mark, log `phase 9 | done`, and tell the user in one short message that the review pack is ready at `reading/REVIEW_ME.md`. Then stop: no build, no idea choice, no product code.

Verify:

```bash
uv run python scripts/verify.py phase 9
```

Checks: the three headings; five reading-order items in order with the recomputed total at most 30 minutes; 5 to 8 questions; all eight template fields.

Marker: `phase-9.done`.

Resume: if `phase-9.done` exists, report that the run is complete and do nothing else.

---

## Risks and known limitations

- Segment capex is dimensional XBRL, absent from `companyfacts` and `frames`. `capex-analyst` parses each filing's instance and falls back to the consolidated total.
- yfinance scrapes Yahoo; the cache and the fixed window limit the damage, and a failure becomes a gap.
- Winners data for WeMakeDevs events may be sparse; tiers 2 and 3 fill the count, and patterns need at least 3 projects.
- About 25 fetches is tight for `competitor-analyst` (now also covering seasonal India pain) and `winners-analyst`; both prefer pages that list many items.
- Two fact-check phases (about 60 and 25 fetches) are the largest single cost; continue runs are capped at 2 per round.

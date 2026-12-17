# Amazon research and ideation pipeline

Pre-work for Winter Hacks (WeMakeDevs with AWS Builder Center, Bharat Builds Tour Event 03; starts 17 Dec 2026). This repo builds and runs a research and ideation pipeline only. Do not build the hackathon product, do not choose the team's idea, and do not write product code.

- Plan: `docs/plans/2026-12-11-amazon-research/plan.md` (phases 0 to 9, verification, resume)
- Contracts: `docs/plans/2026-12-11-amazon-research/contracts.md` (every output format)
- Spec: `docs/plans/2026-12-11-amazon-research/source-prompt.md` (wins on any conflict)
- Skill inventory: `evidence/workspace/skill_inventory.md`

## Shared rules (everyone)

- Today is 11 Dec 2026, so "last 12 months" means Dec 2025 to Dec 2026. Prefer the newest sources.
- Every claim needs a URL and a date. If an agent cannot source a claim, it drops it or marks it `UNVERIFIED`.
- Financial figures come from filings or data APIs, never from memory or news summaries.
- Use only public information. Never try to get non-public Amazon information.
- An agent writes only inside its own folder (`contracts.md` section 1).
- Raw responses are cached under `evidence/data/raw/<agent>/`.
- SEC requests go through `pipeline/common.py`'s rules: the `User-Agent` stored in `.env` as `SEC_USER_AGENT`, at most 3 requests per second per process, a 10-minute pause on HTTP 403. Never print the email.
- Use free and public data sources only. No paid APIs.
- This is research for a hackathon idea, not investment advice.
- Python runs through `uv` (Python 3.11+), never `pip`. Dependencies are fixed in Phase 1; nobody runs `uv add` afterwards. Every Python entry point calls `sys.stdout.reconfigure(encoding="utf-8")` first.

## Orchestrator only: start of every session

Orchestrator (main session) only. Subagents skip this section and follow their agent definition.

1. If `evidence/workspace/checkpoints/` exists, run `uv run python scripts/verify.py status` (before Phase 1 is done: read `evidence/workspace/checkpoints/progress.md` and every `*.done` file).
1. Tell the user the last completed phase, the agents that finished and the agents still missing.
1. Resume at the first phase without a `phase-<N>.done` marker, following that phase's Resume line in the plan. In Phases 2 and 6, relaunch only agents without an `agent-<name>.done` marker.
1. Reuse everything cached in `evidence/data/raw/`; do not refetch it.
1. Never redo a phase that has a marker unless the user asks; the user deletes a marker to force a rerun.
1. If `phase-0.done` has `"approved_by_human": true`, do not ask for approval again.

## Orchestrator only: running the pipeline

Orchestrator (main session) only. Subagents skip this section and follow their agent definition.

- At most 7 research agents, launched together in Phase 2; the 5 panelists run together in Phase 6, after the research. Launch each group in one message, in the launch mode recorded in `phase-1.done` (background, or foreground if the smoke test failed). Never edit permission settings.
- Launching: try `subagent_type: <name>`; if it is not registered, launch `general-purpose` with the plan's launch header followed by the whole of `.claude/agents/<name>.md`, frontmatter included, and record `mode` in the marker.
- Research agents are split by task, panelists by viewpoint; no two research agents cover the same ground. Results travel through files; replies are at most 5 bullets plus file paths.
- The checker is never the producer: `plan-reviewer` checks the plan, `reviewer` the code and scripts, `fact-checker` the findings, the panel the ideas. While Phase 2 agents run, do not do their work.
- Gaps and stop rules: plan section "Gaps and stop rules".
- Markers: only via `uv run python scripts/verify.py phase <N> --mark` or `uv run python scripts/verify.py agent <name> --mark`, only after the checks pass. A marker never claims work that is not on disk.
- Log every start, finish, failure, retry and gap: `uv run python scripts/verify.py log "<scope>" <status> "<detail>"`.
- Keep a visible task list with one item per phase; tick each when its marker is written.
- Phase 9 writes `reading/REVIEW_ME.md` and `phase-9.done`, tells the user the review pack is ready, and stops.

## Nesting (subagents)

Nest at most one level (orchestrator, subagent, helper). At most 4 helpers per subagent, sharing its budget of about 25 web fetches; helpers write only to `evidence/workspace/<agent folder>/parts/` and never spawn agents. Without the `Agent` tool (the usual case), a subagent does its slices itself, in sequence.

## Commands

- Re-run the code-based research: `uv run python -m pipeline.cli run --all`, or `--only stock`, or `--only capex`.
- Check an agent: `uv run python scripts/verify.py agent <name>` (subagents may run this; never with `--mark`).
- Check a phase: `uv run python scripts/verify.py phase <N>`. Resume summary: `uv run python scripts/verify.py status`.

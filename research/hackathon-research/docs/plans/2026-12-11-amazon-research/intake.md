# Intake: Amazon research and ideation pipeline (pre-work for AWS Winter Hacks)

Plan id: `2026-12-11-amazon-research`. Today: 11 Dec 2026. Deadline: before 17 Dec 2026.

## Authoritative spec
`docs/plans/2026-12-11-amazon-research/source-prompt.md` is the user's full specification. It wins over anything here. Read all of it.

## What is being built
A **research and ideation pipeline**, NOT the hackathon product. Phases 0–9 as in the spec: plan → scaffold → 7 parallel research agents → code review + struggle map → independent fact-check → ideation → 5-persona panel → synthesis reports + xlsx + charts → final check → stop for human review.

## Facts established (do not re-derive)
- Working directory is empty apart from: `docs/plans/2026-12-11-amazon-research/{source-prompt.md,intake.md}`, `evidence/workspace/skill_inventory.md`, `evidence/workspace/checkpoints/progress.md`, empty `inputs/`.
- Not a git repo. No commits are part of this plan (do not plan git steps).
- Tooling present: `uv` 0.12.5, Python 3.12.1 (satisfies 3.11+). Windows 11, Git Bash + PowerShell.
- Skill inventory is done: `evidence/workspace/skill_inventory.md`. All named skills found. Read its "Extra skills" and "Environment caveats" sections and plan around the caveats (agent registration fallback, no-nesting fallback, WebFetch availability, SEC User-Agent email).
- Phase 0 approval will be recorded as `evidence/workspace/checkpoints/phase-0.done` with `"approved_by_human": true`.

## What the planner must produce (in `docs/plans/2026-12-11-amazon-research/`)
1. `plan.md` — the phased plan (Phases 0–9). For every phase: inputs, steps, exact output paths, a **verification step that can be run** (a shell/python check, e.g. file exists + non-empty + JSONL parses + required keys present), the checkpoint marker it writes, and what resume does. Include the resume protocol and the progress-log format.
2. `contracts.md` — output contracts: the `findings.jsonl` schema (with a validation snippet), `summary.md` limits, the reply format, `projects.csv` columns for `winners-analyst`, `verification/report.md` format, panelist file format, `scoreboard.csv` columns, checkpoint JSON schema.
3. `agents/` — draft definitions for all 8 research/verification agents and 5 panelists, as Claude Code agent files (YAML frontmatter `name`, `description`, `tools`; body = self-contained brief). Each names its skills (exact names from the inventory) and says to invoke them first, its write-only folder, the ~25 web-fetch cap, time window, sources, nesting rules, and the output contract. These are copied verbatim to `.claude/agents/` in Phase 1.
4. `CLAUDE.md.draft` — the shared rules from the spec.

## Constraints to honour
- Do not invent files, tools or APIs that don't exist. Free/public data only (yfinance, SEC EDGAR XBRL `companyfacts`/`frames` APIs with User-Agent, RSS feeds via feedparser).
- `market-quant` and `capex-analyst` write code under `pipeline/sources/` and `pipeline/analysis/`; `pipeline/cli.py` supports `run --all` and `--only <name>` and is run as `uv run python -m pipeline.cli`.
- Never two research agents on the same ground: state each agent's boundary explicitly (e.g. product-mapper = launches; eng-blog-miner = stated engineering pain; competitor-analyst = relative position; deals-analyst = M&A/investments).
- Checker ≠ producer everywhere.
- Keep the plan usable: concise, no filler.

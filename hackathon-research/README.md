# Hackathon research

Winter Hacks Amazon research pipeline (WeMakeDevs with AWS Builder Center, Bharat Builds Tour, event 03). This repo is the research run. It does not choose the team's idea and it is not a build plan.

## Teammates

Start with [reading/REVIEW_ME.md](reading/REVIEW_ME.md). That file is the reading order for the dossier, the ranked ideas, and the panel scoreboard.

## Agents

Start with [CLAUDE.md](CLAUDE.md), then the plan and contracts in [docs/plans/2026-12-11-amazon-research/](docs/plans/2026-12-11-amazon-research/).

Fetched pages and filings are in `evidence/data/raw/`. Findings, the panel, and the verification report are in `evidence/workspace/`.

## Layout

| Path | What it is |
|---|---|
| `reading/` | Review pack: dossier, opportunities, final check, workbook, charts |
| `evidence/workspace/` | Findings, panel, verification, checkpoints |
| `evidence/data/raw/` | Cached SEC, price, and page responses |
| `pipeline/` | Code that rebuilds the stock and capex outputs |
| `scripts/` | `verify.py`, the workbook build, the scoreboard build |
| `docs/plans/2026-12-11-amazon-research/` | Plan, contracts, and the spec |
| `.claude/agents/` | Agent definitions |
| `inputs/chirag_notes.md` | Empty insider-notes template |

## Run

Python is 3.11+, through `uv`. From the repo root:

```
uv run python scripts/verify.py status
uv run python -m pipeline.cli run --all
```

SEC requests need a local `.env` file with `SEC_USER_AGENT` set to a contact address. That file stays untracked. Do not print the address.

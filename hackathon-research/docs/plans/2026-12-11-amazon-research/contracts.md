# Output contracts: Amazon research pipeline

Plan id `2026-12-11-amazon-research`. Every file the pipeline produces has a contract here. `scripts/verify.py` (Phase 1) implements these checks; if this file and the script disagree, this file wins and the script is fixed.

## 1. Conventions

- Today is 2026-12-11. Dates are ISO (`YYYY-MM-DD`); timestamps are UTC `YYYY-MM-DDTHH:MM:SSZ`.
- Files are UTF-8. Every Python entry point (`pipeline/cli.py`, every script under `scripts/`, any script an agent writes) calls `sys.stdout.reconfigure(encoding="utf-8")` first, because the Windows console default (cp1252) crashes on `₹`.
- CSV: header row, `,` separator, quote any field containing `,` or `"`, `;` for lists inside a cell. Missing values: `unknown` in CSV and markdown, `""` in JSON.
- Paths are relative to the repo root, forward slashes.
- "Gapped agent": a research agent listed in `phase-2.done`'s `gapped_agents` (section 15). Rules below that depend on an agent are waived when it is gapped, where stated. Phase 4 quality gaps (`quality_gapped_agents`) trigger no waivers.

### Write boundaries

| Writer | May write | Raw cache |
|---|---|---|
| `product-mapper` | `evidence/workspace/products/` | `evidence/data/raw/product-mapper/` |
| `eng-blog-miner` | `evidence/workspace/eng_blogs/` | `evidence/data/raw/eng-blog-miner/` |
| `deals-analyst` | `evidence/workspace/deals/` | `evidence/data/raw/deals-analyst/` |
| `market-quant` | `evidence/workspace/stock/`, `pipeline/sources/stock.py`, `pipeline/analysis/stock_analysis.py` | `evidence/data/raw/market-quant/` |
| `capex-analyst` | `evidence/workspace/capex/`, `pipeline/sources/edgar.py`, `pipeline/analysis/capex.py` | `evidence/data/raw/capex-analyst/` |
| `competitor-analyst` | `evidence/workspace/competitors/` | `evidence/data/raw/competitor-analyst/` |
| `winners-analyst` | `evidence/workspace/winners/` | `evidence/data/raw/winners-analyst/` |
| `fact-checker` | `evidence/workspace/verification/` except `input/` | `evidence/data/raw/fact-checker/` |
| each panelist | `evidence/workspace/panel/staging/<panelist-name>.md` only | none |
| helper of a parent agent | `evidence/workspace/<parent folder>/parts/` only | `parts/raw/` |
| orchestrator | everything else, including `evidence/workspace/verification/input/`, `evidence/workspace/panel/*.md`, `evidence/workspace/panel/scoreboard.csv` | none |

Agents never write markers, never edit another agent's files, never run `uv add`.

## 2. `findings.jsonl` (every research agent)

One JSON object per line, exactly these eight string keys:

| Key | Rule |
|---|---|
| `id` | `<PREFIX>-NNN`. Prefixes: `PM` product-mapper, `EB` eng-blog-miner, `DL` deals-analyst, `MQ` market-quant, `CX` capex-analyst, `CA` competitor-analyst, `WA` winners-analyst |
| `claim` | One self-contained factual statement. Starts with `UNVERIFIED:` and a space if it could not be sourced |
| `category` | `<kind>:<domain>`, kind from the agent's list below, domain from the domain list |
| `internal_or_external` | `internal` (used by Amazon staff or operations), `external` (customer-, seller-, developer- or advertiser-facing), or `n/a` (not allowed for `product-mapper`) |
| `evidence_url` | `http(s)` URL of the page or API response showing the claim; `""` only for `UNVERIFIED:` claims |
| `source_date` | Publication date of the evidence, `YYYY-MM-DD` or `YYYY-MM` (a real calendar date). For computed figures: data as-of date or filing date. `""` only for `UNVERIFIED:` claims |
| `confidence` | `high`, `medium` or `low`; `UNVERIFIED:` claims are `low` |
| `notes` | Free text. Analysis lines start `Inference: from <ids>` (see below). `India: ...` marks India relevance. Code agents name the output file the figure comes from. `group: <name>` where section 6 asks for it |

Kinds per agent:

| Agent | Allowed kinds |
|---|---|
| `product-mapper` | `launch`, `expansion`, `announcement`, `deprecation` |
| `eng-blog-miner` | `pain_point`, `scaling_problem`, `internal_tool`, `practice` |
| `deals-analyst` | `acquisition`, `investment`, `partnership`, `gap_signal` |
| `market-quant` | `return`, `drawdown`, `earnings_move`, `large_move` |
| `capex-analyst` | `capex`, `tech_infra`, `segment_mix`, `trend` |
| `competitor-analyst` | `ahead`, `behind`, `parity`, `white_space`, `user_pain` |
| `winners-analyst` | `winner`, `pattern`, `loss_reason`, `rubric` |

Domains: `cloud`, `ai`, `retail`, `logistics`, `ads`, `devices`, `assistants`, `media`, `payments`, `health`, `devtools`, `internal_ops`, `finance`, `hackathon`, `other`.

Rules:

- Inference lines: a claim that is analysis rather than a stated fact (every `gap_signal`, `white_space` and `pattern` line, and any other) has `notes` starting `Inference: from <ids>`, listing `;`-separated ids of sourced, non-Inference lines in the same file that it rests on.
- Stable ids: on any retry, refresh or rerun, a retained claim keeps its id, a removed id is never reused, and new claims are numbered from the "next free id" given in the launch prompt. Next free id = 1 + the highest number for that prefix across the live file, every `evidence/workspace/verification/input/r<N>/` snapshot and `verdicts.jsonl`; `verify.py status` prints it per agent.
- At most 20% of lines may be `UNVERIFIED:`. Minimums (section 6) count only the other lines.
- In Phases 4 and 5 the orchestrator may add `verdict` (`confirmed` or `corrected`) and `verdict_ref` (`<claim_id>@<round>`). No other extra keys.

Example line:

```json
{"id": "DL-004", "claim": "Inference: <bet the deal reveals>.", "category": "gap_signal:ai", "internal_or_external": "n/a", "evidence_url": "https://www.aboutamazon.com/news/...", "source_date": "2026-03-02", "confidence": "medium", "notes": "Inference: from DL-002; DL-003"}
```

### Validation snippet

`scripts/verify.py` imports or copies this. Run a check with `uv run python scripts/verify.py agent <name>`.

```python
"""Validate one agent's findings.jsonl against contracts.md section 2."""
import datetime
import json
import re

REQUIRED = ("id", "claim", "category", "internal_or_external",
            "evidence_url", "source_date", "confidence", "notes")
ORCHESTRATOR_KEYS = {"verdict", "verdict_ref"}
PREFIX = {"product-mapper": "PM", "eng-blog-miner": "EB", "deals-analyst": "DL",
          "market-quant": "MQ", "capex-analyst": "CX",
          "competitor-analyst": "CA", "winners-analyst": "WA"}
KINDS = {
    "product-mapper": {"launch", "expansion", "announcement", "deprecation"},
    "eng-blog-miner": {"pain_point", "scaling_problem", "internal_tool", "practice"},
    "deals-analyst": {"acquisition", "investment", "partnership", "gap_signal"},
    "market-quant": {"return", "drawdown", "earnings_move", "large_move"},
    "capex-analyst": {"capex", "tech_infra", "segment_mix", "trend"},
    "competitor-analyst": {"ahead", "behind", "parity", "white_space", "user_pain"},
    "winners-analyst": {"winner", "pattern", "loss_reason", "rubric"},
}
DOMAINS = {"cloud", "ai", "retail", "logistics", "ads", "devices", "assistants",
           "media", "payments", "health", "devtools", "internal_ops", "finance",
           "hackathon", "other"}
DATE = re.compile(r"\d{4}-\d{2}(-\d{2})?")
BASES = re.compile(r"Inference: from ([A-Z]{2}-\d{3}(?:; ?[A-Z]{2}-\d{3})*)")
INFERENCE_KINDS = {"gap_signal", "white_space", "pattern"}


def valid_date(s):
    if not DATE.fullmatch(s):
        return False
    try:
        datetime.date.fromisoformat(s if len(s) == 10 else s + "-01")
        return True
    except ValueError:
        return False


def base_ids(notes):
    m = BASES.match(notes)
    return re.split(r"; ?", m.group(1)) if m else []


def validate_findings(path, agent):
    """Return (errors, records)."""
    errors, records, seen = [], [], set()
    with open(path, encoding="utf-8") as fh:
        lines = fh.read().splitlines()
    for n, line in enumerate(lines, 1):
        if not line.strip():
            continue
        try:
            rec = json.loads(line)
        except json.JSONDecodeError as exc:
            errors.append(f"line {n}: not JSON ({exc.msg})")
            continue
        if not isinstance(rec, dict):
            errors.append(f"line {n}: not a JSON object")
            continue
        missing = [k for k in REQUIRED if k not in rec]
        extra = set(rec) - set(REQUIRED) - ORCHESTRATOR_KEYS
        if missing or extra:
            errors.append(f"line {n}: missing {missing}, extra {sorted(extra)}")
            continue
        if not all(isinstance(rec[k], str) for k in REQUIRED):
            errors.append(f"line {n}: every value must be a string")
            continue
        rid = rec["id"]
        if not re.fullmatch(rf"{PREFIX[agent]}-\d{{3}}", rid):
            errors.append(f"line {n}: bad id {rid!r}")
        if rid in seen:
            errors.append(f"line {n}: duplicate id {rid}")
        seen.add(rid)
        kind, _, domain = rec["category"].partition(":")
        if kind not in KINDS[agent] or domain not in DOMAINS:
            errors.append(f"{rid}: bad category {rec['category']!r}")
        allowed_io = {"internal", "external"} | ({"n/a"} if agent != "product-mapper" else set())
        if rec["internal_or_external"] not in allowed_io:
            errors.append(f"{rid}: bad internal_or_external")
        if rec["confidence"] not in {"high", "medium", "low"}:
            errors.append(f"{rid}: bad confidence")
        if "verdict" in rec and rec["verdict"] not in {"confirmed", "corrected"}:
            errors.append(f"{rid}: bad verdict")
        if not rec["claim"].strip():
            errors.append(f"{rid}: empty claim")
        if rec["claim"].startswith("UNVERIFIED:"):
            if rec["confidence"] != "low":
                errors.append(f"{rid}: UNVERIFIED claims must have confidence low")
        else:
            if not rec["evidence_url"].startswith(("http://", "https://")):
                errors.append(f"{rid}: evidence_url must be an http(s) URL")
            if not valid_date(rec["source_date"]):
                errors.append(f"{rid}: source_date must be a real YYYY-MM-DD or YYYY-MM")
        records.append(rec)
    by_id = {r["id"]: r for r in records}
    for r in records:
        is_inference = r["notes"].startswith("Inference:")
        if r["category"].partition(":")[0] in INFERENCE_KINDS and not is_inference:
            errors.append(f"{r['id']}: this kind needs notes starting 'Inference: from <ids>'")
        if is_inference:
            bases = base_ids(r["notes"])
            bad = [b for b in bases if b not in by_id or b == r["id"]
                   or by_id[b]["claim"].startswith("UNVERIFIED:")
                   or by_id[b]["notes"].startswith("Inference:")]
            if not bases or bad:
                errors.append(f"{r['id']}: Inference bases must be existing sourced, non-Inference ids")
    unverified = sum(r["claim"].startswith("UNVERIFIED:") for r in records)
    if records and unverified > 0.2 * len(records):
        errors.append(f"{unverified} of {len(records)} lines are UNVERIFIED (max 20%)")
    if not records:
        errors.append("no findings")
    return errors, records
```

`UNVERIFIED:` claims are never fact-checked and never cited as evidence.

## 3. `summary.md` (every research agent)

- About 400 words; `verify.py` fails it above 450 (whitespace-split count).
- Exactly these `##` headings, in order: `## Takeaways`, `## Gaps`, `## Failed sources`, `## Skills invoked`.
- `## Gaps`: scope not covered, plus "nesting unavailable", "Playwright unavailable" or helper outcomes where relevant.
- `## Failed sources`: URL and reason (blocked, JS-only, 404, paywall, throttled), or `none`.
- `## Skills invoked`: each skill named in the agent definition with `invoked` or `fallback: <what was done instead>`.

## 4. Reply format (every subagent and helper)

```text
- <bullet 1>
- ... (5 bullets at most)
Files:
- <path>
```

No tables, no pasted findings.

## 5. Raw cache

- `pipeline/common.py`'s cached GET stores each response body under `evidence/data/raw/<agent>/` and appends `{"url", "path", "fetched_at"}` to `evidence/data/raw/<agent>/_index.jsonl`. All sec.gov access goes through it (or a private helper that follows section 7); no `curl`, no WebFetch on sec.gov.
- The yfinance download is stored as a CSV under `evidence/data/raw/market-quant/` (yfinance exposes no response body).
- Web agents store one file per fetched page: `evidence/data/raw/<agent>/<NNN>-<slug>.md` whose first three lines are `url: <URL>`, `fetched_at: <timestamp>`, `tool: WebFetch|playwright`, then the text relied on. Helpers use `parts/raw/` in the same format.
- Before fetching, look up the URL in the cache (`url:` lines, `_index.jsonl`) and reuse a hit. URLs are compared after removing any `#fragment` and trailing `/`.

## 6. Agent-specific outputs and minimums

An output is "thin" (one repair retry, plan Phase 2) if it misses a minimum. Minimums count non-`UNVERIFIED` lines only.

Cache coverage (web agents `product-mapper`, `eng-blog-miner`, `deals-analyst`, `competitor-analyst`, `winners-analyst`): at least 80% of distinct `evidence_url` values appear in the agent's own cache (section 5).

| Agent | Extra required files | Minimums |
|---|---|---|
| `product-mapper` | none | 25 findings; both `internal` and `external`; 80% of `source_date` in 2025-12-11..2026-12-11 |
| `eng-blog-miner` | none | 20 findings from at least 4 of the 6 source groups below |
| `deals-analyst` | none | 10 findings; at least one `gap_signal`; at least one `evidence_url` on `sec.gov` |
| `market-quant` | section 6 stock files; its two code files | 8 findings; 6 tickers in `metrics.csv`; `uv run python -m pipeline.cli run --only stock` exits 0 |
| `capex-analyst` | section 6 capex files; its two code files | 8 findings; 4 distinct fiscal quarters; `uv run python -m pipeline.cli run --only capex` exits 0 |
| `competitor-analyst` | `matrix.csv` | 24 findings; domains `cloud`, `retail`, `media`, `assistants`, `devices`, `ads` all present; 6 seasonal India lines (below) |
| `winners-analyst` | `projects.csv`, `winners_playbook.md` | 15 to 25 project rows; 10 findings; playbook rules below |

### eng-blog-miner source groups

A line's group is the first prefix that matches its `evidence_url` (scheme and `www.` removed); otherwise the `group: <name>` tag in `notes`; otherwise none.

| Group | URL prefix |
|---|---|
| `architecture_blog` | `aws.amazon.com/blogs/architecture/` |
| `opensource_blog` | `aws.amazon.com/blogs/opensource/` |
| `builders_library` | `aws.amazon.com/builders-library/` |
| `amazon_science` | `amazon.science/` |
| `whats_new` | `aws.amazon.com/about-aws/whats-new/` |
| `reinvent` | `reinvent.awsevents.com/` (YouTube session videos and recaps need `group: reinvent`) |

### competitor-analyst seasonal India lines

At least 6 `user_pain` lines about winter or festive pain of Indian users of Amazon or its competitors, each with `India: seasonal (<scenario>)` in `notes`, scenario `christmas_new_year`, `wedding_season`, `fog_cold_north` or `other_festive`, covering at least 2 of the first three.

### `evidence/workspace/stock/` (market-quant)

Window: 2025-12-10 to 2026-12-10 inclusive (the last fully closed US session before Phase 2), fixed in `pipeline/common.py`. yfinance's `end` is exclusive, so it is passed as 2026-12-11. Tickers: `AMZN`, `MSFT`, `GOOGL`, `META`, `WMT`, `SHOP`.

| File | Required columns or content |
|---|---|
| `prices.csv` | `date, ticker, adj_close` |
| `metrics.csv` | `ticker, start_date, end_date, total_return, max_drawdown, drawdown_peak_date, drawdown_trough_date, ann_volatility` (decimals, e.g. `0.123`) |
| `large_moves.csv` | `date, ticker, daily_return, peer_avg_return, threshold, event, event_type, event_url, confidence`; `event_type` is `earnings`, `filing`, `news`, `market_wide` or `unexplained`; every AMZN large move listed, peer rows optional |
| `earnings_moves.csv` | `ticker, announcement_date, release_time_et, reaction_date, reaction_return, source, source_url`; AMZN rows required, peers optional. Reaction day: same session if released before 09:30 ET or during the session, next session if after 16:00 ET, using the 8-K `acceptanceDateTime` from the SEC submissions API |
| `amzn_vs_peers.html` | Plotly, rebased to 100 at window start, one trace per ticker named exactly as the ticker, AMZN emphasised, opens offline |

### `evidence/workspace/capex/` (capex-analyst)

`capex_quarterly.csv` columns: `fiscal_quarter` (`YYYYQn`), `period_start`, `period_end`, `metric` (`capex_total`, `pe_additions`, `tech_infra`), `segment` (`total`, `north_america`, `international`, `aws`, `corporate`, `other`), `value_usd`, `basis` (`reported`, `derived_ytd`, `derived_fy`), `concept`, `accession`, `source_url`. Latest 4 to 8 fiscal quarters filed by 2026-12-11. Every year-to-date fact, segment additions included, is quarterised by differencing; Q4 = fiscal year minus nine months.

`capex_by_segment.html`: Plotly chart of `pe_additions` per quarter, one trace per segment value present in the CSV, each named exactly as that value (or a single `total` trace of `capex_total`, said in the title, if the split is unavailable); opens offline.

### `evidence/workspace/competitors/matrix.csv`

Columns: `category` (one of the six domains), `dimension`, `competitor`, `amazon_position` (`ahead`, `behind`, `parity`, `unclear`), `evidence_ids` (`;`-separated `CA-` ids that exist).

### `evidence/workspace/winners/projects.csv`

| Column | Values |
|---|---|
| `project_id` | `W01` to `W25` |
| `project_name`, `event`, `placing`, `idea_one_line`, `notes` | text |
| `event_date` | `YYYY-MM` or `unknown` |
| `source_tier` | `1` WeMakeDevs incl. earlier Bharat Builds Tour events, `2` AWS-sponsored student events, `3` comparable AWS/GenAI hackathons |
| `aws_services`, `oss_tools` | `;`-separated, or `none` |
| `aws_centrality` | `core`, `supporting`, `token`, `none` |
| `existing_or_new` | `existing` or `new` |
| `existing_product` | name or `n/a` |
| `ui_polish` | `rough_prototype`, `clean`, `production_like`, `unknown` |
| `demo_format` | e.g. `screen_recording`, `live_demo`, `slides_plus_demo`, `talking_head_plus_demo`, `unknown` |
| `demo_length_sec`, `team_size` | integer or `unknown` |
| `deployment` | `live`, `local`, `unknown` |
| `repo_url`, `demo_url` | URL or `unknown` |
| `evidence_url` | required URL of the winner announcement or gallery page |

### `evidence/workspace/winners/winners_playbook.md`

- About 600 words; fails above 700.
- Headings in order: `## Recurring patterns`, `## Winners vs honorable mentions`, `## How much AWS is enough`, `## First 20 seconds of winning demos`, `## Why projects lose`, `## Rubric notes for judge-panelist`.
- Patterns `P1`, `P2`, ... each end with `(n/N)`, N = rows in `projects.csv`, n at least 3.
- Rubric notes `R1` to `R8` (5 to 8), each with `(n/N)` or a cited organiser or judge URL.

## 7. CLI and shared code (`pipeline/`)

- `uv run python -m pipeline.cli run --all` runs `stock` then `capex`; `--only stock` or `--only capex` runs one; `--help` works. When a code agent is gapped, phases run `--only` for the other module instead of `--all`.
- `pipeline/cli.py` (orchestrator) calls `pipeline.sources.stock.fetch()` then `pipeline.analysis.stock_analysis.run()` for `stock`, and `pipeline.sources.edgar.fetch()` then `pipeline.analysis.capex.run()` for `capex`.
- `fetch() -> list[pathlib.Path]` reuses the cache and downloads only what is missing; `run() -> list[pathlib.Path]` reads only the cache and returns the outputs written.
- Exit codes: `0` all requested sources succeeded; `1` at least one failed (others still run); `2` a requested module does not exist.
- `pipeline/common.py` (orchestrator) provides: repo paths; window constants (stock 2025-12-10 to 2026-12-10 inclusive); `SEC_USER_AGENT` from the environment or `.env`; the cached GET of section 5. For sec.gov it sends `SEC_USER_AGENT`, allows at most 3 requests per second per process (three agents may run at once; SEC's limit is 10 per IP), backs off on 429 and 5xx, and treats 403 as throttling: it pauses all SEC calls for 10 minutes, logs that to stderr, then retries once.
- Code agents do not edit `common.py`. If they need something it lacks, they write a private helper in their own module that keeps the same SEC rules; the orchestrator moves it into `common.py` in Phase 3.
- News RSS results are cached like any response. Phase 8 differences in `news` attributions are expected and recorded, not failures.

## 8. `evidence/workspace/struggle_map.md` (orchestrator, Phase 3)

```markdown
# Struggle map

Built: 2026-12-12 from findings of <agents>. Verified in Phase 4: <yes|no>.

## S01 — <short title>

- Area: <domain>
- Struggle: <one or two sentences>
- Evidence: EB-004, CA-011
- Amazon addressing: partly — PM-017
- Confidence: medium

## Insider notes

- source: insider (unverified) — <note> (relates to S03)
```

Rules: at least 8 entries; every `Evidence:` id is live and not `UNVERIFIED:`; an entry may not rest only on `Inference:` lines; `Amazon addressing:` starts with `yes`, `partly`, `no` or `unknown`; `## Insider notes` holds tagged notes or `_No insider notes yet (inputs/chirag_notes.md is empty)._` (empty = no non-blank lines other than headings and HTML comments). After Phase 4 every `Evidence:` id is evidence-eligible (section 9).

## 9. Verification (`fact-checker`, Phases 4 and 5)

### Rounds and snapshots

Each fact-check round N has an orchestrator snapshot in `evidence/workspace/verification/input/r<N>/`: `<agent>.jsonl` copies of the live findings it covers and `struggle_map.md`; an `idea` round also gets `idea_bank.md` and `user_profiles.md`. Round kinds: `initial` (Phase 4, all agents), `rerun` (Phase 4, agents re-run after a fail rate above 0.20), `refresh` (Phase 4, `market-quant` or `capex-analyst` after a code fix and refresh), `idea` (Phase 5). `rerun` and `refresh` select like `initial`, for the named agent only.

### Selection (deterministic; `verify.py` recomputes it)

```python
import hashlib
import math
import random
import re

MONTH = (r"(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?"
         r"|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?")
STRIP = re.compile(
    r"\b\d{4}-\d{2}(-\d{2})?\b"                                         # ISO dates
    r"|\b\d{1,2}(?:st|nd|rd|th)?\s+" + MONTH + r"(?:,?\s+(?:19|20)\d{2})?\b"  # 26 February 2026
    r"|\b" + MONTH + r"\s+\d{1,2}(?:st|nd|rd|th)?\b(?:,?\s+(?:19|20)\d{2}\b)?"  # Dec 2, 2025
    r"|\b\d{4}Q[1-4]\b"                                                 # 2026Q3
    r"|\b(19|20)\d{2}\b"                                                # years
    r"|\b\d+(\.\d+){2,}\b"                                              # dotted versions 1.2.3
    r"|\b(?!(?:USD|INR|Rs)\d)[A-Za-z][\w+-]*\d[\w.+-]*")                # S3, EC2, Graviton4, Q3, p99; not USD4, Rs500
ALWAYS_NUMERIC = {"market-quant", "capex-analyst"}


def is_numeric(claim):
    return re.search(r"\d", STRIP.sub(" ", claim)) is not None


def claim_sha(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:12]


def select(agent, records, struggle_ids):
    """initial and rerun rounds: records = snapshot lines of one agent."""
    live = {r["id"]: r for r in records if not r["claim"].startswith("UNVERIFIED:")}
    numeric = sorted(i for i, r in live.items()
                     if agent in ALWAYS_NUMERIC or is_numeric(r["claim"]))
    pool = sorted(i for i in live if i not in set(numeric))
    sample = sorted(random.Random(f"2026-12-11:{agent}").sample(pool, math.ceil(0.3 * len(pool))))
    struggle = sorted(i for i in struggle_ids if i in live)
    chosen = set(numeric) | set(sample) | set(struggle)
    bases = {b for i in chosen for b in base_ids(live[i]["notes"]) if b in live}  # base_ids: section 2
    return {"numeric": numeric, "sample": sample, "struggle_map": struggle,
            "inference_base": sorted(bases - chosen)}
```

`idea` round selection: every finding id in the `Evidence:` of the shortlisted ideas (an `S` id expands to that entry's `Evidence:` ids) and of every profile in `user_profiles.md`.

In every round, a selected id whose current text already has an applicable `confirmed`, `corrected` or `unsupported` verdict is carried over, not re-checked. An id whose latest applicable verdict is `not_checked` is selected again.

### Verdicts

`evidence/workspace/verification/verdicts.jsonl`, appended one line per claim as soon as it is decided:

```json
{"claim_id": "PM-003", "claim_sha": "1a2b3c4d5e6f", "agent": "product-mapper", "round": 1, "reasons": ["numeric"], "verdict": "corrected", "original_claim": "...", "corrected_claim": "...", "checked_url": "https://...", "checked_source_date": "2026-10-02", "checked_at": "2026-12-12T10:02:11Z", "method": "page", "note": "page says X, not Y"}
```

- `reasons` ⊆ `numeric`, `sample`, `struggle_map`, `inference_base`, `idea`. `method` is `page`, `filing`, `api` or `search`.
- `verdict`: `confirmed`, `corrected`, `unsupported`, or `not_checked` (allowed only in the final permitted continue run of a round, with the reason in `note`).
- A page no tool can reach is `unsupported` with `note` starting `unreachable`.
- An `Inference:` line is `confirmed` if its base facts hold and the inference is a fair reading of them; otherwise `unsupported`.
- Price figures that differ only because Yahoo re-adjusted for a later dividend are `confirmed`, with a note.
- `corrected_claim` and `checked_source_date` are required for `corrected`, else `""`.
- Every `method: page` verdict's `checked_url` must appear in `evidence/data/raw/fact-checker/`.

A verdict applies to a live claim when `claim_sha(claim)` equals its `claim_sha`, or the verdict is `corrected` and the claim equals `corrected_claim` (for MQ and CX: contains every number in `corrected_claim`). The latest applicable round wins.

Evidence-eligible id: live, not `UNVERIFIED:`, and its applicable verdict is `confirmed` or `corrected`.

### Applying verdicts (`scripts/apply_verdicts.py`, idempotent)

Acts only when the verdict applies:

- `confirmed`: add `verdict` and `verdict_ref`.
- `corrected` (not MQ or CX): set `claim` to `corrected_claim`, `evidence_url` to `checked_url`, `source_date` to `checked_source_date`, and add both keys.
- `corrected` (MQ or CX): leave the text. The orchestrator fixes the code, reruns the CLI and refreshes the owning agent (same ids); the keys are added once the claim contains the corrected figures.
- `unsupported`: remove the line.
- `not_checked`: leave the line; it is not evidence-eligible.

### Fail rate

Per agent, over verdicts applying to its latest snapshot: unsupported (excluding `unreachable`) divided by confirmed + corrected + unsupported (excluding `unreachable`). Above 0.20 triggers one rerun (plan Phase 4).

### `evidence/workspace/verification/selection.json`

```json
{"rounds": [{"round": 1, "kind": "initial", "selected": {"product-mapper": {"numeric": ["PM-003"], "sample": ["PM-001"], "struggle_map": ["PM-017"], "inference_base": [], "idea": []}}}]}
```

### `evidence/workspace/verification/report.md`

```markdown
# Verification report

Rounds: 1-2 · Checked: 112 · Confirmed 90 · Corrected 12 · Unsupported 8 · Unreachable 2 · Not checked 0 · Pass rate 92.7% (confirmed + corrected over checked, unreachable excluded)

## Method

## Per-agent results

| agent | checked | confirmed | corrected | unsupported | unreachable | fail rate | rerun needed |
|---|---|---|---|---|---|---|---|

## Claims

| claim_id | round | reasons | verdict | correction or note | checked_url |
|---|---|---|---|---|---|

## Unreachable

## Zombie stats and made-up citations

## Not checked
```

Empty sections say `none`. The report covers all rounds, the latest applicable verdict per claim winning.

## 10. Ideation files (orchestrator, Phase 5)

`evidence/workspace/ideation/user_profiles.md`: 3 or 4 sections `## P1 — <label>` to `## P4 — <label>`, each with bullets `Scenario:`, `Who:`, `Winter or festive job:`, `Pains:`, `Amazon touchpoints today:`, `Evidence:`. `Evidence:` lists only finding ids and `S` ids, all evidence-eligible after the `idea` round.

`evidence/workspace/ideation/idea_bank.md`:

```markdown
# Idea bank

## Ideas

### I01 — <title>

- Product: <specific Amazon product> (internal|external)
- Profile: P2
- Lens: own_pain
- Evidence: S03, EB-012
- Problem: <one sentence>
- Idea: <two or three sentences>
- AWS (first guess): <services>

## Merged duplicates

- I07 merged into I02: <reason>

## Shortlist for panel

I02, I05, I09, ...
```

Rules: at least 20 ideas; `Profile:` names an existing profile; every `Evidence:` id is an `S` id or a live, non-`UNVERIFIED` finding id; the shortlist holds 8 to 12 existing ids; after the `idea` round every evidence id behind a shortlisted idea (S ids expanded) is evidence-eligible.

Lenses and the agent whose evidence they need (the 2-ideas-per-lens minimum is waived when that agent is gapped):

| Lens | Evidence agent |
|---|---|
| `own_pain` | `eng-blog-miner` |
| `competitor_gap` | `competitor-analyst` |
| `capex_bet` | `capex-analyst` |
| `minions_internal_tool` | `eng-blog-miner` |
| `winter_user_need` | `competitor-analyst` (seasonal India lines) |

## 11. Panelist files

Each panelist writes `evidence/workspace/panel/staging/<panelist-name>.md`; the orchestrator moves all of them to `evidence/workspace/panel/<panelist-name>.md` once every panelist is marked or gapped, then re-marks each panelist so its marker names the final path. `verify.py agent <panelist>` checks the staging file if it exists, otherwise the final one.

```markdown
# <panelist-name>

Shortlist scored: I02, I05, I09

## Scores

<one fenced block tagged csv>

## Top 3

1. I05 — <one line>
1. I02 — <one line>
1. I09 — <one line>

## Evidence checks

- EB-012: opened <URL>; holds | weak | broken — <one line>

## Skills invoked

- social-media-skills:content-research-and-sourcing — invoked | fallback: ...
```

The csv block has header `idea_id,criterion,score,reason,evidence_ref,evidence_check`: one row per shortlisted idea per criterion of that panelist, including `overall`. `score` is an integer 1 to 5, 5 always best for the idea. `evidence_check` is `ok`, `weak`, `broken` or `not_checked`.

| Panelist | Criteria (exact names) | Extra rule or section |
|---|---|---|
| `judge-panelist` | `idea_impact`, `built_on_aws`, `design_usability`, `likely_execution`, `demo_appeal`, `overall` | `evidence_ref` cites existing playbook ids (`P3`, `R2`) and/or `projects.csv` ids (`W07`), `;`-separated. `none` is allowed only with score 3 and reason `no calibration evidence` |
| `amazon-pm-panelist` | `problem_real`, `gap_open` (5 = Amazon is not already solving it), `amazon_would_care`, `overall` | none |
| `aws-architect-panelist` | `stack_fit`, `buildable` (4 students, 3.5 days), `low_risk` (5 = low risk), `overall` | `## Suggested stack`: `- I05: <services>; risky parts: <...>` for every shortlisted idea |
| `vc-skeptic-panelist` | `so_what`, `differentiation`, `survives_objection` (5 = objection is weak), `overall` | `## Strongest objection`: `- I05: <objection>` for every shortlisted idea |
| `user-panelist` | `would_use_P1` ... `would_use_P4` (one per existing profile, each scored as that profile), `overall` (as the idea's target profile) | none |

## 12. `evidence/workspace/panel/scoreboard.csv` and `disagreements.md` (orchestrator, Phase 6)

`scoreboard.csv`, one row per shortlisted idea, columns in this order (one header line in the file; wrapped here):

```text
idea_id,title,product,internal_or_external,profile,lens,
judge_idea_impact,judge_built_on_aws,judge_design_usability,judge_likely_execution,judge_demo_appeal,
pm_problem_real,pm_gap_open,pm_amazon_would_care,
arch_stack_fit,arch_buildable,arch_low_risk,
vc_so_what,vc_differentiation,vc_survives_objection,
user_would_use_P1,user_would_use_P2,user_would_use_P3,user_would_use_P4,user_would_use_target,
overall_judge,overall_pm,overall_arch,overall_vc,overall_user,
total,overall_mean,top3_votes,overall_spread,audience_spread,disagreement_flag
```

- `user_would_use_target` = the `would_use` score of the idea's own profile; a missing profile's column is blank.
- `total` = the 14 judge, PM, architect and VC criteria plus `user_would_use_target` (15 scores, max 75; `overall_*` excluded). A gapped panelist's columns are blank and `total` sums the rest.
- `overall_mean` = mean of available `overall_*`, 2 decimals. `top3_votes` = panelists listing the idea in `## Top 3`.
- `overall_spread` = max minus min of the available `overall_*`; `disagreement_flag` = `yes` if `overall_spread >= 3`, else `no`.
- `audience_spread` = max minus min of `user_would_use_P1..P4`. It shows how broad the audience is and never sets the flag.
- Rank order: `total` desc, `overall_mean` desc, `top3_votes` desc.

`disagreements.md`: one `## I05 — <title>` section per flagged idea with the five `overall` scores and each panelist's one-line reason; or the single line `No idea had a spread of 3 or more.`

## 13. Reports (orchestrator, Phases 7 to 9)

- `reading/amazon_dossier.md`: `##` sections `Products`, `Engineering blogs`, `Deals`, `Stock`, `Capex`, `Competitors`, `Struggle map`, in order. Each ends with `### Sources` listing at least one URL, except a gapped agent's section, which holds a `Gap: <reason>` line instead. In `Stock` and `Capex`, every number is followed by its finding id, e.g. `12.3% (MQ-002)`, and the same number string appears in that finding's claim. The rule applies only to prose lines above `### Sources`. Before counting, remove URLs (`https?://\S+` and markdown link targets `\]\([^)]*\)`) and SEC form names (`\b\d{1,2}-[A-Z]\b`, e.g. `10-Q`, `8-K`). A "number" is then a digit sequence left on the line after the C§9 `STRIP`, so dates, years, quarters and product names are exempt; write counts and durations in words ("six tickers", "one-year return").
- `reading/opportunities.md`: 5 to 8 sections `## O1 — <title> (I05)`, each with bullets `Product:`, `Internal or external:`, `Problem:`, `Evidence:`, `Amazon already addressing:`, `Profile:`, `AWS stack:`, `Panel scores:`, `Strongest objection:`, `Answer:`; then `## Top 3` (a short paragraph each) and `## Panel disagreements`.
- Every `XX-NNN` id in the dossier and `opportunities.md` is live and not `UNVERIFIED:`, `unsupported` or `not_checked`.
- `reading/amazon_research.xlsx` sheets: `products`, `eng_blogs`, `deals`, `stock_findings`, `capex_findings`, `competitors`, `winners_findings` (one per `findings.jsonl`); `stock_prices`, `stock_metrics`, `large_moves`, `earnings_moves`, `capex_quarterly`, `competitor_matrix`, `winners_projects` (one per CSV); `verification`, `scoreboard`, `opportunities` (scoreboard by rank with `rank` and `in_report`). Each has a header and a data row. A gapped agent's sheets are omitted.
- `reading/amzn_vs_peers.html`, `reading/capex_by_segment.html`: copies of the workspace charts, trace names as in section 6. A gapped agent's chart is not required.
- `reading/final_check.md` headings: `## CLI clean run`, `## Report check`, `## Skills invoked and missing`, `## Failed sources`, `## Verification pass rate`, `## Rejected review findings`, `## Top 3 ideas`.
- `reading/REVIEW_ME.md` headings:
  - `## Reading order`: five numbered items in the spec's order. Each names a file, or `file#Section` for dossier sections, and ends `(~N min)`. `verify.py` recomputes N as words / 200 per item and requires a total of 30 or less.
  - `## Open questions for the team`: 5 to 8 items. Include one about calibration if more than half of the judge's rows are `no calibration evidence`.
  - `## Template: inputs/chosen_idea.md`: a fenced `markdown` block with the eight fields: chosen idea in the team's words; why this idea; what changed from the shortlist; user profile served; must-have demo features; out of scope; AWS services by preference; who owns what.

## 14. `evidence/workspace/review/code_review.md` (Phases 3, 4, 6, 7)

Sections `## Review <n>: <files reviewed>`, each holding `### CR-<n> [high|medium|low] <title>` items with file and line, problem and suggested fix. Under each item the orchestrator adds `Status: fixed` or `Status: rejected — <evidence the finding is wrong>`. Every rejected item is listed in `final_check.md`. When Review 1 has no `fixed` items, the file holds the line `## Review 2: not needed (no files changed)` instead of a second review.

## 15. Checkpoint markers (`evidence/workspace/checkpoints/`)

Written only by the orchestrator, through `scripts/verify.py ... --mark` (Phase 0: the plan's inline snippet), only after the checks pass, atomically (temp file, then rename). Every path in `outputs` is a file that exists and is non-empty.

Phase marker `phase-<N>.done`:

```json
{"phase": 2, "completed_at": "2026-12-12T08:30:00Z", "outputs": ["evidence/workspace/products/findings.jsonl"], "notes": "", "gapped_agents": []}
```

`gapped_agents` is required in `phase-2.done` (research agents; the only list that triggers waivers) and `phase-6.done` (panelists); `phase-4.done` instead has `quality_gapped_agents` (no waivers). Empty list if none. `phase-0.done` adds `"approved_by_human": true`. `phase-1.done` adds `"phase_launch_mode": "background"` or `"foreground"` (from the Phase 1 smoke test).

Agent marker `agent-<name>.done` (research agents, `fact-checker`, panelists):

```json
{"agent": "product-mapper", "completed_at": "2026-12-11T14:05:00Z", "outputs": ["evidence/workspace/products/findings.jsonl", "evidence/workspace/products/summary.md"], "notes": "", "attempt": 1, "mode": "custom"}
```

`mode` is `custom` or `general-purpose-fallback`. Failed agents get no marker. Progress-log format: `plan.md`.

# Prompt: Amazon Research and Ideation Pipeline (multi-agent, pre-work for AWS Winter Hacks)

## Context
Our team (up to 4 students) is entering **Winter Hacks**, run by WeMakeDevs with AWS Builder Center (Bharat Builds Tour, Event 03).
- Theme: winter and the festive season. Build something that helps people through winter or makes a seasonal celebration more fun.
- To win a prize, the project must use an AWS service or an AWS open-source tool (for example Lambda, API Gateway, Amplify, S3, DynamoDB, SageMaker AI, Strands Agents, PartyRock, SAM CLI).
- Judging: idea and impact, built on AWS, design and usability, execution, and the demo video.
- We submit a repo, a write-up and a demo video under 3 minutes.

Our strategy is to **optimize an existing Amazon product instead of inventing a new one**. Our reference example is Stripe's internal "Minions" coding agents: an internal tool that makes an existing workflow much better.

This is the **ideation stage**. We want as much input as possible before we commit to an idea. **Your job is to build and run the research and ideation pipeline only. Do not build the hackathon product.**

---

## Skill invocation map
Skills are invoked with the `Skill` tool by their exact name. Plugin skills use `plugin:skill`. Subagents defined by plugins are started with the `Agent` tool by their `subagent_type`.

**Step 1 of Phase 0 is a skill inventory.** List every skill and plugin subagent available in this environment. Then write `evidence/workspace/skill_inventory.md` with three columns: skill name, phase it is used in, and found / missing.
- Skill names may be prefixed differently here. Match on the name after the colon, for example `deep-research`.
- If a skill below is missing, follow the **fallback** written next to it. Do not stop.
- If the inventory turns up other skills that clearly fit a phase, add them to the map and say why.

| Phase | Who invokes | Skill / subagent | What it is for | Fallback if missing |
|---|---|---|---|---|
| 0 Plan | Orchestrator | `claude-forge` subagent **`planner`** | Draft the phased plan from this prompt | Write the plan yourself |
| 0 Plan | Orchestrator | `claude-forge` subagent **`plan-reviewer`** | Adversarially review the plan for made-up files, ambiguity and steps that can't be verified. Fix everything it flags before showing me | Run a fresh general subagent told to "find every flaw in this plan" |
| 2 Research | Each research agent | **`deep-research`** | Research method: plan the queries, search widely, cross-check sources, synthesize. Research agents **follow its method inside their own scope** and do not spawn its full subagent fan-out unless nesting allows it | Do at least 8 distinct searches, fetch the primary pages, and cross-check each key claim with a second source |
| 2 Research | `winners-analyst` | **`viral-reverse-engineering`** | Its method for working out *why* something won: the mechanism that can be repeated, not the surface features. Applied to winning hackathon projects and their demo videos | List, for each winner, what it did that others didn't |
| 2 Research | Each research agent + `fact-checker` | **`content-research-and-sourcing`** | Trace every statistic to its primary source, kill "zombie stats" (old or misattributed figures) and catch made-up citations | Open the cited page and confirm that the figure is actually on it |
| 2 Research | `competitor-analyst` | **`competitor-analysis`** | Its gap-finding method ("what white space can be owned"), applied to products rather than social media | Build a feature × competitor matrix and mark the gaps |
| 2 Research | `product-mapper`, `eng-blog-miner` | Playwright MCP tools | Only for pages WebFetch can't render (JS-heavy pages) | Skip the page and log it as a gap |
| 2 Charts | `market-quant`, `capex-analyst` | **`dataviz`** | Read it **before** writing any chart code. Use it for the palette, chart form and labeling | Plain, clearly labeled Plotly charts |
| 3 Code review | Orchestrator | `claude-forge` subagent **`reviewer`** | Review `pipeline/sources/*.py`, `pipeline/analysis/*.py` and `cli.py` for correctness and robustness | Run a fresh general subagent as a code reviewer |
| 5 Ideation | Orchestrator | **`audience-research`** | Build 3–4 sharp user profiles for winter/festive scenarios in India (for example Christmas–New Year, wedding season, fog and cold in the north) to ground the ideas | Write the profiles from research evidence |
| 5 Ideation | Orchestrator | **`idea-generation-and-ideation`** | Its idea-system method (many sources, an idea bank, avoiding generic AI ideas), applied to product ideas | Use the structured idea method in Phase 5 |
| 6 Panel | Each panelist | **`content-research-and-sourcing`** | Panelists check that the evidence behind each idea holds up | Panelists open the cited sources |
| 7 Outputs | Orchestrator | **`xlsx`** | Combine all CSVs into one `reading/amazon_research.xlsx` workbook (one sheet each, plus a scored opportunities sheet) | Leave the CSVs as they are |
| 7 Outputs | Orchestrator | **`dataviz`** | Final check that all charts are readable and consistent | — |

The `claude-forge` slash commands (`/brainstorm`, `/pipeline`, `/repo-eval`) only run when I type them. Don't wait on them.

---

## Architecture: orchestrator + specialist subagents

You (the main session) are the **orchestrator**. Your job is to plan, set up the scaffolding, run the skill inventory, send work out to subagents, check what comes back, and lead ideation and synthesis. Leave the source-level research to the subagents.

### Research agents (as `.claude/agents/<name>.md`)
Each agent's definition must name the skills from the map above that it uses, and tell it to invoke them at the start of its task.

| Agent | Job | Tools | Writes only to |
|---|---|---|---|
| `product-mapper` | Amazon software products launched, expanded or announced in the last 12 months, labeled internal or external | Skill, WebSearch, WebFetch, Read, Write, Playwright | `evidence/workspace/products/` |
| `eng-blog-miner` | Amazon engineering writing (AWS Architecture Blog, Open Source Blog, Builders' Library, amazon.science, AWS What's New, latest re:Invent): stated pain points, scaling problems, internal tools | Skill, Agent, WebSearch, WebFetch, Read, Write, Playwright | `evidence/workspace/eng_blogs/` |
| `deals-analyst` | Acquisitions, strategic investments and partnerships in the last 12–24 months (news + SEC 8-Ks), and what product gap or bet each one reveals | Skill, WebSearch, WebFetch, Bash, Read, Write | `evidence/workspace/deals/` |
| `market-quant` | Code that fetches AMZN vs MSFT, GOOGL, META, WMT and SHOP for the last 12 months (yfinance): returns, drawdowns, earnings moves, with the event behind each large move | Skill, Bash, Read, Write, Edit | `evidence/workspace/stock/`, `pipeline/sources/stock.py`, `pipeline/analysis/stock_analysis.py` |
| `capex-analyst` | Code that pulls SEC EDGAR XBRL data (CIK 0001018724): capex / property and equipment additions by segment (North America, International, AWS), and technology and infrastructure spend, over the last 4–8 quarters | Skill, Bash, Read, Write, Edit | `evidence/workspace/capex/`, `pipeline/sources/edgar.py`, `pipeline/analysis/capex.py` |
| `competitor-analyst` | For each product category: main competitors, and where Amazon is ahead or behind (cloud, retail, music/video, assistants, devices, ads) | Skill, Agent, WebSearch, WebFetch, Read, Write | `evidence/workspace/competitors/` |
| `winners-analyst` | Study past winning projects to learn what these judges reward (see the brief below) | Skill, Agent, WebSearch, WebFetch, Read, Write, Playwright | `evidence/workspace/winners/` |
| `fact-checker` | Independent check. It did not produce any of the findings. It verifies every number and the claims that the ideas rely on | Skill, WebFetch, Bash, Read, Write | `evidence/workspace/verification/` |

### `winners-analyst` brief
Find **15–25 winning or top-placed projects** from these sources, in order of priority:
1. Earlier WeMakeDevs hackathons, especially the Bharat Builds Tour events before Winter Hacks;
2. AWS-sponsored student hackathons (AWS Builder Center, AWS community and campus events);
3. Comparable AWS / GenAI hackathons on Devpost or similar sites.

Sources to use: winner announcement pages, Devpost galleries, the winners' GitHub repos, their demo videos (titles, descriptions and length; transcripts if they're public), and social posts by the organizers or winners.

For each project, record in `projects.csv`:
- the event and placing;
- a one-line idea;
- the AWS services and open-source tools used, and how central AWS was to the project (core / supporting / token);
- whether it optimized an existing product or was something new;
- how polished the UI was (rough prototype / clean / production-like);
- the demo format and length;
- whether it was live and deployed, or local only;
- the team size;
- the repo URL.

Then write `winners_playbook.md`, of at most about 600 words:
- which patterns show up again and again among winners;
- what separates winners from projects that only got honorable mentions, where that's visible;
- how much AWS is "enough";
- what winning demo videos do in their first 20 seconds;
- common reasons projects lose, where judges or organizers said so;
- 5–8 concrete rubric notes the `judge-panelist` can score against.

Mark every pattern with the number of projects that show it. Don't generalize from 1–2 examples.

### Nesting
Subagents may spawn their own helpers when a task splits cleanly. For example, `eng-blog-miner` could run one helper per blog, and `competitor-analyst` one helper per product category. A subagent needs the `Agent` tool to do this. Rules:
- Nest at most **one level** deep: orchestrator → subagent → helper. Helpers never spawn agents.
- Each subagent runs **4 helpers at most**, and they share the parent's budget of about 25 web fetches.
- Helpers write only to `evidence/workspace/<agent>/parts/`. The parent merges their output and stays responsible for it.

### Output contract (every research agent)
1. `findings.jsonl`, with one claim per line:
   `{"id", "claim", "category", "internal_or_external", "evidence_url", "source_date", "confidence": "high|medium|low", "notes"}`
2. `summary.md`, at most about 400 words: takeaways, gaps, sources that failed, and the skills it invoked.

The agent's reply to you is **only** a summary of 5 bullets or fewer plus the file paths.

### Shared rules (put these in `CLAUDE.md`)
- Today is 11 Dec 2026, so "last 12 months" means Dec 2025 to Dec 2026. Prefer the newest sources.
- Every claim needs a URL and a date. If an agent can't source a claim, it drops it or marks it `UNVERIFIED`.
- Financial figures come from filings or data APIs, never from memory or news summaries.
- Use only public information. Never try to get non-public Amazon information.
- An agent writes only inside its own folder.
- Raw responses get cached under `evidence/data/raw/<agent>/`.
- SEC requests need a `User-Agent` with a contact email (ask me once and store it in `.env`), and must stay under SEC rate limits.
- Use free and public data sources only. No paid APIs.
- This is research for a hackathon idea, not investment advice.

---

## Checkpoints and resuming

The run may stop partway through, for example at a usage limit, a crash or a closed terminal. Every phase and every agent must leave a marker, so that a new session continues from where the run stopped.

**Writing markers**
- When a **phase** finishes, write `evidence/workspace/checkpoints/phase-<N>.done`. It holds JSON: `{"phase", "completed_at", "outputs": [paths], "notes"}`.
- When an **agent** finishes and passes its output contract, write `evidence/workspace/checkpoints/agent-<name>.done`. Agents that failed get no marker.
- Write a marker only **after** checking that the phase's or agent's outputs exist and are not empty. A marker must never claim work that isn't on disk.
- Keep a running log in `evidence/workspace/checkpoints/progress.md`: one line per event, with a timestamp. The log records what started, what finished, what failed and why.

**Resuming. Do this at the start of every session, before anything else**
1. If `evidence/workspace/checkpoints/` exists, read `progress.md` and all `.done` markers.
2. Tell me the last completed phase, the agents that finished, and the agents still missing.
3. Resume at the first incomplete phase.
   - In Phase 2, re-launch **only** the agents without a `.done` marker.
   - Use what is cached in `evidence/data/raw/`, and don't refetch it.
4. Never redo a phase that has a marker unless I ask. To force a rerun, I'll delete its marker.
5. The approval in Phase 0 is recorded as `phase-0.done`, with `"approved_by_human": true`. Don't ask me to approve again once that marker exists.

## Workflow

### Phase 0: Plan (wait for my approval)
1. Run the skill inventory and write `evidence/workspace/skill_inventory.md`.
2. Use plan mode. Have `planner` draft the plan, then run `plan-reviewer` on it and fix every issue it raises.
3. Show me four things and **stop until I approve**:
   - the plan;
   - the skill inventory;
   - the agent definitions;
   - the output contracts.

### Phase 1: Scaffold (you, in sequence)
- Set up the repo with `uv` (Python 3.11+): `requests`, `feedparser`, `pandas`, `yfinance`, `plotly`, `beautifulsoup4`.
- Create `CLAUDE.md`, `.claude/agents/*.md`, the `evidence/workspace/` folders, `inputs/chirag_notes.md` (an empty template) and `pipeline/cli.py`.

### Phase 2: Research fan-out (parallel, in the background)
- Launch these seven agents at the same time: `product-mapper`, `eng-blog-miner`, `deals-analyst`, `market-quant`, `capex-analyst`, `competitor-analyst` and `winners-analyst`.
- Each one first invokes its skills from the map, then does the research.
- Give each one a self-contained brief: goal, time window, sources, output paths, skills to invoke, and a cap of about 25 web fetches.
- While they run, do not do their work yourself.
- If an agent fails or comes back thin, re-brief it once with a tighter scope. If it fails again, record the gap and move on.

### Phase 3: Code review + struggle map (you)
- Run the `reviewer` subagent on the pipeline code, and fix whatever it flags.
- Merge the findings into `evidence/workspace/struggle_map.md`. List where Amazon seems to struggle, the evidence, and whether Amazon is already addressing it.
- Merge `inputs/chirag_notes.md` (a teammate's insider notes) into the struggle map, tagged `source: insider (unverified)`. If the file is empty, leave a placeholder.

### Phase 4: Verification (independent)
- Run `fact-checker`, which uses `content-research-and-sourcing`, on:
  - **every** numeric figure;
  - a random **30% sample** of the other claims;
  - every claim the struggle map relies on.
- It writes `evidence/workspace/verification/report.md` with a verdict for each claim: confirmed, corrected or unsupported.
- Fix or remove anything marked unsupported. If more than 20% of claims fail, re-run that agent with the failures as feedback.

### Phase 5: Broad ideation (you)
1. Invoke `audience-research` and write `evidence/workspace/ideation/user_profiles.md`: 3–4 winter/festive user profiles grounded in the research.
2. Invoke `idea-generation-and-ideation` and write `evidence/workspace/ideation/idea_bank.md` with **at least 20 raw ideas**. Each idea must:
   - name a specific Amazon product, internal or external;
   - name the user profile it serves;
   - link to the evidence behind it (a struggle-map entry, an engineering-blog pain point, a competitor gap or a deal).

   Generate ideas from several lenses so they don't converge too early:
   - Amazon's own stated pain points;
   - competitor gaps;
   - what capex says Amazon is betting on;
   - "Stripe Minions for Amazon" internal-tool ideas;
   - pure winter/festive user needs.
3. Remove near-duplicates and keep up to 12 for the panel.

### Phase 6: Persona review panel (independent)
Launch these five panelists **in parallel**. Each one is a separate subagent and sees only `idea_bank.md`, the user profiles and the evidence files, not the other panelists' scores. Personas are used here, and only here, because the judging needs different viewpoints.

| Panelist | Lens | Scores (1–5 each) |
|---|---|---|
| `judge-panelist` | A Winter Hacks judge using the official criteria, **calibrated with `evidence/workspace/winners/winners_playbook.md` and `projects.csv`**. It must cite which winner pattern backs each score, and it must not score from intuition | Idea and impact, built on AWS, design and usability, likely execution, demo appeal |
| `amazon-pm-panelist` | An Amazon PM | Is the problem real? Is Amazon already solving it? Would Amazon care? |
| `aws-architect-panelist` | An AWS solutions architect | AWS stack fit, buildable by 4 students in 3.5 days, risky parts |
| `vc-skeptic-panelist` | A skeptical investor | "So what?", how different it is, the strongest objection |
| `user-panelist` | The user profiles from Phase 5 | Would I actually use this this winter? |

Each panelist writes `evidence/workspace/panel/<name>.md`, with scores, a one-line reason for each score and its top 3 ideas. Each one checks the evidence with `content-research-and-sourcing`.

Then you combine the results:
- Total the scores into `evidence/workspace/panel/scoreboard.csv`.
- Flag ideas where the panelists strongly disagree (a spread of 3 or more on any criterion). These are worth a team discussion.

### Phase 7: Synthesis and outputs (you)
Produce:
- `reading/amazon_dossier.md`, with one section each for products, engineering blogs, deals, stock, capex, competitors and the struggle map. Every section has sources.
- `reading/opportunities.md`, with the top 5–8 ideas from the panel. For each idea, give:
  - the product and whether it is internal or external;
  - the problem and its evidence;
  - whether Amazon is already addressing it;
  - the user profile it serves;
  - an AWS stack;
  - the panel scores;
  - the strongest objection, and an answer to it.

  Write a short paragraph on each of the top 3. List the ideas the panel disagreed on separately.
- `reading/amazon_research.xlsx`, built with the `xlsx` skill: all datasets plus the scoreboard.
- Charts in `reading/`, built after reading `dataviz`: AMZN vs peers over 12 months, and capex by segment over time.
- `uv run python -m pipeline.cli run --all` (or `--only stock`) re-runs the code-based parts.

### Phase 8: Final check
- Run the CLI from a clean cache.
- Open each report and confirm every section has content and sources.
- Finish with a short summary covering:
  - which skills were invoked and which were missing (taken from the inventory);
  - which sources failed;
  - the verification pass rate;
  - the top 3 ideas.

### Phase 9: STOP for human review
**Do not start the build phase, do not choose an idea for the team, and do not write any product code.** The team reviews the outputs and does its own ideation from here.

Write `reading/REVIEW_ME.md` and stop. It should hold:
- the reading order, ideally under 30 minutes of reading:
  1. `opportunities.md`;
  2. the panel scoreboard;
  3. the ideas the panelists disagreed on;
  4. `winners_playbook.md`;
  5. the dossier sections, as needed;
- 5–8 **open questions for the team**, for example:
  - risky assumptions;
  - ideas the panel disagreed on;
  - places where the insider notes would change the ranking;
- a blank template for `inputs/chosen_idea.md`, which the team fills in after its own discussion. It has these fields:
  - the chosen idea, in the team's own words;
  - why this idea;
  - what the team changed from the shortlist;
  - which user profile it serves;
  - the must-have features for the demo;
  - what's out of scope;
  - the AWS services, by preference;
  - who on the team owns what.

End the session with a short message telling me the review pack is ready. Write `phase-9.done`.

---

## Multi-agent hygiene
- Run 7 research agents at most, and nest only where a task splits cleanly. Run the 5 panelists in parallel, after the research is done.
- Research agents are split by task. Panelists are split by viewpoint. Never let two research agents cover the same ground.
- Agents pass results to each other through files, not long chat replies.
- The agent that checks the work is never the one that produced it. That applies to `plan-reviewer`, `reviewer`, `fact-checker` and the panel.
- Keep a task list that I can watch. Mark each phase as it completes.

Target: finished before the hackathon starts on 17 Dec.

# Skill inventory (Phase 0, step 1)

Taken 11 Dec 2026 from this session's skill list and agent-type list. Matched on the name after the colon.

## Skills and subagents named in the prompt

| Skill / subagent (as named in prompt) | Actual name here | Phase(s) used in | Status |
|---|---|---|---|
| `claude-forge` subagent `planner` | `forge:planner` (Agent subagent_type) | 0 | found |
| `claude-forge` subagent `plan-reviewer` | `forge:plan-reviewer` (Agent subagent_type) | 0 | found |
| `claude-forge` subagent `reviewer` | `forge:reviewer` (Agent subagent_type) | 3 | found |
| `deep-research` | `anthropic-skills:deep-research` | 2 (all web research agents) | found |
| `viral-reverse-engineering` | `social-media-skills:viral-reverse-engineering` | 2 (`winners-analyst`) | found |
| `content-research-and-sourcing` | `social-media-skills:content-research-and-sourcing` | 2 (all research agents), 4 (`fact-checker`), 6 (panelists) | found |
| `competitor-analysis` | `social-media-skills:competitor-analysis` | 2 (`competitor-analyst`) | found |
| Playwright MCP tools | `mcp__plugin_playwright_playwright__browser_*` (navigate, snapshot, evaluate, …) | 2 (`product-mapper`, `eng-blog-miner`, `winners-analyst`) | found |
| `dataviz` | `dataviz` | 2 (`market-quant`, `capex-analyst`), 7 | found |
| `audience-research` | `social-media-skills:audience-research` | 5 | found |
| `idea-generation-and-ideation` | `social-media-skills:idea-generation-and-ideation` | 5 | found |
| `xlsx` | `anthropic-skills:xlsx` | 7 | found |

Missing: **none**. No fallbacks needed at the skill level (see "Environment caveats" for tool-level fallbacks).

## Extra skills added to the map

| Skill | Phase | Who | Why it fits |
|---|---|---|---|
| `competitive-research-snapshot` | 2 | `competitor-analyst` | Product-level (not social) cited comparison matrix + "so what"; complements `competitor-analysis`, which is written for social media |
| `market-landscape-scan` | 2 | `competitor-analyst` | Segment/player map per category before gap-finding |
| `voice-of-customer-miner` | 2, 5 | `competitor-analyst` (helper), orchestrator | Mines public reviews/app stores for real user pain — direct evidence for the struggle map and user profiles |
| `seasonal-and-moment-marketing` | 5 | orchestrator | Winter/festive moment calendar for India (Christmas–New Year, wedding season, Lohri/Makar Sankranti, fog season) to anchor profiles and ideas |
| `jobs-to-be-done` | 5 | orchestrator | Frames each profile's winter job/pain/gain so ideas target a real job |
| `assumption-mapping` | 9 | orchestrator | Produces the "risky assumptions" open questions in `REVIEW_ME.md` |
| `press-release` | 7 (optional) | orchestrator | Amazon "working backwards" one-paragraph PR for each of the top 3 ideas — matches the Amazon framing the team chose. Optional; drop if time is short |

## Environment caveats (tool-level, not skills)

1. **Custom agents created mid-session.** `.claude/agents/*.md` written in Phase 1 may not be registered as `subagent_type`s until a new session. Fallback: launch `general-purpose` subagents whose prompt is the full agent-definition file body (same tools, skills, paths, contract).
2. **Nesting.** Subagents may not have the `Agent` tool. Fallback: the parent does the split work itself, sequentially, inside the same 25-fetch budget. Logged as a gap, not a failure.
3. **WebFetch in subagents.** The orchestrator here has no direct WebFetch; subagents of type `general-purpose` do. If a subagent lacks it, it uses the Playwright MCP tools or the `web-fetch` agent type.
4. **SEC `User-Agent`.** Needs a contact email from the user, stored in `.env` (asked once at the Phase 0 approval).

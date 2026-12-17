# Final check

Phase 8 check of the code rerun and the Phase 7 reports. This records the panel's ranking. It does not choose the team's idea.

## CLI clean run

Passed. `uv run python -m pipeline.cli run --all` exited 0 on a clean cache after the Phase 7 caches had been moved to `evidence/data/raw/_pre_phase8/`. Stock fetch cached 14 files and wrote the four stock CSVs plus `evidence/workspace/stock/amzn_vs_peers.html`. Capex fetch cached 23 files and wrote `evidence/workspace/capex/capex_quarterly.csv` plus `evidence/workspace/capex/capex_by_segment.html`. No source line failed.

Compared with the copies in `evidence/data/raw/_pre_phase8/outputs/`:

- `metrics.csv`, `earnings_moves.csv`, `large_moves.csv` and `capex_quarterly.csv` are identical.
- `prices.csv` is the only CSV that differs. AMZN, META and SHOP adjusted closes match. WMT differs on all 252 sessions by a near-constant factor of about 0.99801 (largest move 0.2664 dollars). That is the expected dividend re-adjustment. A constant scale cancels in returns, so WMT's total return, drawdown and volatility in `metrics.csv` are unchanged.
- Also recorded, and not a dividend re-adjustment: MSFT differs on 24 sessions and GOOGL on 20, each by 0.0001 (one unit in the fourth decimal), with no constant factor. Those flips do not change `metrics.csv`, earnings reactions, large moves, or any AMZN price.
- News attributions did not change. `large_moves.csv` is byte-identical, including `event`, `event_type` and `event_url`, even though the four Google News RSS cache bodies differ from the backup. Two SEC HTML caches differ by two bytes each; the CSVs derived from them still match.

Charts were copied again to `reading/amzn_vs_peers.html` and `reading/capex_by_segment.html`. `uv run python scripts/build_workbook.py` rewrote `reading/amazon_research.xlsx`. `uv run python scripts/verify.py phase 7` printed `phase 7: OK`.

## Report check

Read on 12 Dec 2026 after the clean rerun. Every section has prose and sources.

`reading/amazon_dossier.md` has seven sections in order: Products, Engineering blogs, Deals, Stock, Capex, Competitors, Struggle map. Each ends with `### Sources` and at least one URL. Stock and Capex figures in the prose carry finding ids (`MQ-001` through `MQ-015`, `CX-001` through `CX-011`). No section is a gap line.

`reading/opportunities.md` has six idea sections (O1 I16 through O6 I03). Each has the required bullets, including Evidence with live finding ids and an answer to the strongest objection. It also has `## Top 3` and `## Panel disagreements`.

`reading/amazon_research.xlsx` was rebuilt after the rerun. The build reported a header and data rows on every sheet: products 59, eng_blogs 31, deals 26, stock_findings 15, capex_findings 14, competitors 35, winners_findings 43, stock_prices 1512, stock_metrics 6, large_moves 28, earnings_moves 24, capex_quarterly 56, competitor_matrix 24, winners_projects 16, verification 180, scoreboard 10, opportunities 10.

The two chart files in `reading/` are the new workspace charts. Phase 7's trace-name check passed on them.

## Skills invoked and missing

Taken from `evidence/workspace/skill_inventory.md`. Every skill and subagent named in the prompt was found. Missing: none.

Invoked, from the agent summaries and the phase logs: `forge:planner` and `forge:plan-reviewer` (phase 0); `forge:reviewer` (phases 3, 4, 6 and 7, on the scripts); `anthropic-skills:deep-research` and `social-media-skills:content-research-and-sourcing` (research agents and the fact-checker); `social-media-skills:viral-reverse-engineering` (winners); `social-media-skills:competitor-analysis` plus `competitive-research-snapshot`, `market-landscape-scan` and `voice-of-customer-miner` (competitors); `dataviz` (stock chart, capex chart, and the phase 7 chart review); `audience-research`, `idea-generation-and-ideation`, `jobs-to-be-done` and `seasonal-and-moment-marketing` (phase 5); `anthropic-skills:xlsx` (the workbook). `assumption-mapping` is reserved for phase 9. The optional `press-release` skill was not used.

Two agents found `deep-research` and applied its method inline, because the skill's coordinator writes outside their folders: eng-blog-miner and winners-analyst. That is a tool-boundary fallback recorded in their summaries, not a missing skill.

## Failed sources

The clean CLI run failed none.

Research agents recorded these failures. Claims that could not be sourced were dropped or left `UNVERIFIED`; the failures below were not used as evidence.

- competitor-analyst, HTTP 403: emarketer.com Meta/Google ad-revenue release (apex and www); business-standard.com Amazon Now 100-cities article; musicbusinessworldwide.com Amazon Music pages; barrettmedia.com YouTube Music article, 17 Jun 2026; iol.co.za Delhi smog workers article, 20 Jan 2026; thestatesman.com Delhi fog, 31 Dec 2025; techrepublic.com Alexa+ auto-enable article. Also truncated: Tom's Guide and TechRadar Alexa+ articles. The Quint cold-wave story is from 2023 and was not cited.
- deals-analyst, HTTP 403: TechCrunch Bee acquisition (an NBC copy was used instead); HPCWire Snowflake AWS commitment (Snowflake's investor-relations release was used instead).
- product-mapper: AWS re:Invent 2026 top-announcements URL returned 404; a guessed Pay by Bank URL returned 404; two Machine Learning Blog "ICYMI" posts were JS-only or truncated; the AWS Summit New York 2026 recap was truncated in WebFetch and recovered with Playwright.
- eng-blog-miner: WebFetch returned only site navigation for the Amazon Key Architecture Blog post and two Open Source Blog posts (Infinity, Agent Tokenomics). Playwright recovered all three. Two INV211 figures were dropped as likely transcription errors (ElastiCache "quadrillion" requests; Rufus latency "under one millisecond").
- winners-analyst, HTTP 403: YourStory AI for Bharat winners article; the AWS agent hackathon Devpost gallery. Also: a PartyRock winners post truncated to navigation; a campus GitHub repo returned 404; two YouTube pages had no metadata until Playwright, and the caption tracks were empty.
- market-quant and capex-analyst: none.

## Verification pass rate

From `evidence/workspace/verification/report.md`. Checked 151. Confirmed 140. Corrected 10. Unsupported 1. Unreachable 0. Not checked 29. Pass rate 99.3 percent (confirmed plus corrected, over checked; unreachable excluded).

The one unsupported claim is CA-031 (festive fashion share stretched to wedding-season fashion). It is not used as evidence in the dossier or in `opportunities.md`. Not-checked claims are mostly winners-analyst rows the continue run never reached (WA-013 to WA-043, with gaps) plus CA-023 and CA-036, after the round 1 usage limit. No made-up citations and no zombie stats were found among claims that were opened.

## Rejected review findings

None. `evidence/workspace/review/code_review.md` has five reviews, CR-1 through CR-28. Every item is `Status: fixed`. There is no `Status: rejected` line to list.

## Top 3 ideas

The panel's top three, from `reading/opportunities.md` and `evidence/workspace/panel/scoreboard.csv`. Rank is total, then mean overall, then Top 3 votes. This is the panel's order, not a decision for the team.

1. Address Minion (I16), total 57, mean overall 4.00, in 3 of 5 Top 3 lists, judge overall 5. An India extension of Amazon's address-correction agent (EB-028) for unstructured addresses before dispatch. The weakness the panel recorded: Amazon has already built the core pattern, and a hackathon demo can only use synthetic addresses.
2. Right Item Check (I08), total 57, mean overall 3.60, in 3 of 5 Top 3 lists. Doorstep verification for festive and wedding orders, aimed at wrong-product and non-delivery complaints (CA-012), with no Amazon launch found for that check. The recorded risk is handover time and vision accuracy.
3. Honest ETA (I07), total 54, mean overall 3.60, in 4 of 5 Top 3 lists, the most of any idea. Disruption-aware delivery promises for Amazon Now. The recorded weakness: the disruption evidence is about the market, and the Amazon-specific link is thin, so demo signals have to be labelled as simulated.

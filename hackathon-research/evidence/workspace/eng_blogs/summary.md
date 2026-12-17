# eng-blog-miner summary

## Takeaways

- Developer workflow is the most-repeated internal pain. Amazon Stores says developers spend about 30% of their time coding, and Prime Video says AI-generated multi-file changes jammed code review (EB-020, EB-027, EB-029). Amazon already builds agents for this (EB-021, EB-028), so review, triage and toil agents fit a "Minions"-style idea (EB-030).
- Event-driven integration is still hand-built inside Amazon. Amazon Key had to write its own schema repository and validation because EventBridge has no native schema validation (EB-001 to EB-004).
- Operations at Prime Video scale need agents. Manual metric watching and manual artwork review did not scale (EB-022, EB-023).
- AI serving cost and capacity show up in three places: Bedrock's uneven accelerator capacity, the Ads GPU fleet and its daily faults, and customer token spend that appears on the bill hours late (EB-009, EB-026, EB-017, EB-031).
- In logistics and retail planning, plans break under uncertainty and Amazon and its vendors optimize separately (EB-013 to EB-015).
- Most findings are internal. External ones come from the Open Source Blog and What's New (EB-016 to EB-019).

## Gaps

- Nesting was not used: no helpers were spawned. All four slices were done in sequence within the fetch budget (about 24 fetches).
- The re:Invent findings use re:Invent 2025 sessions (Dec 2025) through third-party auto-generated transcript summaries on dev.to, except DEV323, which is an AWS-authored recap. Their figures were not checked against the recordings.
- No session-level coverage of re:Invent 2026 (Dec 2026) was found.
- The Builders' Library now lives on builder.aws.com. The articles found are older (2020, 2022) and are tagged `older source`.
- The Architecture Blog feed this month was all customer case studies; one Amazon-internal post fell in the window.
- What's New gives short problem statements only. Two items were cached; the other feed items were not used.
- The amazon.science publication pages give the year only. The month comes from the conference dates (SOSP, ICDM).

## Failed sources

- WebFetch returned only site navigation for the Amazon Key Architecture Blog post and for the two Open Source Blog posts (Infinity, Agent Tokenomics). Playwright recovered all three.
- The 74.4% address-defect figure (EB-028) had no second source and is kept at low confidence.
- Two INV211 figures were dropped as likely transcription errors: ElastiCache "quadrillion" daily requests and Rufus latency "under one millisecond".

## Skills invoked

- anthropic-skills:deep-research: fallback. The skill's coordinator flow writes to research_notes/ and reading/, which is outside this agent's write boundary. Instead: 12+ searches inline, primary pages fetched, key figures cross-checked.
- social-media-skills:content-research-and-sourcing: invoked. Figures traced to primary pages; suspect ones dropped.

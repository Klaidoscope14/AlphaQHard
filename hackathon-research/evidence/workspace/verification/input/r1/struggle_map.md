# Struggle map

Built: 2026-12-11 from findings of eng-blog-miner, competitor-analyst, deals-analyst, market-quant, product-mapper (capex-analyst gapped in Phase 2, so there are no capex-bet entries). Verified in Phase 4: no.

## S01 — Developer time goes to toil, tickets and reviewing agent output, not coding

- Area: devtools
- Struggle: Amazon Stores developers spend about 30% of their time writing code, and AI-generated multi-file changes have turned code review into a bottleneck for Prime Video and AWS teams.
- Evidence: EB-020, EB-027, EB-029, EB-021
- Amazon addressing: partly — PM-009, PM-017, PM-018, PM-022
- Confidence: medium

## S02 — Tightly coupled event systems cascade failures and lack schema validation

- Area: cloud
- Struggle: Amazon Key's coupled architecture let a single vendor issue cascade into deadlocks, and EventBridge has no native schema validation, so teams build their own.
- Evidence: EB-001, EB-002, EB-003, EB-004
- Amazon addressing: unknown — no launch in the window addresses EventBridge schema validation
- Confidence: high

## S03 — Dependency latency and noisy neighbours overload shared services

- Area: cloud
- Struggle: A latency rise in a dependency can multiply concurrency 10 to 100 times, and shared resources (for example a nightly job on a shared database) slow internal tools; Amazon relies on bulkheads, quotas and load shedding.
- Evidence: EB-005, EB-006, EB-007, EB-008
- Amazon addressing: partly — practices exist (EB-006, EB-008); no new product in the window
- Confidence: medium

## S04 — Scarce, costly accelerators and hard-to-control agent token spend

- Area: ai
- Struggle: Bedrock must serve uneven, unpredictable token demand on scarce accelerators, Amazon Ads manages over 10,000 GPUs with daily faults, and AWS says customers' agent token costs spike unnoticed because billing lags by hours.
- Evidence: EB-009, EB-010, EB-026, EB-017, EB-016
- Amazon addressing: partly — PM-003, PM-007
- Confidence: medium

## S05 — Manual review and monitoring at Prime Video scale

- Area: media
- Struggle: Prime Video reviewed artwork against 30+ defect types by hand and says manual metric monitoring does not work when one interruption can hit millions of concurrent viewers.
- Evidence: EB-022, EB-023
- Amazon addressing: partly — EB-022 (internal agent system for artwork); monitoring not addressed in the window
- Confidence: medium

## S06 — Alexa+ multi-step LLM pipeline compounds errors under tight latency, and trails Gemini on access

- Area: assistants
- Struggle: Errors compound across Alexa+'s multi-step LLM pipeline under a one-to-two-second voice budget, while reviewers favour Gemini for Home's free tier and older-device support.
- Evidence: EB-024, EB-025, CA-024, CA-026
- Amazon addressing: partly — PM-029, PM-038
- Confidence: medium

## S07 — Indian delivery breaks down on peak winter nights (strikes, New Year's Eve, fog)

- Area: logistics
- Struggle: Gig-worker strikes on 25 and 31 December 2025 caused late and cancelled orders across platforms including Amazon's, the labour ministry pushed platforms to stop 10-minute promises, and December fog disrupted travel across Delhi.
- Evidence: CA-015, CA-016, CA-017, CA-018, CA-019, CA-020, CA-021
- Amazon addressing: partly — PM-052, PM-053, PM-054
- Confidence: medium

## S08 — Amazon is a late, small player in Indian quick commerce and festive fashion

- Area: retail
- Struggle: Amazon Now ran 0.6 to 0.7M daily orders against Blinkit's 3.4 to 3.6M, and Amazon took 5.5% of festive fashion orders against Myntra's 40.4%.
- Evidence: CA-007, CA-008, CA-010, CA-009
- Amazon addressing: partly — PM-054, CA-009
- Confidence: high

## S09 — Wrong-product, non-delivery and refund complaints dominate Indian e-commerce grievances

- Area: retail
- Struggle: India's consumer helpline logged 91,248 complaints about Amazon in 2025, with non-delivery and wrong products the top categories, and wrong-product complaints rose during festive sales.
- Evidence: CA-011, CA-012, CA-013, CA-014
- Amazon addressing: unknown — no launch in the window targets these complaint types
- Confidence: medium

## S10 — Last-mile and address quality remain costly

- Area: logistics
- Struggle: Amazon Stores saw more address defects than it wanted (an address agent cut first-time delivery defects), and Amazon keeps buying doorstep robots, showing the driver-to-door step is still expensive.
- Evidence: EB-028, DL-003, DL-004
- Amazon addressing: partly — PM-048, PM-053
- Confidence: medium

## S11 — Amazon trails in ads and music growth

- Area: ads
- Struggle: Amazon is forecast at a 9% share of worldwide ad revenue against roughly 26 to 27% each for Meta and Google, and Amazon Music is not among the fastest-growing streaming services.
- Evidence: CA-005, CA-006, CA-022, CA-023
- Amazon addressing: partly — PM-043, PM-044, PM-046
- Confidence: medium

## S12 — Cloud lead is narrowing as rivals and neoclouds grow faster in AI

- Area: cloud
- Struggle: AWS still leads with 26% share, but Microsoft, Google, Oracle and GPU neoclouds grew faster in Q3 2026, and Amazon is spending heavily on AI lab stakes and compute deals.
- Evidence: CA-001, CA-002, CA-003, DL-008, DL-009, DL-011
- Amazon addressing: yes — PM-001, PM-007, PM-012
- Confidence: high

## Insider notes

_No insider notes yet (inputs/chirag_notes.md is empty)._

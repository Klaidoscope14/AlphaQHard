# Idea bank

## Ideas

### I01 — Schema Sentry for EventBridge

- Product: Amazon EventBridge (external)
- Profile: P1
- Lens: own_pain
- Evidence: S02, EB-002, EB-003, EB-004
- Problem: EventBridge has no native schema validation, so teams like Amazon Key build their own validating clients and registries to stop breaking changes from cascading.
- Idea: A drop-in validation layer: a Lambda-backed publish proxy and a CI check that validate events against the EventBridge Schema Registry, block incompatible changes and show a consumer-impact report. The demo replays an Amazon Key-style breaking change during a festive delivery surge.
- AWS (first guess): EventBridge, EventBridge Schema Registry, Lambda, API Gateway, CodeBuild, DynamoDB

### I02 — Bulkhead Lab: dependency-overload simulator

- Product: AWS Lambda and Amazon API Gateway (external)
- Profile: P1
- Lens: own_pain
- Evidence: S03, EB-005, EB-006, EB-008
- Problem: A latency rise in one dependency multiplies concurrency 10 to 100 times, and Amazon contains it with bulkheads and quotas that most teams never test.
- Idea: Inject latency into a dependency of a serverless app, watch concurrency fill up, then apply per-dependency limits and load shedding and replay the New Year's Eve peak. It produces a resilience report with the limits to set.
- AWS (first guess): Lambda, API Gateway, Fault Injection Service, CloudWatch, Step Functions

### I03 — Token Meter: real-time agent spend guardrail

- Product: Amazon Bedrock AgentCore (external)
- Profile: P3
- Lens: own_pain
- Evidence: S04, EB-017, PM-003, PM-013
- Problem: Agent token costs spike unnoticed because billing lags by hours, so a small seller's AI helper can burn a month's budget on a festive-peak night.
- Idea: A per-run cost meter for AgentCore agents that streams token use, attributes it to a user or task, and pauses or downgrades the model at a set budget, before the bill arrives. The demo is a Hinglish seller bot that hits its cap during a sale.
- AWS (first guess): Bedrock AgentCore, Bedrock, Lambda, DynamoDB, CloudWatch, SNS

### I04 — Stream Pulse: anomaly-to-root-cause agent for streaming metrics

- Product: Prime Video operations (internal)
- Profile: P1
- Lens: own_pain
- Evidence: S05, EB-023
- Problem: Prime Video says manual metric monitoring and reactive root-causing don't work when one interruption hits millions of viewers.
- Idea: An agent that watches playback metrics, flags anomalies and drafts a root-cause hypothesis linking them to recent deploys, for a simulated New Year's Eve live-stream peak.
- AWS (first guess): CloudWatch anomaly detection, Kinesis, Bedrock, Strands Agents, Lambda

### I05 — Agent output review queue for Kiro Crew

- Product: Kiro Crew (external)
- Profile: P3
- Lens: own_pain
- Evidence: S01, EB-027, EB-030, PM-009
- Problem: AI-generated multi-file changes have made code review the bottleneck, and review processes were built for humans, not agents.
- Idea: A review queue that splits an agent's multi-file change into ordered, risk-tagged review units, with a one-line intent for each, so a small team can approve agent work in minutes.
- AWS (first guess): Bedrock, Lambda, CodeCommit or GitHub webhooks, DynamoDB, Amplify

### I06 — Sardi Routines: Alexa+ winter routines in Hinglish for older Echo devices

- Product: Alexa+ India (external)
- Profile: P1
- Lens: competitor_gap
- Evidence: S06, CA-024, CA-026, CA-034, PM-038
- Problem: Alexa+ trails Gemini for Home on free access and on older-device support, while north Indian homes need winter help: geyser and heater timing, fog alerts, smog-day plans.
- Idea: A Hinglish winter-routine pack that runs on older Echo devices: "geyser on 20 minutes before I wake", fog-delay alerts for the commute, and a New Year's Eve party checklist that orders through Amazon Now.
- AWS (first guess): Alexa Skills Kit, Lambda, DynamoDB, EventBridge Scheduler, Polly

### I07 — Honest ETA: disruption-aware delivery promises for Amazon Now

- Product: Amazon Now (external)
- Profile: P1
- Lens: competitor_gap
- Evidence: S07, S08, CA-030, CA-007, CA-019, CA-015, CA-020
- Problem: On fog, strike and New Year's Eve nights, quick-commerce orders were delayed or cancelled across platforms, and regulators pushed back on 10-minute promises.
- Idea: A promise engine that combines fog, strike and peak-demand signals to show honest delivery windows, warns before checkout and offers pre-booking or a slot swap. It turns "we'll miss it" into "here's when, guaranteed".
- AWS (first guess): Lambda, EventBridge, DynamoDB, SageMaker AI or Bedrock, Amplify, SNS

### I08 — Right Item Check: doorstep verification for festive and wedding orders

- Product: Amazon.in returns and delivery (external)
- Profile: P2
- Lens: competitor_gap
- Evidence: S09, CA-012, CA-014, CA-032, CA-011
- Problem: Wrong-product and non-delivery complaints top India's e-commerce grievances, and wrong-product complaints rose during festive sales.
- Idea: Before handing over a high-value festive or wedding order, the associate snaps the item. A vision check compares it with the listing (colour, size tag, SKU label), and on a mismatch the customer gets an instant replacement or refund instead of a dispute.
- AWS (first guess): Rekognition, Bedrock (vision), S3, Lambda, Step Functions, DynamoDB

### I09 — Shaadi Deadline: wedding-date-aware ordering on Amazon.in

- Product: Amazon.in Shopping app (external)
- Profile: P2
- Lens: winter_user_need
- Evidence: S08, S09, CA-010, CA-011
- Problem: Wedding shoppers have fixed event dates, yet non-delivery is the top complaint category and Amazon is a small player in festive fashion.
- Idea: The shopper adds the wedding date once. Every item then shows "arrives with X days to spare" or "risky", with a suggested backup size and a final reorder cut-off reminder.
- AWS (first guess): Lambda, DynamoDB, EventBridge Scheduler, SNS, Amplify

### I10 — Festive Ad Studio for small sellers (Hindi and Hinglish)

- Product: Amazon Ads (Ads MCP Server and Ads Agent) (external)
- Profile: P3
- Lens: competitor_gap
- Evidence: S11, CA-005, CA-035, PM-043, PM-044
- Problem: Amazon is third in ads, and small Indian sellers lack the creative and campaign know-how to compete in festive and wedding peaks.
- Idea: A seller-facing agent that turns a product listing into festive and wedding-season ad creatives and a draft Sponsored Products campaign in Hindi or Hinglish through the Ads MCP Server, with a budget cap.
- AWS (first guess): Bedrock, Strands Agents, Amazon Ads MCP Server, Lambda, S3

### I11 — Inference Bill Calculator: cheapest way to serve my model on AWS chips

- Product: AWS Trainium and Graviton instances (external)
- Profile: P3
- Lens: capex_bet
- Evidence: CX-004, CX-005, CX-013, DL-019, PM-007
- Problem: AWS now takes about three quarters of Amazon's property and equipment additions, betting on its own chips, yet small builders can't tell what serving their model on Trainium or Graviton costs next to GPUs.
- Idea: Upload a model card and expected traffic, then run short benchmarks on Graviton and an Inferentia or Trainium target and on a GPU baseline, and get a cost-per-1,000-answers comparison with a one-click deploy template.
- AWS (first guess): EC2 (Graviton, Inferentia, Trainium), SageMaker AI, Lambda, Step Functions, CDK

### I12 — Duck Ledger: DuckDB-on-Athena festive sales analytics for sellers

- Product: Amazon Athena powered by DuckDB (external)
- Profile: P3
- Lens: capex_bet
- Evidence: DL-002, DL-021, PM-004
- Problem: Amazon bought DuckLabs and put DuckDB inside Athena to make analytics cheaper and simpler, but small sellers still export CSVs into spreadsheets during peaks.
- Idea: Drop seller report exports into S3 and get a plain-language festive dashboard (returns by SKU, wrong-item hotspots, peak-hour sales) queried with Athena on DuckDB for a few rupees.
- AWS (first guess): S3, Athena (DuckDB), Glue Data Catalog, Bedrock (natural-language queries), QuickSight or Amplify

### I13 — Peak Router: capacity-aware model routing for Indian-language bots

- Product: Amazon Bedrock Gateway and smart routing (external)
- Profile: P3
- Lens: capex_bet
- Evidence: PM-003, EB-009, EB-010, CX-011
- Problem: Bedrock serves uneven demand on scarce accelerators, and Amazon's spending on infrastructure is outrunning its operating spend. Customers on peak nights pay for the most expensive model by default.
- Idea: A routing policy for a Hinglish seller or customer bot that sends easy turns to small models and hard turns to large ones, with per-user spend limits, and shows the saving on a festive-sale replay.
- AWS (first guess): Bedrock, Bedrock Gateway, Lambda, DynamoDB, CloudWatch

### I14 — Review Minion: pre-review for AI-generated pull requests

- Product: Amazon internal developer workflow (Kiro) (internal)
- Profile: P1
- Lens: minions_internal_tool
- Evidence: S01, EB-020, EB-027, EB-029, EB-021
- Problem: Amazon developers spend about 30% of their time writing code, and AI-generated multi-file changes have made review the bottleneck across 100,000-plus microservices.
- Idea: A Stripe-Minions-style agent that picks up an agent's pull request, runs tests, writes a reviewer brief (what changed, why, risky lines, missing tests) and posts the fix-ups itself, so a human reviews a summary, not a wall of diffs.
- AWS (first guess): Bedrock, Strands Agents, Lambda, Step Functions, CodeBuild

### I15 — Status Minion: tickets and status updates written from the work itself

- Product: Amazon internal developer workflow (internal)
- Profile: P1
- Lens: minions_internal_tool
- Evidence: S01, EB-020, EB-021
- Problem: Amazon Stores developers spend 20 to 30% of their time on tickets and status updates.
- Idea: An agent that reads commits, pull requests and chat threads and drafts ticket updates and a weekly status note for a human to approve in one click.
- AWS (first guess): Bedrock, Strands Agents, Lambda, EventBridge, DynamoDB

### I16 — Address Minion: fixing unstructured Indian addresses before dispatch

- Product: Amazon Driver app and address pipeline (internal)
- Profile: P4
- Lens: minions_internal_tool
- Evidence: S10, EB-028, PM-053, DL-022
- Problem: Address defects drive failed first attempts, and an Amazon address agent cut them by 74.4%. Indian unstructured addresses are worse on fog nights, when a missed turn costs more.
- Idea: An agent that rewrites free-text Indian addresses ("near the temple, 2nd gali") into a structured address plus landmark directions in Hindi, flags the uncertain ones and asks the customer a one-tap question before dispatch.
- AWS (first guess): Bedrock, Amazon Location Service, Lambda, SNS, DynamoDB, Polly

### I17 — Peak On-call Minion: New Year's Eve runbook agent

- Product: Amazon internal operations (internal)
- Profile: P1
- Lens: minions_internal_tool
- Evidence: S03, EB-005, EB-007, EB-023
- Problem: Dependency latency and noisy neighbours overload shared services, and manual monitoring fails at peak scale.
- Idea: An on-call agent that watches the dependency graph during a peak, links a latency spike to its likely noisy neighbour and proposes the runbook step (shed load, raise a bulkhead), with a human approving each action.
- AWS (first guess): CloudWatch, X-Ray, Bedrock, Strands Agents, Systems Manager

### I18 — Listing QA Minion: festive listing image and spec checker

- Product: Seller Central listings (external)
- Profile: P3
- Lens: minions_internal_tool
- Evidence: S05, EB-022, S09, CA-012
- Problem: Prime Video cut manual artwork review across 30-plus defect types by 88% with an agent, while wrong-product complaints show listings and items often don't match.
- Idea: Apply the Prime Video artwork-QA pattern to seller listings: before a festive sale, an agent checks images, colour names and size charts against the title and flags mismatches likely to become wrong-product complaints.
- AWS (first guess): Bedrock (vision), Strands Agents, S3, Lambda, Step Functions

### I19 — Fog Route: fog-safe routing and rest prompts for delivery associates

- Product: Amazon Driver app (internal)
- Profile: P4
- Lens: winter_user_need
- Evidence: S07, PM-052, PM-053, CA-020, CA-021, CA-018
- Problem: Dense fog disrupts travel across Delhi on the same nights demand peaks, and workers are pushed by tight delivery targets.
- Idea: A fog-aware route and pacing layer: when visibility drops it re-sequences stops, widens customer ETAs automatically, prompts rest breaks and reads directions aloud in Hindi, so speed targets never outrank safety.
- AWS (first guess): Amazon Location Service, Lambda, EventBridge, Polly, DynamoDB, IoT Core (optional)

### I20 — Fair Promise Planner: worker-safe delivery windows on peak nights

- Product: Amazon Now delivery operations (internal)
- Profile: P4
- Lens: winter_user_need
- Evidence: S07, CA-017, CA-018, CA-019
- Problem: Striking workers demanded an end to 10 to 15-minute targets, and the labour ministry asked platforms to stop 10-minute promises.
- Idea: A planner that sets each zone's promised window from the riders and conditions actually available, so peak-night promises are ones workers can safely keep, with a dashboard showing promise against capacity.
- AWS (first guess): Lambda, DynamoDB, EventBridge, SageMaker AI, QuickSight

### I21 — Shaadi List on Alexa+: shared wedding gifting and outfit list in Hinglish

- Product: Alexa+ India (external)
- Profile: P2
- Lens: winter_user_need
- Evidence: PM-038, S09, CA-010, CA-011
- Problem: Families shop for weddings together, against fixed dates, with delivery and wrong-item risk, and the conversation happens in Hindi or Hinglish.
- Idea: A voice-first shared list in Alexa+ where relatives add gifts and outfits by voice, see who's buying what, and get "order by" nudges tied to the wedding date.
- AWS (first guess): Alexa Skills Kit, Lambda, DynamoDB, EventBridge Scheduler, Polly

### I22 — NYE Pre-book on Amazon Now

- Product: Amazon Now (external)
- Profile: P1
- Lens: winter_user_need
- Evidence: S07, CA-015, CA-017, CA-009
- Problem: New Year's Eve orders fail on strike and peak nights.
- Idea: Let users pre-book party essentials for a delivery window on 31 December, days in advance.
- AWS (first guess): Lambda, DynamoDB, EventBridge Scheduler, Amplify

### I23 — Doorstep photo-proof refunds

- Product: Amazon.in returns (external)
- Profile: P2
- Lens: winter_user_need
- Evidence: S09, CA-012, CA-013
- Problem: Wrong-product disputes are slow.
- Idea: Customer photographs a wrong item at the door for an instant refund decision.
- AWS (first guess): Rekognition, Lambda, S3, DynamoDB

### I24 — Festive Peak Copilot in Seller Assistant (Hinglish)

- Product: Amazon.in AI Seller Assistant (external)
- Profile: P3
- Lens: competitor_gap
- Evidence: PM-042, PM-041, DL-024, S09
- Problem: Amazon is betting its India growth on AI tools for small sellers, but the Seller Assistant doesn't warn sellers about festive-peak risks: stock-outs, wrong-item returns, slow dispatch.
- Idea: A peak-season mode for the Seller Assistant that forecasts which SKUs will run out or attract returns and suggests fixes in Hinglish, a week before the sale.
- AWS (first guess): Bedrock, SageMaker AI (forecasting), Lambda, DynamoDB, S3

## Merged duplicates

- I22 merged into I07: pre-booking is one feature of the Honest ETA promise engine.
- I23 merged into I08: the customer-side photo check is the same verification idea as the associate-side check.
- I15 merged into I14: both are developer-toil agents; Review Minion has the stronger evidence (review is now the bottleneck) and a clearer demo.
- I13 merged into I03: routing to cheaper models is one of Token Meter's budget actions.

## Shortlist for panel

I07, I08, I09, I06, I10, I19, I16, I14, I11, I03

# PRD: Arthos, AI agent cost monitoring and optimisation

**Name:** Arthos (the repository is still called AlphaQHard)
**Status:** Updated 19 Dec 2026. Live on AWS since 19 Dec. Section 7.0 says what is built, what was tried on AWS and what is planned.
**Event:** Winter Hacks (WeMakeDevs × AWS Builder Center), 17–20 Dec 2026, submission by 20 Dec midnight IST
**Related files:** `architecture/00-overview.mmd` to `architecture/20-ai-communication.mmd`, `market-research.md`, `plans/kubernetes.md`

---

## 1. Summary

Companies that put AI agents into production cannot predict or control what those agents cost. One question might take an agent 2 steps; the next might take 20. Bills spike on busy days, and a single agent stuck in a loop can burn money for hours before anyone notices.

Our product is a **cost monitoring and optimisation platform for AI agents running on AWS**. A customer connects in about two minutes, without changing code: one CloudFormation stack places our **proxy** (a Layer 7 AI gateway) in their own AWS account, and their AI apps are pointed at it by changing one setting. From then on, every AI call is counted, checked against the customer's rules and, when they choose, switched, held or stopped.

It has three parts:

| Part | Question it answers |
|---|---|
| **Observability** | What are we spending, on what, and why did it change? |
| **Controllability** | How do we stop spend going over budget without breaking the product? |
| **Optimisation** | How do we spend less on the same calls? (We measure cost; the customer checks the answers.) |

---

## 2. Problem

### 2.1 What customers face
1. **Unpredictable bills.** Agents work in loops, so cost per request varies widely, and monthly bills are hard to forecast.
2. **Waste.** Many apps send easy questions to large, expensive models.
3. **Late discovery.** AWS billing data arrives hours later, so overspend is found after the money is gone.
4. **No safe way to act.** Teams can see a spike, but stopping an agent in production is risky and manual.
5. **No link between cost and releases.** When a new version of a product makes AI cost jump, nobody can tell which change caused it.

### 2.2 Evidence
- AWS announced Bedrock Gateway (dollar spend caps) and Smart Routing (cheap models for easy questions, 40–50% lower cost in AWS's early results) on 1 Dec 2026, both in **gated, invite-only preview** with no public pricing. [About Amazon](https://www.aboutamazon.com/news/aws/amazon-bedrock-gateway-smart-routing-reduced-ai-costs)
- Gartner (March 2026) warns that leaders face substantial cost overruns from LLM-based agent initiatives. [Gartner abstract](https://www.gartner.com/en/documents/7527385)
- Google Cloud noted that traditional cost tools "typically alert managers, but don't enforce budget caps." [Google Cloud](https://cloud.google.com/blog/topics/cost-management/introducing-spend-caps-ai-cost-visibility-next26/)
- Many vendors launched agent budget features in 2026 (Portal26, Harness, Airia, Cognition, Cloudflare), which shows real demand. See section 4.

**Not yet proven:** that customers would pay for *our* product. No "I'd pay for this" quotes were found during research.

---

## 3. Goals and non-goals

### 3.1 Goals
1. Connect a customer's AI apps in **under 2 minutes, with no code changes, in any language**.
2. Show the cost of every AI call **within seconds**, not hours.
3. Let customers set rules once, then **enforce them automatically** (switch model, hold, stop, cut loops).
4. Explain **why** cost changed, in plain English, down to the product version, model and end user.
5. Recommend concrete savings, including whether to self-host on GPUs.
6. **Never break the customer's app**, and never take prompts out of their account.

### 3.2 Non-goals
- We do not host or deploy the customer's app (unlike Porter).
- We do not provide general cloud cost management for non-AI services.
- We do not judge the quality of AI answers.
- We do not make spending decisions the customer has not set a rule for.

---

## 4. Competitors and how we differ

| Company | How customers connect | What they offer |
|---|---|---|
| Helicone | Change base URL + one header | Cost per model and user, alerts (status unclear in 2026) |
| Portkey (acquired by Palo Alto Networks, May 2026) | Base URL swap | Cost per call, gateway features |
| LiteLLM | Self-hosted proxy (Docker + Postgres) | Budgets per key, user, team, organisation |
| Cloudflare AI Gateway | Base URL change | Spend limits per user/team/app; **block or route to cheaper model** (since June 2026) |
| Datadog LLM Observability / AI Gateway | `ddtrace` auto-instrumentation; gateway | Tracing, budgets per user |
| OpenLLMetry, OpenLIT, Langfuse | OpenTelemetry SDKs / operator | Observability, no enforcement |
| AWS Bedrock Gateway | Gated preview | Dollar caps per user/role, smart routing |

Sources: [Cloudflare spend limits](https://developers.cloudflare.com/ai-gateway/features/spend-limits), [Datadog auto-instrumentation](https://docs.datadoghq.com/llm_observability/instrumentation/auto_instrumentation/), [TrueFoundry on LiteLLM](https://www.truefoundry.com/blog/helicone-vs-litellm), [LLM gateway comparison](https://baeseokjae.github.io/posts/llm-gateway-comparison-2026/).

**Not unique to us:** cost tracking, per-user spend limits, switching to a cheaper model at a limit, loop detection.

**Our differentiators** (not found in the products checked; not an exhaustive search):
1. **The proxy runs inside the customer's AWS account.** Prompts go only from there to the AI provider the customer already uses, never to us.
2. **Cost per product version**, with **rollback** and a **pre-launch cost check** before a new version goes live.
3. **One-click discovery** of the AI apps in an AWS account.
4. **Self-host vs API advice** using real GPU prices and the customer's real GPU limits, with a "Launch for me" option.

---

## 5. Users

| Persona | Who | What they want |
|---|---|---|
| **Platform / DevOps engineer** (primary) | Runs the company's AWS and AI apps | Two-minute setup, nothing that can break production |
| **Engineering manager** | Owns the AI feature and its budget | Clear numbers, alerts, the ability to approve stop/continue |
| **Finance / FinOps** | Pays the bill | Forecasts, per-team and per-product cost |

**Target customer:** a company running one or more AI agents in production on AWS, spending enough on AI that a surprise bill matters.

---

## 6. User journey

### 6.1 Setup (about 2 minutes)
1. **Sign up** with Google, or with email and password (Amazon Cognito). Each new person gets their own workspace; teammates are invited into it.
2. **Enter AWS account ID and click once.** A CloudFormation stack creates, in the customer's account:
   - our **proxy** (Rust, on AWS Lambda),
   - a **permission role** our platform can borrow.
3. **Tick your AI apps.** We list Lambda functions, ECS services and apps on Kubernetes (EKS), score clues (setting names such as `OPENAI_API_KEY`, the app's name) and pre-tick the likely ones. Apps that use Bedrock or Anthropic are shown but not ticked, because we cannot count those calls yet. The customer confirms.
4. **Done.** We change one setting on each ticked app so its AI calls go to the proxy. Costs appear within a minute.

### 6.2 Later, only when useful
- A budget is **suggested** from real spend after three full days (1.5 times the busiest of the last 7 full days), accepted with one click.
- Slack and email alerts, rollback and GPU prices are offered when first needed.

### 6.3 Example: Christmas sale day
1. Traffic jumps tenfold. After 10 minutes of high spend, a **spike alert** arrives with an AI explanation: "92% of the increase comes from the gift-recommendation feature in version 2.3."
2. At **80%** of budget, the alert names a cheaper model if a cost test found one, with dollars; one click switches all of that app's calls within seconds. A model not tested yet is offered as a test.
3. At **100%**, new requests are held and the user chooses **Stop** or **Continue**.
4. Before launching version 2.4, the **pre-launch check** shows it will cost 18% less.

---

## 7. Features and requirements

Priority: **P0** = must work in the hackathon demo, **P1** = build if time allows, **P2** = in the architecture, later.

### 7.0 Built or planned (19 Dec 2026)

"Built" means it works on our own machines and is covered by tests. What we have seen working on real AWS:

| On AWS | State on 19 Dec 2026 |
|---|---|
| Platform: ten services, database, website, live demo | Running in Mumbai, all health checks pass |
| Alert email to the platform's owner | Confirmed |
| GPU launch, and the borrowed role it needs | Tested between two accounts (`docs/testing/gpu-launch.md`) |
| Three sample customer apps | Deployed, not connected yet |
| Sign-up and sign-in with the new pages | Not tested on AWS yet |
| Connecting an app, then a real AI call through the proxy in Lambda | Not tested on AWS yet |
| Continue with Google | Set up on 19 Dec, not tested on AWS yet |
| Connecting an app, an AI call through the proxy in Lambda, disconnecting | Tested on LocalStack, a pretend AWS (`make localstack-test`) |
| Finding apps on a real EKS cluster, and checking the line the owner adds | Tested between two accounts (`plans/kubernetes.md`) |
| Agent on Bedrock AgentCore | Built, switched off: a new AWS account has a limit of 0. The AI service runs the same agent instead |

| Feature | Built | Planned |
|---|---|---|
| F1 Cost dashboard | Live costs, forecast, per version, model, user and conversation; calls without token counts shown as "not measured"; suggested budgets | |
| F2 Spike alerts | Yes | |
| F3 Loop detector | Yes; owner chooses ask first or stop automatically | |
| F4 Early warning | Names a cheaper model, with dollars only if a cost test measured them; one-click switch | Switching automatically by rule |
| F5 Hold at 100% | Yes | |
| F6 Roll back | Model switches, budgets, loop settings; code through a Lambda alias or ECS | Rolling back prompts |
| F7 Cost check before switching | Yes, on live calls, with a likely range; after a switch, shows what it really saved | |
| F8 Savings ideas | Cheaper models worth testing, then the measured saving; notes on long answers, caching and cut-off answers | Flex and Batch prices; a model per request type; recommendation agent |
| F9 GPU | Prices, the connected account's own limit, self-host break-even from a published speed test; **Launch for me** for one small server (g4dn.xlarge), 3 hours at most | Larger servers, Spot prices, stop when idle, installing a model |
| F10 App discovery | Lambda and ECS, connected with a click; EKS: finds the apps and checks the line the owner adds (tested on a real cluster) | Connecting on EKS with a click (`plans/kubernetes.md`) |
| F11 Notifications | Dashboard, Slack, email | Teams |
| F12 Accounts | Open sign-up with email or Google, a workspace each, separate customers, team invites, admin and viewer roles, a key per customer | Organisations with several teams |
| Providers | Hive, OpenAI and any OpenAI-compatible address | Bedrock and Anthropic request formats |

### 7.1 Observability

**F1. Cost dashboard** (P0)
- Shows spend now, forecast to month end, and cost per product version, model and end user.
- The "Why did it go up?" button gives a plain-English answer from the root cause agent.
- *Acceptance:* a request through the proxy appears on the dashboard within 10 seconds with correct cost (tokens × current price). A call whose token counts the provider never sent is shown as **not measured**, never as $0.

**F2. Spike alerts with a wait time** (P0)
- Alert only if spend stays above normal for X minutes (customer sets X).
- *Acceptance:* a 1-minute burst does not alert when X = 5; a 6-minute rise does.

**F3. Runaway loop detector** (P1)
- Flags a conversation where the same tool is called with the same arguments and gives the same result repeatedly. The owner chooses per app: ask first (default; unanswered, it continues) or cut automatically.
- *Acceptance:* a test agent stuck in a loop is cut within 5 seconds of crossing the threshold.

### 7.2 Controllability

The customer sets rules once; we enforce them automatically. We never act without a rule the customer set or accepted.

**F4. Early warning at 80%** (P0)
- Notify the user and suggest a cheaper model. If a cost test measured it, show the saving in dollars and a one-click switch; if not, offer to try it on a few calls and claim nothing. The Optimise page shows the same figure (F8).
- If no model can be cheaper, or a test found it is not, the alert suggests none. A model the owner chose in advance is still offered, with what we know about it.
- Switching automatically by rule: **planned**.
- *Acceptance:* after "Switch", new requests use the new model within 10 seconds.

**F5. At 100%: hold, then stop or continue** (P0)
- New requests wait in the proxy; the user chooses Stop or Continue. If no answer before the timeout, the customer's default applies.
- *Acceptance:* held requests are released in order on Continue, and receive a clear error on Stop.

**F6. Roll back** (P1)
- **AI settings** (model, prompt, limits): instant rollback through the proxy.
- **Product code**: rollback through our role (Lambda alias, ECS service revision) after user approval (P2).

**F7. Pre-launch cost check** (P1)
- Copies about 30 live calls to the new model or answer limit, throws the copies away, and reports measured cost versus current. No prompts or keys are stored (this replaced replaying saved requests).
- The copies are a sample spread over about an hour, or the very next calls if the owner wants a quick answer.
- A copy that failed counts as its own cost plus the original call's. A pair without token counts is left out and reported.
- "Cheaper" appears only when the whole likely (95%) range is a saving.
- *Acceptance:* a model tested against itself shows no clear difference.

### 7.3 Optimisation

**F8. Saving suggestions** (P1)
- **Cheaper model:** two steps. Every call of the last 7 days is priced again on each other model of the same provider; a model that could save money with nothing cached is **worth testing**, without a figure. A cost test (F7) then gives the saving. Prices alone are not enough: on Hive, GLM's lower prices suggested 51% less, but its longer answers made short questions 91% dearer. A monthly figure needs a day of calls.
- **Notes without a saving:** answers cut off, long answers and hidden reasoning, prompts that are rarely cached, calls not measured, models without a price. They show what these cost, not a guess at what could be saved.
- **What a switch really saved:** cost per call before and after each switch, with its likely range, next to what the cost test said. Losses count.
- Savings are labelled **Measured** (cost test) or **Confirmed** (after a switch); an estimate is never shown as a saving. We do not judge answers.
- A switch moves all of an app's calls on a model. Customers who know which calls are easy can send them under their own `x-aq-app` name and switch only those.
- **Planned:** finding easy requests, Bedrock **Flex**, **Batch**, and an agent that words the ideas (rules produce every number).
- *Acceptance:* F4 and F8 always name the same model and dollars.

**F9. Self-host vs API and GPU launcher** (P1 cards, P2 launch)
- We compare the app's real cost per call with renting a server, and show the calls per month at which the server pays off. This needs a published speed test of that model on that server (`config/gpu-benchmarks.json`, with sources) and its AWS price; without both we give **no verdict**.
- Cards show on-demand prices. GPU Spot prices: **planned**.
- We check the customer's GPU limit through Service Quotas.
  - **Limit high enough:** cards; a **Launch for me** button on the g4dn.xlarge card, for admins, if the customer allowed it when connecting. It starts after they confirm the price and a time limit of 1 to 3 hours, and deletes itself then. Stopping when idle is **planned**.
  - **Limit 0 or too low:** read-only cards with a link to request a higher limit and steps to start it themselves.
- Example Mumbai prices (AWS Price List, Dec 2026): g4dn.xlarge $0.58/hr, g6.xlarge $0.97/hr, g5.xlarge $1.21/hr, g6e.xlarge $2.24/hr, p4d.24xlarge $26.34/hr, p5.48xlarge $66.05/hr.

### 7.4 Platform

**F10. App discovery and one-click setup** (P0 for Lambda, P1 for ECS, P2 for EKS)
**F11. Notifications**: email (default), Slack, Teams, live dashboard alerts (P0 email + dashboard). Teams is planned.
**F12. Accounts**: workspaces, team invites, roles, API keys (P0 basic). Organisations with several teams are planned.

---

## 8. Architecture

Full diagrams: `architecture/00-overview.mmd` (start here) and one file per part.

### 8.1 Customer side
- **Proxy:** Layer 7 HTTPS reverse proxy (AI gateway), Rust, on AWS Lambda with a streaming function URL. Reads requests in the OpenAI format; passes streaming answers through; counts tokens and sends the numbers after the answer, so the app does not wait for us; applies rules from a local copy at most 10 seconds old, and always asks for the newest when an app is held or stopped; holds requests at 100%. Apps keep their own provider key, which is never stored.
- **Permission role:** used by our platform for app discovery, connecting apps, code rollback, GPU limits and, only if the customer says yes, starting one small GPU server.

### 8.2 Our platform (AWS, Mumbai)
- **Front door:** API Gateway (HTTP API) with request limits, a private link to an internal load balancer, and Cognito for sign-in.
- **Services:** ten containers on ECS Fargate (arm64).

| Service | Language | Job |
|---|---|---|
| Dashboard | Next.js | Pages, sign-in and role checks, public demo |
| Ingestion | Rust | Receive usage from proxies, validate, store once |
| Cost | Rust | Tokens × price; per-minute totals; forecast; all savings figures; cost test and switch results |
| Limit | Rust | Budgets and rules (Cedar), loops, cost tests, prices, change history |
| Control | Go | Continue, stop and switch decisions |
| Notification | Go | Dashboard alerts, Slack, email (SNS) |
| Optimisation | Go | Words the savings ideas, GPU prices and limits, self-host break-even |
| Account | Go | Connect AWS accounts, find and watch apps, rollback, team |
| AI | Python | Root-cause explanations |
| Detection | Python | Spikes, release cost checks |

- **Agent:** the root-cause agent (Strands) runs in the AI service, or on Bedrock AgentCore Runtime where the account allows it. Its tools only read, for one customer, and its numbers are checked against the data.
- **Communication:** API Gateway for outside callers; DynamoDB Streams for usage; private HTTP between services; leases in DynamoDB so one copy does a job at a time.
- **Data:** DynamoDB for everything (17 tables).
- **Infrastructure as code:** AWS CDK in Go.

### 8.2a Planned, not built
- **Kinesis, Firehose, S3 + Athena and OpenSearch** for very large volumes and old history.
- **EventBridge** as an event bus between services.
- **SageMaker AI** forecast, once there are weeks of data to learn from. The forecast is arithmetic today.
- Measuring a GPU server's real speed, and larger servers on **EC2**.
- **WAF**, connecting apps on EKS with a click (`plans/kubernetes.md`), the on-premise edition (EKS Anywhere), and an automatic daily check against the provider's bill.

### 8.3 Tools
**Used, from the Winter Hacks list.** Open source: Strands Agents, Cedar, Finch (Docker also works), Corretto, Firecracker (underneath Lambda and Fargate). AWS: Lambda, API Gateway, ECS Fargate, S3, DynamoDB, Cognito, and EC2 for the GPU server a customer can start. For development: SAM CLI runs the sample apps on a laptop, and LocalStack tests the Connect flow on a pretend AWS. That is 14 of the 21 tools on the list. Built and ready to go online: a status page on Lightsail. The live demo's images were built with Docker.

**Used, other AWS services:** Bedrock AgentCore (optional, off in the live demo), CloudFormation, CDK, ECR, SNS, IAM, Secrets Manager, CloudWatch, Elastic Load Balancing, Price List, Service Quotas.

See `architecture/16-tool-checklist.mmd`.

---

## 9. Non-functional requirements

| Area | Requirement |
|---|---|
| Added delay | Rule check under 1 ms; total added delay measured at 0.7 ms per request on a laptop (`cost-truth.md`), not yet measured on Lambda |
| Availability | The proxy runs on Lambda and keeps working if our platform is down. Planned: apps fall back to calling the model directly if the proxy itself fails |
| Fail-open | If our platform is unreachable, the proxy keeps forwarding with the last known rules, and sends the usage it kept once we are back. On Lambda, usage kept by a copy that AWS retires before then is lost |
| Privacy | Prompts and answers never reach us; only numbers (tokens, cost, model, version, IDs) do |
| Security | Borrowed IAM role (no stored keys); customer can revoke by deleting the role; a change history. See `threat-model.md` |
| Freshness | Usage visible on dashboard within 10 s; rules reach proxies within 10 s |
| Accuracy | Within 1% of the provider's bill, every call counted once. Hive documents no billing API, so a person compares them with `scripts/check-bill.py`; an automatic daily check is planned. Our price list is compared with Hive's price page daily |
| Multi-tenancy | Every record keyed by customer ID; a key per customer. Planned: request limits per customer |

---

## 10. Success metrics

**Product**
- Time from sign-up to first cost on dashboard: under 2 minutes (median).
- Share of customers who set at least one rule in week 1.
- Savings from applied switches: measured cost per call before and after, losses included.
- Zero customer outages caused by the proxy.

**Hackathon**
- Demo shows end to end, live: setup → cost appears → spike alert with explanation → switch model → hold and continue.
- Writeup lists every AWS tool used and where.

---

## 11. Hackathon scope (18–20 Dec)

This was the plan on 18 Dec, kept as a record. Much of the right-hand column was built after all: section 7.0 has the current state.

| Build for the demo (P0) | Show as designed, not built (P1/P2) |
|---|---|
| Proxy (Rust) for OpenAI-format APIs | EKS discovery, code rollback |
| One-click CloudFormation stack + Lambda app discovery | EKS Anywhere on-premise edition |
| Ingestion, Cost, Limit (Cedar), Detection (spike), Notification (email + dashboard) | Daily bill reconciliation |
| Control: switch model, hold → stop/continue | GPU "Launch for me" |
| Root cause agent (Strands on Bedrock) | SageMaker forecast (simple moving average instead) |
| Dashboard: Observe + Control pages | OpenSearch, Kinesis (DynamoDB streams instead), Athena |
| GPU cards (read-only) from Price List API | |
| Sample apps: Python and Java (Corretto) through the proxy | |

**Demo story (under 3 minutes):** Christmas sale on a shop's AI support agent, as in section 6.3.

**Cost guard:** use pay-per-use services, no NAT gateway, one copy of each service (about $3.75 a day plus usage), and `scripts/destroy.sh` after judging.

---

## 12. Risks

| Risk | Mitigation |
|---|---|
| Crowded market (Cloudflare, Datadog, Portkey, AWS's own previews) | Lead with the four differentiators in section 4 |
| Proxy outage breaks customer AI calls | The proxy runs on Lambda in the customer's account and keeps working without us. Planned: fall back to direct calls |
| Customers' infrastructure code undoes our setting on next deploy | Detect drift; show the one line to add to CDK/Terraform |
| Only OpenAI-format calls are counted | Say so on the Connect page and leave other apps unticked; Bedrock and Anthropic formats are planned |
| AWS spend with no credits | Cost guard in section 11; `make destroy` after judging |
| End-user cost needs app cooperation | Optional label header; everything else works without it |

---

## 13. Build phases

Ordered so a working demo exists as early as possible; each phase adds to something that already works. Submission closes 20 Dec, midnight IST.

### 13.1 Hackathon (18–20 Dec)

Phases 0 to 4 are built and deployed. Still to do: the checks on AWS marked "not tested" in section 7.0, the video and the submission. The table is the plan as written on 18 Dec; the AI provider became Hive, not Bedrock.

| Phase | When | Work | Done when |
|---|---|---|---|
| **0. Setup** | 18 Dec, 2–3 h | Repo folders (`proxy/`, `services/`, `ai/`, `dashboard/`, `infra/`); AWS CDK (Go) skeleton; Zero spend budget alert; IAM user per teammate (stop using root); redeem the $100 code; one test Bedrock call in Mumbai | An empty stack deploys and a Bedrock call answers |
| **1. Core loop** | 18 Dec – early 19 Dec | Proxy (Rust): forward to Bedrock (re-signed), count tokens, send usage; Ingestion + Cost into DynamoDB; dashboard Observe page | A sample app's request appears on the dashboard with the right cost (**minimum demo**) |
| **2. Control** | 19 Dec | Limit service with Cedar rules, fetched by the proxy; 80% warning + Switch model; 100% hold with stop/continue; email + dashboard alerts | The Christmas sale story works: warning → hold → continue |
| **3. Intelligence** | Late 19 Dec | Probabilistic spike detection (Bayesian change-point with an expected-range band; SageMaker Random Cut Forest after the AWS deploy); agent-led cause investigation (Strands, Hive via our own proxy) with bootstrapped confidence ranges; month-end forecast; Optimise page with savings ideas and read-only GPU cards (Price List API, Service Quotas); loop detector if time allows | A spike alert arrives with its probability and a plain-English explanation whose numbers match the data |
| **4. One-click onboarding** | Morning 20 Dec | CloudFormation stack (proxy, role); Lambda app discovery; sample apps in Python and Java (Corretto) | Account ID to cost on dashboard in about 2 minutes |
| **5. Demo + submission** | Afternoon/evening 20 Dec | Video under 3 minutes; writeup + README (problem, build, AWS fit, tool checklist, AI coding tools used); submit with 2 h buffer; switch off hourly-charged resources | Submitted before midnight |

**If time runs short, cut in this order:** Phase 4 discovery (set up by hand), GPU cards, saving suggestions. Never cut Phases 1, 2 and 5.

**Parallel work (team of 3–4):** A: proxy (Rust) · B: services + CDK (Go/Rust) · C: dashboard (Next.js) · D: AI agent, sample apps, video.

### 13.1a Phase 3: what is exact and what is probabilistic

| Exact (plain code, tested) | Probabilistic |
|---|---|
| Cost per request, totals, budgets, forecast arithmetic | **Spike detection:** Bayesian online change-point detection gives the probability that an app's spending pattern changed; alert when it stays high for the owner's wait time and spend is above the expected range |
| Which models are worth testing (each call priced again on the other model) | **Cause breakdown:** contribution of each version / model / user / app with bootstrapped confidence ranges, and a "within normal variation" test |
| GPU prices and quota (AWS APIs) | **Investigation and wording:** a Strands agent chooses where to drill down and writes the explanation |
| Every action (hold, stop, switch, cut) needs a rule or the owner's click | |

Guards: the agent's tools are read-only; every number in its answer is checked against tool results, and the calculated breakdown is shown instead if a number does not match; the page works without the AI.

### 13.2 After the hackathon

| Phase | Focus | Main work |
|---|---|---|
| **6. Production-safe** (built 18 Dec, on AWS since 19 Dec) | Reliability and security | Per-customer keys, Cognito sign-in with roles, two copies with leases, health checks and clean shutdown, drift detection with Reconnect, alarms, backups, CI with audits, end-to-end and load tests, redesigned dashboard, threat model (`docs/threat-model.md`) |
| **7. Complete the features** (built 18 Dec, on AWS since 19 Dec) | Catch waste, prove savings, undo mistakes | Loop guard (the owner chooses who stops a loop), pre-launch check on live copies of calls instead of saved prompts, release cost check, code rollback (Lambda alias, ECS), ECS discovery, change history. Postponed: SageMaker forecast (too little data), Kinesis + Athena + OpenSearch (not needed at this load), EKS discovery. GPU "Launch for me" was added on 19 Dec |
| **8. Ready for more than one company** (built 18 Dec, on AWS since 19 Dec) | Multi-customer MVP | Live demo with sample data, cost per conversation, savings report, Slack and email alerts, customer list and team invites, other AWS accounts, other providers with own prices. Left out for the hackathon: trial companies, pricing tests, onboarding feedback |
| **9. Kubernetes** (first step built 19 Dec) | Apps on Amazon EKS | Built: find AI apps on EKS and show the line to add. Planned: connect with a click, then roll back. See `plans/kubernetes.md` |
| **10. Scale** (planned) | Enterprise | Bedrock and Anthropic formats, Teams alerts, on-premise edition (EKS Anywhere) |

---

## 14. Open questions
1. ~~Product name.~~ Arthos, chosen 19 Dec 2026.
2. Pricing model: per request tracked, percentage of AI spend saved, or flat per account?
3. ~~Is GPU "Launch for me" worth the extra permission customers must grant?~~ Built as a choice, off unless the customer allows it.
4. Should rules ever act without a customer-set rule in emergencies (e.g. a hard loop ceiling)? Current answer: only through defaults the customer accepts at sign-up.
5. ~~Which framework for the proxy?~~ Built on axum, which uses tokio and hyper.
6. Do possible customers run their AI apps on EKS with a private address, and deploy from git? That decides how Kubernetes support is built.

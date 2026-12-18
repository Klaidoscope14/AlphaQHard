# User personas (proto-personas)

**Status:** hypotheses, not research. Written 18 Dec 2026 from the [PRD](../PRD.md) (§5, §6), [market research](../market-research.md) and the design research behind [design-system.md](design-system.md). **No user interviews have been done yet.** Every quote is an illustration of how we *think* this person talks, not something a real person said. Lines tagged **[VALIDATE]** are the riskiest guesses.

**Why these matter now:** they decide what each dashboard screen leads with. See §5 for the screen-by-screen consequences and [plan.md](plan.md) for the screens.

| | Persona | Role in the product | Priority |
|---|---|---|---|
| 1 | **Platform Priya** | Connects the account, owns reliability, gets paged | **Primary**: design for them first |
| 2 | **Manager Maya** | Owns the AI feature and its budget; decides continue or stop | **Secondary**: the demo's decision-maker |
| 3 | **FinOps Farhan** | Pays the bill, forecasts, reports cost by team | Tertiary: served by Overview and exports, no screens of their own yet |

---

## 1. Platform Priya (primary)

### Bio & demographics
- 26–35, platform / DevOps / SRE engineer, 3–8 years' experience.
- Works at a product company of 50–500 people running AI agents in production on AWS; on the team that owns the AWS accounts, CI/CD and on-call. **[VALIDATE]** that the buyer company is India-first (our platform runs in Mumbai and our demo is an e-commerce sale).
- Lives in Slack, the AWS console, Grafana or Datadog, and the terminal. Reads engineering blogs and Hacker News; skims vendor docs before any sales call.
- Has been on-call during a sale or launch and remembers it.

### Quotes (illustrative, not real)
- "I'm not putting anything in the request path that can take production down."
- "If setup takes more than an afternoon, it isn't happening this quarter."
- "The AWS bill tells me we overspent yesterday. I need to know now."

### Pains
- AWS billing and Cost Anomaly Detection can take up to 24 hours to show an anomaly ([AWS docs](https://docs.aws.amazon.com/cost-management/latest/userguide/manage-ad.html)), so an agent stuck in a loop burns money for hours unnoticed.
- No safe, quick way to slow or stop one AI feature without a code deploy.
- Every new vendor means more agents, SDKs, IAM work and security review.
- Gets asked "why did the bill jump?" by managers and has to dig through logs by hand.

### What they're trying to accomplish
- Connect cost monitoring to every AI app **without code changes** and without risk to production.
- Get alerted **within minutes** about abnormal AI spend, with enough detail to act.
- Answer "why did cost change?" in one place, down to app, version and model.

### Goals
- Short term: a working setup in under 10 minutes that they can explain in a design review.
- Ongoing: zero incidents caused by the cost tool; fewer 2 a.m. pages.
- Longer term: be the person who made AI spend predictable, not the one who explains surprises.

### Attitudes & influences
- **Decision-making authority:** strong say in *what* gets installed and can block it on reliability or security grounds; usually can't sign a purchase alone. **[VALIDATE]** the spend level they can approve without a manager.
- **Decision influencers:** their tech lead, security team, peer recommendations, open-source alternatives (LiteLLM, Langfuse), how the docs and setup feel in the first 10 minutes.
- **Beliefs & attitudes:** fail-open beats fail-closed; skeptical of anything that "takes action" automatically; trusts numbers they can trace; dislikes tools that need a sales call to try.

---

## 2. Manager Maya (secondary)

### Bio & demographics
- 32–42, engineering manager or head of product engineering who owns an AI feature (support bot, recommendations, an internal agent).
- Same kind of company as Priya; reports to a VP or CTO who watches cloud cost.
- Lives in Slack, Jira or Linear, Google Sheets and planning meetings; checks dashboards on a phone between meetings. **[VALIDATE]** how much they use a phone vs a laptop for this.

### Quotes (illustrative, not real)
- "Tell me if we're on track for the month, and what you need from me."
- "I'd rather lose a feature for an hour than blow the quarter's budget, but I need to decide that, not a script."
- "Which release made this expensive?"

### Pains
- Finds out about overspend in a monthly review, when it's too late to change anything.
- Can't tie AI cost to a specific release, so every feature looks equally risky.
- On a busy day, has to choose between a broken customer experience and a surprise bill, with no data and no time.

### What they're trying to accomplish
- Keep each AI feature within its budget without slowing the team down.
- Make the **continue or stop** call quickly and with the facts in front of them.
- Show leadership that AI cost is under control, release by release.

### Goals
- Short term: get through sale days and launches with no surprise bill and no outage.
- Ongoing: set budgets once and only be asked when a decision is really needed.
- Longer term: justify more AI features by proving their cost is predictable.

### Attitudes & influences
- **Decision-making authority:** owns the feature's budget; can approve continue/stop and likely a tool purchase within the team's budget. **[VALIDATE]** whether they or the VP signs the contract.
- **Decision influencers:** VP or CTO, Priya's technical assessment, finance's monthly numbers, peer managers.
- **Beliefs & attitudes:** wants control, not automation that surprises them; trusts plain-English explanations only when the numbers are shown; will ignore a tool that sends noisy alerts.

---

## 3. FinOps Farhan (tertiary)

Kept short on purpose: we don't build screens just for this persona in the hackathon.

- **Who:** finance or FinOps analyst, 28–45, responsible for cloud cost reporting and forecasts; works in spreadsheets, AWS Cost Explorer and monthly reviews.
- **Quote (illustrative):** "Give me a forecast I can defend and a breakdown by team."
- **Pains:** AI spend is a single line on the AWS bill with no owner; forecasts miss because agent cost varies with traffic.
- **Trying to accomplish:** allocate AI cost to teams and products; forecast month-end; spot waste.
- **Authority:** often signs off or blocks the purchase on cost grounds. **[VALIDATE]**
- **Beliefs:** trusts exported data over dashboards; wants to see how each number is calculated.

---

## 4. Who we are not designing for (yet)

- **Solo developers and hobby projects:** small bills, no budget owner, no need for hold or stop.
- **Large enterprises with a FinOps platform team:** need SSO, approvals across many accounts, and procurement; out of reach before the deadline.
- **Teams not on AWS:** the one-click setup depends on CloudFormation.

## 5. What this means for the dashboard

| Screen | Leads with | For | Because |
|---|---|---|---|
| Connect wizard | "About 2 minutes, no code changes", what the stack creates, fail-open promise | Priya | Their first ten minutes decide adoption; they need to see it can't break production |
| Overview | "Am I OK?" in 5 seconds: spend today, forecast, app status | Maya first, Priya second | Maya checks between meetings; Priya drills down from there |
| Hold decision dialog | Facts, countdown, default, two clear outcomes | Maya | They make the call; it must be fast and phone-friendly |
| Why did cost change? | Plain-English answer plus "numbers checked" and the data behind it | Maya reads, Priya verifies | Both distrust explanations without numbers |
| Requests log, App detail | Filters, versions, models, raw tokens | Priya | Tracing a cause needs detail |
| Budgets | Plain-language rules ("Hold and ask me"), presets | Maya | Sets rules once, then is only asked when it matters |
| Settings: alerts | Quiet by default, spike wait time | Both | Noisy alerts get ignored |
| Exports, forecast detail (P2) | CSV, cost by team | Farhan | Not in the hackathon build |

**Design rules that follow:**
1. Never take an action the user didn't set a rule for; say what the default will do before it happens (Priya and Maya both distrust surprise automation).
2. Every number links to how it was calculated or to its raw rows.
3. Urgent decisions must work on a phone.
4. Alerts are few and specific; each links to the view that explains it.

## 6. Validation plan

Talk to 5 people per persona after the hackathon (or 2–3 before the demo if anyone is reachable). Start with the riskiest assumptions:

| # | Assumption | Persona | How to test |
|---|---|---|---|
| 1 | They'd put a proxy in the request path if it fails open | Priya | Ask how they evaluated past gateways (LiteLLM, Portkey); what would make them say no |
| 2 | Under-24-hour cost alerts are a real, felt need | Priya, Maya | Ask about the last AI or cloud bill surprise: when found, cost, what they did |
| 3 | Managers want to decide continue/stop themselves, not automate it | Maya | Show the hold dialog wireframe; ask what they'd click and what they'd want as default |
| 4 | Cost per release is valuable | Maya | Ask how they'd answer "which release made this expensive?" today |
| 5 | Target buyers are India-first, 50–500 people, on AWS | All | Check against the market research and any pilot leads |
| 6 | Who signs the purchase | All | Ask who approved their last dev-tool purchase |

Update this file as answers come in; graduate it to validated personas when the main assumptions are confirmed.

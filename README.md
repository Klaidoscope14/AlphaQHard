# AlphaQHard: AI agent cost monitoring and optimisation

Built for Winter Hacks (WeMakeDevs × AWS Builder Center), 17–20 Dec 2026.

Our **proxy** (a Layer 7 AI gateway) runs in the customer's own AWS account. Their AI apps point at it by changing one setting, in any language. Every AI call is counted, checked against the customer's rules and, when they choose, switched to a cheaper model, held or stopped. Our platform turns that into a live cost dashboard, alerts, AI explanations and savings advice.

- Product requirements: [docs/PRD.md](docs/PRD.md)
- Architecture diagrams (Mermaid): [docs/architecture/](docs/architecture/), start with `00-overview.mmd`
- Market research: [docs/market-research.md](docs/market-research.md)

## Layout

| Folder | What | Language |
|---|---|---|
| `proxy/` | The AI gateway | Rust |
| `services/rust/` | Ingestion, Cost, Limit, Detection | Rust |
| `services/go/` | Notification, Control, Optimisation, Account | Go |
| `ai/` | Root cause agent, spike detection, forecast | Python (uv) |
| `dashboard/` | Web dashboard | Next.js + TypeScript |
| `infra/` | AWS infrastructure (PlatformStack, CustomerStack) | AWS CDK in Go |
| `samples/` | Test apps that call AI through the proxy | Python, Java |

## Try it locally (Phase 1)

```bash
make dev                                   # DynamoDB Local, proxy :8080, ingestion :8081, cost :8082, dashboard :3000
cd samples/python-app && uv run agent.py   # one AI request through the proxy
make traffic                               # 2 minutes of agent-like traffic, capped at $0.02
```

Open http://127.0.0.1:3000 to watch the cost appear. An app only changes its base URL to `http://127.0.0.1:8080/v1`; it keeps its own provider key. Optional headers `x-aq-app`, `x-aq-version`, `x-aq-user` label requests on the dashboard.

## Budgets and control (Phase 2)

`make dev` also starts the limit (:8083), control (:8084) and notification (:8085) services. On the dashboard's **Control** page, set a budget per app (or `*` for every app):

- At the warning level (default 80%) an alert names a cheaper model with dollars if a cost test found one, or offers to test one. Switching always asks first, and moves all of the app's calls on that model.
- At 100% the proxy **holds** new calls (or refuses them, if the budget says stop) and asks the owner to **Continue** (raise the limit) or **Stop**. If nobody answers in time, the owner's preset default applies.
- Budget rules are Cedar policies in `config/policies/limits.cedar`. The decision workflow's Step Functions version is in `infra/stepfunctions/`.

Apps get an OpenAI-style `429` with code `aq_budget_reached` when a call is refused. When a model switch applies, responses carry `x-aq-model-switched: from -> to`.

## Intelligence (Phase 3)

`make dev` also starts the AI layer (:8086, on Bedrock AgentCore's app so it can move to AgentCore Runtime), the spike detector and the optimisation service (:8087).

- **Spike alerts:** Bayesian online change-point detection on each app's spend per minute gives the probability that spending changed; an alert fires once the rise has lasted the app's wait time (Control page). Each alert carries an explanation.
- **"Why did cost change?"** (Observe page): code compares two time windows by version, model, user and app, with bootstrapped likely ranges; a Strands agent (Hive DeepSeek, called through our own proxy as app `aq-rca-agent`) decides where to drill down and writes the summary. Every number in its answer is checked against the data; otherwise the calculated summary is shown.
- **Month-end forecast** on the Observe page (spent so far + recent daily rate × days left).
- **Optimise page:** models worth testing, from every call of the last 7 days; savings once a cost test has measured them; what your switches really saved; and AWS GPU prices with your account's GPU limits (read-only AWS calls, using your own AWS sign-in), with a break-even where a published speed test exists.
- **Only some calls are easy?** Send those under their own `x-aq-app` name and switch only that app.

## On AWS (Phase 4)

`make deploy` (not run automatically; it costs money) builds the Lambda packages and container images (with Finch), deploys **PlatformStack** and **DemoAppsStack**, and publishes the customer template. `make destroy` removes everything.

- **PlatformStack:** 10 services on ECS Fargate (ARM64, two copies of the key ones), 11 DynamoDB tables, API Gateway reaching the services through a VPC link and an internal load balancer, Cognito sign-in, Secrets Manager, CloudWatch alarms emailed to `ALERT_EMAIL`, and the root-cause agent on **Bedrock AgentCore Runtime**.
- **Customer stack** (the one-click link from **Connect AWS** on the dashboard): our proxy as a Lambda function with a streaming function URL, a role our platform can borrow only with the customer's external ID, and a sample bucket. Apps are connected by changing one setting: `OPENAI_BASE_URL` → `https://<proxy>/s/<secret>/a/<app>/<version>/v1`. **Disconnect** puts their own value back.
- **DemoAppsStack:** sample customer apps: `gift-shop-python` (Python), `gift-shop-java` (Java 21, Amazon Corretto) and `image-resizer` (no AI; should stay unticked).

Limitation: the customer template points at code stored in our account, so for now the "customer" must be the same AWS account (fine for the demo).

## Safe to run (Phase 6)

- **Keys:** every customer's proxy has its own API key, stored hashed, that works only for that customer.
- **Sign-in:** Amazon Cognito. Roles: `admin` (may change things) and `viewer`. Add people with `scripts/add-user.sh`. On your own machine there is no sign-in.
- **Two copies** of each key service. Leases and conditional writes keep jobs from being done twice; a takeover takes about 15 seconds.
- **Drift detection:** connected apps are rechecked every 5 minutes. If a deploy disconnects one, you get an alert, a Reconnect button and the line to add to your CDK, Terraform or SAM code.
- **Checks:** `make test`, `make e2e` (whole platform with a fake AI provider, kills the active copies), `make load` (time the proxy adds), `make audit`. CI runs all but the load test on every push.
- **Prices:** `make prices` compares `config/prices.json` with Hive's price page (CI does it daily). `scripts/check-bill.py` compares our totals with what Hive charged.
- [Threat model](docs/threat-model.md): what could go wrong, and what is still open.

To deploy: `ALERT_EMAIL=you@example.com make deploy`. Add `COPIES=1` for a cheaper demo.

## Catch waste, prove savings, undo mistakes (Phase 7)

- **Loop guard:** finds an agent that calls the same tool with the same input and gets the same result 5 times in a row. You choose per app: **ask me first** (the default; unanswered, it carries on), **stop it automatically**, or do nothing. Try it: `cd samples/python-app && uv run stuck_agent.py`.
- **Try before you switch:** copies up to 100 of an app's live calls to another model (or a lower answer limit) and compares real cost, speed and failures. The app's own answers are not touched, the copies are thrown away, and no prompt or provider key is stored. It does not judge answer quality. "Cheaper" appears only when the whole likely range is a saving.
- **Release check:** compares the cost of one request before and after each release, with a likely range, and alerts if the new version is clearly dearer.
- **Roll back:** moves a Lambda alias or an ECS service to another version that was already connected. Admins only, always confirmed. Functions without an alias cannot be rolled back here, because AWS keeps no earlier version of them.
- **ECS services** can be found, connected and watched like Lambda functions.
- **Change history** with Undo for budgets, model switches and loop settings.

## Getting started

Needs Rust, Go, Node.js, uv, Docker, AWS CDK CLI.

```bash
make help        # list tasks
make build       # build everything
make dev-up      # start DynamoDB Local (port 8000)
make hive-test   # one test call to Hive (put HIVE_API_KEY in .env first)
```

Copy `.env.example` to `.env` for secrets. `.env` is never committed.

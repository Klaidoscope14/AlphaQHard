# Developer guide

How Arthos is put together and how to run, test and deploy it. For what it is and why, start with the [README](../README.md).

- Product requirements: [PRD.md](PRD.md)
- Architecture diagrams: [architecture/](architecture/), start with `00-overview.mmd`
- Security: [threat-model.md](threat-model.md)

## Layout

| Folder | What | Language |
|---|---|---|
| `proxy/` | The AI gateway | Rust |
| `services/rust/` | Ingestion, Cost, Limit | Rust |
| `services/go/` | Notification, Control, Optimisation, Account | Go |
| `ai/` | Root-cause agent, spike and release detection | Python (uv) |
| `dashboard/` | Web dashboard | Next.js + TypeScript |
| `infra/` | AWS infrastructure (PlatformStack, CustomerStack) | AWS CDK in Go |
| `samples/` | Test apps that call AI through the proxy | Python, Java |

## Getting started

Needs Rust, Go, Node.js, uv, Docker, AWS CDK CLI.

```bash
make help        # list tasks
make build       # build everything
make dev-up      # start DynamoDB Local (port 8000)
make hive-test   # one test call to Hive (put HIVE_API_KEY in .env first)
```

Copy `.env.example` to `.env` for secrets. `.env` is never committed.

## Try it locally

```bash
make dev                                   # DynamoDB Local, proxy :8080, ingestion :8081, cost :8082, dashboard :3000
cd samples/python-app && uv run agent.py   # one AI request through the proxy
make traffic                               # 2 minutes of agent-like traffic, capped at $0.02
```

Open http://127.0.0.1:3000/overview to watch the cost appear (http://127.0.0.1:3000 is the public website). An app only changes its base URL to `http://127.0.0.1:8080/v1`; it keeps its own provider key. Optional headers `x-aq-app`, `x-aq-version`, `x-aq-user` label requests on the dashboard.

## Budgets and control

`make dev` also starts the limit (:8083), control (:8084) and notification (:8085) services. On the dashboard's **Control** page, set a budget per app (or `*` for every app):

- At the warning level (default 80%) an alert names a cheaper model with dollars if a cost test found one, or offers to test one. Switching always asks first, and moves all of the app's calls on that model.
- At 100% the proxy **holds** new calls (or refuses them, if the budget says stop) and asks the owner to **Continue** (raise the limit) or **Stop**. If nobody answers in time, the owner's preset default applies.
- Budget rules are Cedar policies in `config/policies/limits.cedar`.

Apps get an OpenAI-style `429` with code `aq_budget_reached` when a call is refused. When a model switch applies, responses carry `x-aq-model-switched: from -> to`.

## Spikes, explanations and savings

`make dev` also starts the AI layer (:8086, on Bedrock AgentCore's app so it can move to AgentCore Runtime), the spike detector and the optimisation service (:8087).

- **Spike alerts:** Bayesian online change-point detection on each app's spend per minute gives the probability that spending changed; an alert fires once the rise has lasted the app's wait time (Control page). Each alert carries an explanation.
- **"Why did it go up?"** (Overview page): code compares two time windows by version, model, user and app, with bootstrapped likely ranges; a Strands agent (Hive DeepSeek; on your own machine it goes through our proxy as app `aq-rca-agent`, on AWS it calls Hive directly) decides where to drill down and writes the summary. Every number in its answer is checked against the data; otherwise the calculated summary is shown.
- **Month-end forecast** on the Overview page (spent so far + recent daily rate × days left).
- **Optimise page:** models worth testing, from every call of the last 7 days; savings once a cost test has measured them; what your switches really saved; and AWS GPU prices with your account's GPU limits (read-only AWS calls, using your own AWS sign-in), with a break-even where a published speed test exists.
- **Only some calls are easy?** Send those under their own `x-aq-app` name and switch only that app.

## The shop apps on your own machine

`make sam-demo` runs `samples/template.yaml` with AWS SAM CLI while `make dev` runs in another terminal. Each app is a Lambda function in a container, and `OPENAI_BASE_URL` points it at the local proxy, as the Connect page does on AWS.

`make localstack-test` goes through Connect from start to finish on LocalStack: the one-click link, the customer's stack from our real template, borrowing the role between two pretend accounts, finding the app, connecting it, an AI call through the real proxy package in Lambda, its cost, and disconnecting. It uses the last LocalStack release that runs without an account (4.14.0); for a newer one set `LOCALSTACK_IMAGE` and `LOCALSTACK_AUTH_TOKEN`. LocalStack does not check permissions and the free edition has no ECS or EKS, so it does not replace a test on AWS.

On its first run it found that the customer template could be created only in accounts already prepared for CDK. Fixed in `infra/main.go`.

## On AWS

`make deploy` (not run automatically; it costs money) builds the Lambda packages and container images (with Finch), deploys **PlatformStack** and **DemoAppsStack**, and publishes the customer template. `make destroy` removes everything.

- **PlatformStack:** 10 services on ECS Fargate (ARM64, two copies of the key ones), 17 DynamoDB tables, API Gateway reaching the services through a VPC link and an internal load balancer, Cognito sign-in, Secrets Manager, CloudWatch alarms emailed to `ALERT_EMAIL`, and the root-cause agent on **Bedrock AgentCore Runtime** (`AGENTCORE=0` leaves that out, and the AI service runs the same agent; our live demo does this, because a new AWS account has a limit of 0).
- **Customer stack** (the one-click link from **Connect AWS** on the dashboard): our proxy as a Lambda function with a streaming function URL, and a role our platform can borrow only with the customer's external ID. Apps are connected by changing one setting: `OPENAI_BASE_URL` → `https://<proxy>/s/<secret>/a/<app>/<version>/v1`. **Disconnect** puts their own value back.
- **DemoAppsStack:** sample customer apps: `gift-shop-python` (Python), `gift-shop-java` (Java 21, Amazon Corretto) and `image-resizer` (no AI; should stay unticked).

Limitations: the customer's account must use the same region as ours (Mumbai), and only apps that call AI through an OpenAI-style library can be counted. Discovery shows apps that use Bedrock or Anthropic, but leaves them unticked.

While calls are on hold, each waits 5 minutes at most, and at most 5 wait for one app (`MaxWaitingCalls` in the customer stack); more are refused at once. An app that gives up sooner gets its own timeout error, so set its timeout above 5 minutes (the sample apps use 5.5).

## Safe to run

- **Keys:** every customer's proxy has its own API key, stored hashed, that works only for that customer.
- **Sign-in:** Amazon Cognito. Roles: `admin` (may change things) and `viewer`. Anyone can sign up, with a password or with Google (optional, `scripts/google-signin.sh` prints the setup), and gets their own workspace. On your own machine there is no sign-in.
- **Two copies** of each key service. Leases and conditional writes keep jobs from being done twice; a takeover takes about 15 seconds.
- **Drift detection:** connected apps are rechecked every 5 minutes. If a deploy disconnects one, you get an alert, a Reconnect button and the line to add to your CDK, Terraform or SAM code.
- **Checks:** `make test`, `make e2e` (whole platform with a fake AI provider, kills the active copies), `make load` (time the proxy adds), `make audit`. CI runs all but the load test on every push.
- **Prices:** `make prices` compares `config/prices.json` with Hive's price page (CI does it daily). `scripts/check-bill.py` compares our totals with what Hive charged.
- [Threat model](threat-model.md): what could go wrong, and what is still open.

**What a deploy rebuilds:** each image is made only from its own files (the list is in `infra/platform/stack.go`, next to each image), so a change on the website rebuilds the website and nothing else. The three Rust services are compiled together, once. Needs a file from somewhere new? Add it to that list, or the build cannot find it.

**New proxy code:** each deploy uploads it under a name with its fingerprint. Customers who are already connected get it by updating their stack with the same template address; nothing updates by itself.

**Status page:** `make status-page` puts a small page on the smallest Amazon Lightsail server, in another region, that checks the website, sign-in, the demo and the two addresses customers' proxies use, every minute. `scripts/status-page.sh down` deletes it. It costs $5 a month. We chose a server over Lightsail's container service because new AWS accounts are not allowed any. Nobody can sign in to the server except while the script sets it up.

To deploy: `ALERT_EMAIL=you@example.com make deploy`. Add `COPIES=1` for a cheaper demo. `make redeploy` updates the demo account with the settings it needs (put its number in `.env` as `AQ_ACCOUNT`; it refuses any other account), and `make status` shows what is running there.

## Catch waste, prove savings, undo mistakes

- **Loop guard:** finds an agent that calls the same tool with the same input and gets the same result 5 times in a row. You choose per app: **ask me first** (the default; unanswered, it carries on), **stop it automatically**, or do nothing. Try it: `cd samples/python-app && uv run stuck_agent.py`.
- **Try before you switch:** copies up to 100 of an app's live calls to another model (or a lower answer limit) and compares real cost, speed and failures. The app's own answers are not touched, the copies are thrown away, and no prompt or provider key is stored. It does not judge answer quality. "Cheaper" appears only when the whole likely range is a saving.
- **Release check:** compares the cost of one request before and after each release, with a likely range, and alerts if the new version clearly costs more.
- **Roll back:** moves a Lambda alias or an ECS service to another version that was already connected. Admins only, always confirmed. Functions without an alias cannot be rolled back here, because AWS keeps no earlier version of them.
- **ECS services** can be found, connected and watched like Lambda functions.
- **Apps on Kubernetes (EKS)** are found and watched, but we change nothing there: the owner adds one line and we check it. See [plans/kubernetes.md](plans/kubernetes.md).
- **Change history** with Undo for budgets, model switches and loop settings.

## Ready for more than one company

- **Live demo:** visitors open `/demo` and look around a made-up shop. The data goes through the real services, nothing calls an AI model, and nothing can be changed.
- **Cost per conversation:** one question and every AI call made to answer it. The release check uses it too, because agents usually get dearer by taking more steps.
- **Savings report:** what each model switch really saved or lost: cost per call before it against every call since. Stopped loops are counted in calls, not money, because nobody knows how long they would have gone on.
- **Alerts in Slack and by email** (Amazon SNS) for what matters, with a test button.
- **Customers and teams:** the customer list is in the database, so a new one needs no restart. Whoever signs up becomes the admin of a new workspace and invites their team on the Settings page.
- **Other providers:** Hive, OpenAI or any OpenAI-compatible address, with your own model prices.
- **Other AWS accounts:** the Connect link now works outside our own account, in the same region (Mumbai).

## Synthetic customers and load spikes

`tests/load/` makes up customers (sizes, apps, end users with a few heavy users and a long tail, their own time zones) and sends their traffic through the local platform, with scenarios laid on top: `spike`, `ramp`, `burst`, `noisy` (one customer floods), `release` and `loop`. It then checks the cost service counted every call exactly once, to the nano-dollar, and that spike alerts came where expected. No AI model is called, and it refuses any address that is not on this machine. Plan and details: [docs/testing/synthetic-load.md](testing/synthetic-load.md).

```bash
make dev                                   # in another terminal
python3 tests/load/run.py plan --tenants 20 --scenario spike:factor=10,at=-8   # what a run would send
make load-spike                            # history + 10 live minutes, spike and burst
python3 tests/load/run.py proxy --seconds 90 --rps 20 --scenario spike:factor=10,at=30,for=30   # through a real proxy, fake provider
make seed-testenv                          # a production-like test environment (a day of history, budgets, settings)
python3 tests/load/run.py forget           # remove the made-up customers
```

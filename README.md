# Arthos

**See what your AI agents cost, and stop them before they go over budget.**

[**Try the live demo**](https://s91aqszvwc.execute-api.ap-south-1.amazonaws.com/demo) (no account needed) · [Website](https://s91aqszvwc.execute-api.ap-south-1.amazonaws.com)

![The Arthos home page: a spending meter and the words "See what your AI agents cost before the bill arrives"](docs/images/home.webp)

Built for Winter Hacks 2026 (WeMakeDevs × AWS Builder Center).

## The problem

An AI agent is an app that asks an AI model for help, sometimes many times to answer one question. Every one of those calls costs money.

Imagine a shop with an AI support agent. One customer question might take 2 calls, the next one 20. On a busy sale day the cost can jump, and an agent that gets stuck can ask the same thing all night. The shop finds out when the bill arrives.

Large companies have the same problem. In an [IDC survey from July 2026](https://www.idc.com/resource-center/blog/the-agent-economy-is-scaling-faster-than-it-can-be-metered/), 67% of enterprises went more than 10% over their AI agent budget in the past year. General AWS cost alerts can take [up to 24 hours](https://docs.aws.amazon.com/cost-management/latest/userguide/manage-ad.html) to notice a jump, and a stuck agent keeps spending all that time.

Arthos is for teams that run AI agents on AWS and would feel a surprise bill: the engineers who keep the apps running, and whoever answers for the budget.

## What Arthos does

### 1. It shows the cost of every AI call

You see what each app has spent today and how close it is to its budget. If spending suddenly rises, Arthos tells you and explains why, for example "version 2.4 sends longer questions".

![The Overview page: one app is spending 4.3 times its usual amount, and each app has a bar showing how much of its budget is used](dashboard/src/components/site/shots/overview.webp)

### 2. It asks you before an app goes over budget

When the budget runs out, new AI calls wait and Arthos asks you: raise the budget, or stop the calls? If you don't answer in time, it does what you chose beforehand.

![A question on the Control page: support-bot used up its budget, 6 calls are waiting, raise to $7.50 or stop the calls](dashboard/src/components/site/shots/control.webp)

### 3. It tests a cheaper model before you switch

A lower price does not always mean a lower bill. In our own test, a model priced 51% lower cost **91% more** on short questions, because its answers were four times longer. So Arthos tries the other model on a few of your real calls and shows you the true difference first.

![The Optimise page: switching one app to another model was measured to be 61% cheaper](dashboard/src/components/site/shots/optimise.webp)

### 4. It tells you what needs you

Alerts are in two groups: what needs you, with a button that deals with it, and what is good to know. You can also get them in Slack or by email.

![The Alerts page with two groups, Needs you and For your information](docs/images/alerts.webp)

### And more

| Feature | How it works |
|---|---|
| Spike alerts | We learn what each app usually spends per minute and work out how likely it is that this has changed (Bayesian change-point detection). An alert goes out only if the rise lasts longer than a waiting time you choose |
| "Why did cost change?" | Our code compares two periods by version, model and user. An AI agent picks where to look closer and writes a short answer |
| Cost of each release | Each version is compared with the one before it, per call and over its whole life, with a note on how sure we are. A version with fewer than 20 calls is marked as too early to judge |
| Rolling back | If a release costs more, go back to the earlier version of a Lambda function or ECS service from the dashboard |
| Stuck agents | The gateway notices when an agent makes the same tool call and gets the same result 5 times in a row. You can stop that one conversation and leave the app running |
| Cost tests | A few real calls are copied to another model from inside your account. We compare cost and speed on the same calls, then the copied answers are thrown away |
| Switching models | One click moves an app to another model within seconds. Afterwards you see what the switch really saved, and you can undo it |
| Suggested budgets | After 3 full days, we suggest 1.5 times the app's busiest day |
| Month-end forecast | Spent so far, plus the recent daily average for the days that are left |
| Your own GPU server | AWS prices, your account's GPU limits, and how many calls a month you would need before it costs less than paying per call |
| Your own prices | Enter the prices you agreed with your provider, and costs use those |
| Teams | Invite people as admins or viewers |
| Change history | Who changed what, and when. Budgets, model switches and stuck-agent settings can be undone |

The pictures show sample data.

## How it is different

Other products also track AI costs and set spending limits. We read their documentation on 20 December 2026 to see what happens when an app reaches its limit:

| Product | At the limit |
|---|---|
| [Cloudflare AI Gateway](https://developers.cloudflare.com/ai-gateway/features/spend-limits/) | Refuses the call, or uses a cheaper model if you set that up |
| [LiteLLM](https://docs.litellm.ai/docs/proxy/budget_throttling) | Refuses the call, or slows the app down or [uses another model](https://docs.litellm.ai/docs/proxy/budget_fallbacks) if you set that up |
| [AWS Bedrock Gateway](https://docs.aws.amazon.com/bedrock/latest/userguide/gateway-spend.html) (preview) | Refuses the call |
| **Arthos** | The call waits while we ask you, for up to 5 minutes. You can also choose to have calls refused straight away |

Arthos also does these things, which we did not find in the products we looked at:

- It lists the AI apps in your AWS account, so you tick them instead of changing each one by hand.
- It shows the cost of each version of your app. If a new version costs more, you can go back to the old one.
- It compares paying per call with running a model on your own GPU server, using AWS prices and your account's limits.

The others support many more AI providers than we do today. LiteLLM can also run inside your own account, as our gateway does.

## How it works

Think of Arthos as a meter between your app and the AI model.

```mermaid
flowchart LR
  subgraph YOU["Your AWS account"]
    APP["Your AI app"] --> METER["Arthos gateway<br/>counts the cost,<br/>checks the budget"]
  end
  METER --> AI["AI model"]
  METER -->|"only numbers,<br/>never your questions or answers"| ARTHOS["Arthos dashboard"]
  ARTHOS -->|"ask, raise or stop"| OWNER["You"]
```

1. **Connect.** One click in AWS adds our gateway to your account.
2. **Pick.** We list the apps that use AI, and you tick the ones to watch.
3. **Watch.** We change one setting in those apps. You don't change any code.

Your customers' questions and the AI's answers never reach us. They go straight from your AWS account to the AI provider you already use. If our platform is down, your apps keep working.

## Architecture

Arthos has two halves. The gateway runs in the customer's AWS account, next to their apps. The platform runs in ours, in Mumbai, as ten services on ECS Fargate.

### All the layers

```mermaid
flowchart TB
  subgraph L1["1. CUSTOMER SIDE"]
    direction LR
    USER["Admin or viewer<br/>in a browser"]
    subgraph ACCT["Customer's AWS account, set up by one CloudFormation stack"]
      direction LR
      ROLE["IAM role<br/>finds apps, connects them,<br/>rolls them back"]
      APP["AI app<br/>Lambda, ECS or EKS"]
      GATE["<b>ARTHOS GATEWAY</b><br/>Rust on Lambda<br/>checks the budget, holds calls,<br/>counts tokens, spots loops"]
      APP --> GATE
    end
    MODEL["AI provider<br/>Hive, OpenAI or any<br/>OpenAI-compatible API"]
    GATE <--> MODEL
    USER ~~~ ROLE
  end

  subgraph L2["2. FRONT DOOR"]
    direction LR
    COG["Cognito<br/>email or Google sign-in"]
    APIGW["API Gateway<br/>HTTPS, request limits"]
    LINK["VPC link"]
    ALB["Internal load balancer<br/>one port per service"]
    COG ~~~ APIGW --> LINK --> ALB
  end

  subgraph L3["3. DASHBOARD on ECS Fargate"]
    DASH["<b>DASHBOARD</b><br/>port 3000<br/>Next.js and TypeScript<br/>website, every page, checks who is signed in"]
  end

  subgraph L4["4. NINE BACKEND SERVICES on ECS Fargate"]
    direction LR
    subgraph G1["Counting"]
      direction TB
      ING["<b>INGESTION</b><br/>port 8081<br/>Rust<br/>saves each call"]
      COST["<b>COST</b><br/>port 8082<br/>Rust<br/>prices and adds up calls"]
      ING ~~~ COST
    end
    subgraph G2["Deciding"]
      direction TB
      LIM["<b>LIMIT</b><br/>port 8083<br/>Rust and Cedar<br/>budgets, rules, permissions"]
      CTL["<b>CONTROL</b><br/>port 8084<br/>Go<br/>asks you, keeps the answer"]
      LIM ~~~ CTL
    end
    subgraph G3["Explaining and saving"]
      direction TB
      DET["<b>DETECTOR</b><br/>Python<br/>spikes, dearer releases"]
      AI["<b>AI</b><br/>port 8086<br/>Python and Strands<br/>why the cost changed"]
      OPT["<b>OPTIMISATION</b><br/>port 8087<br/>Go<br/>savings ideas, GPU prices"]
      DET ~~~ AI ~~~ OPT
    end
    subgraph G4["People and messages"]
      direction TB
      ACC["<b>ACCOUNT</b><br/>port 8088<br/>Go<br/>sign-up, teams, connecting apps"]
      NOT["<b>NOTIFICATION</b><br/>port 8085<br/>Go<br/>alerts by Slack and email"]
      ACC ~~~ NOT
    end
    G1 ~~~ G2 ~~~ G3 ~~~ G4
  end

  subgraph L5["5. DATA: 17 DynamoDB tables, one stream, one S3 bucket"]
    direction LR
    D1[("usage_events, with a stream<br/>cost_by_minute")]
    D2[("budgets, limit_state, decisions<br/>changes, prices")]
    D3[("detection_state, detection_settings<br/>loops, cost_tests, leases")]
    D4[("tenants, connections, api_keys<br/>alerts, channels")]
    S3["S3<br/>stack template, gateway code"]
    D1 ~~~ D2 ~~~ D3 ~~~ D4 ~~~ S3
  end

  subgraph L6["6. KEEPING IT RUNNING"]
    direction LR
    SEC["Secrets Manager<br/>our keys"]
    CW["CloudWatch<br/>logs, alarms, dashboard"]
    EB["EventBridge<br/>crashed containers,<br/>failed deploys"]
    SNS["SNS<br/>emails us"]
    STAT["<b>STATUS PAGE</b><br/>Go<br/>on Lightsail in Singapore"]
    SEC ~~~ CW --> SNS
    EB --> SNS ~~~ STAT
  end

  L1 -->|"token counts and labels, requests for the rules, page visits"| L2
  L2 -->|"pages"| L3
  L2 -->|"gateway traffic"| L4
  L3 -->|"private HTTP with an internal key"| L4
  L4 --> L5
  L5 ~~~ L6

  classDef rust fill:#ffe3d6,stroke:#c2410c,color:#1c1917
  classDef go fill:#d7f0fa,stroke:#0369a1,color:#0c1a24
  classDef py fill:#fdf0c2,stroke:#a16207,color:#1c1917
  classDef ts fill:#e3e3fb,stroke:#4f46e5,color:#16163a
  classDef aws fill:#ececec,stroke:#6b7280,color:#111827
  class GATE,ING,COST,LIM rust
  class CTL,OPT,ACC,NOT,STAT go
  class DET,AI py
  class DASH ts
  class APIGW,LINK,ALB,COG,D1,D2,D3,D4,S3,SEC,CW,EB,SNS,ROLE aws
```

Orange is Rust, blue is Go, yellow is Python, purple is TypeScript and grey is an AWS service.

### The ten services

Each service is its own container with its own IAM role, and can reach only the tables it needs.

| Service | What it does | Tables it writes | Code |
|---|---|---|---|
| dashboard | The website, every page you see, and the sign-in check in front of the other services | None | [`dashboard`](dashboard) |
| ingestion | Takes token counts from the gateways, checks the customer's key and saves each call | `usage_events` | [`services/rust/ingestion`](services/rust/ingestion) |
| cost | Works out the price of each call and adds it up per minute, app, version and model. Also gives forecasts and cost test results | `cost_by_minute`, `loops`, `cost_tests`, `usage_events` | [`services/rust/cost`](services/rust/cost) |
| limit | Compares spending with budgets every 2 seconds and gives the gateways their rules. Checks with Cedar who may change what. Keeps the change history, with undo | `budgets`, `limit_state`, `changes`, `prices`, `loops`, `cost_tests` | [`services/rust/limit`](services/rust/limit) |
| control | Opens the "raise or stop?" question, records the answer, and uses your preset choice when the time is up | `decisions` | [`services/go/control`](services/go/control) |
| notification | Keeps the alerts and sends them to Slack and email | `alerts`, `channels` | [`services/go/notification`](services/go/notification) |
| account | Sign-up, teams and roles. Finds apps in the customer's AWS account, connects them and rolls them back. Starts and stops GPU servers | `tenants`, `connections`, `api_keys`, `changes` | [`services/go/account`](services/go/account) |
| optimisation | Lists ideas for saving money and compares paying per call with your own GPU server | None | [`services/go/optimisation`](services/go/optimisation) |
| ai | Runs the agent that answers "Why did cost change?" and compares releases | `detection_state`, `detection_settings` | [`ai`](ai) |
| detector | Looks for unusual spending every 30 seconds and for dearer releases every 5 minutes | `detection_state`, `detection_settings` | [`ai`](ai) |

Two more programs run outside the cluster: the [gateway](proxy) in the customer's account, and the [status page](services/go/status) on Lightsail. The `leases` table, the 17th, is shared by cost, limit and detector. It makes sure only one copy of a service does a background job at a time.

### How the services talk to each other

```mermaid
flowchart LR
  GATE["gateway"] -->|"token counts"| ING["ingestion"]
  GATE -->|"rules, waiting calls"| LIM["limit"]
  ING -->|"usage_events stream"| COST["cost"]

  LIM -->|"spend so far?"| COST
  LIM -->|"budget reached"| CTL["control"]
  CTL -->|"raise, stop,<br/>switch model"| LIM

  DET["detector"] -->|"spend per minute"| COST
  AI["ai"] -->|"costs by version,<br/>model and user"| COST
  OPT["optimisation"] -->|"tested savings"| COST
  ACC["account"] -->|"may this person<br/>do it?"| LIM
  ACC -->|"GPU prices"| OPT
  OPT -->|"prices"| AWSP["AWS Price List"]

  LIM & CTL & DET & ACC -->|"alerts"| NOT["notification"]
  NOT --> OUT["Slack, email"]

  ACC -->|"borrowed role"| CUST["customer's<br/>AWS account"]
  OPT -->|"your own prices"| LIM
  AI -->|"budgets"| LIM

  classDef rust fill:#ffe3d6,stroke:#c2410c,color:#1c1917
  classDef go fill:#d7f0fa,stroke:#0369a1,color:#0c1a24
  classDef py fill:#fdf0c2,stroke:#a16207,color:#1c1917
  class GATE,ING,COST,LIM rust
  class CTL,OPT,ACC,NOT go
  class DET,AI py
```

The dashboard is left out here because it talks to every service except ingestion and the detector. Services call each other over private HTTP through the internal load balancer, with an internal key from Secrets Manager. Usage takes a different path. Ingestion only saves a call, and the DynamoDB stream hands it to the cost service, so calls are still counted after the cost service restarts. The stream keeps them for 24 hours.

### What happens to one AI call

```mermaid
sequenceDiagram
  autonumber
  participant App as AI app
  participant G as Gateway
  participant M as AI provider
  participant I as ingestion
  participant C as cost
  participant L as limit
  participant K as control
  participant N as notification
  actor You

  App->>G: Question
  G->>G: Check its copy of the rules
  G->>M: Question, with the app's own key
  M-->>G: Answer
  G-->>App: Answer, streamed as it arrives
  G->>I: Token counts and labels
  I->>C: Through the DynamoDB stream
  C->>C: Price the call, count it once
  L->>C: Spend so far? (every 2 seconds)

  Note over L,You: The budget runs out
  L->>K: Open a question
  L->>N: Send an alert
  N-->>You: Dashboard, Slack, email
  App->>G: Next question
  G->>G: Hold the call, up to 5 minutes
  You->>K: Raise the budget
  K->>L: New limit
  G->>L: Ask for the rules
  L-->>G: Calls allowed
  G->>M: The waiting question
  M-->>G: Answer
  G-->>App: Answer
```

The gateway's copy of the rules is at most 10 seconds old. If nobody answers the question in time, the control service does what you chose when you set the budget: raise it by half once, or stop the calls. At most 5 calls of one app wait at the same time, because each one keeps a Lambda function busy. You can change that number in the stack.

### How an app gets connected

```mermaid
sequenceDiagram
  autonumber
  actor You
  participant D as dashboard
  participant A as account
  participant CF as CloudFormation<br/>(your account)
  participant R as IAM role<br/>(your account)
  participant App as Your app

  You->>D: AWS account number
  D->>A: Start
  A-->>You: Link to the stack, with your own key filled in
  You->>CF: Create stack
  CF->>CF: Makes the gateway and the role
  A->>R: Borrow the role, with your secret external ID
  R-->>A: Lambda functions, ECS services, EKS clusters
  A-->>You: List of apps, likely AI apps ticked
  You->>A: Connect these
  A->>App: Point OPENAI_BASE_URL at the gateway
  loop Every 5 minutes
    A->>App: Still connected?
  end
```

If a later deploy removes the setting, Arthos tells you and offers to reconnect. Disconnecting puts the app's old address back. In Kubernetes we only look, and you add the line yourself.

### When something breaks

| What fails | What happens |
|---|---|
| Our whole platform | The gateway keeps the last rules it had, or lets calls through if it has none. Your apps keep working |
| The cost service | Calls wait in the DynamoDB stream, for up to 24 hours, and are counted when it is back |
| A service in the middle of a decision | Each decision has its own ID and is saved only once, so another copy can finish it without raising a budget twice |
| The same usage report arrives twice | Every call has its own ID, and the second copy is ignored |
| A bad deploy of ours | ECS goes back to the version before, and EventBridge sends us an email |
| The AI that writes explanations | You get a summary worked out by our code |

### Security

- Questions, answers and provider keys stay between the customer's account and their AI provider. We receive token counts, the model's name, timings and labels such as the app and its version. When an agent repeats itself, we also get the name of the tool it used.
- Each customer has their own key. We store only its SHA-256 hash, and the customer is read from the signed sign-in token, never from the request.
- Admins can make changes and viewers can only look. Cedar checks this in the limit service, after the dashboard has checked it too.
- The role in the customer's account can be used only by our account, and only with that customer's external ID. Starting GPU servers is off unless the customer turns it on in the stack.
- The AI agent can only read, and only one customer's data. Every number it writes is checked against that data.

The [threat model](docs/threat-model.md) covers the rest, including what is still open.

### Tech stack

| Part | Tech stack |
|---|---|
| Gateway | Rust, on AWS Lambda |
| Ingestion, cost and limit services | Rust, Cedar |
| Account, control, notification and optimisation services | Go |
| AI and detector services | Python, Strands Agents |
| Dashboard and website | Next.js, React, TypeScript |
| Data | DynamoDB and DynamoDB Streams |
| Infrastructure | AWS CDK (in Go), CloudFormation, Docker or Finch |

There is a diagram for each service in [docs/architecture](docs/architecture).

## How we use AWS

We use 14 of the 21 tools on the Winter Hacks list.

**In the product**, AWS is what our customers connect and control:

| AWS service | What the customer gets |
|---|---|
| CloudFormation | One click adds our gateway to their account |
| Lambda | Runs the gateway next to their apps |
| IAM | A role with limited rights, which lets us find their AI apps and change the one setting |
| Lambda and ECS | Their AI apps run here. We connect them and can go back to an earlier version |
| EKS | We find AI apps in Kubernetes and show the line to add |
| EC2 | Starts a small GPU server, if they want to try running a model themselves |

**In our architecture**, AWS runs the platform:

| AWS service | What it does |
|---|---|
| API Gateway and Elastic Load Balancing | The front door, with request limits |
| ECS Fargate | Runs our ten services |
| DynamoDB | Stores all data, and its stream feeds the cost service |
| Cognito | Accounts and sign-in, with email or Google |
| S3 | Holds the files customers connect with |
| SNS | Sends alerts by email |
| Secrets Manager | Keeps our keys |
| CloudWatch | Logs, alarms and a dashboard of our own health |
| EventBridge | Emails us when a container crashes or a deploy fails |
| AWS Price List and Service Quotas | GPU prices, and how many GPU servers the customer's account may start |
| Lightsail | Runs our [status page](https://13-229-216-25.sslip.io) in another region, so it stays up if the platform does not |

**AWS open source:**

| Tool | What it does in Arthos |
|---|---|
| Strands Agents | The AI agent that explains why the cost changed |
| Cedar | The budget and permission rules |
| Corretto | Runs our Java sample app |
| Finch | Builds our containers (the live demo was built with Docker) |
| SAM CLI | Runs our sample shop apps as Lambda functions on your own laptop |
| LocalStack | A pretend AWS where we test connecting an app from start to finish, for free |
| Firecracker | Works underneath Lambda and Fargate |

## Run it on your own machine

You need Docker, Rust, Go, Node.js and uv.

```bash
cp .env.example .env   # add your AI provider key (HIVE_API_KEY)
make dev               # starts everything
```

Then open http://127.0.0.1:3000. No AWS account is needed.

To see a cost arrive, run our sample shop apps. [AWS SAM CLI](https://docs.aws.amazon.com/serverless-application-model/) runs them the way AWS Lambda would, and their AI calls go through Arthos:

```bash
make sam-demo          # two real AI calls, far less than a cent
```

To see a customer connect an AWS account, with nothing real involved:

```bash
make localstack-test   # two pretend AWS accounts, a stand-in AI provider
```

## Read more

- [Developer guide](docs/developer-guide.md): the code, tests and deploying
- [Product requirements](docs/PRD.md): what is built and what is planned
- [How we check that our costs are right](docs/cost-truth.md)
- [Security: what could go wrong and what stops it](docs/threat-model.md)
- [Market research](docs/market-research.md)

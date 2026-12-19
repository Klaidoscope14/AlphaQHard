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

```mermaid
flowchart TB
  subgraph CUST["Customer's AWS account, set up by one CloudFormation stack"]
    APP["AI app<br/>Lambda or ECS"] --> GATE["Arthos gateway<br/>Rust on Lambda"]
    ROLE["IAM role<br/>finds and connects apps"]
  end
  GATE --> MODEL["AI model<br/>the provider you already use"]

  subgraph OURS["Arthos platform, AWS Mumbai"]
    API["API Gateway"] --> ALB["Load balancer"]
    COG["Cognito<br/>sign-in"]
    subgraph ECS["Ten services on ECS Fargate"]
      DASH["Dashboard<br/>Next.js"]
      RUST["Ingestion, Cost, Limit<br/>Rust, Cedar rules"]
      GO["Account, Control, Notification,<br/>Optimisation<br/>Go"]
      PY["AI agent, Spike detection<br/>Python, Strands Agents"]
    end
    ALB --> ECS
    DB["DynamoDB<br/>data and the usage stream"]
    SNS["SNS<br/>email alerts"]
    ECS --> DB
    GO --> SNS
    DASH -.-> COG
  end

  GATE -->|"token counts and labels,<br/>fetches the budget rules"| API
  ROLE -.->|"lets the Account service in"| GO
```

What happens to one AI call:

1. The app sends its question to the gateway, which checks it against its copy of your budget rules, at most 10 seconds old. Over budget, the call waits or is refused.
2. The gateway passes the question to the AI provider and streams the answer back to the app.
3. After the answer, it sends us the token counts. The ingestion service saves them in DynamoDB.
4. A DynamoDB stream passes each call to the cost service, which counts it exactly once.
5. The limit service compares the spending with the budget. If a decision is needed, the control service asks you, and the notification service sends the alert.

| Part | Tech stack |
|---|---|
| Gateway | Rust, on AWS Lambda |
| Ingestion, cost and limit services | Rust, Cedar |
| Account, control, notification and optimisation services | Go |
| Cost explanations and spike detection | Python, Strands Agents |
| Dashboard and website | Next.js, React, TypeScript |
| Data | DynamoDB and DynamoDB Streams |
| Infrastructure | AWS CDK (in Go), CloudFormation, Docker or Finch |

More diagrams are in [docs/architecture](docs/architecture).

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
| CloudWatch | Logs and alarms |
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

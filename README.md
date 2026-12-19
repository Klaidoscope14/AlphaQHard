# Arthos

**See what your AI agents cost, and stop them before they go over budget.**

[**Try the live demo**](https://s91aqszvwc.execute-api.ap-south-1.amazonaws.com/demo) (no account needed) · [Website](https://s91aqszvwc.execute-api.ap-south-1.amazonaws.com)

![The Arthos home page: a spending meter and the words "See what your AI agents cost before the bill arrives"](docs/images/home.webp)

Built for Winter Hacks 2026 (WeMakeDevs × AWS Builder Center).

## The problem

An AI agent is an app that asks an AI model for help, sometimes many times to answer one question. Every one of those calls costs money.

Imagine a shop with an AI support agent. One customer question might take 2 calls, the next one 20. On a busy sale day the cost can jump, and an agent that gets stuck can ask the same thing all night. The shop finds out when the bill arrives.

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

## How we use AWS

We use 14 of the 21 tools on the Winter Hacks list.

| AWS cloud service | What it does in Arthos |
|---|---|
| Lambda | Runs the gateway in the customer's account, and our sample shop apps |
| API Gateway | The front door to our platform |
| ECS Fargate | Runs our ten services, the dashboard included |
| DynamoDB | Stores all data |
| Cognito | Accounts and sign-in |
| S3 | Holds the files customers connect with |
| EC2 | Starts a small GPU server for customers who want to try running a model themselves |

| Open-source tool | What it does in Arthos |
|---|---|
| Strands Agents | The AI agent that explains why the cost changed |
| Cedar | The budget and permission rules |
| Corretto | Runs our Java sample app |
| Finch | Builds our containers (the live demo was built with Docker) |
| SAM CLI | Runs our sample shop apps as Lambda functions on your own laptop |
| LocalStack | A pretend AWS where we test connecting an app from start to finish, for free |
| Firecracker | Works underneath Lambda and Fargate |

We also use CloudFormation and CDK, SNS for email, Secrets Manager, IAM, CloudWatch and Elastic Load Balancing.

## What works today, and what doesn't yet

- **Live on AWS:** the platform, the website and the demo you can open above.
- **Works for** apps on Lambda and ECS that call AI in the OpenAI format, in AWS's Mumbai region.
- **Kubernetes (Amazon EKS), first step:** Arthos finds your AI apps there and shows the one line to add. We tested it on a real cluster. [More about it](docs/plans/kubernetes.md).
- **Not yet:** Bedrock and Anthropic formats, and other regions.
- Arthos measures cost and speed. It does not judge whether an answer is good.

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

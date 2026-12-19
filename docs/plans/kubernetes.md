# Plan: Kubernetes (Amazon EKS) support

**Status:** a plan. Nothing here is built. Written 19 Dec 2026, for after the hackathon.

## In short

Many companies run their apps on Kubernetes, which on AWS is usually Amazon EKS. Arthos finds and connects AI apps on Lambda and ECS only, so on EKS someone has to find each app and change its setting by hand.

We would add this in three steps, and stop after any of them if customers do not need more:

1. **Find** the AI apps on EKS and show the one line to add. We change nothing.
2. **Connect** them with a click, for customers who allow it.
3. **Go back** to an earlier version, as with Lambda and ECS.

Budgets, alerts, loops, cost tests and the dashboard need no change. They work on calls that reach the proxy, wherever the app runs.

## What already helps

- An app is connected by one setting, `OPENAI_BASE_URL`. In Kubernetes that is one environment variable on a Deployment.
- The Account service treats everything an app can run on alike (`services/go/account/target.go`: read, write, list versions, go back). EKS becomes a third kind next to `target_lambda.go` and `target_ecs.go`.
- Scoring an app uses setting **names**, never values (`discover.go`). It works unchanged on a Deployment's variable names.
- Drift checks, Reconnect and "the line to add" already exist.

## Step 1: find, change nothing

**What the customer sees:** on Connect, after the Lambda and ECS apps, a list of EKS clusters. For each one they allow, the AI apps in it, with the reason and this to copy:

```yaml
env:
  - name: OPENAI_BASE_URL
    value: https://<proxy>/s/<secret>/a/<app>/<version>/v1
```

We then watch for the first call and show the app as connected.

**How we get in:**

- The role we already borrow gets `eks:ListClusters` and `eks:DescribeCluster`.
- Each cluster must also let that role in. The customer names the clusters, and our CloudFormation stack adds an EKS *access entry* (`AWS::EKS::AccessEntry`) for each, with Amazon's view-only policy. It can be limited to chosen namespaces.

**What we build:**

| Part | Work |
|---|---|
| `infra/customer/stack.go` | Two read permissions, a "clusters" setting, one access entry per cluster |
| `services/go/account/target_eks.go` | Sign in to a cluster with the borrowed role, list Deployments, StatefulSets and CronJobs |
| `services/go/account/discover.go` | Ids such as `eks:<cluster>/<namespace>/<name>`. The same app name in two namespaces must not share a budget |
| Connect page | Cluster list, "copy this line", a clear message when we are not let in |

**Done when:** on a test cluster with three apps, one of them without AI, the two AI apps are found, the copied line makes their cost appear, and our role is refused when it tries to change anything or read a Secret.

## Step 2: connect with a click

Off unless the customer turns it on, like the GPU launch.

- Amazon's ready-made edit policy allows more than we need. We would give the customer a small Kubernetes role to apply instead: change Deployments in the chosen namespaces, nothing else.
- Changing a variable restarts the app. Kubernetes replaces copies one at a time, so a healthy app stays up. We wait until the new copies are ready and put the old value back if they are not.
- **Many teams use Argo CD or Flux**, which reset a Deployment to what is in git. If we see one in charge, we do not change anything: we show the line for their repository, as in step 1.

**Done when:** connect, disconnect and a deliberately broken start all leave the app running, and an app managed by Argo CD is left alone.

## Step 3: go back to an earlier version

Kubernetes keeps earlier versions of a Deployment. We offer only those that were already connected, as we do today, so going back never takes an app out of its budget. Not for apps managed from git, where the earlier version has to come from git too.

## Problems to solve first

| Problem | Plan |
|---|---|
| Our platform cannot reach clusters with a **private** address, which are common in larger companies | Step 1 covers public addresses. For private ones, a small helper runs inside the cluster and reports to us. Decide after talking to customers, because it could replace the access entry for everyone |
| Older clusters may allow only the old way of giving access (`aws-auth`) | Detect it and say what to change. We do not change it ourselves |
| Settings kept in a ConfigMap or Secret, not on the Deployment | Show the name and where it comes from. Never read Secrets |
| Version names | Use the image tag, or the Deployment's revision when the tag is `latest` |
| The proxy runs on Lambda, so each AI call leaves the cluster | Fine to start with: an AI answer takes far longer than the extra hop. A proxy inside the cluster can come later, as the Rust proxy also runs as a normal server |

## What it costs

- **A test cluster:** $0.10 an hour on a current Kubernetes version ([AWS prices](https://aws.amazon.com/eks/pricing/), $0.60 on old ones), about $73 a month, plus its servers. Create it for a test and delete it after.
- **Customers:** nothing extra from us in their cluster for steps 1 and 2.

## What we decide against

- **Intercepting traffic in the cluster** (a service mesh or sidecars). Heavy to install, and it can break apps that have nothing to do with AI.
- **Changing every app in a cluster at once.** The customer ticks apps, as today.

## Before building

Ask five possible customers: do you run AI apps on EKS, is the cluster's address private, and do you deploy from git? If most say "private" and "from git", build step 1 with the helper inside the cluster and skip step 2.

Sources: [EKS access policies](https://docs.aws.amazon.com/eks/latest/userguide/access-policies.html), [AWS::EKS::AccessEntry](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-eks-accessentry.html).

# Kubernetes (Amazon EKS) support

**Status, 19 Dec 2026:** step 1 is built. Steps 2 and 3 are planned.

**Tested on a real EKS cluster** in Mumbai on 19 Dec 2026, with our platform in one AWS account and the cluster in another:

| Check | Result |
|---|---|
| Cluster still being created | Shown as not ready |
| Before anyone lets us in | Shown as closed, with the two commands |
| After running exactly those commands | Open within about 15 seconds. Both AI apps found, in two namespaces; the app without AI not marked as likely |
| Our role tries to list or read Secrets, change or delete a Deployment, start a pod | Refused each time (HTTP 403) |
| "Check now" before the line is there, and after | Refused with the reason, then connected |
| The line is removed again | Noticed: the app counts as disconnected |
| Access limited to the `live` namespace | Only the apps in `live` are listed |
| Time to look into the cluster | 1 to 2 seconds |

The cluster had no servers and existed for about 10 minutes. The test deleted it and its roles.

**Not tested yet:** an AI call made from inside Kubernetes through our proxy, clusters with a private address, and clusters on the old way of access.

## In short

Many companies run their apps on Kubernetes, which on AWS is usually Amazon EKS. Arthos connects AI apps on Lambda and ECS with a click. On EKS it finds them, and the owner adds one line.

Three steps, and we stop after any of them if customers do not need more:

1. **Find** the AI apps on EKS and show the one line to add. We change nothing. **Built.**
2. **Connect** them with a click, for customers who allow it.
3. **Go back** to an earlier version, as with Lambda and ECS.

Budgets, alerts, loops, cost tests and the dashboard need no change. They work on calls that reach the proxy, wherever the app runs.

## What already helps

- An app is connected by one setting, `OPENAI_BASE_URL`. In Kubernetes that is one environment variable on a Deployment.
- The Account service treats everything an app can run on alike (`services/go/account/target.go`: read, write, list versions, go back). EKS is the third kind next to `target_lambda.go` and `target_ecs.go`.
- Scoring an app uses setting **names**, never values (`discover.go`). It works unchanged on a Deployment's variable names.
- Drift checks, Reconnect and "the line to add" already exist.

## Step 1: find, change nothing (built)

**What the customer sees:** on Connect, after the Lambda and ECS apps, a list of EKS clusters. For each one that lets us in, the AI apps in it, with the reason and this to copy:

```yaml
env:
  - name: OPENAI_BASE_URL
    value: https://<proxy>/s/<secret>/a/<app>/<version>/v1
```

They deploy it the way they always do and press "I've added it, check now". We look whether the line is there, then watch the app like any other: if a later deploy drops the line, they get an alert.

**How we get in:**

- The role we already borrow gets `eks:ListClusters`, `eks:DescribeCluster` and `eks:ListAssociatedAccessPolicies`. Stacks made before 19 Dec need an update for this.
- Each cluster must also let that role in. The Connect page shows two commands that add an EKS *access entry* with Amazon's view-only policy (`AmazonEKSViewPolicy`). We chose this over doing it in our CloudFormation stack: the customer decides cluster by cluster, after seeing which ones there are.
- It can be limited to chosen namespaces: use `--access-scope type=namespace,namespaces=live` in the second command. We then look only there. Names with a `*` are skipped.
- That policy cannot read Secrets. It can read ConfigMaps and logs, and the page says so. We ask only for the lists of Deployments, StatefulSets and CronJobs, and drop every setting's value except the AI address.

**Where it is:**

| Part | What it does |
|---|---|
| `infra/customer/stack.go` | The three read permissions |
| `services/go/account/target_eks.go` | Signs in to a cluster, lists its apps, checks one app |
| `services/go/account/target.go` | Ids such as `eks:<cluster>/<namespace>/deployment/<name>`. In costs an app is `<name>.<namespace>`, so test and live do not share a budget |
| `dashboard/src/components/Kubernetes.tsx` | The section on the Connect page |

**Known limits:** 20 clusters and 500 apps in each; the same app and namespace in two clusters count as one app (as with ECS); the version in the line stays as written until the owner changes it.

**Still to do:** an AI call from an app on EKS, through the proxy, with its cost on the dashboard.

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
| Our platform cannot reach clusters with a **private** address, which are common in larger companies | Step 1 covers public addresses and says so for the others. For private ones, a small helper runs inside the cluster and reports to us. Decide after talking to customers, because it could replace the access entry for everyone |
| Older clusters may allow only the old way of giving access (`aws-auth`) | Detected: the page says what to change. We do not change it ourselves |
| Settings kept in a ConfigMap or Secret, not on the Deployment | The page says that some settings come from there. We do not read them |
| Version names | The image tag, as with ECS |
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

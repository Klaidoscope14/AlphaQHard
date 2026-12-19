# Threat model

Who could attack the platform, what stops them, and what is still open. Written 18 Dec 2026, updated 20 Dec after a security review ([findings and patches](../pentest/BUGS.md)).

## What we protect

1. **Customers' prompts and answers.** They never reach us: the proxy runs in the customer's account and sends only numbers and labels.
2. **Customers' AI provider keys.** They pass through the proxy in memory and are never stored or logged.
3. **Control over customers' AI calls** (hold, stop, switch model).
4. **The role we borrow in customers' AWS accounts.**
5. **Correct cost figures**, kept apart between customers.

## Threats

| # | Threat | What stops it | Where |
|---|---|---|---|
| 1 | A customer (or someone with their key) reports or reads another customer's data | Each customer has their own key, stored only as a SHA-256 hash. It works only for usage and rules, and only for that customer. Tested end to end | `crates/aq-store/src/keys.rs`, `services/go/account/keys.go` |
| 2 | Someone opens our public dashboard | Cognito sign-in, checked on every page behind it and every API route. The public pages hold no customer data. Anyone may sign up, but only with an address they confirmed (or Google confirmed), and they get an empty workspace of their own. If the sign-in settings are missing, the dashboard locks | `dashboard/src/proxy.ts`, `dashboard/src/lib/auth.ts` |
| 3 | A signed-in person acts for another customer, or beyond their role | Customer and roles come from Cognito's signed token, never from the browser; people cannot edit either. Viewers are refused by the dashboard and again by Cedar | `dashboard/src/lib/backend.ts`, `config/policies/limits.cedar` |
| 3a | A new sign-up gets into an existing customer | The customer is decided from what Cognito says about the person, never from the request, and is set only once. A second sign-in with the same **confirmed** address joins that same person, with the role they already had. Tested | `services/go/account/signup.go` |
| 3b | A request names another customer in a different spelling ("Tenant") | Every spelling is dropped before our own value is added. Tested | `dashboard/src/lib/backend.ts` |
| 4 | Forged or stolen sign-in | Signature, issuer, audience and expiry are checked; the password goes from our sign-in page through our server to Cognito, over HTTPS, and is never stored or logged; only our own page may send it; PKCE and state with Google; an address that was changed but not confirmed is refused; the page to return to must be ours, read the way a browser reads it; the cookie is HttpOnly, Secure, SameSite=Lax and lasts 8 hours | `dashboard/src/app/auth/` |
| 5 | A stranger uses a customer's proxy address | 128-bit secret in the address; a wrong one gets "not found". The caller still needs their own provider key | `proxy/src/lib.rs` |
| 6 | Someone tricks us into using a customer's role (confused deputy) | The role trusts our account only together with that customer's random external ID | `infra/customer/stack.go` |
| 7 | The AI agent is manipulated by text in its data | Its tools only read, for one customer. It cannot change anything, and every number it states must occur in the data. The wording around them is the AI's, and the page says so | `ai/src/ai/agent.py` |
| 8 | Flooding our API | API Gateway limits requests per second; batch and body sizes are capped | `infra/platform/stack.go` |
| 9 | Two copies, or a crash, apply a decision twice | Conditional writes and one-time decision ids; leases keep one copy active. Tested by killing the active copy | `services/rust/limit`, `services/go/control` |
| 10 | A cost test runs up a bill | Admins only. Calls are counted in one place, so the number is exact however many proxies ask, and the spending cap is checked before each one. A model without a price is refused | `services/rust/limit/src/guard.rs` |
| 11 | A rollback puts the wrong code live | Admins only (Cedar), confirmed, and only to a version AWS already has that was connected before. Refused if a deploy happened in between. We cannot upload code to a Lambda function; for ECS see "Still open" | `services/go/account/rollback.go` |
| 12 | Connecting an app puts unreleased work live | If a function has an alias and unpublished changes, we refuse | `services/go/account/target_lambda.go` |
| 12a | A GPU launch runs up a bill, or is used to get into the account | Off unless the customer sets AllowGpuLaunch. AWS itself allows only one small type, from Amazon's images, without a public address, and we can end only servers with our tag (checked with dry runs on 19 Dec). Admins only, price and time confirmed, one at a time. The server deletes itself when its time is up, and we check every minute | `infra/customer/gpu.go`, `services/go/account/gpu.go` |
| 12b | Looking into a Kubernetes cluster gives us more than we need | Off until the customer lets our role into that cluster, with Amazon's view-only policy: it cannot change anything or read Secrets. We send only GET requests for lists of apps, drop the values of settings while reading them, and sign in with a token that works for one cluster and one minute. Tested | `services/go/account/target_eks.go` |
| 13 | A demo visitor changes something or sees real data | The demo session is tied to the made-up customer, has no role, and may only read. "Why?" never asks the AI. Tested on every changing route | `dashboard/src/lib/auth.ts`, `dashboard/tests/auth.test.mjs` |
| 14 | Someone uses our alerts to call other addresses, or to post links or pings | Only `https://hooks.slack.com/services/...`, no redirects. Messages are escaped. The address is never shown again or logged | `services/go/notification/channels.go` |
| 15 | An admin reaches people of another customer | The customer comes from the admin's own sign-in. Roles change only for people already in that team, and an address with an account elsewhere is refused | `services/go/account/team.go` |
| 16 | A vulnerable dependency | CI audits Rust, Go, npm and Python packages on every push | `.github/workflows/ci.yml` |
| 17 | Our platform fails and takes customers' apps down | The proxy keeps working without us, with the last known rules | `proxy/src/rules.rs` |

## Still open

- **A budget can be passed.** Calls already on their way are counted only when they end, so many started at once can all go through. A budget belongs to an app's name, which the app itself chooses, and `*` is each app's own budget, not a total. Someone inside the customer's company can use both.
- **A stream the app cuts off has no known cost.** It is shown as "not measured" and is in no budget.
- **A flood on our public address can keep rules from new copies of the proxy,** which then let calls through, also for a stopped app. It needs rate limits per address in front (CloudFront with WAF).
- **One customer who reports thousands of app names** can slow budget checks for everyone.
- **The live demo runs one copy of each service** to keep the cost down, so a crash or an update can mean a short gap. Customers' calls keep going: the proxy works without us.
- **An invitation is accepted by signing in.** Someone invited before they ever signed up joins that team the first time they continue with Google, without another question, as a viewer until an admin changes it. A viewer cannot connect an AWS account.
- **Cognito sees our server's address, not the visitor's,** when someone signs in with a password, so it cannot block a guesser by address. It still slows down repeated wrong passwords for one account.
- **Sign-up is open to scripts.** Cognito's own email limit, at most 200 workspaces (`MAX_WORKSPACES`) and 20 AI answers an hour per customer keep the damage small. There is no CAPTCHA.
- **The proxy secret is part of a web address**, so it can end up in a customer's own logs. Apps cannot send an extra header without code changes. Replacing it means connecting afresh (`"replace": true` on `POST /v1/connect/start`) and reconnecting the apps; there is no button for that yet.
- **Our customer role may change settings and versions of any Lambda function or ECS service** in that account, not only the ticked ones; IAM cannot express "ticked". Customers can narrow the role themselves. We change only apps an admin ticked.
- **View-only access to a cluster also covers ConfigMaps and logs.** We do not read them, but the permission is there. A narrower Kubernetes role is possible; the customer would have to apply a file instead of two commands.
- **Connecting ECS services needs `iam:PassRole`**, limited to ECS containers. Together with registering task definitions, someone who took over our platform could run their own containers in the customer's account, with any role that trusts ECS. Customers who do not use ECS should remove that statement.
- **The loop guard sends us a tool's name and a fingerprint** of the repeated step, not its input or result. Someone with the proxy's secret could confirm a guess of a very simple input from the fingerprint.
- **Copied calls send prompts to the model being tested**, at the provider the app already uses.
- **Reading a function's settings also shows us its values**, including secrets kept there. We use only the names, except when writing the settings back, and never store or log values. AWS offers no names-only call.
- **One internal key** is shared by our own services. If it leaks, an attacker can read cost data through the public API and, from inside our network, do more. Next step: separate keys per service, or IAM-signed calls.
- **Our containers have public IP addresses** (to avoid paying for a NAT gateway). Their security group accepts traffic only from each other.
- **A signed-in session cannot be ended early** by us; it runs out after 8 hours. Team changes, roll backs, GPU servers and connecting check the team list each time, so a removed admin cannot do those. Budgets, stops and model switches still go by the sign-in.
- **Request limits are shared by everyone**, so one very busy customer could slow others down.
- **Someone removed from a team stays signed in for up to 8 hours**, like every session.
- **Slack addresses are stored as they are** in DynamoDB, which encrypts its disks. Someone who can read our database could post to those channels.
- **The download bucket is public** (the stack template and the proxy's code). It holds no secrets, and the code is open source.
- **An admin can point the proxy at any https address.** Their own apps' prompts and provider keys then go there, so choose admins with care.
- **The demo shares the public entrance** with customers. Answers are cached for 3 seconds, but a flood of visitors could still use up the request limit.
- **No web application firewall.** API Gateway's HTTP API needs CloudFront in front for that.

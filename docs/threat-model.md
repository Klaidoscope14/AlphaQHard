# Threat model

Who could attack the platform, what stops them, and what is still open. Written 18 Dec 2026 (Phase 6).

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
| 2 | Someone opens our public dashboard | Cognito sign-in, checked on every page and every API route. No self sign-up. If the sign-in settings are missing, the dashboard locks | `dashboard/src/proxy.ts`, `dashboard/src/lib/auth.ts` |
| 3 | A signed-in person acts for another customer, or beyond their role | Customer and roles come from Cognito's signed token, never from the browser; people cannot edit either. Viewers are refused by the dashboard and again by Cedar | `dashboard/src/lib/backend.ts`, `config/policies/limits.cedar` |
| 4 | Forged or stolen sign-in | Signature, issuer, audience and expiry are checked; PKCE and state on sign-in; the cookie is HttpOnly, Secure, SameSite=Lax and lasts 8 hours | `dashboard/src/app/auth/` |
| 5 | A stranger uses a customer's proxy address | 128-bit secret in the address; a wrong one gets "not found". The caller still needs their own provider key | `proxy/src/lib.rs` |
| 6 | Someone tricks us into using a customer's role (confused deputy) | The role trusts our account only together with that customer's random external ID | `infra/customer/stack.go` |
| 7 | The AI agent is manipulated by text in its data | Its tools only read, for one customer. It cannot change anything, and every number it states is checked against the data | `ai/src/ai/agent.py` |
| 8 | Flooding our API | API Gateway limits requests per second; batch and body sizes are capped | `infra/platform/stack.go` |
| 9 | Two copies, or a crash, apply a decision twice | Conditional writes and one-time decision ids; leases keep one copy active. Tested by killing the active copy | `services/rust/limit`, `services/go/control` |
| 10 | A vulnerable dependency | CI audits Rust, Go, npm and Python packages on every push | `.github/workflows/ci.yml` |
| 11 | Our platform fails and takes customers' apps down | The proxy keeps working without us, with the last known rules | `proxy/src/rules.rs` |

## Still open

- **The proxy secret is part of a web address**, so it can end up in a customer's own logs. Apps cannot send an extra header without code changes. Replacing it means connecting afresh (`"replace": true` on `POST /v1/connect/start`) and reconnecting the apps; there is no button for that yet.
- **Our customer role may update any Lambda function's settings** in that account, not only the ticked ones; IAM cannot express "ticked". Customers can narrow the role themselves. We change only functions an admin ticked.
- **Reading a function's settings also shows us its values**, including secrets kept there. We use only the names, except when writing the settings back, and never store or log values. AWS offers no names-only call.
- **One internal key** is shared by our own services. If it leaks, an attacker can read cost data through the public API and, from inside our network, do more. Next step: separate keys per service, or IAM-signed calls.
- **Our containers have public IP addresses** (to avoid paying for a NAT gateway). Their security group accepts traffic only from each other.
- **A signed-in session cannot be ended early** by us; it runs out after 8 hours. Removing a user stops new sign-ins.
- **Request limits are shared by everyone**, so one very busy customer could slow others down.
- **No web application firewall.** API Gateway's HTTP API needs CloudFront in front for that.

url: https://builder.aws.com/content/3Eupj3d2bo4fEvlzYbICMZNhQ3B/fairness-in-multi-tenant-systems
fetched_at: 2026-12-11T15:19:44Z
tool: WebFetch

Published and last modified November 13, 2020 (Builder Center, #builders-library). Deployment tool slowed; separate internal tool (fleet auditor) "was running its nightly state synchronization cron job"; the auditor "didn't mind that the database was slow" but the deployment tool and its users did. "the use of quotas paradoxically both increases and decreases the availability of a service." "Quotas slow customers down when they are trying to get something done." Per-tenant quotas; "Load shedding is the act of cheaply rejecting work"; "token bucket algorithm"; "Blue is allowed to exceed its provisioned thresholds" (bursting into unused capacity).

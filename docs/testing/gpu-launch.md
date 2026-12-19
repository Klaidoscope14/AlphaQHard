# GPU launch: tested on real AWS

19 Dec 2026, Mumbai (ap-south-1). Two AWS accounts: one played our platform, the other the customer. Our services ran on a laptop, signed in to the platform account, and the button was pressed on the dashboard. The platform was deployed to AWS later that day; the launch has not been repeated from there.

In the customer account we created the role from our real customer template (`infra/customer`), without the proxy, with `AllowGpuLaunch = yes`.

## What happened

| Check | Result |
|---|---|
| Borrow the customer's role with its secret ID | Works. Without the ID: AccessDenied |
| Read the customer's own GPU limit | 4 vCPUs (G and VT), 0 (P) |
| What the role may do (free dry runs) | Our server: allowed. A g5.xlarge, a public address, or no tag: refused. Ending the customer's other server: refused |
| **Launch for me**, g4dn.xlarge, at most 1 hour | Running within 10 s, no public address |
| The GPU, as the server itself reported it | `Tesla T4, 15360 MiB, 620.70.10`, 79 s after launch |
| Launch a second one meanwhile | Refused: one at a time |
| **Stop now** | AWS took about 30 s to confirm. Charged time about 2 min 36 s, about $0.03 |
| Launch again while AWS still counted the first one | Refused by AWS (limit used up), explained on the page |
| Second server, limited to 6 minutes; our platform switched off after 2 | Deleted itself. AWS records the reason as `Client.InstanceInitiatedShutdown`. It ran 7 min 18 s, not 6: its timer starts after the first boot. Our platform would have ended it on time; the price shown allows 2 extra minutes |
| What both launches cost | About $0.10 at the list price |

## What the real test found

- AWS can take half a minute to accept a stop. The page kept saying "Running", and several checks each announced the end, with the wrong reason. Fixed, with a test that stops slowly on purpose. The fixed page was not clicked through on AWS again.
- The GPU cards showed the limit of *our* account as the customer's. Fixed: the limit now comes from the connected account.

## Not tested

- The one-hour and longer limits to their end (same code, shortened with `GPU_TEST_MINUTES`).
- Our own minute-by-minute check ending a late server on AWS (tested only with a stand-in).
- Installing or running a model. This feature starts the server and checks its GPU, nothing more.

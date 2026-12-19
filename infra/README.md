# Infrastructure

Everything on AWS, written as code with AWS CDK in Go.

| Stack | What it is | Where it runs |
|---|---|---|
| `PlatformStack` (`platform/`) | Our services, database, sign-in, alarms | Our AWS account, Mumbai |
| `DemoAppsStack` (`demo/`) | Three sample customer apps | Our AWS account, Mumbai |
| `CustomerStack` (`customer/`) | The proxy and the role we borrow | The customer's AWS account, from the Connect page |

| Command (from the repository's main folder) | What it does |
|---|---|
| `make synth` | Generates the templates. Changes nothing |
| `make deploy` | Deploys to the AWS account you are signed in to. Costs money |
| `make redeploy` | Updates the demo account, after checking it is the one named in `.env` (`AQ_ACCOUNT`) |
| `make status` | Shows what is running there |
| `make status-page` | Puts the public status page on Lightsail ($5 a month) |
| `make destroy` | Removes everything |

Settings such as `COPIES`, `AGENTCORE` and `ALERT_EMAIL` are explained at the top of `scripts/deploy.sh`. How the parts fit together: [13-infrastructure.mmd](../docs/architecture/13-infrastructure.mmd).

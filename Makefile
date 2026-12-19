# Common tasks. Run `make help` to list them.
.PHONY: help build test dev sam-demo dev-up dev-down tables prices synth hive-test traffic e2e localstack-test load load-test load-synth load-spike seed-testenv audit build-lambdas deploy redeploy status status-page destroy

help:
	@grep -E '^[a-z-]+:.*?## ' $(MAKEFILE_LIST) | awk -F':.*?## ' '{printf "%-12s %s\n", $$1, $$2}'

build: ## Build every part (Rust, Go, Python, dashboard, CDK)
	cargo build --workspace
	go build ./services/go/notification ./services/go/control ./services/go/optimisation ./services/go/account ./infra/...
	# Run from src/: macOS can mark uv's link file hidden, and Python 3.13 skips hidden .pth files.
	cd ai && PYTHONPATH=src uv run --no-editable python -m ai
	cd ai && PYTHONPATH=src uv run --no-editable pytest -q
	cd dashboard && npx eslint src && npm run build && npm test
	cd infra && cdk synth --quiet

test: ## Run all tests: Rust, Go, Python (no AI calls, no AWS)
	cargo test --workspace
	cd services/go/kit && go test ./...
	cd services/go/control && go test ./...
	cd services/go/optimisation && go test ./...
	cd services/go/account && go test ./...
	cd services/go/status && go test ./...
	cd ai && PYTHONPATH=src uv run --no-editable pytest -q
	python3 scripts/check-prices.py --self-test
	python3 scripts/check-bill.py --self-test

prices: ## Compare our price list with Hive's public price page
	python3 scripts/check-prices.py

dev: ## Start everything locally: DynamoDB, proxy, ingestion, cost, dashboard
	scripts/dev.sh

tables: ## Create the local DynamoDB tables
	scripts/create-tables.sh

sam-demo: ## Run the sample shop apps as local Lambda functions, through the local Arthos (needs `make dev`)
	scripts/sam-demo.sh

dev-up: ## Start DynamoDB Local in Docker (port 8000)
	docker compose up -d

dev-down: ## Stop DynamoDB Local
	docker compose down

synth: ## Generate CloudFormation templates without deploying
	cd infra && cdk synth --quiet

hive-test: ## Send one small request to Hive (needs HIVE_API_KEY in .env)
	python3 samples/python-app/hive_test.py

traffic: ## Send sample agent traffic through the proxy (costs Hive credits, capped)
	cd samples/python-app && uv run traffic.py

build-lambdas: ## Build the proxy (Lambda, arm64) and the Java sample app
	scripts/build-lambdas.sh

deploy: ## Deploy everything to AWS (costs money; see scripts/deploy.sh)
	scripts/deploy.sh

redeploy: ## Update the demo AWS account with the current code
	scripts/redeploy.sh

status: ## What is running on the demo AWS account
	scripts/redeploy.sh status

status-page: ## Put the public status page online, or update it (Lightsail, $$5 a month)
	scripts/status-page.sh up

destroy: ## Remove everything from AWS
	scripts/destroy.sh

e2e: ## Whole platform on this machine with a fake AI provider (needs Docker)
	cargo build -q -p proxy -p ingestion -p cost -p limit
	mkdir -p .dev/bin
	go build -o .dev/bin/control ./services/go/control
	go build -o .dev/bin/notification ./services/go/notification
	go build -o .dev/bin/optimisation ./services/go/optimisation
	python3 tests/e2e/run.py

localstack-test: ## Connect an app from start to finish on a pretend AWS (needs Docker Desktop)
	[ -f target/lambda/proxy/bootstrap ] || cargo lambda build --release --arm64 -p proxy
	cargo build -q -p ingestion -p cost -p limit
	mkdir -p .dev/bin
	go build -o .dev/bin/account ./services/go/account
	cd infra && cdk synth CustomerStack --quiet -o ../.dev/cdk.out
	python3 tests/localstack/run.py

load: ## How much time the proxy adds at 50 requests a second
	cargo run -q --release -p proxy --example load

load-test: ## Tests for the synthetic load tool (no platform needed)
	python3 -m unittest discover -s tests/load

load-synth: ## 20 made-up customers through the running local platform (`make dev`), then check every call was counted
	python3 tests/load/run.py events --tenants 20 --history 110 --minutes 5

load-spike: ## Same, with a tenfold spike (expect an alert) and a 2-minute burst on everyone (expect none)
	python3 tests/load/run.py events --tenants 20 --history 110 --minutes 10 --scenario spike:factor=10,at=-8 --scenario burst:factor=20,at=3,for=2 --strict

seed-testenv: ## A production-like test environment on the local platform: 20 customers, 23 h of history, budgets, settings
	python3 tests/load/run.py seed --tenants 20 --hours 23

audit: ## Check every dependency for known vulnerabilities
	cargo audit
	for m in kit control notification optimisation account status; do (cd services/go/$$m && go run golang.org/x/vuln/cmd/govulncheck@v1.11.0 ./...) || exit 1; done
	cd dashboard && npm audit --omit=dev --audit-level=high
	cd ai && uv export --frozen --no-dev --no-emit-project -o /tmp/aq-req.txt -q && uvx pip-audit --disable-pip -r /tmp/aq-req.txt

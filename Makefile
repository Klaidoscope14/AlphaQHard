# Common tasks. Run `make help` to list them.
.PHONY: help build test dev dev-up dev-down tables synth hive-test traffic

help:
	@grep -E '^[a-z-]+:.*?## ' $(MAKEFILE_LIST) | awk -F':.*?## ' '{printf "%-12s %s\n", $$1, $$2}'

build: ## Build every part (Rust, Go, Python, dashboard, CDK)
	cargo build --workspace
	go build ./services/go/notification ./services/go/control ./services/go/optimisation ./services/go/account ./infra/...
	# --no-editable: macOS can mark uv's link file hidden, and Python 3.13 skips hidden .pth files.
	cd ai && uv run --no-editable ai
	cd dashboard && npm run build
	cd infra && cdk synth --quiet

test: ## Run all Rust tests (no AI calls, no AWS)
	cargo test --workspace

dev: ## Start everything locally: DynamoDB, proxy, ingestion, cost, dashboard
	scripts/dev.sh

tables: ## Create the local DynamoDB tables
	scripts/create-tables.sh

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

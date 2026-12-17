# Common tasks. Run `make help` to list them.
.PHONY: help build test dev-up dev-down synth hive-test

help:
	@grep -E '^[a-z-]+:.*?## ' $(MAKEFILE_LIST) | awk -F':.*?## ' '{printf "%-12s %s\n", $$1, $$2}'

build: ## Build every part (Rust, Go, Python, dashboard, CDK)
	cargo build --workspace
	go build ./services/go/notification ./services/go/control ./services/go/optimisation ./services/go/account ./infra/...
	cd ai && uv run ai
	cd dashboard && npm run build
	cd infra && cdk synth --quiet

dev-up: ## Start DynamoDB Local in Docker (port 8000)
	docker compose up -d

dev-down: ## Stop DynamoDB Local
	docker compose down

synth: ## Generate CloudFormation templates without deploying
	cd infra && cdk synth --quiet

hive-test: ## Send one small request to Hive (needs HIVE_API_KEY in .env)
	python3 samples/python-app/hive_test.py

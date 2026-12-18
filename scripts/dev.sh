#!/usr/bin/env bash
# Starts the whole platform on this machine:
#   DynamoDB Local :8000, proxy :8080, ingestion :8081, cost :8082,
#   limit :8083, control :8084, notification :8085, AI :8086,
#   optimisation :8087, account :8088, dashboard :3000
# Press Ctrl+C to stop everything. Logs go to .dev/logs/.
set -euo pipefail
cd "$(dirname "$0")/.."

mkdir -p .dev/logs
# Local services talk only to DynamoDB Local, with fake credentials.
export DYNAMODB_ENDPOINT=http://127.0.0.1:8000
export AWS_ACCESS_KEY_ID=local AWS_SECRET_ACCESS_KEY=local AWS_REGION=ap-south-1
# "demo" is the made-up shop visitors see (open /demo on the dashboard).
export TENANTS="${TENANTS:-dev,demo}" DEMO_TENANT=demo
export AQ_API_KEY="${AQ_API_KEY:-dev-key}"
export RUST_LOG="${RUST_LOG:-info}"

# Uses a DynamoDB Local that is already running, if there is one.
curl -s -o /dev/null -m 2 "$DYNAMODB_ENDPOINT" || docker compose up -d dynamodb
scripts/create-tables.sh
cargo build -q -p proxy -p ingestion -p cost -p limit
mkdir -p .dev/bin
go build -o .dev/bin/control ./services/go/control
go build -o .dev/bin/notification ./services/go/notification
go build -o .dev/bin/optimisation ./services/go/optimisation
go build -o .dev/bin/account ./services/go/account

pids=()
cleanup() { echo; echo "stopping..."; kill "${pids[@]}" 2>/dev/null || true; wait 2>/dev/null || true; }
trap cleanup EXIT INT TERM

target/debug/ingestion >.dev/logs/ingestion.log 2>&1 & pids+=($!)
target/debug/cost      >.dev/logs/cost.log 2>&1      & pids+=($!)
target/debug/limit     >.dev/logs/limit.log 2>&1     & pids+=($!)
.dev/bin/control       >.dev/logs/control.log 2>&1   & pids+=($!)
.dev/bin/notification  >.dev/logs/notification.log 2>&1 & pids+=($!)
# AI/ML layer, run from source (see Makefile note on hidden .pth files).
(cd ai && PYTHONPATH=src exec uv run -q --no-editable python -m ai serve  >../.dev/logs/ai.log 2>&1) & pids+=($!)
(cd ai && PYTHONPATH=src exec uv run -q --no-editable python -m ai detect >../.dev/logs/detector.log 2>&1) & pids+=($!)
# Optimisation reads real AWS prices and GPU limits (read-only, free), so it
# uses your own AWS sign-in instead of the fake DynamoDB Local credentials.
(unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY DYNAMODB_ENDPOINT
 eval "$(aws configure export-credentials --format env 2>/dev/null)"
 exec .dev/bin/optimisation >.dev/logs/optimisation.log 2>&1) & pids+=($!)
# Account uses your AWS sign-in to borrow customer roles (DynamoDB Local accepts any keys).
# Without a sign-in it still runs, but cannot reach customer accounts.
(CREDS="$(env -u AWS_ACCESS_KEY_ID -u AWS_SECRET_ACCESS_KEY aws configure export-credentials --format env 2>/dev/null || true)"
 if [ -n "$CREDS" ]; then unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY; eval "$CREDS"; fi
 export PLATFORM_ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text 2>/dev/null)"
 exec .dev/bin/account >.dev/logs/account.log 2>&1) & pids+=($!)
target/debug/proxy     >.dev/logs/proxy.log 2>&1     & pids+=($!)
(cd dashboard && COST_API_URL=http://127.0.0.1:8082 LIMIT_API_URL=http://127.0.0.1:8083 CONTROL_API_URL=http://127.0.0.1:8084 NOTIFY_API_URL=http://127.0.0.1:8085 AI_API_URL=http://127.0.0.1:8086 OPTIMISE_API_URL=http://127.0.0.1:8087 ACCOUNT_API_URL=http://127.0.0.1:8088 npm run dev -- --port 3000 >../.dev/logs/dashboard.log 2>&1) & pids+=($!)

cat <<MSG

Running:
  proxy      http://127.0.0.1:8080   (point your AI app's base URL here)
  ingestion  http://127.0.0.1:8081
  cost API   http://127.0.0.1:8082/v1/costs
  limit      http://127.0.0.1:8083   control http://127.0.0.1:8084   notification http://127.0.0.1:8085
  AI         http://127.0.0.1:8086   optimisation http://127.0.0.1:8087   account http://127.0.0.1:8088
  dashboard  http://127.0.0.1:3000/overview
Logs: .dev/logs/   Ctrl+C to stop.
MSG
wait

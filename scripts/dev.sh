#!/usr/bin/env bash
# Starts the whole Phase 1 stack on this machine:
#   DynamoDB Local :8000, proxy :8080, ingestion :8081, cost :8082, dashboard :3000
# Press Ctrl+C to stop everything. Logs go to .dev/logs/.
set -euo pipefail
cd "$(dirname "$0")/.."

mkdir -p .dev/logs
# Local services talk only to DynamoDB Local, with fake credentials.
export DYNAMODB_ENDPOINT=http://127.0.0.1:8000
export AWS_ACCESS_KEY_ID=local AWS_SECRET_ACCESS_KEY=local AWS_REGION=ap-south-1
export AQ_API_KEY="${AQ_API_KEY:-dev-key}"
export RUST_LOG="${RUST_LOG:-info}"

docker compose up -d dynamodb
scripts/create-tables.sh
cargo build -q -p proxy -p ingestion -p cost

pids=()
cleanup() { echo; echo "stopping..."; kill "${pids[@]}" 2>/dev/null || true; wait 2>/dev/null || true; }
trap cleanup EXIT INT TERM

target/debug/ingestion >.dev/logs/ingestion.log 2>&1 & pids+=($!)
target/debug/cost      >.dev/logs/cost.log 2>&1      & pids+=($!)
target/debug/proxy     >.dev/logs/proxy.log 2>&1     & pids+=($!)
(cd dashboard && COST_API_URL=http://127.0.0.1:8082 npm run dev -- --port 3000 >../.dev/logs/dashboard.log 2>&1) & pids+=($!)

cat <<MSG

Running:
  proxy      http://127.0.0.1:8080   (point your AI app's base URL here)
  ingestion  http://127.0.0.1:8081
  cost API   http://127.0.0.1:8082/v1/costs
  dashboard  http://127.0.0.1:3000
Logs: .dev/logs/   Ctrl+C to stop.
MSG
wait

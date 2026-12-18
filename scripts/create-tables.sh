#!/usr/bin/env bash
# Creates the tables in DynamoDB Local (or wherever DYNAMODB_ENDPOINT
# points). Safe to run again: existing tables are left alone.
set -euo pipefail

ENDPOINT="${DYNAMODB_ENDPOINT:-http://127.0.0.1:8000}"
# DynamoDB Local accepts any credentials; never send real ones to it.
export AWS_ACCESS_KEY_ID=local AWS_SECRET_ACCESS_KEY=local AWS_REGION=ap-south-1
aws_ddb() { aws dynamodb --endpoint-url "$ENDPOINT" "$@"; }

for _ in $(seq 1 30); do aws_ddb list-tables >/dev/null 2>&1 && break; sleep 1; done

create() {
  local name=$1; shift
  if aws_ddb describe-table --table-name "$name" >/dev/null 2>&1; then
    echo "table $name exists"
    return
  fi
  aws_ddb create-table --table-name "$name" \
    --attribute-definitions AttributeName=pk,AttributeType=S AttributeName=sk,AttributeType=S \
    --key-schema AttributeName=pk,KeyType=HASH AttributeName=sk,KeyType=RANGE \
    --billing-mode PAY_PER_REQUEST "$@" >/dev/null
  echo "table $name created"
}

create usage_events --stream-specification StreamEnabled=true,StreamViewType=NEW_IMAGE
create cost_by_minute
create budgets
create limit_state
create decisions
create alerts
create detection_state
create detection_settings
create connections
create api_keys
create leases
create loops
create cost_tests
create changes
create tenants
create prices
create channels

#!/usr/bin/env bash
# Removes everything deploy.sh created, plus the customer stack made through
# the Connect link, so nothing keeps costing money.
set -euo pipefail
cd "$(dirname "$0")/.."
REGION="${AWS_REGION:-ap-south-1}"

if aws cloudformation describe-stacks --stack-name aq-connector-dev --region "$REGION" >/dev/null 2>&1; then
  aws cloudformation delete-stack --stack-name aq-connector-dev --region "$REGION"
  aws cloudformation wait stack-delete-complete --stack-name aq-connector-dev --region "$REGION"
  echo "customer stack deleted"
fi
cd infra && cdk destroy PlatformStack DemoAppsStack --force
echo "Done. DynamoDB tables, logs and images were removed with the stacks."

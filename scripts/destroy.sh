#!/usr/bin/env bash
# Removes everything deploy.sh created, plus the customer stack made through
# the Connect link, so nothing keeps costing money.
set -euo pipefail
cd "$(dirname "$0")/.."
REGION="${AWS_REGION:-ap-south-1}"

# One per workspace that connected this AWS account. (Customers in other accounts delete their own.)
for STACK in $(aws cloudformation describe-stacks --region "$REGION" --query 'Stacks[?starts_with(StackName,`aq-connector-`)].StackName' --output text); do
  aws cloudformation delete-stack --stack-name "$STACK" --region "$REGION"
  aws cloudformation wait stack-delete-complete --stack-name "$STACK" --region "$REGION"
  echo "$STACK deleted"
done
# Email alert topics are made while the platform runs, so no stack owns them.
for TOPIC in $(aws sns list-topics --region "$REGION" --query 'Topics[?contains(TopicArn,`:aq-alerts-`)].TopicArn' --output text); do
  aws sns delete-topic --topic-arn "$TOPIC" --region "$REGION"
done
# The status page is on Lightsail in another region.
if aws lightsail get-instance --instance-name arthos-status --region "${STATUS_REGION:-ap-southeast-1}" >/dev/null 2>&1; then
  aws lightsail delete-instance --instance-name arthos-status --region "${STATUS_REGION:-ap-southeast-1}" >/dev/null
  echo "status page deleted"
fi
cd infra && cdk destroy PlatformStack DemoAppsStack --force
echo "Done. DynamoDB tables, logs and images were removed with the stacks."

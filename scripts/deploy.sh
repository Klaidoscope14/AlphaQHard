#!/usr/bin/env bash
# Deploys everything to AWS (Mumbai). NOT run automatically: costs money.
#   1. builds the Lambda packages (proxy, Java sample app)
#   2. deploys PlatformStack (our services) and DemoAppsStack (sample customer apps)
#   3. publishes the customer stack template for the one-click Connect link
# Container images are built with Finch (set CDK_DOCKER=docker to use Docker).
set -euo pipefail
cd "$(dirname "$0")/.."

KEY="${HIVE_API_KEY:-$(grep -E '^HIVE_API_KEY=' .env 2>/dev/null | cut -d= -f2- | tr -d '"')}"
[ -n "$KEY" ] || { echo "HIVE_API_KEY missing (put it in .env)" >&2; exit 1; }
export CDK_DOCKER="${CDK_DOCKER:-finch}"
REGION="${AWS_REGION:-ap-south-1}"

scripts/build-lambdas.sh

cd infra
cdk deploy PlatformStack DemoAppsStack \
  --parameters "PlatformStack:HiveApiKey=$KEY" \
  --parameters "DemoAppsStack:HiveApiKey=$KEY" \
  --require-approval never --outputs-file cdk-outputs.json

# Customer stack: upload its Lambda code to this account's CDK bucket, then the template.
cdk synth CustomerStack --quiet
npx --yes cdk-assets@4.9.0 publish --path cdk.out/CustomerStack.assets.json
BUCKET=$(python3 -c 'import json; print(json.load(open("cdk-outputs.json"))["PlatformStack"]["TemplatesBucket"])')
aws s3 cp cdk.out/CustomerStack.template.json "s3://$BUCKET/customer-stack.json" --region "$REGION"

python3 - <<'PY'
import json
o = json.load(open("cdk-outputs.json"))["PlatformStack"]
print("\nDeployed.")
print("  Dashboard:     ", o["DashboardUrl"])
print("  Agent runtime: ", o["AgentRuntimeArn"])
print("Open the dashboard, press 'Connect AWS', and use this same account as the customer.")
PY

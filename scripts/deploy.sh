#!/usr/bin/env bash
# Deploys everything to AWS (Mumbai). NOT run automatically: costs money.
#   1. builds the Lambda packages (proxy, Java sample app)
#   2. deploys PlatformStack (our services) and DemoAppsStack (sample customer apps)
#   3. publishes the customer stack template for the one-click Connect link
# Container images are built with Finch (set CDK_DOCKER=docker to use Docker).
#
#   ALERT_EMAIL=you@example.com   who hears about platform problems (required)
#   COPIES=1                      one copy of each service instead of two (cheaper demo)
#   AGENTCORE=0                   leave out Bedrock AgentCore (new AWS accounts have a limit of 0);
#                                 the ai service runs the same agent instead
#   CDK_ARGS=--no-rollback        keep what was created when a deploy fails, to look into it
set -euo pipefail
cd "$(dirname "$0")/.."

KEY="${HIVE_API_KEY:-$(grep -E '^HIVE_API_KEY=' .env 2>/dev/null | cut -d= -f2- | tr -d '"')}"
[ -n "$KEY" ] || { echo "HIVE_API_KEY missing (put it in .env)" >&2; exit 1; }
[ -n "${ALERT_EMAIL:-}" ] || { echo "Set ALERT_EMAIL=you@example.com (gets an email if the platform has a problem)" >&2; exit 1; }
# Optional: "Continue with Google" (scripts/google-signin.sh explains the setup).
from_env() { grep -E "^$1=" .env 2>/dev/null | cut -d= -f2- | tr -d '"' || true; }
export GOOGLE_CLIENT_ID="${GOOGLE_CLIENT_ID:-$(from_env GOOGLE_CLIENT_ID)}"
GOOGLE_SECRET="${GOOGLE_CLIENT_SECRET:-$(from_env GOOGLE_CLIENT_SECRET)}"
GOOGLE=()
if [ -n "$GOOGLE_CLIENT_ID" ]; then
  [ -n "$GOOGLE_SECRET" ] || { echo "GOOGLE_CLIENT_SECRET missing (put it in .env next to GOOGLE_CLIENT_ID)" >&2; exit 1; }
  GOOGLE=(--parameters "PlatformStack:GoogleClientSecret=$GOOGLE_SECRET")
fi
export COPIES="${COPIES:-2}"
export CDK_DOCKER="${CDK_DOCKER:-finch}"
REGION="${AWS_REGION:-ap-south-1}"

scripts/build-lambdas.sh

cd infra
cdk deploy PlatformStack DemoAppsStack \
  --parameters "PlatformStack:HiveApiKey=$KEY" \
  --parameters "PlatformStack:AlertEmail=$ALERT_EMAIL" \
  --parameters "DemoAppsStack:HiveApiKey=$KEY" \
  ${GOOGLE[@]+"${GOOGLE[@]}"} \
  --require-approval never --outputs-file cdk-outputs.json ${CDK_ARGS:-}

# What customers download when they connect: the proxy's code, then the template.
# The code's name contains its fingerprint, and the template names it: that is
# how CloudFormation notices new code when a customer updates their stack.
PRINT=$(shasum -a 256 ../target/lambda/proxy/bootstrap | cut -c1-16)
export PROXY_CODE_KEY="proxy/$PRINT/bootstrap.zip"
cdk synth CustomerStack --quiet
grep -q "$PROXY_CODE_KEY" cdk.out/CustomerStack.template.json || { echo "the customer template does not name the new proxy code" >&2; exit 1; }
BUCKET=$(python3 -c 'import json; print(json.load(open("cdk-outputs.json"))["PlatformStack"]["DownloadsBucket"])')
ZIP="$(mktemp -d)/bootstrap.zip"
(cd ../target/lambda/proxy && zip -q -X "$ZIP" bootstrap)
aws s3 cp "$ZIP" "s3://$BUCKET/$PROXY_CODE_KEY" --region "$REGION"
aws s3 cp cdk.out/CustomerStack.template.json "s3://$BUCKET/customer-stack.json" --region "$REGION"

python3 - <<'PY'
import json
o = json.load(open("cdk-outputs.json"))["PlatformStack"]
print("\nDeployed.")
print("  Dashboard:     ", o["DashboardUrl"])
print("  Agent runtime: ", o.get("AgentRuntimeArn", "the ai service (AGENTCORE=0)"))
print("Next: open the dashboard address and create an account. Everyone who signs up gets their own workspace.")
print("Then press 'Connect AWS'. (scripts/add-user.sh adds someone to a workspace by hand.)")
PY

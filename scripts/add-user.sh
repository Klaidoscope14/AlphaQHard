#!/usr/bin/env bash
# Adds someone to the dashboard. Cognito emails them a temporary password.
#   scripts/add-user.sh asha@example.com admin        may change budgets etc.
#   scripts/add-user.sh ravi@example.com viewer       may only look
#   scripts/add-user.sh asha@example.com admin acme   for another customer (default: dev)
set -euo pipefail
cd "$(dirname "$0")/.."
EMAIL="${1:?email address needed}"
ROLE="${2:-viewer}"
TENANT="${3:-dev}"
REGION="${AWS_REGION:-ap-south-1}"
case "$ROLE" in admin | viewer) ;; *) echo "role must be admin or viewer" >&2; exit 1 ;; esac

POOL=$(python3 -c 'import json; print(json.load(open("infra/cdk-outputs.json"))["PlatformStack"]["UserPoolId"])')
aws cognito-idp admin-create-user --region "$REGION" --user-pool-id "$POOL" --username "$EMAIL" \
  --user-attributes "Name=email,Value=$EMAIL" Name=email_verified,Value=true "Name=custom:tenant,Value=$TENANT" \
  --query 'User.UserStatus' --output text
aws cognito-idp admin-add-user-to-group --region "$REGION" --user-pool-id "$POOL" --username "$EMAIL" --group-name "$ROLE"
echo "$EMAIL added as $ROLE for customer $TENANT; the temporary password is in their email."

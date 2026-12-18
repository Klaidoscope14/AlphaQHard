#!/usr/bin/env bash
# Adds someone to the dashboard. Cognito emails them a temporary password.
#   scripts/add-user.sh asha@example.com admin        may change budgets etc.
#   scripts/add-user.sh ravi@example.com viewer       may only look
#   scripts/add-user.sh asha@example.com admin acme   first person of a new customer (default: dev)
# After that, admins invite their own team on the dashboard's Settings page.
set -euo pipefail
cd "$(dirname "$0")/.."
EMAIL="${1:?email address needed}"
ROLE="${2:-viewer}"
TENANT="${3:-dev}"
REGION="${AWS_REGION:-ap-south-1}"
case "$ROLE" in admin | viewer) ;; *) echo "role must be admin or viewer" >&2; exit 1 ;; esac
# Used in AWS resource names, so keep it simple.
[[ "$TENANT" =~ ^[a-z][a-z0-9-]{1,29}$ ]] || { echo "customer id: 2-30 small letters, digits or dashes" >&2; exit 1; }
[ "$TENANT" != demo ] || { echo "\"demo\" is the public demo" >&2; exit 1; }
EMAIL="$(printf %s "$EMAIL" | tr '[:upper:]' '[:lower:]')"

POOL=$(python3 -c 'import json; print(json.load(open("infra/cdk-outputs.json"))["PlatformStack"]["UserPoolId"])')
aws cognito-idp admin-create-user --region "$REGION" --user-pool-id "$POOL" --username "$EMAIL" \
  --user-attributes "Name=email,Value=$EMAIL" Name=email_verified,Value=true "Name=custom:tenant,Value=$TENANT" \
  --query 'User.UserStatus' --output text
aws cognito-idp admin-add-user-to-group --region "$REGION" --user-pool-id "$POOL" --username "$EMAIL" --group-name "$ROLE"
NOW=$(python3 -c 'import time; print(int(time.time() * 1000))')
row() { python3 -c 'import json,sys; print(json.dumps({"pk": {"S": sys.argv[1]}, "sk": {"S": sys.argv[2]}, "data": {"S": json.dumps(dict(a.split("=", 1) for a in sys.argv[3:]) | {"added_ms": int(sys.argv[3].split("=")[1])})}}))' "$@"; }
aws dynamodb put-item --region "$REGION" --table-name tenants --item "$(row TENANT "$TENANT" "added_ms=$NOW")"
aws dynamodb put-item --region "$REGION" --table-name tenants --item "$(row "MEMBERS#$TENANT" "$EMAIL" "added_ms=$NOW" "email=$EMAIL" "role=$ROLE" "added_by=setup")"
echo "$EMAIL added as $ROLE for customer $TENANT; the temporary password is in their email."

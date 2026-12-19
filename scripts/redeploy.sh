#!/usr/bin/env bash
# Puts the current code on the demo AWS account, with the settings it needs.
#   scripts/redeploy.sh          build, upload, update (about 15 to 25 minutes)
#   scripts/redeploy.sh status   only show what is running now
# Safe to run again: what did not change is skipped. If new containers do not
# start, AWS goes back to the ones that run now. Log: .dev/aws/redeploy.log
set -euo pipefail
cd "$(dirname "$0")/.."

# Which AWS account to deploy to: AQ_ACCOUNT in .env, so it is not in git.
ACCOUNT="${AQ_ACCOUNT:-$(grep -E '^AQ_ACCOUNT=' .env 2>/dev/null | cut -d= -f2- | tr -d '" ' || true)}"
export AWS_PAGER="" AWS_REGION="${AWS_REGION:-ap-south-1}"
export COPIES="${COPIES:-1}"       # this account allows few containers
export AGENTCORE="${AGENTCORE:-0}" # and no AgentCore agents
export CDK_DOCKER="${CDK_DOCKER:-docker}"
export ALERT_EMAIL="${ALERT_EMAIL:-$(git config user.email || true)}"
LOG=.dev/aws/redeploy.log
mkdir -p .dev/aws

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
stop() { printf '\n\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

status() {
  local url code cluster
  url=$(aws cloudformation describe-stacks --stack-name PlatformStack --query "Stacks[0].Outputs[?OutputKey=='DashboardUrl'].OutputValue" --output text)
  cluster=$(aws ecs list-clusters --query "clusterArns[?contains(@,'PlatformStack')]|[0]" --output text)
  echo "Services (running / wanted):"
  # shellcheck disable=SC2046
  aws ecs describe-services --cluster "$cluster" --services $(aws ecs list-services --cluster "$cluster" --query serviceArns --output text) \
    --query 'services[].[serviceName,runningCount,desiredCount,deployments[0].rolloutState]' --output text |
    awk '{ name = $1; sub(/^PlatformStack-Svc/, "", name); sub(/Service.*/, "", name); printf "  %-14s %s / %s  %s\n", name, $2, $3, $4 }'
  for path in / /healthz /demo; do
    code=$(curl -s -m 20 -o /dev/null -w '%{http_code}' "$url$path" || true)
    echo "  $path answers $code"
  done
  echo "  Alarms that are on: $(aws cloudwatch describe-alarms --state-value ALARM --query 'length(MetricAlarms)' --output text)"
  say "Live: $url"
}

say "Checking"
[ -n "$ACCOUNT" ] || stop "Say which AWS account to deploy to: add AQ_ACCOUNT=<12 digits> to .env"
signed_in=$(aws sts get-caller-identity --query Account --output text 2>/dev/null) || stop "Not signed in to AWS. Run: aws login"
[ "$signed_in" = "$ACCOUNT" ] || stop "Signed in to account $signed_in, not $ACCOUNT. Sign in to the right one, or set AQ_ACCOUNT."
[ "${1:-}" = status ] && { status; exit 0; }
[ -z "${1:-}" ] || stop "Unknown option: $1 (use no option, or: status)"
docker info >/dev/null 2>&1 || stop "Docker is not running. Start Docker Desktop and try again."
[ -n "$ALERT_EMAIL" ] || stop "Set ALERT_EMAIL=you@example.com"
busy=$(aws cloudformation describe-stacks --query "Stacks[?ends_with(StackStatus,'_IN_PROGRESS')].StackName" --output text)
[ -z "$busy" ] || stop "AWS is still changing: $busy. Wait for it to finish."
# Keep the email that is already confirmed: another one would need confirming again.
now_email=$(aws cloudformation describe-stacks --stack-name PlatformStack --query "Stacks[0].Parameters[?ParameterKey=='AlertEmail'].ParameterValue" --output text 2>/dev/null || true)
if [ -n "$now_email" ] && [ "$now_email" != None ]; then export ALERT_EMAIL="$now_email"; fi
echo "Account $signed_in, $AWS_REGION, $COPIES copy of each service, alerts to $ALERT_EMAIL"

for try in 1 2 3; do
  say "Deploying (try $try). Keep this window open and the Mac awake."
  started=$(date +%s)
  scripts/deploy.sh >"$LOG" 2>&1 &
  pid=$!
  trap 'kill $pid 2>/dev/null; echo; echo "Stopped. If AWS had already started changing, it finishes by itself; check with: scripts/redeploy.sh status"; exit 130' INT TERM
  while kill -0 $pid 2>/dev/null; do
    built=$(grep -cE 'success: Built Img' "$LOG" || true)
    sent=$(grep -cE 'success: Published Img' "$LOG" || true)
    step="images built $built, uploaded $sent of 9 (unchanged ones are skipped)"
    if grep -q "PlatformStack: deploying" "$LOG"; then step="AWS is updating the platform"; fi
    printf '\r  %2d min  %-70s' $((($(date +%s) - started) / 60)) "$step"
    sleep 5
  done
  echo
  if wait $pid; then
    trap - INT TERM
    say "Done in $((($(date +%s) - started) / 60)) minutes. Checking the site"
    status
    exit 0
  fi
  trap - INT TERM
  grep -E 'fail: |❌|_FAILED|[Ee]rror:' "$LOG" | grep -v 'could not be used' | cut -c1-300 | tail -6 || true
  # An upload that was cut off goes on where it stopped. Anything else needs a look.
  grep -qE 'failed to do request|failed commit|connection reset|TLS handshake|i/o timeout' "$LOG" || stop "The deploy failed. Full log: $LOG"
  echo "The upload was cut off; trying again."
done
stop "Three tries, and the upload was cut off each time. Check your connection. Full log: $LOG"

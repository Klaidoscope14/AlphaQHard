#!/usr/bin/env bash
# The public status page, on the smallest Amazon Lightsail server. Another
# region and another service than the platform, so it can say so when the
# platform is down.
#   scripts/status-page.sh up       put it online, or update it (about 3 minutes)
#   scripts/status-page.sh status   its address and state
#   scripts/status-page.sh down     delete it
# Costs $5 a month while it exists, billed by the hour.
set -euo pipefail
cd "$(dirname "$0")/.."
NAME=arthos-status
PLATFORM_REGION="${AWS_REGION:-ap-south-1}"
export AWS_PAGER="" AWS_REGION="${STATUS_REGION:-ap-southeast-1}" # Singapore
ACCOUNT="${AQ_ACCOUNT:-$(grep -E '^AQ_ACCOUNT=' .env 2>/dev/null | cut -d= -f2- | tr -d '" ' || true)}"
LINKS=dashboard/src/lib/links.ts

stop() { printf '\n%s\n' "$*" >&2; exit 1; }
get() { aws lightsail get-instance --instance-name "$NAME" --query "instance.$1" --output text 2>/dev/null || true; }
link() { sed -i.bak "s|^export const STATUS_PAGE = .*|export const STATUS_PAGE = \"$1\";|" "$LINKS" && rm -f "$LINKS.bak"; }
# Who may reach the server: everyone on the web ports, and only we by ssh, only while we set it up.
ports() {
  local open='{"fromPort":80,"toPort":80,"protocol":"tcp"},{"fromPort":443,"toPort":443,"protocol":"tcp"}'
  [ -z "${1:-}" ] || open="$open,{\"fromPort\":22,\"toPort\":22,\"protocol\":\"tcp\",\"cidrs\":[\"$1/32\"],\"ipv6Cidrs\":[]}"
  aws lightsail put-instance-public-ports --instance-name "$NAME" --port-infos "[$open]" >/dev/null
}

signed_in=$(aws sts get-caller-identity --query Account --output text 2>/dev/null) || stop "Not signed in to AWS. Run: aws login"
[ -n "$ACCOUNT" ] || stop "Say which AWS account to use: add AQ_ACCOUNT=<12 digits> to .env"
[ "$signed_in" = "$ACCOUNT" ] || stop "Signed in to account $signed_in, not $ACCOUNT."

up() {
  local site ip me tmp host url
  site=$(aws cloudformation describe-stacks --region "$PLATFORM_REGION" --stack-name PlatformStack --query "Stacks[0].Outputs[?OutputKey=='DashboardUrl'].OutputValue" --output text)
  [ -n "$site" ] && [ "$site" != None ] || stop "The platform is not deployed, so there is nothing to watch."
  me=$(curl -s -m 10 https://checkip.amazonaws.com) || stop "No internet connection."
  echo "Building the page. It watches $site"
  tmp="$(mktemp -d)"
  # shellcheck disable=SC2064  # the folder is known now
  trap "rm -rf '$tmp'" EXIT
  (cd services/go/status && CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o "$tmp/arthos-status" .)
  cp services/go/status/arthos-status.service "$tmp/"

  if [ -z "$(get name)" ]; then
    echo "Creating the server"
    aws lightsail create-instances --instance-names "$NAME" --availability-zone "${AWS_REGION}a" --blueprint-id amazon_linux_2023 \
      --bundle-id "$(aws lightsail get-bundles --query 'sort_by(bundles[?isActive && instanceType==`nano` && publicIpv4AddressCount==`1` && contains(supportedPlatforms,`LINUX_UNIX`)], &price)[0].bundleId' --output text)" \
      --tags key=project,value=alphaqhard >/dev/null
  fi
  for _ in $(seq 60); do [ "$(get state.name)" = running ] && break; sleep 4; done
  [ "$(get state.name)" = running ] || stop "The server did not start. Try again, or delete it: scripts/status-page.sh down"
  ip=$(get publicIpAddress)
  # shellcheck disable=SC2064
  trap "ports || true; rm -rf '$tmp'" EXIT # whatever happens next, close ssh again
  ports "$me"

  # A key and certificate AWS makes for this, which stop working by themselves.
  aws lightsail get-instance-access-details --instance-name "$NAME" --protocol ssh >"$tmp/access.json"
  python3 - "$tmp" "$ip" <<'PY'
import json, os, sys
tmp, ip = sys.argv[1:]
a = json.load(open(f"{tmp}/access.json"))["accessDetails"]
for name, text in (("key", a["privateKey"]), ("key-cert.pub", a["certKey"])):
    with open(os.open(f"{tmp}/{name}", os.O_WRONLY | os.O_CREAT, 0o600), "w") as f:
        f.write(text.rstrip() + "\n")
with open(f"{tmp}/hosts", "w") as f:
    for k in a.get("hostKeys") or []:
        f.write(f"{ip} {k['algorithm']} {k['publicKey']}\n")
PY
  local opts=(-i "$tmp/key" -o "CertificateFile=$tmp/key-cert.pub" -o "UserKnownHostsFile=$tmp/hosts" -o StrictHostKeyChecking=accept-new -o IdentitiesOnly=yes -o ConnectTimeout=8 -o LogLevel=ERROR)
  echo "Waiting for the server to let us in"
  for _ in $(seq 30); do ssh "${opts[@]}" "ec2-user@$ip" true 2>/dev/null && break; sleep 5; done

  # Its address spelled as a name (sslip.io answers with the address in it), because certificates need a name.
  host="${ip//./-}.sslip.io"
  printf 'SITE_URL=%s\nLISTEN=:80\nTLS_NAME=%s\n' "$site" "$host" >"$tmp/arthos-status.env"
  echo "Installing the page"
  scp -q "${opts[@]}" "$tmp/arthos-status" "$tmp/arthos-status.service" "$tmp/arthos-status.env" "ec2-user@$ip:/tmp/" || stop "Could not reach the server. Run this again."
  ssh "${opts[@]}" "ec2-user@$ip" 'sudo install -m 755 /tmp/arthos-status /usr/local/bin/arthos-status &&
    sudo install -m 644 /tmp/arthos-status.service /etc/systemd/system/ && sudo install -m 644 /tmp/arthos-status.env /etc/ &&
    rm -f /tmp/arthos-status* && sudo systemctl daemon-reload && sudo systemctl enable -q arthos-status && sudo systemctl restart arthos-status' || stop "Installing failed. Run this again."
  ports # close ssh again
  # shellcheck disable=SC2064
  trap "rm -rf '$tmp'" EXIT

  for _ in $(seq 20); do [ "$(curl -s -m 5 "http://$ip/healthz" || true)" = ok ] && break; sleep 3; done
  [ "$(curl -s -m 5 "http://$ip/healthz" || true)" = ok ] || stop "The page does not answer yet. Try: scripts/status-page.sh status"
  url="http://$ip"
  # The first https visit fetches the certificate, which takes a few seconds.
  for _ in 1 2 3 4; do [ "$(curl -s -m 40 "https://$host/healthz" || true)" = ok ] && { url="https://$host"; break; }; sleep 5; done
  link "$url"
  echo; echo "Online: $url"
  [ "${url%%:*}" = https ] || echo "(No certificate could be had right now, so it is http. Run this again later to try once more.)"
  echo "The website links to it after you commit $LINKS and run: make redeploy"
}

case "${1:-}" in
up) up ;;
status)
  [ -n "$(get name)" ] || { echo "There is no status page."; exit 0; }
  ip=$(get publicIpAddress)
  echo "Server: $(get state.name), $ip"
  for u in "https://${ip//./-}.sslip.io" "http://$ip"; do echo "  $u answers $(curl -s -m 15 -o /dev/null -w '%{http_code}' "$u/" || true)"; done
  ;;
down)
  [ -n "$(get name)" ] || { echo "There is no status page."; exit 0; }
  aws lightsail delete-instance --instance-name "$NAME" --force-delete-add-ons >/dev/null
  link ""
  echo "Deleted. Its link leaves the website after the next commit and: make redeploy"
  ;;
*) stop "Use: scripts/status-page.sh up | status | down" ;;
esac

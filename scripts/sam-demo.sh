#!/usr/bin/env bash
# Runs the sample shop apps as Lambda functions on this machine (AWS SAM CLI)
# and sends their AI calls through the local Arthos, so their cost shows up on
# the dashboard. Needs `make dev` in another terminal. One real AI call per app:
# well under a cent on your own provider key.
#   scripts/sam-demo.sh "What should I gift a runner?"
set -euo pipefail
cd "$(dirname "$0")/.."

stop() { echo "$*" >&2; exit 1; }
command -v sam >/dev/null || stop "AWS SAM CLI is needed: brew install aws-sam-cli"
docker info >/dev/null 2>&1 || stop "Docker is not running."
PROXY="${PROXY:-http://127.0.0.1:8080}" COST="${COST:-http://127.0.0.1:8082}"
curl -s -o /dev/null -m 3 "$PROXY/healthz" || stop "Arthos is not running here. Start it in another terminal: make dev"
HIVE_API_KEY="${HIVE_API_KEY:-$(grep -E '^HIVE_API_KEY=' .env 2>/dev/null | cut -d= -f2- | tr -d '"' || true)}"
[ -n "$HIVE_API_KEY" ] || stop "Put HIVE_API_KEY in .env first."
export HIVE_API_KEY SAM_CLI_TELEMETRY=0
EVENT="$(mktemp)"; OUT="$(mktemp)"
trap 'rm -f "$EVENT" "$OUT"' EXIT
python3 -c 'import json, sys; print(json.dumps({"question": sys.argv[1]} if sys.argv[1] else {}))' "${1:-}" >"$EVENT"

# A container reaches this machine under this name, not 127.0.0.1.
INSIDE="http://host.docker.internal:${PROXY##*:}"
run() { # function, name on the dashboard
  echo; echo "$2, on a local Lambda (the first run downloads its runtime):"
  # What the Connect page does for an app on AWS: one setting, no code change.
  OPENAI_BASE_URL="$INSIDE/s/local/a/$2/local/v1" sam local invoke "$1" --template samples/template.yaml --event "$EVENT" \
    --add-host host.docker.internal:host-gateway >"$OUT" 2>"$OUT.log" || { tail -5 "$OUT.log" >&2; rm -f "$OUT.log"; stop "$2 did not run."; }
  rm -f "$OUT.log"
  python3 - "$OUT" <<'PY'
import json, sys
a = json.loads(open(sys.argv[1]).read().strip().splitlines()[-1])
if isinstance(a, str):  # the Java app passes the provider's answer on as text
    a = json.loads(a)
if "errorMessage" in a:
    sys.exit("  It answered with an error: " + a["errorMessage"][:300])
print("  " + (a.get("answer") or a["choices"][0]["message"]["content"]).strip().replace("\n", "\n  "))
PY
}
run GiftShopPython gift-shop-python
if [ -f samples/lambda-java/build/gift-shop.jar ]; then
  run GiftShopJava gift-shop-java
else
  echo; echo "Skipped the Java app: scripts/build-lambdas.sh builds it first."
fi

sleep 3
echo; echo "What Arthos counted in the last hour:"
curl -s -H "x-api-key: ${AQ_API_KEY:-dev-key}" "$COST/v1/costs?tenant=dev" | python3 -c '
import json, sys
for r in json.load(sys.stdin)["recent"][:20]:
    if r["version"] == "local":
        print("  {:<18} {:>5} tokens in, {:>4} out   ${:.6f}".format(r["app"], r["input_tokens"], r["output_tokens"], r["cost_usd"]))'
echo; echo "See it on the dashboard: http://127.0.0.1:3000/overview"

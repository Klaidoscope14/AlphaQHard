#!/usr/bin/env bash
# Builds the Lambda packages the CDK stacks deploy:
#   target/lambda/proxy/bootstrap          Rust proxy, arm64 (needs cargo-lambda)
#   samples/lambda-java/build/gift-shop.jar Java sample app (needs Corretto 21)
set -euo pipefail
cd "$(dirname "$0")/.."

if ! command -v cargo-lambda >/dev/null; then
  echo "cargo-lambda is needed: brew install cargo-lambda/tap/cargo-lambda" >&2
  exit 1
fi
cargo lambda build --release --arm64 -p proxy
echo "built target/lambda/proxy/bootstrap"

JAVA_HOME="${JAVA_HOME:-$(/usr/libexec/java_home -v 21 2>/dev/null || true)}"
if [ -z "$JAVA_HOME" ]; then
  echo "Amazon Corretto 21 is needed: brew install --cask corretto@21" >&2
  exit 1
fi
rm -rf samples/lambda-java/build && mkdir -p samples/lambda-java/build/classes
"$JAVA_HOME/bin/javac" --release 21 -d samples/lambda-java/build/classes samples/lambda-java/src/GiftShop.java
"$JAVA_HOME/bin/jar" --create --file samples/lambda-java/build/gift-shop.jar -C samples/lambda-java/build/classes .
echo "built samples/lambda-java/build/gift-shop.jar ($("$JAVA_HOME/bin/java" -version 2>&1 | sed -n 2p))"

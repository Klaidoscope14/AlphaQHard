#!/usr/bin/env python3
"""The Connect flow from start to finish, on a pretend AWS (LocalStack).

Two AWS accounts that exist only on this machine: ours, and a customer's with
the sample shop app in it. The test does what a customer does:

  1. asks for the one-click link, and creates the stack it opens
  2. finds the AI app, and leaves the app without AI alone
  3. connects it, calls it, and sees the cost
  4. disconnects it, and its own AI address is back

The stack is the real customer template, the proxy is the real Lambda package,
and our services borrow the customer's role as they do on AWS. The AI provider
is a stand-in, so nothing is paid for.

Not covered: ECS and EKS (not in the free LocalStack), and whether the role's
permissions are enough, because LocalStack does not enforce them.

Needs Docker Desktop, cdk and the AWS CLI. `make localstack-test` builds first.
"""

import io
import json
import os
import pathlib
import subprocess
import sys
import time
import urllib.parse
import urllib.request
import zipfile

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "tests" / "e2e"))
import run as e2e  # noqa: E402  (the fake provider, and helpers to start and wait)
from run import KEY, call, check, free_port, serve, start, wait  # noqa: E402

# The last open-source release line that runs without an account. A newer one
# works too: LOCALSTACK_IMAGE=localstack/localstack:latest with LOCALSTACK_AUTH_TOKEN.
IMAGE = os.environ.get("LOCALSTACK_IMAGE", "localstack/localstack:4.14.0")
EDGE = 4566  # fixed: the proxy's address inside LocalStack contains it
OURS, THEIRS = "000000000000", "111111111111"
REGION, TENANT, BUCKET = "ap-south-1", "shop", "aq-downloads"
HOST = "host.docker.internal"  # this machine, seen from a container
NAMES = {"ddb": f"aq-ls-ddb-{os.getpid()}", "aws": f"aq-ls-aws-{os.getpid()}"}


def aws(account: str, *args: str, parse=True):
    """Runs the AWS CLI as one of the two pretend accounts."""
    env = {**os.environ, "AWS_ACCESS_KEY_ID": account, "AWS_SECRET_ACCESS_KEY": "test", "AWS_REGION": REGION, "AWS_PAGER": "",
           "AWS_ENDPOINT_URL": f"http://localhost:{EDGE}"}  # fmt: skip
    for k in ("AWS_PROFILE", "AWS_SESSION_TOKEN"):
        env.pop(k, None)
    done = subprocess.run(["aws", *args, "--output", "json"], env=env, capture_output=True, text=True)
    if done.returncode:
        raise AssertionError(f"aws {' '.join(args[:2])}: {done.stderr.strip()[-600:]}")
    return json.loads(done.stdout) if parse and done.stdout.strip() else None


class Platform(e2e.Balancer):
    """Our API's front door: what API Gateway does for proxies."""

    where: dict[str, int] = {}

    def relay(self):
        port = self.where["ingestion" if self.path.startswith("/v1/events") else "limit"]
        type(self).targets = [port]
        super().relay()

    do_GET = do_POST = relay


def zipped(**files: pathlib.Path) -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for name, path in files.items():
            info = zipfile.ZipInfo(name.replace("__", "."))
            info.external_attr = 0o755 << 16  # the proxy has to be runnable
            z.writestr(info, path.read_bytes(), zipfile.ZIP_DEFLATED)
    return out.getvalue()


def customer_app(tmp: pathlib.Path, name: str, runtime: str, handler: str, env: dict, **files: pathlib.Path) -> None:
    package = tmp / f"{name}.zip"
    package.write_bytes(zipped(**files))
    aws(THEIRS, "lambda", "create-function", "--function-name", name, "--runtime", runtime, "--handler", handler, "--zip-file", f"fileb://{package}",
        "--role", f"arn:aws:iam::{THEIRS}:role/shop", "--timeout", "60", "--architectures", "arm64", "--environment", json.dumps({"Variables": env}))  # fmt: skip
    aws(THEIRS, "lambda", "wait", "function-active-v2", "--function-name", name)


def settings(name: str) -> dict:
    return aws(THEIRS, "lambda", "get-function-configuration", "--function-name", name)["Environment"]["Variables"]


def use_app(tmp: pathlib.Path, name: str) -> dict:
    """Calls the shop app, as a customer's customer would."""
    out = tmp / "answer.json"
    r = aws(THEIRS, "lambda", "invoke", "--function-name", name, "--cli-binary-format", "raw-in-base64-out", "--payload", "{}", str(out))
    answer = json.loads(out.read_text())
    if r.get("FunctionError"):
        raise AssertionError(f"{name} failed: {answer}")
    return answer


def main() -> None:
    tmp = e2e.logs
    template, proxy = REPO / ".dev/cdk.out/CustomerStack.template.json", REPO / "target/lambda/proxy/bootstrap"
    for need in (template, proxy, REPO / ".dev/bin/account"):
        if not need.exists():
            sys.exit(f"{need.relative_to(REPO)} is missing: use `make localstack-test`")
    ddb_port = free_port()
    subprocess.run(["docker", "run", "-d", "--rm", "--name", NAMES["ddb"], "-p", f"127.0.0.1:{ddb_port}:8000", "amazon/dynamodb-local:3.3.2",
                    "-jar", "DynamoDBLocal.jar", "-sharedDb", "-inMemory"], check=True, stdout=subprocess.DEVNULL)  # fmt: skip
    token = ["-e", "LOCALSTACK_AUTH_TOKEN"] if os.environ.get("LOCALSTACK_AUTH_TOKEN") else []
    # It starts each Lambda function in a container of its own, so it needs Docker.
    subprocess.run(["docker", "run", "-d", "--rm", "--name", NAMES["aws"], "-p", f"127.0.0.1:{EDGE}:4566", "-v", "/var/run/docker.sock:/var/run/docker.sock",
                    "-e", "DISABLE_EVENTS=1", *token, IMAGE], check=True, stdout=subprocess.DEVNULL)  # fmt: skip
    try:
        run(tmp, template, proxy, f"http://127.0.0.1:{ddb_port}")
    except BaseException:
        print(f"\nlogs: {tmp}", file=sys.stderr)
        for f in sorted(tmp.glob("*.log")):
            print(f"--- {f.name}\n" + "\n".join(f.read_text().splitlines()[-8:]), file=sys.stderr)
        tail = subprocess.run(["docker", "logs", "--tail", "25", NAMES["aws"]], capture_output=True, text=True)
        print("--- LocalStack\n" + (tail.stdout + tail.stderr)[-4000:], file=sys.stderr)
        raise
    finally:
        for p in e2e.procs.values():
            p.kill()
        # Stopping LocalStack (not killing it) also removes its Lambda containers.
        subprocess.run(["docker", "stop", "-t", "20", NAMES["aws"]], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        subprocess.run(["docker", "kill", NAMES["ddb"]], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def run(tmp: pathlib.Path, template: pathlib.Path, proxy: pathlib.Path, ddb: str) -> None:
    local = {"DYNAMODB_ENDPOINT": ddb, "AWS_ACCESS_KEY_ID": OURS, "AWS_SECRET_ACCESS_KEY": "test", "AWS_REGION": REGION}
    subprocess.run(["scripts/create-tables.sh"], cwd=REPO, env={**os.environ, **local}, check=True, stdout=subprocess.DEVNULL)
    provider = f"http://{HOST}:{serve(e2e.Provider)}"
    front = serve(Platform)
    ports = {s: free_port() for s in ("ingestion", "cost", "limit", "account")}
    Platform.where = ports
    at = lambda s: f"127.0.0.1:{ports[s]}"  # noqa: E731
    base = {**local, "AQ_API_KEY": KEY, "TENANTS": TENANT}
    start("ingestion", ["target/debug/ingestion"], {**base, "INGEST_LISTEN": at("ingestion")})
    start("cost", ["target/debug/cost"], {**base, "COST_LISTEN": at("cost")})
    start("limit", ["target/debug/limit"], {**base, "LIMIT_LISTEN": at("limit"), "COST_URL": f"http://{at('cost')}"})

    wait("LocalStack to start", lambda: urllib.request.urlopen(f"http://localhost:{EDGE}/_localstack/health", timeout=3).status == 200, 90)
    print("0. two pretend AWS accounts")
    aws(OURS, "s3api", "create-bucket", "--bucket", BUCKET, "--create-bucket-configuration", f"LocationConstraint={REGION}")
    package = tmp / "bootstrap.zip"
    package.write_bytes(zipped(bootstrap=proxy))
    aws(OURS, "s3", "cp", str(package), f"s3://{BUCKET}/proxy/bootstrap.zip", parse=False)
    trust = {"Version": "2012-10-17", "Statement": [{"Effect": "Allow", "Principal": {"Service": "lambda.amazonaws.com"}, "Action": "sts:AssumeRole"}]}
    aws(THEIRS, "iam", "create-role", "--role-name", "shop", "--assume-role-policy-document", json.dumps(trust))
    own = {"HIVE_API_KEY": "the-customers-own-key", "OPENAI_BASE_URL": provider}
    customer_app(tmp, "gift-shop-python", "python3.13", "handler.handler", own, handler__py=REPO / "samples/lambda-python/handler.py")
    customer_app(tmp, "image-resizer", "nodejs22.x", "index.handler", {"SIZE": "200"}, index__mjs=REPO / "samples/lambda-node/index.mjs")
    use_app(tmp, "gift-shop-python")
    check(e2e.provider_calls == 1, "the customer's app calls its AI provider directly")

    start("account", [".dev/bin/account"], {**base, "ACCOUNT_LISTEN": at("account"), "AWS_ENDPOINT_URL": f"http://localhost:{EDGE}",
          "PLATFORM_ACCOUNT_ID": OURS, "PLATFORM_API_URL": f"http://{HOST}:{front}", "UPSTREAM_BASE_URL": provider,
          "CUSTOMER_TEMPLATE_URL": "https://example.invalid/customer-stack.json", "CUSTOMER_CODE_BUCKET": BUCKET,
          "LIMIT_URL": f"http://{at('limit')}"})  # fmt: skip
    for s, p in ports.items():
        wait(f"{s} to start", lambda p=p: urllib.request.urlopen(f"http://127.0.0.1:{p}/healthz", timeout=2).status == 200)
    account = f"http://{at('account')}"
    status = lambda: call("GET", f"{account}/v1/connect/status?tenant={TENANT}")[1]  # noqa: E731

    print("1. the one-click link")
    code, started = call("POST", account + "/v1/connect/start", {"tenant": TENANT, "account_id": THEIRS, "provider": "hive"})
    check(code == 200 and started["connection"]["status"] == "waiting", "we get a link, and wait for the stack")
    q = urllib.parse.parse_qs(urllib.parse.urlparse(started["connect_url"]).fragment.partition("?")[2])
    params = [{"ParameterKey": k.removeprefix("param_"), "ParameterValue": v[0]} for k, v in q.items() if k.startswith("param_")]
    (tmp / "params.json").write_text(json.dumps(params))
    stack = q["stackName"][0]
    aws(THEIRS, "cloudformation", "create-stack", "--stack-name", stack, "--template-body", f"file://{template}", "--parameters", f"file://{tmp}/params.json",
        "--capabilities", "CAPABILITY_NAMED_IAM")  # fmt: skip
    wait("the customer's stack", lambda: status()["connection"]["status"] == "connected", 120)
    check(True, "the customer creates the stack, and we notice by borrowing its role")

    print("2. finding apps")
    code, found = call("GET", f"{account}/v1/discover?tenant={TENANT}")
    if code != 200:
        raise AssertionError(found)
    ticked = {a["name"]: a["recommended"] for a in found["functions"]}
    check(ticked == {"gift-shop-python": True, "image-resizer": False}, "the AI app is ticked, the other one is not")

    print("3. connecting")
    code, r = call("POST", account + "/v1/connect/apps", {"tenant": TENANT, "functions": ["gift-shop-python"]})
    check(code == 200 and r["results"][0]["ok"], "the app is connected")
    now = settings("gift-shop-python")
    check("/a/gift-shop-python/" in now["OPENAI_BASE_URL"] and now["HIVE_API_KEY"] == own["HIVE_API_KEY"], "one setting changed, its key did not")
    aws(THEIRS, "lambda", "wait", "function-updated-v2", "--function-name", "gift-shop-python")
    answer = use_app(tmp, "gift-shop-python")
    check(answer["answer"] == "hi" and e2e.provider_calls == 2, "its next AI call goes through the proxy and is answered")
    calls = lambda: call("GET", f"http://{at('cost')}/v1/costs?tenant={TENANT}")[1]["recent"]  # noqa: E731
    seen = wait("the cost to arrive", lambda: [c for c in calls() if c["costed"]], 30)[0]
    check(seen["app"] == "gift-shop-python" and abs(seen["cost_usd"] - e2e.COST) < 1e-9, f"its cost is on the dashboard: ${e2e.COST}")
    apps = call("GET", f"{account}/v1/connect/apps?tenant={TENANT}&check=1")[1]["apps"]
    check([a["status"] for a in apps] == ["ok"], "it is watched, in case a deploy disconnects it")

    print("4. disconnecting")
    code, r = call("POST", account + "/v1/disconnect/apps", {"tenant": TENANT, "functions": ["gift-shop-python"]})
    check(code == 200 and r["results"][0]["ok"] and settings("gift-shop-python") == own, "its settings are exactly as before")
    aws(THEIRS, "lambda", "wait", "function-updated-v2", "--function-name", "gift-shop-python")
    use_app(tmp, "gift-shop-python")
    time.sleep(3)
    check(e2e.provider_calls == 3 and len(calls()) == 1, "it calls its provider directly again, and we no longer see it")
    print("\nConnect works from start to finish.")


if __name__ == "__main__":
    main()

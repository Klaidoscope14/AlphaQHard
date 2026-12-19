"""Settings, from environment variables (defaults suit `make dev`)."""

import os
import pathlib
from functools import cache

REPO = pathlib.Path(__file__).resolve().parents[3]


def env(key: str, default: str) -> str:
    return os.environ.get(key, default)


@cache
def _secret(arn: str) -> str:
    import boto3

    return boto3.client("secretsmanager").get_secret_value(SecretId=arn)["SecretString"]


def secret(name: str, default: str = "") -> str:
    """A key, read from Secrets Manager if `<name>_SECRET_ARN` is set (on
    AgentCore, so the key itself is never in the runtime's settings), else
    from the environment."""
    arn = os.environ.get(f"{name}_SECRET_ARN")
    return _secret(arn) if arn else os.environ.get(name, default)


COST_URL = env("COST_URL", "http://127.0.0.1:8082")
LIMIT_URL = env("LIMIT_URL", "http://127.0.0.1:8083")
CONTROL_URL = env("CONTROL_URL", "http://127.0.0.1:8084")
NOTIFY_URL = env("NOTIFY_URL", "http://127.0.0.1:8085")
INGEST_URL = env("INGEST_URL", "http://127.0.0.1:8081")
API_KEY = secret("AQ_API_KEY", "dev-key")
TENANTS = [t.strip() for t in env("TENANTS", "dev").split(",") if t.strip()]

# Customer whose data is made up, for the public demo ("" = no demo).
DEMO_TENANT = env("DEMO_TENANT", "")

# On your own machine the agent calls its AI model through our proxy, so its cost
# shows up on the dashboard like any app's. On AWS there is no proxy next to the
# platform, so PROXY_URL is the provider itself and these calls are not counted.
PROXY_URL = env("PROXY_URL", "http://127.0.0.1:8080/v1")
AGENT_APP = env("AGENT_APP", "aq-rca-agent")
AGENT_MODEL = env("AGENT_MODEL", "deepseek-ai/deepseek-v4.1-flash-1017")
PRICES_FILE = pathlib.Path(env("PRICES_FILE", str(REPO / "config" / "prices.json")))

AI_HOST = env("AI_HOST", "127.0.0.1")
AI_PORT = int(env("AI_PORT", "8086"))
DETECT_EVERY_S = float(env("DETECT_EVERY_S", "30"))
DEFAULT_WAIT_MINUTES = int(env("SPIKE_WAIT_MINUTES", "5"))
DEFAULT_MIN_USD_PER_MIN = float(env("SPIKE_MIN_USD_PER_MIN", "0.00005"))


def hive_key() -> str:
    key = secret("HIVE_API_KEY")
    env_file = REPO / ".env"
    if not key and env_file.exists():
        for line in env_file.read_text().splitlines():
            if line.startswith("HIVE_API_KEY="):
                key = line.split("=", 1)[1].strip().strip('"')
    return key

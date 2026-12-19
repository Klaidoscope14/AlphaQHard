"""Sample customer app (Python, AWS Lambda): a festive gift helper.

It calls an OpenAI-compatible AI provider (Hive) with plain HTTP. It reads its
address from OPENAI_BASE_URL, like the official OpenAI SDKs do, so the Connect
wizard can point it at our proxy without any code change.
"""

import json
import os
import urllib.request

DEFAULT_BASE = "https://api-cdn.thehive.ai/api/v3"
MODEL = os.environ.get("MODEL", "deepseek-ai/deepseek-v4.1-flash-1017")


def handler(event, context):
    base = os.environ.get("OPENAI_BASE_URL", DEFAULT_BASE).rstrip("/")
    question = (event or {}).get("question") or "Suggest one winter gift under 1000 rupees, in 30 words."
    body = {"model": MODEL, "messages": [{"role": "user", "content": question}], "max_tokens": 200}
    req = urllib.request.Request(
        f"{base}/chat/completions",
        data=json.dumps(body).encode(),
        headers={"Authorization": f"Bearer {os.environ['HIVE_API_KEY']}", "Content-Type": "application/json"},
        method="POST",
    )
    # At a budget limit the proxy holds a call for up to 5 minutes; wait longer than that.
    with urllib.request.urlopen(req, timeout=330) as resp:
        answer = json.load(resp)
    return {"answer": answer["choices"][0]["message"]["content"], "usage": answer.get("usage")}

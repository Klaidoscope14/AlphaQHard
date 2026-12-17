"""The smallest possible app using our proxy.

The only difference from calling Hive directly is `base_url`: it points at
our proxy instead of Hive. The app keeps using its own Hive key.
"""

from openai import OpenAI

from common import MODEL, PROXY_URL, hive_key

client = OpenAI(
    base_url=PROXY_URL,  # was: https://api-cdn.thehive.ai/api/v3
    api_key=hive_key(),
    # Optional labels for the dashboard. Without them the proxy uses defaults.
    default_headers={"x-aq-app": "support-bot", "x-aq-version": "v2.3"},
)

stream = client.chat.completions.create(
    model=MODEL,
    messages=[{"role": "user", "content": "In one sentence, why do AI agent bills vary so much?"}],
    max_tokens=120,
    stream=True,
)
for chunk in stream:
    if chunk.choices and chunk.choices[0].delta.content:
        print(chunk.choices[0].delta.content, end="", flush=True)
print()

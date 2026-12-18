"""An agent with a bug: it looks up an order, gets "not found", and tries the
very same thing again, for ever. Shows the loop guard.

    uv run stuck_agent.py [--steps 12]

Each step is a real, small AI call through our proxy. With the default setting
the dashboard asks you whether to stop it; press "Stop this loop" and the next
call is refused.
"""

import argparse
import time

from openai import BadRequestError, OpenAI

from common import MODEL, PROXY_URL, hive_key

args = argparse.ArgumentParser()
args.add_argument("--steps", type=int, default=12)
args.add_argument("--wait", type=float, default=3, help="seconds between steps")
opts = args.parse_args()

client = OpenAI(
    base_url=PROXY_URL,
    api_key=hive_key(),
    default_headers={"x-aq-app": "order-agent", "x-aq-version": "v1.4"},
)
TOOLS = [{
    "type": "function",
    "function": {
        "name": "find_order",
        "description": "Look up an order by its number",
        "parameters": {"type": "object", "properties": {"order": {"type": "string"}}, "required": ["order"]},
    },
}]  # fmt: skip

messages = [{"role": "user", "content": "Where is my order 1042? It was a Christmas present."}]
for step in range(1, opts.steps + 1):
    try:
        client.chat.completions.create(model=MODEL, messages=messages, tools=TOOLS, max_tokens=40)
    except BadRequestError as e:
        print(f"step {step}: {e.body['message'] if isinstance(e.body, dict) else e}")
        break
    # The bug: whatever the model says, look up the same order again.
    call = {"id": f"call_{step}", "type": "function", "function": {"name": "find_order", "arguments": '{"order": "1042"}'}}
    messages += [
        {"role": "assistant", "content": None, "tool_calls": [call]},
        {"role": "tool", "tool_call_id": call["id"], "content": "order not found"},
    ]
    print(f"step {step}: looked up order 1042, not found, trying again")
    time.sleep(opts.wait)

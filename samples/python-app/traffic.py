"""Sends realistic agent-like traffic through the proxy, for testing and demos.

Mixes short questions with multi-step "agent" conversations, from several
pretend end users. Stops at a spending cap so it can never run up a bill.

    uv run traffic.py --minutes 2 --max-usd 0.02
"""

import argparse
import random
import threading
import time

from openai import OpenAI

from common import MODEL, PROXY_URL, hive_key, price_per_token

QUESTIONS = [
    "Suggest a winter gift under 1000 rupees for a 10 year old.",
    "Is my order 4521 shipped? Reply as a support agent, briefly.",
    "Write a two-line festive greeting for a customer.",
    "Compare two warm jackets in three bullet points.",
    "Give one tip to keep a phone battery healthy in the cold.",
]
FOLLOW_UPS = [
    "Make it shorter.",
    "Now add a price range.",
    "Check stock and confirm, in one line.",
]


class Budget:
    def __init__(self, cap_usd: float):
        self.cap, self.spent, self.lock = cap_usd, 0.0, threading.Lock()
        self.prices = price_per_token("hive", MODEL)

    def add(self, usage) -> None:
        if usage and self.prices:
            with self.lock:
                self.spent += usage.prompt_tokens * self.prices[0] + usage.completion_tokens * self.prices[1]

    def left(self) -> bool:
        return self.spent < self.cap


def call(client: OpenAI, messages, user: str, stream: bool, budget: Budget) -> str:
    extra = {"x-aq-user": user}
    if stream:
        text, usage = [], None
        for chunk in client.chat.completions.create(
            model=MODEL, messages=messages, max_tokens=150, stream=True, extra_headers=extra
        ):
            if chunk.choices and chunk.choices[0].delta.content:
                text.append(chunk.choices[0].delta.content)
            usage = chunk.usage or usage
        budget.add(usage)
        return "".join(text)
    resp = client.chat.completions.create(model=MODEL, messages=messages, max_tokens=150, extra_headers=extra)
    budget.add(resp.usage)
    return resp.choices[0].message.content or ""


def conversation(client: OpenAI, budget: Budget, rng: random.Random, users: int) -> int:
    """One short question, or a 2-4 step agent conversation. Returns calls made."""
    user = f"user-{rng.randint(1, users)}"
    messages = [{"role": "user", "content": rng.choice(QUESTIONS)}]
    steps = 1 if rng.random() < 0.6 else rng.randint(2, 4)
    for i in range(steps):
        if not budget.left():
            return i
        answer = call(client, messages, user, stream=rng.random() < 0.5, budget=budget)
        messages += [{"role": "assistant", "content": answer}, {"role": "user", "content": rng.choice(FOLLOW_UPS)}]
    return steps


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--minutes", type=float, default=2.0)
    ap.add_argument("--per-minute", type=int, default=12, help="conversations started per minute")
    ap.add_argument("--max-usd", type=float, default=0.02, help="stop once this much is spent (estimate)")
    ap.add_argument("--app", default="support-bot")
    ap.add_argument("--version", default="v2.3")
    ap.add_argument("--users", type=int, default=5)
    ap.add_argument("--seed", type=int, default=7)
    args = ap.parse_args()

    client = OpenAI(
        base_url=PROXY_URL,
        api_key=hive_key(),
        default_headers={"x-aq-app": args.app, "x-aq-version": args.version},
        max_retries=1,
    )
    budget, rng = Budget(args.max_usd), random.Random(args.seed)
    if budget.prices is None:
        print(f"warning: no price for {MODEL}; the spending cap cannot be enforced")

    end, gap, calls, threads = time.time() + args.minutes * 60, 60 / args.per_minute, [0], []
    count_lock = threading.Lock()

    def worker() -> None:
        try:
            made = conversation(client, budget, rng, args.users)
            with count_lock:
                calls[0] += made
        except Exception as e:  # keep going; one failed request is fine in a demo
            print(f"request failed: {e}")

    while time.time() < end and budget.left():
        t = threading.Thread(target=worker, daemon=True)
        t.start()
        threads.append(t)
        print(f"\rcalls {calls[0]:4d}   estimated spend ${budget.spent:.6f} / ${budget.cap}", end="", flush=True)
        time.sleep(gap)
    for t in threads:
        t.join(timeout=60)
    print(f"\ndone: {calls[0]} calls, estimated spend ${budget.spent:.6f}")


if __name__ == "__main__":
    main()

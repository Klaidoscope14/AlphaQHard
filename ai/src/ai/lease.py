"""A small lease in DynamoDB, so only one copy of the detector works at a time.

Same table and rules as crates/aq-store/src/lease.rs: the holder renews every
5 s; if it dies, another copy takes over within about 15 s.
"""

from __future__ import annotations

import threading
import time
import uuid

from botocore.exceptions import BotoCoreError, ClientError

from . import store

TABLE = "leases"
LASTS_S = 15.0
RENEW_EVERY_S = 5.0


class Lease:
    def __init__(self, job: str, db=None, clock=time.monotonic):
        self.job = job
        self.holder = str(uuid.uuid4())
        self._db = db
        self._clock = clock
        self._until = 0.0

    @property
    def held(self) -> bool:
        return self._clock() < self._until

    def keep(self) -> None:
        """Tries for the lease in the background, and keeps renewing it."""

        def loop() -> None:
            while True:
                self.try_once()
                time.sleep(RENEW_EVERY_S)

        threading.Thread(target=loop, name=f"lease-{self.job}", daemon=True).start()

    def try_once(self) -> bool:
        was = self.held
        # Counted from before the call, so a slow reply never stretches the lease.
        until = self._clock() + LASTS_S
        now_ms = int(time.time() * 1000)
        try:
            (self._db or store.db()).put_item(
                TableName=TABLE,
                Item={
                    "pk": {"S": "LEASE"},
                    "sk": {"S": self.job},
                    "holder": {"S": self.holder},
                    "expires_ms": {"N": str(now_ms + int(LASTS_S * 1000))},
                },
                ConditionExpression="attribute_not_exists(pk) OR holder = :me OR expires_ms < :now",
                ExpressionAttributeValues={":me": {"S": self.holder}, ":now": {"N": str(now_ms)}},
            )
        except ClientError as e:
            if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
                self._until = 0.0
                if was:
                    print(f"lease {self.job}: another copy took over", flush=True)
                return False
            print(f"lease {self.job}: could not renew: {e}", flush=True)
            return self.held
        except BotoCoreError as e:
            # Could not ask: keep what we have until it runs out by itself.
            print(f"lease {self.job}: could not renew: {e}", flush=True)
            return self.held
        self._until = until
        if not was:
            print(f"lease {self.job}: this copy is now active", flush=True)
        return True

    def release(self) -> None:
        """Gives the lease up on shutdown, so the other copy starts at once."""
        self._until = 0.0
        try:
            (self._db or store.db()).delete_item(
                TableName=TABLE,
                Key={"pk": {"S": "LEASE"}, "sk": {"S": self.job}},
                ConditionExpression="holder = :me",
                ExpressionAttributeValues={":me": {"S": self.holder}},
            )
        except (ClientError, BotoCoreError):
            pass

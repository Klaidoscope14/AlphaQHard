"""The detector's lease, and reading keys from Secrets Manager."""

import pytest
from botocore.exceptions import ClientError

from ai import config
from ai.lease import LASTS_S, Lease


class FakeTable:
    """Just enough DynamoDB for the lease's conditions."""

    def __init__(self):
        self.item = None
        self.down = False

    def put_item(self, *, Item, ExpressionAttributeValues, **_):
        if self.down:
            raise ClientError({"Error": {"Code": "InternalServerError"}}, "PutItem")
        cur, v = self.item, ExpressionAttributeValues
        if cur and cur["holder"] != v[":me"] and int(cur["expires_ms"]["N"]) >= int(v[":now"]["N"]):
            raise ClientError({"Error": {"Code": "ConditionalCheckFailedException"}}, "PutItem")
        self.item = Item

    def delete_item(self, *, ExpressionAttributeValues, **_):
        if self.item and self.item["holder"] == ExpressionAttributeValues[":me"]:
            self.item = None


def test_one_holder_at_a_time_and_handover_on_release():
    t = FakeTable()
    a, b = Lease("job", t), Lease("job", t)
    assert a.try_once() and not b.try_once()
    assert a.try_once(), "the holder can renew"
    a.release()
    assert not a.held
    assert b.try_once() and b.held


def test_takeover_after_the_holder_dies():
    t = FakeTable()
    a, b = Lease("job", t), Lease("job", t)
    a.try_once()
    t.item["expires_ms"] = {"N": "1"}
    assert b.try_once()
    assert not a.try_once(), "the old holder learns it lost"
    assert not a.held


def test_database_trouble_does_not_stretch_the_lease():
    now = [0.0]
    t = FakeTable()
    a = Lease("job", t, clock=lambda: now[0])
    a.try_once()
    t.down = True
    now[0] = LASTS_S - 1
    assert a.try_once()
    now[0] = LASTS_S + 1
    assert not a.try_once()


def test_secret_prefers_secrets_manager(monkeypatch):
    monkeypatch.setattr(config, "_secret", lambda arn: f"from {arn}")
    monkeypatch.setenv("X_KEY", "plain")
    assert config.secret("X_KEY") == "plain"
    monkeypatch.setenv("X_KEY_SECRET_ARN", "arn:1")
    assert config.secret("X_KEY") == "from arn:1"
    assert config.secret("NOT_SET", "d") == "d"


@pytest.mark.parametrize("age,ok", [(5, True), (3600, False), (None, False)])
def test_heartbeat(tmp_path, monkeypatch, age, ok):
    import os
    import time

    from ai import detector

    f = tmp_path / "beat"
    if age is not None:
        f.touch()
        os.utime(f, (time.time() - age, time.time() - age))
    monkeypatch.setattr(detector, "HEARTBEAT", f)
    assert detector.alive() is ok

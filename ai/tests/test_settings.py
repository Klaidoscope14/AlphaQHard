"""PUT /v1/detection/settings: what an owner may set."""

import pytest
from starlette.testclient import TestClient

from ai import config, server, store


@pytest.fixture
def put(monkeypatch):
    saved = {}
    monkeypatch.setattr(store, "put", lambda table, tenant, key, data: saved.update({(tenant, key): data}))
    client = TestClient(server.app)

    def go(body: str):
        r = client.put("/v1/detection/settings", content=body, headers={"x-api-key": config.API_KEY, "content-type": "application/json"})
        return r.status_code, saved

    return go


def test_sensible_settings_are_saved(put):
    assert put('{"tenant": "t", "app": "*", "wait_minutes": 5, "min_usd_per_min": 0}') == (200, {("t", "APP#*"): {"wait_minutes": 5, "min_usd_per_min": 0.0}})


@pytest.mark.parametrize("field", ['"min_usd_per_min": NaN', '"min_usd_per_min": Infinity', '"min_usd_per_min": -1', '"min_usd_per_min": "x"', '"wait_minutes": Infinity', '"wait_minutes": 0'])
def test_values_that_switch_alerts_off_are_refused(put, field):
    status, saved = put('{"app": "*", "wait_minutes": 5, ' + field + "}")
    assert (status, saved) == (400, {})

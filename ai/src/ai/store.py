"""DynamoDB tables owned by the AI layer: detector state and settings.
Uses DynamoDB Local when DYNAMODB_ENDPOINT is set."""

from __future__ import annotations

import json
import os

import boto3

STATE = "detection_state"
SETTINGS = "detection_settings"

_client = None


def _db():
    """Created on first use, so importing this module needs no AWS credentials."""
    global _client
    if _client is None:
        _client = boto3.client(
            "dynamodb",
            region_name=os.environ.get("AWS_REGION", "ap-south-1"),
            endpoint_url=os.environ.get("DYNAMODB_ENDPOINT") or None,
        )
    return _client


def put(table: str, tenant: str, key: str, data: dict) -> None:
    _db().put_item(TableName=table, Item={"pk": {"S": tenant}, "sk": {"S": key}, "data": {"S": json.dumps(data)}})


def all_items(table: str, tenant: str) -> dict[str, dict]:
    out, start = {}, None
    while True:
        kw = {"ExclusiveStartKey": start} if start else {}
        page = _db().query(
            TableName=table,
            KeyConditionExpression="pk = :pk",
            ExpressionAttributeValues={":pk": {"S": tenant}},
            **kw,
        )
        for it in page.get("Items", []):
            out[it["sk"]["S"]] = json.loads(it["data"]["S"])
        start = page.get("LastEvaluatedKey")
        if not start:
            return out

"""DynamoDB tables owned by the AI layer: detector state and settings.
Uses DynamoDB Local when DYNAMODB_ENDPOINT is set."""

from __future__ import annotations

import json
import os

import boto3
from botocore.exceptions import BotoCoreError, ClientError

from . import config

STATE = "detection_state"
SETTINGS = "detection_settings"
TENANTS = "tenants"

_client = None


def db():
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
    db().put_item(TableName=table, Item={"pk": {"S": tenant}, "sk": {"S": key}, "data": {"S": json.dumps(data)}})


def delete(table: str, tenant: str, key: str) -> None:
    db().delete_item(TableName=table, Key={"pk": {"S": tenant}, "sk": {"S": key}})


_known: list[str] = []


def tenants() -> list[str]:
    """Every customer: the TENANTS setting plus the `tenants` table. If the
    table cannot be read, the last known list."""
    global _known
    try:
        listed = [k["sk"]["S"] for page in db().get_paginator("query").paginate(
            TableName=TENANTS, KeyConditionExpression="pk = :pk", ExpressionAttributeValues={":pk": {"S": "TENANT"}},
        ) for k in page.get("Items", [])]  # fmt: skip
        _known = list(dict.fromkeys([*config.TENANTS, *listed]))
    except (BotoCoreError, ClientError) as e:
        print(f"could not read the customer list; using the last one: {type(e).__name__}")
    return _known or list(config.TENANTS)


def all_items(table: str, tenant: str) -> dict[str, dict]:
    out, start = {}, None
    while True:
        kw = {"ExclusiveStartKey": start} if start else {}
        page = db().query(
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

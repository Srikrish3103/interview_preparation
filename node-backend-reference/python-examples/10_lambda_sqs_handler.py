"""
TOPIC: AWS Lambda consumer for SQS (serverless worker).
Mirrors: apps/backend/src/lambda/sqs-handler.ts

- Lambda gets a batch of up to 10 SQS messages per call.
- Return batchItemFailures with only the failed message ids. SQS then retries just those,
  not the whole batch. This is the "ReportBatchItemFailures" setting in the CDK stack.
- Create expensive clients OUTSIDE the handler: warm invocations reuse them.
"""

import json

_client_cache = None


def _get_client():
    """Created once per container (cold start), reused by warm invocations."""
    global _client_cache
    if _client_cache is None:
        _client_cache = {"ready": True}  # e.g. a DB connection pool would go here
    return _client_cache


def process(event: dict) -> None:
    """Your business logic. Raise an exception to mark a message as failed."""
    if "tenantId" not in event:
        raise ValueError("missing tenantId")


def handler(event: dict, context=None) -> dict:
    _get_client()
    failures = []
    for record in event.get("Records", []):
        try:
            process(json.loads(record["body"]))
        except Exception:
            failures.append({"itemIdentifier": record["messageId"]})
    return {"batchItemFailures": failures}


if __name__ == "__main__":
    sample = {"Records": [
        {"messageId": "m1", "body": json.dumps({"tenantId": "t1"})},
        {"messageId": "m2", "body": "{not json"},
    ]}
    print(handler(sample))  # {'batchItemFailures': [{'itemIdentifier': 'm2'}]}

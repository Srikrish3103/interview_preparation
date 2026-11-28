# TOPIC: Serverless functions — an AWS Lambda that runs when messages arrive in SQS.
# AWS calls handler(event, context) with a batch of messages. Return the IDs of the
# messages that FAILED ("batchItemFailures") so only those are retried, not the whole batch.
import json


def process(body: dict) -> None:
    print("processing", body.get("id"))  # the real work would go here


def handler(event, context):
    failures = []
    for record in event.get("Records", []):
        try:
            process(json.loads(record["body"]))
        except Exception:
            failures.append({"itemIdentifier": record["messageId"]})
    return {"batchItemFailures": failures}

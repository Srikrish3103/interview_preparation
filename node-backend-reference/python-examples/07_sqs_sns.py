"""
TOPIC: AWS SQS (work queue) and SNS (broadcast) with boto3.
Mirrors: apps/backend/src/messaging/sqs-bus.ts

- SQS: one consumer gets each message. Delete it only after success. If you don't delete,
  it reappears after the visibility timeout, and after 5 tries it moves to the dead-letter queue.
- SNS: publish once, every subscriber gets a copy (here: an SQS queue for notifications).
- LocalStack stands in for AWS locally: set AWS_ENDPOINT_URL=http://localhost:4566

NOT run in the sandbox used to build this repo (needs AWS or LocalStack).
"""

import json
import os

import boto3

REGION = os.environ.get("AWS_REGION", "ap-south-1")
ENDPOINT = os.environ.get("AWS_ENDPOINT_URL") or None  # None = real AWS
QUEUE_URL = os.environ.get("SQS_QUEUE_URL", "")
TOPIC_ARN = os.environ.get("SNS_TOPIC_ARN", "")

sqs = boto3.client("sqs", region_name=REGION, endpoint_url=ENDPOINT)
sns = boto3.client("sns", region_name=REGION, endpoint_url=ENDPOINT)


def send_work(event: dict) -> None:
    sqs.send_message(QueueUrl=QUEUE_URL, MessageBody=json.dumps(event))


def publish_notification(event: dict) -> None:
    sns.publish(TopicArn=TOPIC_ARN, Message=json.dumps(event))


def poll_forever(handle) -> None:
    """Long polling: wait up to 20 s for messages instead of asking in a tight loop."""
    while True:
        resp = sqs.receive_message(QueueUrl=QUEUE_URL, MaxNumberOfMessages=10, WaitTimeSeconds=20)
        for msg in resp.get("Messages", []):
            try:
                handle(json.loads(msg["Body"]))
            except Exception:
                continue  # do NOT delete: SQS retries, then moves it to the DLQ
            sqs.delete_message(QueueUrl=QUEUE_URL, ReceiptHandle=msg["ReceiptHandle"])


if __name__ == "__main__":
    print(__doc__)

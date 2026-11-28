"""
TOPIC: Kafka producer and consumer (kafka-python).
Mirrors: apps/backend/src/messaging/kafka-bus.ts

- Key = tenantId, so one tenant's events land in the same partition and stay in order.
- Consumers in one group share the partitions (scale out by adding consumers).
- Commit the offset only AFTER processing: a crash means the message is seen again
  (at-least-once), which is why the handler must be idempotent (see 04_idempotent_consumer.py).

Needs Kafka (docker compose up kafka). NOT run in the sandbox used to build this repo.
Usage:
  python 06_kafka_producer_consumer.py produce
  python 06_kafka_producer_consumer.py consume
"""

import json
import os
import sys

from kafka import KafkaConsumer, KafkaProducer

BROKERS = os.environ.get("KAFKA_BROKERS", "localhost:9092").split(",")
TOPIC = "metrics.ingested"
GROUP = "cost-tracker-worker"


def produce(event: dict) -> None:
    producer = KafkaProducer(
        bootstrap_servers=BROKERS,
        key_serializer=lambda k: k.encode(),
        value_serializer=lambda v: json.dumps(v).encode(),
        acks="all",  # wait until all in-sync replicas have the message
    )
    producer.send(TOPIC, key=event["tenantId"], value=event).get(timeout=10)  # .get() = wait for the broker's confirmation
    producer.flush()


def consume(handle) -> None:
    consumer = KafkaConsumer(
        TOPIC,
        bootstrap_servers=BROKERS,
        group_id=GROUP,
        enable_auto_commit=False,  # we commit ourselves, after handling
        auto_offset_reset="earliest",
        value_deserializer=lambda b: json.loads(b.decode()),
    )
    for message in consumer:
        handle(message.value)
        consumer.commit()  # only now is this message considered done


if __name__ == "__main__":
    if sys.argv[1:] == ["produce"]:
        produce({"eventId": "demo-1", "type": TOPIC, "tenantId": "t-1", "payload": {"namespace": "web"}})
        print("sent")
    elif sys.argv[1:] == ["consume"]:
        consume(lambda e: print("got", e))
    else:
        print(__doc__)

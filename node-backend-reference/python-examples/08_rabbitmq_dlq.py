"""
TOPIC: RabbitMQ with a dead-letter exchange (pika).
Mirrors: apps/backend/src/messaging/rabbitmq-bus.ts

- A durable topic exchange "events" routes each message to its queue by routing key.
- The queue has a dead-letter exchange: a rejected message (nack, requeue=False) is moved
  to "<topic>.dlq" instead of being lost.
- basic_qos(prefetch_count=10): at most 10 unacknowledged messages per consumer (back-pressure).

Needs RabbitMQ (docker compose up rabbitmq). NOT run in the sandbox used to build this repo.
"""

import json
import os

import pika

URL = os.environ.get("RABBITMQ_URL", "amqp://guest:guest@localhost:5672")
EXCHANGE, DLX = "events", "events.dlx"


def setup(channel, topic: str) -> None:
    channel.exchange_declare(exchange=EXCHANGE, exchange_type="topic", durable=True)
    channel.exchange_declare(exchange=DLX, exchange_type="topic", durable=True)
    channel.queue_declare(queue=f"{topic}.dlq", durable=True)
    channel.queue_bind(queue=f"{topic}.dlq", exchange=DLX, routing_key=topic)
    channel.queue_declare(
        queue=topic,
        durable=True,
        arguments={"x-dead-letter-exchange": DLX, "x-dead-letter-routing-key": topic},
    )
    channel.queue_bind(queue=topic, exchange=EXCHANGE, routing_key=topic)


def publish(channel, topic: str, event: dict) -> None:
    channel.basic_publish(
        exchange=EXCHANGE,
        routing_key=topic,
        body=json.dumps(event),
        properties=pika.BasicProperties(delivery_mode=2, message_id=event["eventId"], content_type="application/json"),
    )


def consume(channel, topic: str, handle) -> None:
    channel.basic_qos(prefetch_count=10)

    def on_message(ch, method, _props, body):
        try:
            handle(json.loads(body))
            ch.basic_ack(delivery_tag=method.delivery_tag)
        except Exception:
            ch.basic_nack(delivery_tag=method.delivery_tag, requeue=False)  # -> DLX -> .dlq

    channel.basic_consume(queue=topic, on_message_callback=on_message, auto_ack=False)
    channel.start_consuming()


if __name__ == "__main__":
    connection = pika.BlockingConnection(pika.URLParameters(URL))
    ch = connection.channel()
    setup(ch, "metrics.ingested")
    publish(ch, "metrics.ingested", {"eventId": "demo-1", "payload": {"namespace": "web"}})
    print("published one demo message")
    connection.close()

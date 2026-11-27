/**
 * TOPIC: Kafka producer and consumer (kafkajs).
 * Mirrors: apps/backend/src/messaging/kafka-bus.ts
 *
 * Key = tenantId, so one tenant's events stay in order within one partition.
 * Commit the offset only AFTER processing: a crash means the message is seen again,
 * which is why the handler must be idempotent (see 04-idempotent-consumer.ts).
 * NOT run in the sandbox used to build this repo (needs Kafka: docker compose up kafka).
 */

import { Kafka } from 'kafkajs';

const kafka = new Kafka({ clientId: 'cost-tracker', brokers: (process.env.KAFKA_BROKERS ?? 'localhost:9092').split(',') });
const TOPIC = 'metrics.ingested';

export async function produce(event: { eventId: string; tenantId: string; payload: unknown }): Promise<void> {
  const producer = kafka.producer({ idempotent: true });
  await producer.connect();
  await producer.send({ topic: TOPIC, messages: [{ key: event.tenantId, value: JSON.stringify(event) }], acks: -1 });
  await producer.disconnect();
}

export async function consume(handle: (event: unknown) => Promise<void>): Promise<void> {
  const consumer = kafka.consumer({ groupId: 'cost-tracker-worker' });
  await consumer.connect();
  await consumer.subscribe({ topic: TOPIC, fromBeginning: true });
  await consumer.run({
    autoCommit: false,
    eachMessage: async ({ message, heartbeat }) => {
      await handle(JSON.parse(message.value!.toString()));
      await heartbeat();
    },
  });
}

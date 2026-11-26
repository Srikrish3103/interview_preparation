/**
 * TOPIC: Kafka (kafkajs).
 * - Messages are keyed by tenantId -> same partition -> per-tenant ordering is preserved.
 * - Consumers in the same groupId split partitions between them (horizontal scaling).
 * - Offsets are committed after eachMessage resolves -> at-least-once delivery,
 *   which is why the handler must be idempotent.
 */
import { Kafka, logLevel, type Consumer, type Producer } from 'kafkajs';
import type { EventEnvelope, EventHandler, MessageBus } from './types.js';

export class KafkaBus implements MessageBus {
  readonly name = 'kafka';
  private producer: Producer;
  private consumers: Consumer[] = [];
  private connected = false;

  constructor(
    private readonly kafka: Kafka,
    private readonly groupId: string,
  ) {
    this.producer = kafka.producer({ idempotent: true, maxInFlightRequests: 1 });
  }

  static fromBrokers(brokers: string, clientId: string, groupId: string): KafkaBus {
    return new KafkaBus(new Kafka({ clientId, brokers: brokers.split(','), logLevel: logLevel.WARN }), groupId);
  }

  private async ensureProducer() {
    if (!this.connected) {
      await this.producer.connect();
      this.connected = true;
    }
  }

  async publish<T>(topic: string, event: EventEnvelope<T>): Promise<void> {
    await this.ensureProducer();
    await this.producer.send({
      topic,
      messages: [{ key: event.tenantId, value: JSON.stringify(event), headers: { type: event.type } }],
    });
  }

  async subscribe<T>(topic: string, handler: EventHandler<T>): Promise<void> {
    const consumer = this.kafka.consumer({ groupId: `${this.groupId}.${topic}` });
    await consumer.connect();
    await consumer.subscribe({ topic, fromBeginning: false });
    await consumer.run({
      eachMessage: async ({ message }) => {
        if (!message.value) return;
        await handler(JSON.parse(message.value.toString()) as EventEnvelope<T>);
      },
    });
    this.consumers.push(consumer);
  }

  async close(): Promise<void> {
    await Promise.all(this.consumers.map((c) => c.disconnect()));
    if (this.connected) await this.producer.disconnect();
  }
}

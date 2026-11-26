/**
 * TOPIC: RabbitMQ (amqplib).
 * - A durable TOPIC exchange "events"; each topic gets its own durable queue bound by routing key.
 * - Queues declare a dead-letter exchange (DLX): nack(requeue=false) routes the message to "<topic>.dlq".
 * - prefetch(10) = back-pressure: at most 10 unacked messages per consumer.
 */
import { connect, type Channel, type ChannelModel } from 'amqplib';
import type { EventEnvelope, EventHandler, MessageBus } from './types.js';

const EXCHANGE = 'events';
const DLX = 'events.dlx';

export class RabbitMqBus implements MessageBus {
  readonly name = 'rabbitmq';
  private constructor(
    private readonly conn: ChannelModel,
    private readonly channel: Channel,
  ) {}

  static async connect(url: string): Promise<RabbitMqBus> {
    const conn = await connect(url);
    const channel = await conn.createChannel();
    await channel.assertExchange(EXCHANGE, 'topic', { durable: true });
    await channel.assertExchange(DLX, 'topic', { durable: true });
    await channel.prefetch(10);
    return new RabbitMqBus(conn, channel);
  }

  private async assertQueue(topic: string) {
    await this.channel.assertQueue(`${topic}.dlq`, { durable: true });
    await this.channel.bindQueue(`${topic}.dlq`, DLX, topic);
    await this.channel.assertQueue(topic, { durable: true, deadLetterExchange: DLX, deadLetterRoutingKey: topic });
    await this.channel.bindQueue(topic, EXCHANGE, topic);
  }

  async publish<T>(topic: string, event: EventEnvelope<T>): Promise<void> {
    await this.assertQueue(topic);
    this.channel.publish(EXCHANGE, topic, Buffer.from(JSON.stringify(event)), {
      persistent: true,
      messageId: event.eventId,
      contentType: 'application/json',
    });
  }

  async subscribe<T>(topic: string, handler: EventHandler<T>): Promise<void> {
    await this.assertQueue(topic);
    await this.channel.consume(topic, async (msg) => {
      if (!msg) return;
      try {
        await handler(JSON.parse(msg.content.toString()) as EventEnvelope<T>);
        this.channel.ack(msg);
      } catch {
        this.channel.nack(msg, false, false); // -> DLX -> <topic>.dlq
      }
    });
  }

  async close(): Promise<void> {
    await this.channel.close();
    await this.conn.close();
  }
}

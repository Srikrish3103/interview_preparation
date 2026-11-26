/**
 * TOPIC: Event-driven architecture — a broker-agnostic messaging port.
 *
 * Business code depends on these INTERFACES (Dependency Inversion, the "D" in SOLID).
 * Adapters: memory (tests/dev), Kafka, AWS SQS+SNS, RabbitMQ. Swap via MESSAGE_BUS env var.
 */
export interface EventEnvelope<T = unknown> {
  eventId: string; // unique id -> used for idempotency
  type: string;
  tenantId: string; // used as partition key (Kafka) / message group so a tenant's events stay ordered
  occurredAt: string;
  payload: T;
}

export type EventHandler<T = unknown> = (event: EventEnvelope<T>) => Promise<void>;

export interface MessagePublisher {
  publish<T>(topic: string, event: EventEnvelope<T>): Promise<void>;
}

export interface MessageConsumer {
  subscribe<T>(topic: string, handler: EventHandler<T>): Promise<void>;
}

export interface MessageBus extends MessagePublisher, MessageConsumer {
  readonly name: string;
  close(): Promise<void>;
}

export const Topics = {
  MetricsIngested: 'metrics.ingested',
  MetricsIngestedDlq: 'metrics.ingested.dlq',
  CostsUpdated: 'costs.updated', // fan-out notification (SNS topic / Kafka topic / Rabbit exchange)
} as const;

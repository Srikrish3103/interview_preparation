/** Factory pattern: pick the broker adapter from config. Callers only see MessageBus. */
import type { Env } from '../config/env.js';
import { InMemoryBus } from './memory-bus.js';
import { KafkaBus } from './kafka-bus.js';
import { RabbitMqBus } from './rabbitmq-bus.js';
import { SqsBus } from './sqs-bus.js';
import { Topics, type MessageBus } from './types.js';

export async function createMessageBus(env: Env, role: 'api' | 'worker'): Promise<MessageBus> {
  switch (env.MESSAGE_BUS) {
    case 'kafka':
      return KafkaBus.fromBrokers(env.KAFKA_BROKERS, `cost-tracker-${role}`, 'cost-tracker');
    case 'rabbitmq':
      return RabbitMqBus.connect(env.RABBITMQ_URL);
    case 'sqs':
      return new SqsBus({
        region: env.AWS_REGION,
        endpoint: env.AWS_ENDPOINT_URL || undefined,
        queues: { [Topics.MetricsIngested]: env.SQS_QUEUE_URL, [Topics.MetricsIngestedDlq]: env.SQS_DLQ_URL },
        snsTopics: env.SNS_TOPIC_ARN ? { [Topics.CostsUpdated]: env.SNS_TOPIC_ARN } : {},
      });
    default:
      return new InMemoryBus();
  }
}

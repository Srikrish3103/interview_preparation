/**
 * TOPIC: AWS SQS (queue, point-to-point) + SNS (pub/sub fan-out).
 * - Point-to-point work items (metrics.ingested) go to an SQS queue.
 * - Notifications (costs.updated) go to an SNS topic; many SQS queues / Lambdas can subscribe.
 * - Consumer uses long polling (WaitTimeSeconds=20) and deletes a message only after success.
 *   If the handler throws, the message becomes visible again after the visibility timeout;
 *   after maxReceiveCount the queue's redrive policy moves it to the DLQ (see infra/cdk).
 */
import {
  DeleteMessageCommand,
  ReceiveMessageCommand,
  SendMessageCommand,
  SQSClient,
} from '@aws-sdk/client-sqs';
import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import type { EventEnvelope, EventHandler, MessageBus } from './types.js';

export interface SqsBusOptions {
  region: string;
  endpoint?: string; // LocalStack in dev
  queues: Record<string, string>; // topic -> queue URL
  snsTopics: Record<string, string>; // topic -> SNS topic ARN
}

export class SqsBus implements MessageBus {
  readonly name = 'sqs';
  private sqs: SQSClient;
  private sns: SNSClient;
  private running = true;
  private loops: Promise<void>[] = [];

  constructor(private readonly opts: SqsBusOptions) {
    this.sqs = new SQSClient({ region: opts.region, endpoint: opts.endpoint });
    this.sns = new SNSClient({ region: opts.region, endpoint: opts.endpoint });
  }

  async publish<T>(topic: string, event: EventEnvelope<T>): Promise<void> {
    const body = JSON.stringify(event);
    const snsArn = this.opts.snsTopics[topic];
    if (snsArn) {
      await this.sns.send(new PublishCommand({ TopicArn: snsArn, Message: body }));
      return;
    }
    const queueUrl = this.opts.queues[topic];
    if (!queueUrl) throw new Error(`No SQS queue configured for topic ${topic}`);
    await this.sqs.send(new SendMessageCommand({ QueueUrl: queueUrl, MessageBody: body }));
  }

  async subscribe<T>(topic: string, handler: EventHandler<T>): Promise<void> {
    const queueUrl = this.opts.queues[topic];
    if (!queueUrl) throw new Error(`No SQS queue configured for topic ${topic}`);
    this.loops.push(this.pollLoop(queueUrl, handler as EventHandler));
  }

  private async pollLoop(queueUrl: string, handler: EventHandler): Promise<void> {
    while (this.running) {
      const res = await this.sqs.send(
        new ReceiveMessageCommand({ QueueUrl: queueUrl, MaxNumberOfMessages: 10, WaitTimeSeconds: 20 }),
      );
      for (const msg of res.Messages ?? []) {
        try {
          await handler(JSON.parse(msg.Body ?? '{}') as EventEnvelope);
          await this.sqs.send(new DeleteMessageCommand({ QueueUrl: queueUrl, ReceiptHandle: msg.ReceiptHandle }));
        } catch {
          // Do not delete: SQS redelivers after the visibility timeout, then redrives to the DLQ.
        }
      }
    }
  }

  async close(): Promise<void> {
    this.running = false;
    this.sqs.destroy();
    this.sns.destroy();
  }
}

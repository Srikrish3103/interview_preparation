/**
 * TOPIC: AWS Lambda consumer for SQS with partial batch failures.
 * Mirrors: apps/backend/src/lambda/sqs-handler.ts
 *
 * Lambda gets up to 10 SQS messages per call. Return batchItemFailures with only the
 * failed message ids: SQS then retries just those, not the whole batch.
 */

export interface SqsRecord {
  messageId: string;
  body: string;
}

export async function processBody(body: unknown): Promise<void> {
  if (typeof body !== 'object' || body === null || !('tenantId' in body)) throw new Error('missing tenantId');
}

export async function handler(event: { Records: SqsRecord[] }): Promise<{ batchItemFailures: { itemIdentifier: string }[] }> {
  const batchItemFailures: { itemIdentifier: string }[] = [];
  for (const record of event.Records) {
    try {
      await processBody(JSON.parse(record.body));
    } catch {
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }
  return { batchItemFailures };
}

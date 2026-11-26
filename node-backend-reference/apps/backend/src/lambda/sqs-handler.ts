/**
 * TOPIC: AWS Lambda (serverless) consumer for SQS.
 * - Container is created OUTSIDE the handler -> reused across warm invocations (cold start only once).
 * - Returns batchItemFailures so only the failed messages are retried (ReportBatchItemFailures),
 *   not the whole batch of 10. After maxReceiveCount, SQS redrives them to the DLQ.
 */
import type { SQSBatchResponse, SQSEvent } from 'aws-lambda';
import { loadEnv } from '../config/env.js';
import { buildContainer, type Container } from '../container.js';
import type { EventEnvelope } from '../messaging/types.js';
import type { UsageRecordInput } from '../modules/metrics/metrics.schemas.js';
import { PermanentError, processUsageEvent } from '../worker/metrics-handler.js';

/** Lambda gets secret ARNs (not values) as env vars; resolve them once per cold start. */
async function resolveSecrets(): Promise<void> {
  const { JWT_SECRET_ARN, DB_SECRET_ARN } = process.env;
  if (!JWT_SECRET_ARN && !DB_SECRET_ARN) return;
  const { SecretsManagerClient, GetSecretValueCommand } = await import('@aws-sdk/client-secrets-manager');
  const sm = new SecretsManagerClient({});
  const get = async (id: string) => (await sm.send(new GetSecretValueCommand({ SecretId: id }))).SecretString ?? '';
  if (JWT_SECRET_ARN) process.env.JWT_SECRET = await get(JWT_SECRET_ARN);
  if (DB_SECRET_ARN) process.env.DB_PASSWORD = (JSON.parse(await get(DB_SECRET_ARN)) as { password: string }).password;
}

let containerPromise: Promise<Container> | undefined;
const getContainer = () => (containerPromise ??= resolveSecrets().then(() => buildContainer(loadEnv(), 'worker')));

export async function handler(event: SQSEvent): Promise<SQSBatchResponse> {
  const c = await getContainer();
  const failures: SQSBatchResponse['batchItemFailures'] = [];
  for (const record of event.Records) {
    try {
      const envelope = JSON.parse(record.body) as EventEnvelope<UsageRecordInput>;
      await processUsageEvent({ ...c, logger: c.logger, maxAttempts: 1, baseDelayMs: 0 }, envelope);
    } catch (err) {
      c.logger.error({ err: String(err), messageId: record.messageId, permanent: err instanceof PermanentError }, 'record failed');
      failures.push({ itemIdentifier: record.messageId });
    }
  }
  return { batchItemFailures: failures };
}

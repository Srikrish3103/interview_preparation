import type { Container } from '../container.js';
import { Topics, type EventEnvelope } from '../messaging/types.js';
import type { UsageRecordInput } from '../modules/metrics/metrics.schemas.js';
import { createMetricsHandler } from './metrics-handler.js';

export async function startConsumers(c: Container) {
  const handle = createMetricsHandler({
    db: c.db,
    pricing: c.pricing,
    cache: c.cache,
    bus: c.bus,
    logger: c.logger.child({ component: 'worker' }),
    maxAttempts: c.env.WORKER_MAX_ATTEMPTS,
    baseDelayMs: c.env.WORKER_BASE_DELAY_MS,
  });
  await c.bus.subscribe<UsageRecordInput>(Topics.MetricsIngested, async (e: EventEnvelope<UsageRecordInput>) => {
    await handle(e);
  });
}

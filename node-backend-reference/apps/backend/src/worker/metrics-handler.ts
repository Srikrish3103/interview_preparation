/**
 * TOPIC: Reliable event consumer = idempotency + retries + DLQ.
 *
 *  1. Load cluster (RLS-scoped). Missing -> PermanentError -> DLQ straight away (retrying won't help).
 *  2. Price it via 3rd-party API (has its own timeout/retry/circuit breaker/fallback).
 *  3. ONE transaction:  INSERT processed_events(event_id) ON CONFLICT DO NOTHING
 *                       -> 0 rows? duplicate delivery, skip.  else INSERT cost_record.
 *     Because both inserts share a transaction, "processed" and "cost written" can never disagree.
 *  4. After commit: invalidate tenant cache + publish costs.updated (fan-out).
 *  Transient failures are retried with exponential backoff; after maxAttempts -> DLQ.
 */
import type { Cache } from '../cache/cache.js';
import { withTenant, type Db } from '../db/pool.js';
import { computeCost, type PricingProvider } from '../integrations/pricing.js';
import { Topics, type EventEnvelope, type MessagePublisher } from '../messaging/types.js';
import type { UsageRecordInput } from '../modules/metrics/metrics.schemas.js';
import { ClustersRepository } from '../modules/clusters/clusters.repository.js';
import { eventsProcessed } from '../observability/metrics.js';
import type { Logger } from '../observability/logger.js';
import { withRetry } from '../shared/retry.js';

export class PermanentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermanentError';
  }
}

export interface HandlerDeps {
  db: Db;
  pricing: PricingProvider;
  cache: Cache;
  bus: MessagePublisher;
  logger: Logger;
  maxAttempts: number;
  baseDelayMs: number;
  sleep?: (ms: number) => Promise<void>;
}

export type Outcome = 'success' | 'duplicate' | 'dead_lettered';

export async function processUsageEvent(deps: HandlerDeps, event: EventEnvelope<UsageRecordInput>): Promise<'success' | 'duplicate'> {
  const { tenantId, payload: p } = event;
  const cluster = await withTenant(deps.db, tenantId, (tx) => ClustersRepository.findByIdTx(tx, p.clusterId));
  if (!cluster) throw new PermanentError(`cluster ${p.clusterId} not found for tenant`);

  const rates = await deps.pricing.getRates(cluster.provider, cluster.region);
  const cost = computeCost(p.cpuCoreHours, p.memoryGbHours, rates);

  const inserted = await withTenant(deps.db, tenantId, async (tx) => {
    const claim = await tx.query(
      'INSERT INTO processed_events (event_id, tenant_id) VALUES ($1, $2) ON CONFLICT (event_id) DO NOTHING',
      [event.eventId, tenantId],
    );
    if (claim.rowCount === 0) return false;
    await tx.query(
      `INSERT INTO cost_records (tenant_id, cluster_id, namespace, usage_date, cpu_core_hours, memory_gb_hours, cost_usd, event_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [tenantId, p.clusterId, p.namespace, p.usageDate, p.cpuCoreHours, p.memoryGbHours, cost, event.eventId],
    );
    return true;
  });
  if (!inserted) return 'duplicate';

  await deps.cache.invalidateTenant(tenantId);
  await deps.bus.publish(Topics.CostsUpdated, {
    eventId: event.eventId,
    type: Topics.CostsUpdated,
    tenantId,
    occurredAt: new Date().toISOString(),
    payload: { clusterId: p.clusterId, namespace: p.namespace, usageDate: p.usageDate, costUsd: cost, priceSource: rates.source },
  });
  return 'success';
}

/** Wraps processUsageEvent with retry + DLQ. Never throws -> the broker can ack the message. */
export function createMetricsHandler(deps: HandlerDeps) {
  return async (event: EventEnvelope<UsageRecordInput>): Promise<Outcome> => {
    const log = deps.logger.child({ eventId: event.eventId, tenantId: event.tenantId });
    try {
      const outcome = await withRetry(() => processUsageEvent(deps, event), {
        maxAttempts: deps.maxAttempts,
        baseDelayMs: deps.baseDelayMs,
        sleep: deps.sleep,
        shouldRetry: (err) => !(err instanceof PermanentError),
        onRetry: (err, attempt, delayMs) => {
          eventsProcessed.inc({ outcome: 'retried' });
          log.warn({ err: String(err), attempt, delayMs }, 'processing failed, retrying');
        },
      });
      eventsProcessed.inc({ outcome });
      log.info({ outcome }, 'event processed');
      return outcome;
    } catch (err) {
      await deps.bus.publish(Topics.MetricsIngestedDlq, {
        ...event,
        type: Topics.MetricsIngestedDlq,
        payload: { original: event.payload, error: String(err), failedAt: new Date().toISOString() },
      } as EventEnvelope);
      eventsProcessed.inc({ outcome: 'dead_lettered' });
      log.error({ err: String(err) }, 'event moved to DLQ');
      return 'dead_lettered';
    }
  };
}

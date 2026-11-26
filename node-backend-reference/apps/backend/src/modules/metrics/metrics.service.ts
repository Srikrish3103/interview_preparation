/**
 * TOPIC: Asynchronous processing. The API does the cheap part (validate, archive, enqueue) and
 * answers 202 Accepted immediately; the worker does the slow part (pricing, DB writes).
 * This keeps API latency low and absorbs traffic spikes in the queue.
 */
import { AppError } from '../../shared/errors.js';
import { deterministicId, newId, sha256 } from '../../shared/ids.js';
import { Topics, type EventEnvelope, type MessagePublisher } from '../../messaging/types.js';
import type { ClustersRepository } from '../clusters/clusters.repository.js';
import type { RawEventStore } from '../raw-events/raw-event-store.js';
import type { IdempotencyRepository } from './idempotency.repository.js';
import type { UsageRecordInput } from './metrics.schemas.js';

export type MetricsIngestedEvent = EventEnvelope<UsageRecordInput>;

export class MetricsService {
  constructor(
    private readonly clusters: ClustersRepository,
    private readonly idempotency: IdempotencyRepository,
    private readonly rawEvents: RawEventStore,
    private readonly bus: MessagePublisher,
  ) {}

  async ingest(
    tenantId: string,
    body: { source: string; records: UsageRecordInput[] },
    idempotencyKey?: string,
  ): Promise<{ status: number; body: { accepted: number; eventIds: string[] }; replayed: boolean }> {
    const requestHash = sha256(JSON.stringify(body));
    if (idempotencyKey) {
      const prev = await this.idempotency.find(tenantId, idempotencyKey);
      if (prev) {
        if (prev.requestHash !== requestHash) {
          throw new AppError('Idempotency-Key reused with a different body', 422, 'IDEMPOTENCY_MISMATCH');
        }
        return { status: prev.statusCode, body: prev.response as { accepted: number; eventIds: string[] }, replayed: true };
      }
    }

    const ids = [...new Set(body.records.map((r) => r.clusterId))];
    const existing = await this.clusters.existingIds(tenantId, ids);
    const unknown = ids.filter((id) => !existing.has(id));
    if (unknown.length) throw new AppError('Unknown clusterId(s)', 422, 'UNKNOWN_CLUSTER', { unknown });

    const now = new Date();
    const events: MetricsIngestedEvent[] = body.records.map((payload, i) => ({
      eventId: idempotencyKey ? deterministicId(tenantId, idempotencyKey, String(i)) : newId(),
      type: Topics.MetricsIngested,
      tenantId,
      occurredAt: now.toISOString(),
      payload,
    }));

    for (const e of events) {
      await this.rawEvents.save({ eventId: e.eventId, tenantId, receivedAt: now, source: body.source, body: { ...e.payload } });
      await this.bus.publish(Topics.MetricsIngested, e);
    }

    const response = { accepted: events.length, eventIds: events.map((e) => e.eventId) };
    if (idempotencyKey) await this.idempotency.save(tenantId, idempotencyKey, { requestHash, statusCode: 202, response });
    return { status: 202, body: response, replayed: false };
  }
}

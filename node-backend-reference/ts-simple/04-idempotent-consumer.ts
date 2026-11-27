/**
 * TOPIC: Idempotent consumer: safe to receive the same message twice.
 * Mirrors: apps/backend/src/worker/metrics-handler.ts
 *
 * Queues deliver at-least-once, so duplicates happen. Record each eventId in
 * processed_events and write the cost row in the SAME transaction. A duplicate
 * finds its eventId already claimed and does nothing.
 */

import type pg from 'pg';
import { withTenant } from './03-tenant-isolation-rls.ts';

export interface UsageEvent {
  eventId: string;
  tenantId: string;
  payload: { clusterId: string; namespace: string; usageDate: string; cpuCoreHours: number; memoryGbHours: number };
}

export async function processUsageEvent(pool: pg.Pool, event: UsageEvent, costUsd: number): Promise<'success' | 'duplicate'> {
  return withTenant(pool, event.tenantId, async (c) => {
    const claimed = await c.query(
      'INSERT INTO processed_events (event_id, tenant_id) VALUES ($1, $2) ON CONFLICT (event_id) DO NOTHING RETURNING event_id',
      [event.eventId, event.tenantId],
    );
    if (claimed.rowCount === 0) return 'duplicate';
    const p = event.payload;
    await c.query(
      `INSERT INTO cost_records (tenant_id, cluster_id, namespace, usage_date, cpu_core_hours, memory_gb_hours, cost_usd, event_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [event.tenantId, p.clusterId, p.namespace, p.usageDate, p.cpuCoreHours, p.memoryGbHours, costUsd, event.eventId],
    );
    return 'success';
  });
}
